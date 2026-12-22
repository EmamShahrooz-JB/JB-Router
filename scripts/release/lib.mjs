/** Helpers shared by the release scripts (Node 22, no dependencies). */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Parses JSON with // and /* comments and trailing commas (wrangler.jsonc). */
export function parseJsonc(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\") out += text[++i];
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += ch;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

export const readJson = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
export const readWranglerConfig = () => parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const TEXT = "; charset=utf-8";
const MIME = {
  html: `text/html${TEXT}`,
  css: `text/css${TEXT}`,
  js: `text/javascript${TEXT}`,
  mjs: `text/javascript${TEXT}`,
  json: `application/json${TEXT}`,
  map: `application/json${TEXT}`,
  webmanifest: `application/manifest+json${TEXT}`,
  svg: "image/svg+xml",
  txt: `text/plain${TEXT}`,
  md: `text/markdown${TEXT}`,
  xml: `application/xml${TEXT}`,
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  wasm: "application/wasm",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
};

export function assetContentType(path) {
  return MIME[extname(path).slice(1).toLowerCase()] || "application/octet-stream";
}

/** Content type Cloudflare expects for each Worker module part. */
export function moduleContentType(name) {
  const ext = extname(name).slice(1).toLowerCase();
  if (ext === "js" || ext === "mjs") return "application/javascript+module";
  if (ext === "cjs") return "application/javascript";
  if (ext === "wasm") return "application/wasm";
  if (ext === "txt" || ext === "html" || ext === "sql") return "text/plain";
  return "application/octet-stream";
}

/**
 * Upload hash of a static file. Any 32 hex characters that are unique per
 * (content, extension) work; the extension is included because the content
 * type is stored together with the file.
 */
export function assetHash(bytes, path) {
  return createHash("sha256").update(bytes.toString("base64")).update(extname(path).slice(1)).digest("hex").slice(0, 32);
}

const SECTION = {
  added: "added",
  new: "added",
  features: "added",
  "new features": "added",
  fixed: "fixed",
  fixes: "fixed",
  "bug fixes": "fixed",
  changed: "changed",
  removed: "changed",
  security: "security",
  "known issues": "knownIssues",
  "known problems": "knownIssues",
};

/** Extracts one version's section from CHANGELOG.md (Keep a Changelog layout). */
export function parseChangelog(markdown, version) {
  const out = { summary: "", added: [], fixed: [], changed: [], security: [], knownIssues: [], other: [] };
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^##\\s+\\[?v?${version.replace(/\./g, "\\.")}\\]?(\\s|$)`).test(l));
  if (start < 0) return out;
  let bucket = null;
  const summary = [];
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) {
    const line = lines[i];
    const heading = /^###\s+(.*)$/.exec(line);
    if (heading) {
      bucket = SECTION[heading[1].trim().toLowerCase()] || "other";
      continue;
    }
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item && bucket) out[bucket].push(item[1].trim());
    else if (item) out.other.push(item[1].trim());
    else if (bucket && /^\s{2,}\S/.test(line) && out[bucket].length) out[bucket][out[bucket].length - 1] += ` ${line.trim()}`;
    else if (!bucket && line.trim()) summary.push(line.trim());
  }
  out.summary = summary.join(" ");
  return out;
}

/** Groups changed paths into the areas a reader recognises. */
export function areaOf(path) {
  const rules = [
    [/^worker\//, "Edge Worker and Durable Object"],
    [/^src\/lib\/updater\//, "Updates and rollback"],
    [/^src\/lib\/db\//, "Database"],
    [/^src\/lib\/auth\//, "Authentication"],
    [/^src\/lib\//, "Server libraries"],
    [/^src\/app\/api\//, "API routes"],
    [/^(src\/app\/\(dashboard\)|src\/shared|web)\//, "Dashboard"],
    [/^open-sse\//, "Routing engine and providers"],
    [/^public\//, "Static files"],
    [/^tests\//, "Tests"],
    [/^docs\/|\.md$/, "Documentation"],
    [/^scripts\/|^\.github\//, "Build and release"],
  ];
  for (const [pattern, name] of rules) if (pattern.test(path)) return name;
  return "Project configuration";
}
