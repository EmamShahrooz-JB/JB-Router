#!/usr/bin/env node
/** Prints the release notes for a packed release (Markdown) from its manifest. Usage: node scripts/release/notes.mjs [dir] */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./lib.mjs";
import { MANIFEST_FILE } from "../../src/lib/updater/manifest.js";

const manifest = JSON.parse(readFileSync(join(root, process.argv[2] || "release", MANIFEST_FILE), "utf8"));
const log = manifest.changelog;
const out = [];
if (log.summary) out.push(log.summary, "");
const section = (title, items) => {
  if (!items?.length) return;
  out.push(`### ${title}`, ...items.map((i) => `- ${i}`), "");
};
section("Added", log.added);
section("Fixed", log.fixed);
section("Changed", [...log.changed, ...log.other]);
section("Security", log.security);
section("Known issues", log.knownIssues);
out.push("### Installing", "Open **Version Management** in your dashboard and choose **Update**. The dashboard verifies the signature of this release before installing it. To deploy from source instead, see `docs/DEPLOYMENT.md`.", "");
out.push(`Commit \`${manifest.commit.slice(0, 7)}\` · bundle SHA-256 \`${manifest.bundle.sha256}\``);
console.log(out.join("\n"));
