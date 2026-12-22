/**
 * Keys, sealing, signing and password hashing for the Deployer.
 *
 * Everything hangs on one secret, DEPLOYER_MASTER_KEY (32 random bytes,
 * base64). Separate keys are derived from it with HKDF for each purpose, so a
 * value sealed for one tenant or purpose cannot be opened as another.
 *
 *   seal/open      AES-256-GCM, key bound to (scope, id), id also as AAD
 *   mac/checkMac   HMAC-SHA-256 for cookie values
 *   password       scrypt (N=2^15, r=8, p=3) over an HMAC-peppered password
 */
import { scrypt as scryptCallback } from "node:crypto";

const enc = new TextEncoder();
const dec = new TextDecoder();

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

export function toB64Url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64Url(text) {
  const s = atob(String(text).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomId(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toB64Url(buf);
}

export async function sha256Hex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const cache = new Map();

/** @returns {Promise<{ base: CryptoKey, sign: CryptoKey, pepper: CryptoKey, ip: CryptoKey }>} */
export function loadKeys(master) {
  const value = String(master || "").trim();
  if (!cache.has(value)) {
    cache.set(
      value,
      (async () => {
        let raw = null;
        try {
          raw = fromB64Url(value);
        } catch {
          raw = null;
        }
        if (!raw || raw.length < 32) throw new ConfigError("DEPLOYER_MASTER_KEY is missing or shorter than 32 bytes");
        const base = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
        const hmac = (info) =>
          crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode(info) }, base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
        return { base, sign: await hmac("jbd/sign/v1"), pepper: await hmac("jbd/pepper/v1"), ip: await hmac("jbd/ip/v1") };
      })(),
    );
  }
  return cache.get(value);
}

function sealKey(keys, scope, id) {
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode(String(id)), info: enc.encode(`jbd/seal/v1/${scope}`) }, keys.base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Encrypts a JSON value for one (scope, id). The result is safe to store. */
export async function seal(keys, scope, id, value) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await sealKey(keys, scope, id);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`${scope}:${id}`) }, key, enc.encode(JSON.stringify(value))));
  return { v: 1, iv: toB64Url(iv), ct: toB64Url(ct) };
}

export async function open(keys, scope, id, box) {
  if (!box || box.v !== 1) throw new Error("sealed value is missing or has an unknown format");
  const key = await sealKey(keys, scope, id);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64Url(box.iv), additionalData: enc.encode(`${scope}:${id}`) }, key, fromB64Url(box.ct));
  return JSON.parse(dec.decode(plain));
}

export async function mac(keys, purpose, value) {
  return toB64Url(new Uint8Array(await crypto.subtle.sign("HMAC", keys.sign, enc.encode(`${purpose}\n${value}`))));
}

export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** value + "." + mac, for cookies. */
export async function signValue(keys, purpose, value) {
  return `${value}.${await mac(keys, purpose, value)}`;
}

/** Returns the value when the signature is right, otherwise null. */
export async function readSigned(keys, purpose, signed) {
  const text = String(signed || "");
  const cut = text.lastIndexOf(".");
  if (cut <= 0) return null;
  const value = text.slice(0, cut);
  return safeEqual(await mac(keys, purpose, value), text.slice(cut + 1)) ? value : null;
}

/** A short, stable tag for an address: lets entries be correlated without storing the address. */
export async function ipTag(keys, ip) {
  if (!ip) return "unknown";
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", keys.ip, enc.encode(ip)));
  return toB64Url(digest).slice(0, 10);
}

const SCRYPT = { N: 32768, r: 8, p: 3, len: 32 };

function scrypt(password, salt, { N, r, p, len }) {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, len, { N, r, p, maxmem: 256 * N * r }, (error, key) => (error ? reject(error) : resolve(new Uint8Array(key))));
  });
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

/** The pepper keeps a stolen hash useless without the master key. */
async function peppered(keys, password) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", keys.pepper, enc.encode(String(password).normalize("NFKC"))));
}

export async function hashPassword(keys, password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await scrypt(await peppered(keys, password), salt, SCRYPT);
  return `s1$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${toB64Url(salt)}$${toB64Url(key)}`;
}

export async function verifyPassword(keys, password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "s1") return false;
  const [, N, r, p, salt, hash] = parts;
  const params = { N: Number(N), r: Number(r), p: Number(p), len: fromB64Url(hash).length };
  if (!(params.N >= 1024 && params.N <= 1 << 20) || !(params.r > 0 && params.r <= 16) || !(params.p > 0 && params.p <= 8)) return false;
  const key = await scrypt(await peppered(keys, password), fromB64Url(salt), params);
  return safeEqual(toB64Url(key), hash);
}
