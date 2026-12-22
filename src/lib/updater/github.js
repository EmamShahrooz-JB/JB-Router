/**
 * Reads releases and branch state from the project's public GitHub repository.
 *
 * Nothing fetched here is trusted on its own: a release is accepted only after
 * its manifest signature and every digest were verified (see manifest.js).
 */
import { readBodyLimited } from "./encoding.js";
import {
  BUNDLE_FILE,
  MANIFEST_FILE,
  SIGNATURE_FILE,
  MAX_BUNDLE_BYTES,
  MAX_MANIFEST_BYTES,
  ReleaseVerificationError,
  validateManifest,
  verifyManifestSignature,
} from "./manifest.js";
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { normalizeVersion } from "./semver.js";

const TIMEOUT_MS = 20_000;

export class GitHubError extends Error {
  constructor(message, { status = 0, code = "github_error" } = {}) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.code = code;
  }
}

function headers(config, accept) {
  return { "user-agent": config.userAgent || "JB-Router", ...(accept ? { accept } : {}) };
}

async function download(config, url, limit, what) {
  const doFetch = config.fetch || fetch;
  let response;
  try {
    response = await doFetch(url, { headers: headers(config), redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new GitHubError(`Could not download ${what} from GitHub (${error?.name === "TimeoutError" ? "timeout" : "network error"})`, { code: "github_unreachable" });
  }
  if (response.status === 404) {
    await response.body?.cancel();
    throw new GitHubError(`${what} is not part of this release`, { status: 404, code: "asset_missing" });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new GitHubError(`GitHub answered ${response.status} for ${what}`, { status: response.status });
  }
  try {
    return await readBodyLimited(response, limit);
  } catch (error) {
    throw new GitHubError(`${what}: ${error.message}`, { code: "asset_too_large" });
  }
}

function assetUrl(config, tag, file) {
  const base = `${config.githubWeb}/${config.repo}/releases`;
  return tag ? `${base}/download/${encodeURIComponent(tag)}/${file}` : `${base}/latest/download/${file}`;
}

/**
 * Downloads the three files of a release without trusting any of them yet.
 * @param {string|null} tag e.g. "v1.2.0", or null for the latest release
 */
export async function downloadReleaseFiles(config, tag = null, { withBundle = true } = {}) {
  if (!config.repo) throw new GitHubError("The update check is turned off", { code: "update_check_off" });
  const manifestBytes = await download(config, assetUrl(config, tag, MANIFEST_FILE), MAX_MANIFEST_BYTES, "The release manifest");
  const signatureBytes = await download(config, assetUrl(config, tag, SIGNATURE_FILE), 16 * 1024, "The release signature");
  const bundleBytes = withBundle ? await download(config, assetUrl(config, tag, BUNDLE_FILE), MAX_BUNDLE_BYTES, "The release bundle") : null;
  return { manifestBytes, signatureText: new TextDecoder().decode(signatureBytes), bundleBytes };
}

/**
 * Signature first, then structure. Nothing from the manifest is used before
 * the signature over its exact bytes was verified.
 */
export async function verifyManifestFiles(config, { manifestBytes, signatureText }, expectedTag = null) {
  const { keyId } = await verifyManifestSignature(manifestBytes, signatureText, config.trustedKeys);
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new ReleaseVerificationError("bad_manifest", "The signed manifest is not valid JSON");
  }
  validateManifest(manifest, { name: APP_INFO.name, repository: APP_INFO.repository });
  if (expectedTag && manifest.tag !== expectedTag) {
    // A genuine manifest of another release was uploaded under this tag (replay / downgrade attempt).
    throw new ReleaseVerificationError("tag_mismatch", `The manifest published under ${expectedTag} describes ${manifest.tag}`);
  }
  return { manifest, keyId };
}

/** Downloads and verifies the manifest of a release (no bundle). */
export async function fetchVerifiedManifest(config, tag = null) {
  const files = await downloadReleaseFiles(config, tag, { withBundle: false });
  return verifyManifestFiles(config, files, tag);
}

export async function fetchBundle(config, manifest) {
  return download(config, assetUrl(config, manifest.tag, BUNDLE_FILE), Math.min(MAX_BUNDLE_BYTES, manifest.bundle.size), "The release bundle");
}

/**
 * How far the default branch is ahead of the installed build.
 * Tries the REST API first (rate-limited for anonymous callers), then the
 * public Atom feed of the branch.
 */
export async function fetchBranchStatus(config, installedCommit, branch = "main") {
  if (!config.repo) return null;
  const doFetch = config.fetch || fetch;
  const short = String(installedCommit || "").trim();

  if (short) {
    try {
      const response = await doFetch(`${config.githubApi}/repos/${config.repo}/compare/${encodeURIComponent(short)}...${encodeURIComponent(branch)}`, {
        headers: { ...headers(config, "application/vnd.github+json"), ...(config.githubToken ? { authorization: `Bearer ${config.githubToken}` } : {}) },
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const data = await response.json();
        const commits = Array.isArray(data.commits) ? data.commits : [];
        return {
          branch,
          source: "api",
          ahead: Number(data.ahead_by) || 0,
          behind: Number(data.behind_by) || 0,
          head: commits.length ? String(commits[commits.length - 1].sha).slice(0, 40) : null,
          commits: commits
            .slice(-15)
            .reverse()
            .map((c) => ({ sha: String(c.sha).slice(0, 7), title: String(c.commit?.message || "").split("\n")[0].slice(0, 140), date: c.commit?.committer?.date || null })),
          compareUrl: data.html_url || null,
        };
      }
      await response.body?.cancel();
    } catch {
      /* fall through to the feed */
    }
  }

  try {
    const response = await doFetch(`${config.githubWeb}/${config.repo}/commits/${encodeURIComponent(branch)}.atom`, { headers: headers(config), signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      await response.body?.cancel();
      return { branch, source: "feed", error: `GitHub answered ${response.status}` };
    }
    const entries = parseCommitFeed(new TextDecoder().decode(await readBodyLimited(response, 512 * 1024)));
    const index = short ? entries.findIndex((e) => e.sha.startsWith(short)) : -1;
    const newer = index >= 0 ? entries.slice(0, index) : entries;
    return {
      branch,
      source: "feed",
      ahead: index >= 0 ? index : null,
      // The feed lists only the newest commits; when the installed build is not in it, the count is "at least".
      atLeast: index < 0 ? entries.length : null,
      installedFound: index >= 0,
      head: entries[0]?.sha || null,
      commits: newer.slice(0, 15).map((e) => ({ sha: e.sha.slice(0, 7), title: e.title, date: e.date })),
      compareUrl: short ? `${config.githubWeb}/${config.repo}/compare/${short}...${branch}` : null,
    };
  } catch (error) {
    return { branch, source: "feed", error: error?.name === "TimeoutError" ? "timeout" : "GitHub is unreachable" };
  }
}

const decodeXml = (text) =>
  String(text || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Minimal parser for GitHub's commit Atom feed. */
export function parseCommitFeed(xml) {
  const out = [];
  const entry = /<entry>([\s\S]*?)<\/entry>/g;
  let match;
  while ((match = entry.exec(xml)) && out.length < 100) {
    const body = match[1];
    const sha = /<id>[^<]*Commit\/([0-9a-f]{40})<\/id>/.exec(body)?.[1];
    if (!sha) continue;
    const title = decodeXml(/<title>([\s\S]*?)<\/title>/.exec(body)?.[1] || "").trim().split("\n")[0].slice(0, 140);
    const date = /<updated>([^<]+)<\/updated>/.exec(body)?.[1] || null;
    out.push({ sha, title, date });
  }
  return out;
}

export function releasePageUrl(config, version) {
  return `https://github.com/${config.repo}/releases/tag/v${normalizeVersion(version)}`;
}
