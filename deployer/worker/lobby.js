/**
 * The Lobby keeps the few things that belong to no single user yet:
 *
 *   pending:<id>   a connection that was just made, sealed, until the user
 *                  sets or enters a password (20 minutes)
 *   oauth:<state>  the PKCE verifier of a sign-in that is under way (10 minutes)
 *   rl:<bucket>:<key>  attempt counters per address
 *   release        the latest verified JB-Router release (refreshed every 10 minutes)
 *   tenant:<id>    the list of spaces, by Cloudflare account id only
 *
 * A pending credential is stored encrypted; the Lobby cannot read it.
 */
import { compareSemver } from "../../src/lib/updater/semver.js";
import { fetchManifest, releaseSummary } from "./release.js";

const PENDING_TTL = 20 * 60_000;
const OAUTH_TTL = 10 * 60_000;
const RELEASE_TTL = 10 * 60_000;

export class LobbyCore {
  /** @param {{ storage: any, deps?: { fetch?: typeof fetch, now?: () => number } }} options */
  constructor({ storage, deps = {} }) {
    this.storage = storage;
    this.fetch = deps.fetch || ((...args) => fetch(...args));
    this.now = deps.now || (() => Date.now());
  }

  async #sweepLater() {
    if ((await this.storage.getAlarm()) == null) await this.storage.setAlarm(this.now() + 15 * 60_000);
  }

  async putPending(id, record) {
    await this.storage.put(`pending:${id}`, { ...record, chosen: null, createdAt: this.now(), exp: this.now() + PENDING_TTL });
    await this.#sweepLater();
  }

  async getPending(id) {
    if (!id) return null;
    const record = await this.storage.get(`pending:${id}`);
    if (!record) return null;
    if (record.exp <= this.now()) {
      await this.storage.delete(`pending:${id}`);
      return null;
    }
    return record;
  }

  async choosePending(id, accountId) {
    const record = await this.getPending(id);
    if (!record || !record.accounts.some((a) => a.id === accountId)) return null;
    record.chosen = accountId;
    await this.storage.put(`pending:${id}`, record);
    return record;
  }

  async dropPending(id) {
    if (id) await this.storage.delete(`pending:${id}`);
  }

  async putOauthState(state, record) {
    await this.storage.put(`oauth:${state}`, { ...record, exp: this.now() + OAUTH_TTL });
    await this.#sweepLater();
  }

  /** One use only. */
  async takeOauthState(state) {
    const record = await this.storage.get(`oauth:${state}`);
    if (!record) return null;
    await this.storage.delete(`oauth:${state}`);
    return record.exp > this.now() ? record : null;
  }

  /** Counts an attempt. @returns {Promise<{ ok: boolean, retryAfter: number }>} */
  async hit(bucket, key, limit, windowMs) {
    const name = `rl:${bucket}:${key}`;
    const now = this.now();
    let entry = await this.storage.get(name);
    if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + windowMs };
    entry.count += 1;
    await this.storage.put(name, entry);
    await this.#sweepLater();
    return { ok: entry.count <= limit, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
  }

  /**
   * The latest stable release, verified. A release older than one already
   * seen is refused: GitHub (or anyone in between) cannot roll users back.
   */
  async release({ force = false } = {}) {
    const cached = (await this.storage.get("release")) || null;
    if (cached && !force && this.now() - cached.checkedAt < RELEASE_TTL) return cached;
    try {
      const { manifest, keyId } = await fetchManifest(this.fetch, null);
      if (cached?.latest && compareSemver(manifest.version, cached.latest.version) < 0) {
        const next = { ...cached, checkedAt: this.now(), error: `GitHub offered v${manifest.version}, older than v${cached.latest.version} seen before. It was ignored` };
        await this.storage.put("release", next);
        return next;
      }
      const next = { latest: releaseSummary(manifest, keyId), checkedAt: this.now(), error: null };
      await this.storage.put("release", next);
      return next;
    } catch (error) {
      const next = { latest: cached?.latest || null, checkedAt: this.now(), error: String(error?.message || error).slice(0, 300) };
      await this.storage.put("release", next);
      return next;
    }
  }

  async noteTenant(id) {
    await this.storage.put(`tenant:${id}`, { createdAt: this.now() });
  }

  async forgetTenant(id) {
    await this.storage.delete(`tenant:${id}`);
  }

  async alarm() {
    const now = this.now();
    let left = 0;
    for (const prefix of ["pending:", "oauth:", "rl:"]) {
      const entries = await this.storage.list({ prefix, limit: 1000 });
      for (const [key, value] of entries) {
        if ((value.exp ?? value.resetAt ?? 0) <= now) await this.storage.delete(key);
        else left += 1;
      }
    }
    if (left) await this.storage.setAlarm(now + 15 * 60_000);
  }
}
