import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

// A dialog is position:fixed. Any ancestor that keeps a transform becomes its
// positioning box, which once centred every dialog in the page column and cut
// it off on phones.
describe("dialog placement", () => {
  it("page and card entrance animations do not keep their last frame", () => {
    const css = read("web/styles/motion.css");
    for (const selector of [".jb-page-enter", ".jb-stagger > *"]) {
      const rule = css.split("\n").find((line) => line.startsWith(`${selector} {`));
      expect(rule, selector).toBeTruthy();
      expect(rule).toMatch(/\bbackwards;/);
      expect(rule).not.toMatch(/\b(both|forwards)\b/);
    }
  });

  it("shared dialogs render into document.body", () => {
    for (const path of [
      "src/shared/components/Modal.js",
      "src/shared/components/Drawer.js",
      "src/shared/components/PricingModal.js",
      "src/shared/components/ChangelogModal.js",
    ]) {
      const source = read(path);
      expect(source, path).toMatch(/createPortal\(/);
      expect(source, path).toMatch(/document\.body/);
    }
  });
});
