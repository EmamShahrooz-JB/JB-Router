import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const isIgnored = (path) => {
  try {
    execFileSync("git", ["check-ignore", "-q", path], { cwd: root, stdio: "ignore" });
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
};
const insideGit = existsSync(join(root, ".git"));

describe("repository hygiene", () => {
  it.runIf(insideGit)("every script the build, deploy and release steps run is committed", () => {
    const sources = [readFileSync(join(root, "package.json"), "utf8"), ...readdirSync(join(root, ".github/workflows")).map((f) => readFileSync(join(root, ".github/workflows", f), "utf8"))];
    const scripts = new Set(sources.flatMap((text) => [...text.matchAll(/scripts\/[\w./-]+\.mjs/g)].map((m) => m[0])));
    expect(scripts.size).toBeGreaterThan(5);
    for (const script of scripts) {
      expect(existsSync(join(root, script)), `${script} is missing`).toBe(true);
      expect(isIgnored(script), `${script} is git-ignored`).toBe(false);
    }
  });

  it.runIf(insideGit)("deployment-specific files stay out of the repository", () => {
    for (const file of ["wrangler.local.json", "wrangler.generated.json", ".dev.vars", "release/jb-router-manifest.json"]) expect(isIgnored(file), `${file} must be git-ignored`).toBe(true);
  });

  it("the public Worker configuration names no particular deployment", () => {
    const config = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    expect(config).not.toMatch(/"routes"\s*:/);
    expect(config).not.toMatch(/"account_id"\s*:/);
    expect(config).not.toMatch(/custom_domain/);
    expect(config).toMatch(/"workers_dev"\s*:\s*true/);
  });

  it("every icon the page and the web manifest point to exists", () => {
    const manifest = JSON.parse(readFileSync(join(root, "public/manifest.webmanifest"), "utf8"));
    const html = readFileSync(join(root, "web/index.html"), "utf8");
    const linked = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]);
    const files = [...manifest.icons.map((icon) => icon.src), ...linked];
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) expect(existsSync(join(root, "public", file)), `${file} is missing`).toBe(true);
  });
});
