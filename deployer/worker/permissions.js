/**
 * What the Deployer asks Cloudflare for, and why. One list feeds the token
 * link, the OAuth scopes and the table shown to the user, so they cannot drift
 * apart. Nothing here is requested "just in case".
 *
 *   needed always          deploy the Worker; show which account is connected
 *   only for an own domain  list the user's domains; look for records in the way
 *
 * Attaching a custom domain itself needs no DNS write permission: Cloudflare
 * creates the record for a Worker domain on its own.
 */
export const PERMISSIONS = [
  { id: "workers", group: "base", tokenKey: "workers_scripts", tokenType: "edit", scope: "workers-scripts.write", label: "Account · Workers Scripts · Edit" },
  { id: "account", group: "base", tokenKey: "account_settings", tokenType: "read", scope: "account-settings.read", label: "Account · Account Settings · Read" },
  { id: "zones", group: "domain", tokenKey: "zone", tokenType: "read", scope: "zone.read", label: "Zone · Zone · Read" },
  { id: "dns", group: "domain", tokenKey: "dns", tokenType: "read", scope: "dns.read", label: "Zone · DNS · Read" },
];

/** Opens Cloudflare's "create token" page with exactly these permissions selected. */
export function tokenTemplateUrl(withDomain) {
  const keys = PERMISSIONS.filter((p) => p.group === "base" || withDomain).map((p) => ({ key: p.tokenKey, type: p.tokenType }));
  const name = withDomain ? "JB-Router Deployer (own domain)" : "JB-Router Deployer";
  return `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(JSON.stringify(keys))}&accountId=*&zoneId=all&name=${encodeURIComponent(name)}`;
}

/** offline_access keeps the connection alive (refresh token) so a later update needs no new consent. */
export const OAUTH_SCOPES = {
  required: [...PERMISSIONS.filter((p) => p.group === "base").map((p) => p.scope), "offline_access"],
  optional: PERMISSIONS.filter((p) => p.group === "domain").map((p) => p.scope),
};

export function publicPermissions() {
  return {
    rows: PERMISSIONS.map(({ id, group, label }) => ({ id, group, label })),
    tokenUrl: { base: tokenTemplateUrl(false), domain: tokenTemplateUrl(true) },
    manageTokensUrl: "https://dash.cloudflare.com/profile/api-tokens",
    manageOauthUrl: "https://dash.cloudflare.com/?to=/profile/access-management/authorization",
  };
}
