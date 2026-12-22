// SAML single sign-on is not available on Cloudflare Workers: the XML-DSig
// verification stack (@node-saml / xml-crypto / xmldom) depends on Node-only
// APIs. OIDC SSO is fully supported and is the recommended alternative.
// The helpers remain so callers can ask "is SAML usable?" uniformly.
export const SAML_SUPPORTED = false;

export function isSamlConfigured() {
  return false;
}
