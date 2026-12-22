import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { APP_INFO } = vi.hoisted(() => ({
  APP_INFO: { name: "JB-Router", version: "1.1.0", commit: "abc1234", buildTime: "2026-12-01T00:00:00.000Z", repository: "https://github.com/example/JB-Router", releaseKeys: [{ id: "k", publicKey: "AAAA" }], workerName: "jb-router" },
}));
vi.mock("@/shared/constants/appInfo.gen.js", () => ({ APP_INFO, default: APP_INFO }));

import { installRuntime } from "@/lib/platform/runtime.js";
import { __resetAdapterForTests } from "@/lib/db/driver.js";
import { listAudit } from "@/lib/updater/audit.js";
import { listRuns } from "@/lib/updater/store.js";
import { POST as install } from "@/app/api/updates/install/route.js";
import { POST as rollback } from "@/app/api/updates/rollback/route.js";
import { POST as restore } from "@/app/api/updates/restore-data/route.js";
import { rollbackTarget } from "../../worker/watchdog.ts";
import { createFakeStorage } from "../helpers/fakeDurableStorage.js";

const post = (path, body, ip = "198.51.100.9") =>
  new Request(`https://router.test${path}`, { method: "POST", headers: { "content-type": "application/json", "x-jb-client-ip": ip }, body: JSON.stringify(body) });

describe("owner confirmation", () => {
  let outbound;
  beforeEach(() => {
    __resetAdapterForTests();
    installRuntime({ storage: createFakeStorage(), env: { INITIAL_PASSWORD: "correct horse battery", CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_DEPLOY_TOKEN: "t" }, waitUntil: () => {} });
    outbound = vi.fn(async () => new Response("nope", { status: 500 }));
    vi.stubGlobal("fetch", outbound);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refuses to install without the password and records the attempt", async () => {
    for (const body of [{ version: "1.2.0" }, { version: "1.2.0", password: "" }, { version: "1.2.0", password: "hunter2-guess" }]) {
      const response = await install(post("/api/updates/install", body, "198.51.100.1"));
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe("invalid_password");
    }
    expect(await listRuns(10)).toHaveLength(0);
    expect(outbound).not.toHaveBeenCalled();
    const entries = await listAudit();
    expect(entries.filter((e) => e.action === "update.denied")).toHaveLength(3);
    expect(entries[0]).toMatchObject({ target: "v1.2.0", outcome: "denied", ip: "198.51.100.1" });
    expect(JSON.stringify(entries)).not.toContain("hunter2-guess");
  });

  it("refuses rollback and data restore without the password", async () => {
    const versionId = "11111111-2222-4333-8444-555555555555";
    expect((await rollback(post("/api/updates/rollback", { versionId, password: "wrong", acknowledge: true }, "198.51.100.2"))).status).toBe(403);
    expect((await restore(post("/api/updates/restore-data", { runId: "abcdef0123456789", confirm: "RESTORE", password: "wrong" }, "198.51.100.2"))).status).toBe(403);
    expect((await restore(post("/api/updates/restore-data", { runId: "abcdef0123456789", password: "correct horse battery" }, "198.51.100.2"))).status).toBe(400);
    expect(await listRuns(10)).toHaveLength(0);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("locks out after repeated wrong passwords, even when the right one follows", async () => {
    let status = 403;
    for (let i = 0; i < 12 && status === 403; i++) status = (await install(post("/api/updates/install", { version: "1.2.0", password: `guess-${i}` }, "198.51.100.3"))).status;
    expect(status).toBe(429);
    const locked = await install(post("/api/updates/install", { version: "1.2.0", password: "correct horse battery" }, "198.51.100.3"));
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBeTruthy();
    expect(await listRuns(10)).toHaveLength(0);
  });

  it("rejects malformed input before anything else", async () => {
    expect((await install(post("/api/updates/install", { version: "../../etc", password: "correct horse battery" }))).status).toBe(400);
    expect((await rollback(post("/api/updates/rollback", { versionId: "latest", password: "correct horse battery" }))).status).toBe(400);
  });
});

describe("edge watchdog decision", () => {
  const NEW = "aaaaaaaa-0000-4000-8000-000000000001";
  const OLD = "bbbbbbbb-0000-4000-8000-000000000002";
  const now = Date.parse("2026-12-22T12:00:00Z");
  const deployment = (message, ageMs, versions = [{ version_id: NEW, percentage: 100 }]) => ({ created_on: new Date(now - ageMs).toISOString(), annotations: { "workers/message": message }, versions });

  it("undoes a fresh deployment made by the updater", () => {
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${OLD}`, 3 * 60_000), now, NEW)).toEqual({ to: OLD, from: NEW, runId: "abcdef012345" });
    expect(rollbackTarget(deployment(`jb-updater:rollback:abcdef012345:${OLD}`, 3 * 60_000), now, null)).toMatchObject({ to: OLD });
  });

  it("never touches deployments it does not own", () => {
    expect(rollbackTarget(undefined, now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment("Deployed by hand", 3 * 60_000), now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment("", 3 * 60_000), now, NEW)).toHaveProperty("skip");
    // Its own rollbacks are not undone again, so it cannot flip back and forth.
    expect(rollbackTarget(deployment(`jb-updater:watchdog:abcdef012345:${OLD}`, 3 * 60_000), now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment(`jb-updater:auto-rollback:abcdef012345:${OLD}`, 3 * 60_000), now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:none`, 3 * 60_000), now, NEW)).toHaveProperty("skip");
  });

  it("waits before judging and gives up after its window", () => {
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${OLD}`, 20_000), now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${OLD}`, 45 * 60_000), now, NEW)).toHaveProperty("skip");
  });

  it("stays out of gradual rollouts and of versions that are not live", () => {
    const split = [{ version_id: NEW, percentage: 50 }, { version_id: OLD, percentage: 50 }];
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${OLD}`, 3 * 60_000, split), now, NEW)).toHaveProperty("skip");
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${OLD}`, 3 * 60_000), now, OLD)).toHaveProperty("skip");
    expect(rollbackTarget(deployment(`jb-updater:update:abcdef012345:${NEW}`, 3 * 60_000), now, NEW)).toHaveProperty("skip");
  });
});
