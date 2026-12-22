import { describe, it, expect } from "vitest";
import { isUsableHeadroomUrl } from "@/lib/platform/tokenSavers.js";

describe("Headroom URL check", () => {
  it("accepts public http(s) addresses", () => {
    expect(isUsableHeadroomUrl("https://headroom.example.com")).toBe(true);
    expect(isUsableHeadroomUrl("http://10.0.0.5:8787")).toBe(true);
  });
  it("rejects empty, malformed, non-http and loopback addresses", () => {
    for (const bad of ["", null, "not a url", "ftp://x.example", "http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:1"]) {
      expect(isUsableHeadroomUrl(bad)).toBe(false);
    }
  });
});
