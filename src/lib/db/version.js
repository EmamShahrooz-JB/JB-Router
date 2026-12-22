import { APP_INFO } from "@/shared/constants/appInfo.gen.js";

/** Version of the running build — sourced from the central app-info module. */
export function getAppVersion() {
  return APP_INFO.version || "0.0.0";
}

export function timestampSlug(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}
