/**
 * Minimal Semantic Versioning comparison (major.minor.patch with an optional
 * pre-release). Build metadata is ignored, as the specification requires.
 */
const PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseVersion(input) {
  const match = PATTERN.exec(String(input ?? "").trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split(".") : [],
  };
}

export function isValidVersion(input) {
  return parseVersion(input) !== null;
}

function comparePre(a, b) {
  // A version without a pre-release is newer than the same version with one.
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const an = /^\d+$/.test(a[i]);
    const bn = /^\d+$/.test(b[i]);
    if (an && bn) {
      const diff = Number(a[i]) - Number(b[i]);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (an !== bn) {
      return an ? -1 : 1;
    } else if (a[i] !== b[i]) {
      return a[i] > b[i] ? 1 : -1;
    }
  }
  return 0;
}

/** @returns {-1|0|1|null} null when either side is not a valid version. */
export function compareSemver(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (const key of ["major", "minor", "patch"]) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  return comparePre(pa.pre, pb.pre);
}

export function isNewer(candidate, installed) {
  return compareSemver(candidate, installed) === 1;
}

export function normalizeVersion(input) {
  return String(input ?? "").trim().replace(/^v/, "");
}
