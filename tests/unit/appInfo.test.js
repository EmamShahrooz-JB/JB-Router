import { describe, it, expect } from "vitest";
import { compareVersions } from "@/lib/platform/appInfo.js";

describe("version comparison", () => {
  it("orders semantic versions numerically", () => {
    expect(compareVersions("1.0.0", "0.5.89")).toBe(1);
    expect(compareVersions("v1.2.10", "1.2.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.9.9", "1.0.0")).toBe(-1);
  });
  it("treats unparseable input as equal instead of throwing", () => {
    expect(compareVersions("latest", "1.0.0")).toBe(0);
  });
});
