import { describe, it, expect, beforeAll } from "vitest";
import { ReleaseVerificationError, summarizeManifest, unpackBundle, validateManifest, verifyManifestSignature } from "@/lib/updater/manifest.js";
import { compareSemver, isNewer, isValidVersion } from "@/lib/updater/semver.js";
import { parseCommitFeed } from "@/lib/updater/github.js";
import { EXPECTED, makeRelease, makeSigner } from "../helpers/release.js";

describe("release signature", () => {
  let signer;
  let release;
  beforeAll(() => {
    signer = makeSigner();
    release = makeRelease();
  });

  it("accepts a manifest signed by a pinned key", async () => {
    const result = await verifyManifestSignature(release.manifestBytes, signer.signManifest(release.manifestBytes), signer.trusted);
    expect(result.keyId).toBe("test-key");
  });

  it("rejects a manifest that was changed after signing", async () => {
    const signature = signer.signManifest(release.manifestBytes);
    const tampered = new Uint8Array(release.manifestBytes);
    tampered[20] ^= 1;
    await expect(verifyManifestSignature(tampered, signature, signer.trusted)).rejects.toMatchObject({ code: "bad_signature" });
  });

  it("rejects a release signed by somebody else's key, even under the pinned key id", async () => {
    const attacker = makeSigner("test-key");
    await expect(verifyManifestSignature(release.manifestBytes, attacker.signManifest(release.manifestBytes), signer.trusted)).rejects.toMatchObject({ code: "bad_signature" });
  });

  it("rejects an unknown key id, a malformed signature file and a build without pinned keys", async () => {
    await expect(verifyManifestSignature(release.manifestBytes, signer.signManifest(release.manifestBytes, "other"), signer.trusted)).rejects.toMatchObject({ code: "unknown_key" });
    await expect(verifyManifestSignature(release.manifestBytes, "not json", signer.trusted)).rejects.toMatchObject({ code: "bad_signature_file" });
    await expect(verifyManifestSignature(release.manifestBytes, JSON.stringify({ alg: "none", keyId: "test-key", signature: "" }), signer.trusted)).rejects.toMatchObject({ code: "bad_signature_file" });
    await expect(verifyManifestSignature(release.manifestBytes, signer.signManifest(release.manifestBytes), [])).rejects.toMatchObject({ code: "no_trusted_keys" });
  });
});

describe("release manifest validation", () => {
  it("accepts a well-formed manifest", () => {
    expect(() => validateManifest(makeRelease().manifest, EXPECTED)).not.toThrow();
  });

  it.each([
    ["another project", (m) => (m.name = "Other"), "wrong_project"],
    ["another repository", (m) => (m.repository = "https://github.com/evil/JB-Router"), "wrong_repository"],
    ["an unsupported format", (m) => (m.format = 99), "unsupported_format"],
    ["a tag that does not match the version", (m) => (m.tag = "v9.9.9"), "bad_manifest"],
    ["path traversal", (m) => (m.files[1].path = "/../secrets"), "bad_manifest"],
    ["a relative asset path", (m) => (m.files[1].path = "index.html"), "bad_manifest"],
    ["overlapping files", (m) => (m.files[2].offset = 0), "bad_manifest"],
    ["a missing main module", (m) => (m.worker.mainModule = "other.js"), "bad_manifest"],
    ["an oversized bundle", (m) => (m.bundle.rawSize = 10 ** 12), "bad_manifest"],
    ["duplicate files", (m) => (m.files[2].path = m.files[1].path), "bad_manifest"],
  ])("rejects %s", (_name, mutate, code) => {
    let caught;
    try {
      validateManifest(makeRelease({ mutate }).manifest, EXPECTED);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ReleaseVerificationError);
    expect(caught.code).toBe(code);
  });
});

describe("release bundle integrity", () => {
  it("unpacks a bundle whose digests match", async () => {
    const { manifest, bundle } = makeRelease();
    const files = await unpackBundle(manifest, bundle);
    expect(files.map((f) => f.path)).toEqual(["index.js", "/index.html", "/assets/app.js"]);
    expect(new TextDecoder().decode(files[1].bytes)).toContain('id="root"');
  });

  it("rejects a bundle that was swapped for another one", async () => {
    const { manifest } = makeRelease();
    const other = makeRelease({ version: "1.2.1" });
    other.bundle[other.bundle.length - 9] ^= 0xff;
    await expect(unpackBundle(manifest, other.bundle.slice(0, manifest.bundle.size))).rejects.toMatchObject({ code: expect.stringMatching(/bundle_(digest|size)_mismatch/) });
  });

  it("rejects a bundle with one flipped bit", async () => {
    const { manifest, bundle } = makeRelease();
    const tampered = new Uint8Array(bundle);
    tampered[tampered.length - 12] ^= 1;
    await expect(unpackBundle(manifest, tampered)).rejects.toMatchObject({ code: "bundle_digest_mismatch" });
  });

  it("rejects a file whose content does not match its signed digest", async () => {
    const release = makeRelease({ mutate: (m) => (m.files[1].sha256 = "0".repeat(64)) });
    await expect(unpackBundle(release.manifest, release.bundle)).rejects.toMatchObject({ code: "file_digest_mismatch" });
  });

  it("summarises what the owner is shown", () => {
    const summary = summarizeManifest(makeRelease().manifest);
    expect(summary).toMatchObject({ version: "1.2.0", tag: "v1.2.0", previousVersion: "1.1.0", fileCount: 3 });
    expect(summary.changelog.fixed).toEqual(["One bug"]);
    expect(summary.changelog.knownIssues).toEqual(["One known issue"]);
    expect(summary.changedFiles.areas[0]).toEqual({ area: "Dashboard", files: 2 });
  });
});

describe("semantic versions", () => {
  it("compares releases and pre-releases", () => {
    expect(isNewer("1.1.0", "1.0.0")).toBe(true);
    expect(isNewer("1.0.0", "1.0.0")).toBe(false);
    expect(isNewer("0.5.89", "1.0.0")).toBe(false);
    expect(compareSemver("1.2.0-rc.1", "1.2.0")).toBe(-1);
    expect(compareSemver("1.2.0-rc.2", "1.2.0-rc.10")).toBe(-1);
    expect(compareSemver("v1.2.0+build5", "1.2.0")).toBe(0);
  });
  it("never treats garbage as a newer version", () => {
    expect(isValidVersion("latest")).toBe(false);
    expect(isNewer("latest", "1.0.0")).toBe(false);
    expect(isNewer("9999", "1.0.0")).toBe(false);
  });
});

describe("commit feed", () => {
  it("reads commits from GitHub's Atom feed", () => {
    const xml = `<feed><entry><id>tag:github.com,2008:Grit::Commit/${"a".repeat(40)}</id><title>Fix &amp; improve &lt;things&gt;</title><updated>2026-12-22T10:00:00Z</updated></entry>
      <entry><id>tag:github.com,2008:Grit::Commit/${"b".repeat(40)}</id><title>Older</title><updated>2026-12-21T10:00:00Z</updated></entry></feed>`;
    expect(parseCommitFeed(xml)).toEqual([
      { sha: "a".repeat(40), title: "Fix & improve <things>", date: "2026-12-22T10:00:00Z" },
      { sha: "b".repeat(40), title: "Older", date: "2026-12-21T10:00:00Z" },
    ]);
  });
});
