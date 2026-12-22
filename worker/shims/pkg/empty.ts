/**
 * Stand-in for Node-only third-party packages (native addons, browser
 * automation, process helpers). Every export throws when used.
 */
import { unsupportedCallable } from "./unsupported";

const stub = unsupportedCallable("This Node.js-only dependency");
export default stub;
export const machineIdSync = (): never => {
  throw new Error("node-machine-id is not available on Cloudflare Workers");
};
export const SocksProxyAgent = stub;
export const HttpsProxyAgent = stub;
export const HttpProxyAgent = stub;
export const gotScraping = stub;
export const WebSocket = stub;
export const chromium = stub;
export const fromNodeProviderChain = stub;
export const fromIni = stub;
export const fromSSO = stub;
export const SAML = stub;
export const ValidateInResponseTo = { never: "never", ifPresent: "ifPresent", always: "always" };
