/**
 * Deployment identity.
 *
 * The desktop original derives an id from the hardware machine id. A Worker
 * has no hardware identity, so JB-Router uses a random DEPLOYMENT_ID that is
 * generated once and persisted in the RouterCore database.
 */
import { getSecret } from "@/lib/platform/secrets.js";

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getConsistentMachineId(salt = null) {
  const saltValue = salt || getSecret("MACHINE_ID_SALT");
  return (await sha256Hex(getSecret("DEPLOYMENT_ID") + saltValue)).substring(0, 16);
}

export async function getRawMachineId() {
  return getSecret("DEPLOYMENT_ID");
}

export function isBrowser() {
  return typeof window !== "undefined";
}
