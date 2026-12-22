import { describe, it, expect } from "vitest";
import { compareVersions, releaseFromLocation } from "@/lib/platform/appInfo.js";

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

describe("latest release from the GitHub redirect", () => {
  const repo = "EmamShahrooz-JB/JB-Router";
  it("reads the tag from the Location header", () => {
    expect(releaseFromLocation(repo, `https://github.com/${repo}/releases/tag/v1.2.3`)).toEqual({
      version: "1.2.3",
      url: `https://github.com/${repo}/releases/tag/v1.2.3`,
      publishedAt: null,
    });
  });
  it("ignores a missing header, a repo without releases and non-version tags", () => {
    expect(releaseFromLocation(repo, null)).toBeNull();
    expect(releaseFromLocation(repo, `https://github.com/${repo}/releases`)).toBeNull();
    expect(releaseFromLocation(repo, `https://github.com/${repo}/releases/tag/nightly`)).toBeNull();
  });
});
