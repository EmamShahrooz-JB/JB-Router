import { describe, expect, it } from "vitest";
import { loadKeys, open, readSigned, seal, signValue, ConfigError } from "../../../deployer/worker/crypto.js";
import { checkWrite, cookie, getCookie, missingPage, readCookies } from "../../../deployer/worker/http.js";
import { LobbyCore } from "../../../deployer/worker/lobby.js";
import { generatePassword } from "../../../deployer/worker/pipeline.js";
import { OAUTH_SCOPES, PERMISSIONS, tokenTemplateUrl } from "../../../deployer/worker/permissions.js";
import { createFakeKv } from "../../helpers/fakeKvStorage.js";

const MASTER = Buffer.alloc(32, 9).toString("base64");

describe("Deployer crypto", () => {
  it("refuses a missing or short master key", async () => {
    await expect(loadKeys("")).rejects.toBeInstanceOf(ConfigError);
    await expect(loadKeys(Buffer.alloc(16).toString("base64"))).rejects.toBeInstanceOf(ConfigError);
  });

  it("a sealed value opens only for the same scope and id", async () => {
    const keys = await loadKeys(MASTER);
    const box = await seal(keys, "cred", "account-1", { token: "t" });
    expect(await open(keys, "cred", "account-1", box)).toEqual({ token: "t" });
    await expect(open(keys, "cred", "account-2", box)).rejects.toThrow();
    await expect(open(keys, "pending", "account-1", box)).rejects.toThrow();
    await expect(open(await loadKeys(Buffer.alloc(32, 1).toString("base64")), "cred", "account-1", box)).rejects.toThrow();
  });

  it("a signed cookie value cannot be altered or reused for another purpose", async () => {
    const keys = await loadKeys(MASTER);
    const signed = await signValue(keys, "session", "abc.def");
    expect(await readSigned(keys, "session", signed)).toBe("abc.def");
    expect(await readSigned(keys, "pending", signed)).toBeNull();
    expect(await readSigned(keys, "session", signed.replace("abc", "abd"))).toBeNull();
    expect(await readSigned(keys, "session", "")).toBeNull();
  });

  it("generated passwords have the full length and no fixed padding", () => {
    for (let i = 0; i < 200; i++) expect(generatePassword()).toMatch(/^([A-HJ-NP-Za-km-z2-9]{5}-){3}[A-HJ-NP-Za-km-z2-9]{5}$/);
  });
});

describe("Deployer request checks", () => {
  const request = (headers) => new Request("https://d.example/api/x", { method: "POST", headers });

  it("accepts writes only from its own pages", () => {
    const good = { origin: "https://d.example", "x-jbd": "1", "content-type": "application/json" };
    expect(checkWrite(request(good), "https://d.example")).toBeNull();
    expect(checkWrite(request({ ...good, origin: "https://evil.example" }), "https://d.example")).toBe("bad_origin");
    expect(checkWrite(request({ "x-jbd": "1", "content-type": "application/json" }), "https://d.example")).toBe("bad_origin");
    expect(checkWrite(request({ origin: "https://d.example", "content-type": "application/json" }), "https://d.example")).toBe("missing_header");
    expect(checkWrite(request({ origin: "https://d.example", "x-jbd": "1", "content-type": "text/plain" }), "https://d.example")).toBe("bad_content_type");
  });

  it("cookies are host-only, HttpOnly and Secure", () => {
    const value = cookie("jbd_s", "v", { maxAge: 60 });
    expect(value).toBe("__Host-jbd_s=v; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=60");
    expect(getCookie(readCookies(new Request("https://d.example", { headers: { cookie: "a=1; __Host-jbd_s=v.w; b=2" } })), "jbd_s")).toBe("v.w");
  });
});

describe("Deployer pages", () => {
  it("a missing file is 404 and never the page; other paths go to the page", () => {
    for (const path of ["/assets/index-old.css", "/assets/x", "/app.js", "/robots.txt"]) {
      const res = missingPage(new URL(`https://deployer.example${path}`));
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    const res = missingPage(new URL("https://deployer.example/some/page?x=1"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
  });
});

describe("Deployer permissions", () => {
  it("asks for Workers and account read only; zone and DNS are read-only and optional", () => {
    expect(PERMISSIONS.map((p) => `${p.tokenKey}:${p.tokenType}:${p.group}`)).toEqual(["workers_scripts:edit:base", "account_settings:read:base", "zone:read:domain", "dns:read:domain"]);
    expect(OAUTH_SCOPES.required).toEqual(["workers-scripts.write", "account-settings.read", "offline_access"]);
    expect(OAUTH_SCOPES.optional).toEqual(["zone.read", "dns.read"]);
    expect(decodeURIComponent(tokenTemplateUrl(false))).not.toContain("dns");
  });
});

describe("Deployer lobby", () => {
  const make = () => {
    const clock = { now: 1_800_000_000_000 };
    const storage = createFakeKv();
    return { clock, storage, lobby: new LobbyCore({ storage, deps: { now: () => clock.now, fetch: async () => new Response("no", { status: 500 }) } }) };
  };

  it("a pending connection lasts 20 minutes and only lists its own accounts", async () => {
    const { lobby, clock } = make();
    await lobby.putPending("p1", { kind: "token", sealed: {}, accounts: [{ id: "a1", name: "A" }] });
    expect(await lobby.choosePending("p1", "a2")).toBeNull();
    expect((await lobby.choosePending("p1", "a1")).chosen).toBe("a1");
    clock.now += 20 * 60_000 + 1;
    expect(await lobby.getPending("p1")).toBeNull();
  });

  it("an OAuth state can be taken once", async () => {
    const { lobby, clock } = make();
    await lobby.putOauthState("s1", { verifier: "v" });
    expect((await lobby.takeOauthState("s1")).verifier).toBe("v");
    expect(await lobby.takeOauthState("s1")).toBeNull();
    await lobby.putOauthState("s2", { verifier: "v" });
    clock.now += 10 * 60_000 + 1;
    expect(await lobby.takeOauthState("s2")).toBeNull();
  });

  it("counts attempts per address and sweeps what has expired", async () => {
    const { lobby, clock, storage } = make();
    for (let i = 0; i < 3; i++) expect((await lobby.hit("login", "ip", 3, 60_000)).ok).toBe(true);
    expect((await lobby.hit("login", "ip", 3, 60_000)).ok).toBe(false);
    expect((await lobby.hit("login", "other", 3, 60_000)).ok).toBe(true);
    clock.now += 61_000;
    expect((await lobby.hit("login", "ip", 3, 60_000)).ok).toBe(true);
    clock.now += 16 * 60_000;
    await lobby.alarm();
    expect([...storage.map.keys()].filter((k) => k.startsWith("rl:"))).toEqual([]);
  });

  it("keeps the last verified release when GitHub fails, and says so", async () => {
    const { lobby, storage, clock } = make();
    await storage.put("release", { latest: { version: "1.2.1" }, checkedAt: clock.now - 3600_000, error: null });
    const result = await lobby.release();
    expect(result.latest.version).toBe("1.2.1");
    expect(result.error).toBeTruthy();
  });
});
