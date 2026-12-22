import { describe, it, expect } from "vitest";
import { rewriteGatewayPath } from "../../worker/rewrites";
import { Router } from "../../worker/router";

describe("gateway path rewrites", () => {
  it.each([
    ["/v1/chat/completions", "/api/v1/chat/completions"],
    ["/v1", "/api/v1"],
    ["/v1/v1/models", "/api/v1/models"],
    ["/v1beta/models/gemini-pro:generateContent", "/api/v1beta/models/gemini-pro:generateContent"],
    ["/responses", "/api/v1/responses"],
    ["/codex/anything", "/api/v1/responses"],
    ["/api/keys", "/api/keys"],
    ["/dashboard", "/dashboard"],
  ])("%s → %s", (from, to) => {
    expect(rewriteGatewayPath(from)).toBe(to);
  });
});

describe("router", () => {
  const load = async () => ({});
  const router = new Router([
    { pattern: "/api/keys", load },
    { pattern: "/api/keys/[id]", load },
    { pattern: "/api/v1beta/models/[...path]", load },
  ]);

  it("matches static routes", () => {
    expect(router.match("/api/keys")?.entry.pattern).toBe("/api/keys");
  });
  it("extracts a dynamic segment", () => {
    expect(router.match("/api/keys/abc")?.params).toEqual({ id: "abc" });
  });
  it("extracts a catch-all segment", () => {
    expect(router.match("/api/v1beta/models/a/b")?.params).toEqual({ path: ["a", "b"] });
  });
  it("returns nothing for unknown paths", () => {
    expect(router.match("/api/nope")).toBeFalsy();
  });
});
