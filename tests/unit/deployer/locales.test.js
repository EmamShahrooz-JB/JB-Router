import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../../deployer/web/src/locales/en.js";
import fa from "../../../deployer/web/src/locales/fa.js";
import { STEPS } from "../../../deployer/worker/pipeline.js";

const flat = (node, prefix = "") => Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? [`${prefix}${key}`] : flat(value, `${prefix}${key}.`)));
const get = (dict, key) => key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), dict);
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === "locales" ? [] : sources(join(dir, entry.name))) : /\.jsx?$/.test(entry.name) ? [join(dir, entry.name)] : []));
}

describe("Deployer texts", () => {
  it("Persian and English have the same keys and the same placeholders", () => {
    expect(flat(fa).sort()).toEqual(flat(en).sort());
    for (const key of flat(en)) expect(`${key}: ${placeholders(get(fa, key))}`).toBe(`${key}: ${placeholders(get(en, key))}`);
  });

  it("every text the pages ask for exists", () => {
    const root = join(import.meta.dirname, "../../../deployer/web/src");
    const missing = [];
    for (const file of sources(root)) {
      for (const match of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) if (typeof get(en, match[1]) !== "string") missing.push(`${match[1]} (${file.slice(root.length + 1)})`);
    }
    expect(missing).toEqual([]);
  });

  it("every pipeline step and step detail has a text", () => {
    for (const id of new Set(Object.values(STEPS).flat())) expect(typeof get(en, `steps.${id}`), id).toBe("string");
    const pipeline = readFileSync(join(import.meta.dirname, "../../../deployer/worker/pipeline.js"), "utf8");
    for (const match of pipeline.matchAll(/\bk: "([a-z_]+)"/g)) expect(typeof get(en, `details.${match[1]}`), match[1]).toBe("string");
    for (const match of pipeline.matchAll(/StepError\("([a-z_]+)"/g)) expect(typeof get(en, `runErrors.${match[1]}`), match[1]).toBe("string");
  });

  it("every error the API can answer with has a text", () => {
    const dir = join(import.meta.dirname, "../../../deployer/worker");
    const missing = [];
    for (const name of ["index.js", "tenant.js"]) {
      for (const match of readFileSync(join(dir, name), "utf8").matchAll(/(?:new Fail|failure)\(\d+, "([a-z_]+)"/g)) if (typeof get(en, `errors.${match[1]}`) !== "string") missing.push(match[1]);
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
