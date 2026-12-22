import { describe, expect, it } from "vitest";
import { arrivedOverPlainHttp, requireHttps } from "../../worker/http";

const request = (method: string, visitor?: string) =>
  new Request("http://admin.example.test/api/auth/login?x=1", {
    method,
    headers: visitor ? { "cf-visitor": visitor } : {},
  });

describe("HTTPS only", () => {
  it("detects plain HTTP from Cloudflare's CF-Visitor header", () => {
    expect(arrivedOverPlainHttp(request("GET", '{"scheme":"http"}'))).toBe(true);
    expect(arrivedOverPlainHttp(request("GET", '{"scheme":"https"}'))).toBe(false);
  });

  it("leaves local development alone (no CF-Visitor header)", () => {
    expect(arrivedOverPlainHttp(request("GET"))).toBe(false);
    expect(arrivedOverPlainHttp(request("GET", "not json"))).toBe(false);
  });

  it("redirects reads to HTTPS and keeps path and query", () => {
    const req = request("GET", '{"scheme":"http"}');
    const res = requireHttps(req, new URL(req.url));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://admin.example.test/api/auth/login?x=1");
  });

  it("refuses writes instead of redirecting them", async () => {
    const req = request("POST", '{"scheme":"http"}');
    const res = requireHttps(req, new URL(req.url));
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("https_required");
    expect(body.error.message).toContain("https://admin.example.test");
  });
});
