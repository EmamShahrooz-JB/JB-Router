import { findDeepSeekPowNonce, MAX_DEEPSEEK_POW_DIFFICULTY } from "./deepseek-pow-hash.js";

const DEEPSEEK_POW_ALGORITHM = "DeepSeekHashV1";
const SHA3_256_HEX_PATTERN = /^[a-f0-9]{64}$/i;
const MAX_DIFFICULTY = MAX_DEEPSEEK_POW_DIFFICULTY;
const MAX_SALT_LENGTH = 1024;
const MAX_CONCURRENT_WORKERS = 2;
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 30000;

let activeWorkerCount = 0;

function createAbortError() {
  const error = new Error("DeepSeek PoW computation aborted");
  error.name = "AbortError";
  return error;
}

function validateChallenge(algorithm, challenge, salt, difficulty, expireAt) {
  if (algorithm !== DEEPSEEK_POW_ALGORITHM) {
    throw new Error(`Unsupported DeepSeek PoW algorithm: ${algorithm}`);
  }
  if (!SHA3_256_HEX_PATTERN.test(challenge)) {
    throw new Error("DeepSeek PoW challenge must be a 64-character SHA3-256 hex digest");
  }
  if (typeof salt !== "string" || salt.length === 0 || salt.length > MAX_SALT_LENGTH) {
    throw new Error(`DeepSeek PoW salt must contain 1-${MAX_SALT_LENGTH} characters`);
  }
  if (!Number.isSafeInteger(difficulty) || difficulty < 1 || difficulty > MAX_DIFFICULTY) {
    throw new Error(`DeepSeek PoW difficulty must be an integer from 1 to ${MAX_DIFFICULTY}`);
  }
  if (!Number.isSafeInteger(expireAt) || expireAt < 0) {
    throw new Error("DeepSeek PoW expiry must be a non-negative safe integer");
  }

  return {
    challenge: challenge.toLowerCase(),
    prefix: `${salt}_${expireAt}_`,
    difficulty,
  };
}

function resolveTimeoutMs(timeoutMs) {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`DeepSeek PoW timeout must be an integer from 1 to ${MAX_TIMEOUT_MS}ms`);
  }
  return timeoutMs;
}

function solveSynchronously(validated) {
  return findDeepSeekPowNonce(validated.prefix, validated.challenge, validated.difficulty);
}

// Cloudflare Workers has no worker threads. The solver runs inline; the
// validated difficulty ceiling (MAX_DEEPSEEK_POW_DIFFICULTY) bounds the CPU
// cost to a few hundred milliseconds, well inside a Durable Object's budget.
async function solveInWorker(validated, options = {}) {
  const { signal } = options;
  if (signal?.aborted) throw createAbortError();
  resolveTimeoutMs(options.timeoutMs);
  if (activeWorkerCount >= MAX_CONCURRENT_WORKERS) {
    throw new Error(`DeepSeek PoW worker capacity reached (${MAX_CONCURRENT_WORKERS})`);
  }
  activeWorkerCount += 1;
  try {
    // Yield once so an already-queued abort can win before the hashing starts.
    await Promise.resolve();
    if (signal?.aborted) throw createAbortError();
    return solveSynchronously(validated);
  } finally {
    activeWorkerCount = Math.max(0, activeWorkerCount - 1);
  }
}

export async function solveDeepSeekPowAsync(
  algorithm,
  challenge,
  salt,
  difficulty,
  expireAt,
  options = {}
) {
  const validated = validateChallenge(algorithm, challenge, salt, difficulty, expireAt);
  return solveInWorker(validated, options);
}

export function solveDeepSeekPow(algorithm, challenge, salt, difficulty, expireAt) {
  // Compatibility-only synchronous API. The validated difficulty ceiling bounds
  // CPU use; request handling must use solveDeepSeekPowAsync() so hashing stays
  // off the event loop and remains abortable.
  const validated = validateChallenge(algorithm, challenge, salt, difficulty, expireAt);
  return solveSynchronously(validated);
}
