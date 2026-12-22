/**
 * Progressive lockout for dashboard logins.
 *
 * State is persisted in the RouterCore SQLite database, so an attacker cannot
 * reset their bucket by waiting for the Durable Object to be evicted. The
 * client address comes from Cloudflare (`CF-Connecting-IP`, forwarded by the
 * edge Worker in a header clients cannot set).
 */
import { getAdapterSync } from "@/lib/db/driver.js";

const SCOPE = "loginLimiter";
const MAX_FAILS_BEFORE_LOCK = 5;
const LOCK_STEPS_MS = [30_000, 120_000, 600_000, 1_800_000]; // 30s, 2m, 10m, 30m
const FAIL_WINDOW_MS = 60 * 60 * 1000; // 1h since last fail → auto reset
const MAX_TRACKED_CLIENTS = 5000;

function now() {
  return Date.now();
}

function load(ip) {
  const row = getAdapterSync().get(`SELECT value FROM kv WHERE scope = ? AND key = ?`, [SCOPE, ip]);
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function save(ip, entry) {
  getAdapterSync().run(
    `INSERT INTO kv(scope, key, value) VALUES(?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`,
    [SCOPE, ip, JSON.stringify(entry)],
  );
}

function remove(ip) {
  getAdapterSync().run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, ip]);
}

function getEntry(ip) {
  const e = load(ip);
  if (!e) return null;
  if (e.lastFailAt && now() - e.lastFailAt > FAIL_WINDOW_MS && (!e.lockUntil || now() >= e.lockUntil)) {
    remove(ip);
    return null;
  }
  return e;
}

/** Keeps the table bounded under a distributed brute-force attempt. */
function pruneIfNeeded() {
  const db = getAdapterSync();
  const count = db.get(`SELECT COUNT(*) AS c FROM kv WHERE scope = ?`, [SCOPE])?.c ?? 0;
  if (count <= MAX_TRACKED_CLIENTS) return;
  const cutoff = now() - FAIL_WINDOW_MS;
  for (const row of db.all(`SELECT key, value FROM kv WHERE scope = ?`, [SCOPE])) {
    let lastFailAt = 0;
    try {
      lastFailAt = JSON.parse(row.value).lastFailAt || 0;
    } catch {
      /* drop corrupted */
    }
    if (lastFailAt < cutoff) db.run(`DELETE FROM kv WHERE scope = ? AND key = ?`, [SCOPE, row.key]);
  }
}

export function checkLock(ip) {
  const e = getEntry(ip);
  if (!e || !e.lockUntil) return { locked: false };
  const remaining = e.lockUntil - now();
  if (remaining <= 0) return { locked: false };
  return { locked: true, retryAfter: Math.ceil(remaining / 1000) };
}

export function recordFail(ip) {
  const e = getEntry(ip) || { fails: 0, lockUntil: 0, lockLevel: 0, lastFailAt: 0 };
  e.fails += 1;
  e.lastFailAt = now();
  if (e.fails >= MAX_FAILS_BEFORE_LOCK) {
    const step = LOCK_STEPS_MS[Math.min(e.lockLevel, LOCK_STEPS_MS.length - 1)];
    e.lockUntil = now() + step;
    e.lockLevel += 1;
    e.fails = 0;
  }
  save(ip, e);
  pruneIfNeeded();
  return { remainingBeforeLock: Math.max(0, MAX_FAILS_BEFORE_LOCK - e.fails) };
}

export function recordSuccess(ip) {
  remove(ip);
}

export function getClientIp(request) {
  // Stamped by the edge Worker from CF-Connecting-IP; client-supplied x-jb-*
  // headers are stripped before the request reaches RouterCore.
  return request.headers.get("x-jb-client-ip") || "unknown";
}
