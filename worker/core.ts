/**
 * RouterCore — the stateful heart of JB-Router (SQLite-backed Durable Object).
 *
 * One instance owns:
 *   • the SQLite database (providers, keys, combos, usage, settings…);
 *   • the routing/translation engine and its in-memory coordination state
 *     (account cool-downs, round-robin cursors, token-refresh de-duplication);
 *   • background jobs, driven by Durable Object alarms.
 *
 * It behaves like the single server process of the original desktop project,
 * which is exactly the consistency model its data layer was designed for.
 */
import { DurableObject } from "cloudflare:workers";
import { installRuntime } from "../src/lib/platform/runtime.js";
import { handleAppRequest, bootApplication } from "./app";
import { runScheduledJobs, JOB_TICK_MS } from "../src/lib/platform/jobs.js";
import { runUpdaterTick } from "../src/lib/updater/engine.js";
import type { Env } from "./env";
import { jsonError } from "./http";

export class RouterCore extends DurableObject<Env> {
  private readonly ready: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    installRuntime({
      storage: ctx.storage,
      env,
      // Durable Objects stay alive while work is pending; waitUntil is kept for clarity.
      waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise),
      // Point-in-time recovery of the SQLite database (owner action, see
      // src/lib/updater). The object restarts and comes back with the old data.
      restoreToBookmark: async (bookmark: string) => {
        const undoBookmark = await ctx.storage.onNextSessionRestoreBookmark(bookmark);
        // Let the response that reports the restore leave before the restart.
        setTimeout(() => ctx.abort("restoring database to an earlier point in time"), 250);
        return { undoBookmark };
      },
    });
    // No request is delivered until boot (schema migration, secrets bootstrap) finished.
    this.ready = ctx.blockConcurrencyWhile(async () => {
      await bootApplication();
      await this.ensureAlarm();
    });
  }

  private async ensureAlarm(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null) await this.ctx.storage.setAlarm(Date.now() + JOB_TICK_MS);
  }

  override async fetch(request: Request): Promise<Response> {
    try {
      await this.ready;
      const url = new URL(request.url);
      if (url.pathname === "/api/__internal/cron") {
        // Only reachable through the edge Worker's scheduled() handler: the edge
        // strips every client-supplied x-jb-* header, so this marker is trusted.
        if (request.headers.get("x-jb-internal-cron") !== "1") return jsonError(404, "Not found");
        await this.ensureAlarm();
        return Response.json({ ok: true });
      }
      return await handleAppRequest(request);
    } catch (error) {
      console.error("[core] unhandled error:", error instanceof Error ? (error.stack ?? error.message) : "unknown");
      return jsonError(500, "Internal server error", "internal_error");
    }
  }

  override async alarm(): Promise<void> {
    // An update or rollback in progress is advanced first and may ask to be
    // called again sooner than the regular job tick.
    let next: number | null = null;
    try {
      await this.ready;
      next = await runUpdaterTick();
    } catch (error) {
      console.error("[core] updater tick failed:", error instanceof Error ? error.message : "unknown");
      next = 15_000;
    }
    try {
      await this.ready;
      await runScheduledJobs();
    } catch (error) {
      console.error("[core] scheduled jobs failed:", error instanceof Error ? error.message : "unknown");
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + Math.min(JOB_TICK_MS, next ?? JOB_TICK_MS));
    }
  }
}
