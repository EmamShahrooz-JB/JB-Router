/**
 * Custom domains: checks a host name the user wants before anything is
 * changed. The Deployer never deletes or rewrites a DNS record. When
 * something is in the way it says what, and the user decides.
 */
import { dnsRecords, getZone, listDomains } from "./cfapi.js";

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Lower-cases and validates a host name. Returns null when it is not one. */
export function normalizeHostname(input) {
  let text = String(input || "").trim().toLowerCase();
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!text || text.length > 253 || text.includes("*") || text.includes(":") || text.includes("@")) return null;
  let host;
  try {
    host = new URL(`http://${text}`).hostname; // converts international names to their ASCII form
  } catch {
    return null;
  }
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  return host;
}

export function hostnameInZone(hostname, zoneName) {
  return hostname === zoneName || hostname.endsWith(`.${zoneName}`);
}

export const WORKER_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * @returns {Promise<{ ok: boolean, hostname: string, zone: object|null, checks: { id: string, level: "ok"|"warn"|"error", data?: object }[] }>}
 */
export async function inspectDomain(conn, account, { zoneId, hostname, workerName }) {
  const checks = [];
  const add = (id, level, data) => checks.push({ id, level, ...(data ? { data } : {}) });

  let zone = null;
  try {
    zone = await getZone(conn, zoneId);
  } catch (error) {
    add("zone_found", "error", { message: error.message, kind: error.kind });
    return { ok: false, hostname, zone: null, checks };
  }
  if (zone.accountId && zone.accountId !== account) {
    add("zone_found", "error", { message: "This domain belongs to another Cloudflare account" });
    return { ok: false, hostname, zone, checks };
  }
  add("zone_found", "ok", { zone: zone.name });

  if (zone.status !== "active" || zone.paused) add("zone_active", "error", { status: zone.paused ? "paused" : zone.status });
  else add("zone_active", "ok");

  if (!hostnameInZone(hostname, zone.name)) {
    add("hostname_in_zone", "error", { zone: zone.name });
    return { ok: false, hostname, zone, checks };
  }
  add("hostname_in_zone", "ok", { root: hostname === zone.name });

  let attached = [];
  try {
    attached = await listDomains(conn, account, { hostname });
  } catch (error) {
    add("worker_domain", "error", { message: error.message, kind: error.kind });
  }
  const mine = attached.find((d) => d.hostname === hostname && d.service === workerName);
  const other = attached.find((d) => d.hostname === hostname && d.service !== workerName);
  if (other) add("worker_domain", "error", { service: other.service });
  else if (!checks.some((c) => c.id === "worker_domain")) add("worker_domain", "ok", { already: !!mine });

  if (!other && !mine) {
    try {
      const records = (await dnsRecords(conn, zone.id, hostname)).filter((r) => !r.worker && ["A", "AAAA", "CNAME"].includes(r.type));
      if (records.length) add("dns_free", "error", { records: records.map(({ type, content, proxied }) => ({ type, content, proxied })), zoneId: zone.id });
      else add("dns_free", "ok");
    } catch (error) {
      // Without DNS read access the Deployer cannot look; Cloudflare itself still refuses to overwrite a record.
      if (error.kind === "permission" || error.kind === "auth") add("dns_free", "warn", { reason: "no_dns_read" });
      else add("dns_free", "warn", { reason: "lookup_failed", message: error.message });
    }
  }
  return { ok: !checks.some((c) => c.level === "error"), hostname, zone, checks };
}
