/** Small byte helpers shared by the updater (Workers and Node 22 compatible). */

export function hex(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (let i = 0; i < view.length; i++) out += view[i].toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}

export function base64ToBytes(value) {
  const clean = String(value || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Base64 of arbitrary bytes without building one huge argument list. */
export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const CHUNK = 0x6000; // multiple of 3, so chunks can be encoded independently
  let out = "";
  for (let i = 0; i < view.length; i += CHUNK) {
    out += btoa(String.fromCharCode.apply(null, view.subarray(i, i + CHUNK)));
  }
  return out;
}

export function concatBytes(chunks, total) {
  const out = new Uint8Array(total ?? chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Reads a response body, refusing anything larger than `limit` bytes. */
export async function readBodyLimited(response, limit) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared && declared > limit) {
    await response.body?.cancel();
    throw new Error(`Response is larger than the ${limit} byte limit`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error(`Response is larger than the ${limit} byte limit`);
    }
    chunks.push(value);
  }
  return concatBytes(chunks, total);
}

/** gunzip with a hard cap on the decompressed size (zip-bomb guard). */
export async function gunzipLimited(bytes, limit) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new Error(`Decompressed bundle is larger than the ${limit} byte limit`);
    }
    chunks.push(value);
  }
  return concatBytes(chunks, total);
}

/** Constant-time comparison of two short ASCII strings (tokens, digests). */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return hex(buf);
}
