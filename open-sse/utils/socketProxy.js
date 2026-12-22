/**
 * Outbound HTTP(S) requests through an HTTP-CONNECT or SOCKS5 proxy on
 * Cloudflare Workers.
 *
 * Workers' fetch() has no proxy/dispatcher option, so this module opens a raw
 * TCP socket to the proxy (`cloudflare:sockets`), performs the proxy handshake,
 * upgrades to TLS for https targets (`startTls`) and then speaks HTTP/1.1 over
 * the tunnel. The result is a standard `Response` whose body is streamed, so
 * SSE completions work exactly like a direct fetch.
 *
 * Supported proxy schemes: http://, socks5://, socks5h://, socks://
 * Not supported: https:// proxies (TLS-in-TLS is impossible with startTls) and
 * targets that live on Cloudflare's own network when the proxy itself is on
 * Cloudflare (platform restriction on the Sockets API).
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const MAX_HEADER_BYTES = 64 * 1024;
const MAX_REDIRECTS = 5;
const CONNECT_TIMEOUT_MS = 15_000;
const HOP_BY_HOP = new Set([
  "connection", "proxy-connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "upgrade", "proxy-authorization", "proxy-authenticate", "host", "content-length", "accept-encoding",
]);
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

export class ProxyTunnelError extends Error {
  constructor(message, code = "PROXY_TUNNEL_FAILED") {
    super(message);
    this.name = "ProxyTunnelError";
    this.code = code;
  }
}

export function parseProxyUrl(proxyUrl) {
  let parsed;
  try {
    parsed = new URL(String(proxyUrl).includes("://") ? String(proxyUrl) : `http://${proxyUrl}`);
  } catch {
    throw new ProxyTunnelError("Invalid proxy URL", "PROXY_URL_INVALID");
  }
  const scheme = parsed.protocol.replace(":", "").toLowerCase();
  let kind;
  if (scheme === "http") kind = "http";
  else if (scheme === "socks5" || scheme === "socks5h" || scheme === "socks") kind = "socks5";
  else {
    throw new ProxyTunnelError(
      `Proxy scheme "${scheme}://" is not supported on Cloudflare Workers (use http:// or socks5://)`,
      "PROXY_SCHEME_UNSUPPORTED",
    );
  }
  const port = Number(parsed.port) || (kind === "http" ? 80 : 1080);
  return {
    kind,
    hostname: parsed.hostname.replace(/^\[|\]$/g, ""),
    port,
    username: decodeURIComponent(parsed.username || ""),
    password: decodeURIComponent(parsed.password || ""),
    label: `${scheme}://${parsed.hostname}:${port}`,
  };
}

export function isSupportedProxyUrl(proxyUrl) {
  try {
    parseProxyUrl(proxyUrl);
    return true;
  } catch {
    return false;
  }
}

/** Buffered reader over a socket's ReadableStream that can hand back leftovers. */
class ByteReader {
  constructor(readable) {
    this.reader = readable.getReader();
    this.buffer = new Uint8Array(0);
    this.done = false;
  }

  async fill() {
    if (this.done) return false;
    const { value, done } = await this.reader.read();
    if (done) {
      this.done = true;
      return false;
    }
    if (value?.byteLength) {
      const merged = new Uint8Array(this.buffer.byteLength + value.byteLength);
      merged.set(this.buffer, 0);
      merged.set(value, this.buffer.byteLength);
      this.buffer = merged;
    }
    return true;
  }

  async readExact(length) {
    while (this.buffer.byteLength < length) {
      if (!(await this.fill())) throw new ProxyTunnelError("Proxy closed the connection during handshake");
    }
    return this.take(length);
  }

  take(length) {
    const out = this.buffer.slice(0, length);
    this.buffer = this.buffer.slice(length);
    return out;
  }

  /** Read through the first CRLFCRLF; returns the header block as text. */
  async readHeaderBlock() {
    for (;;) {
      const index = indexOfDoubleCrlf(this.buffer);
      if (index !== -1) return decoder.decode(this.take(index + 4));
      if (this.buffer.byteLength > MAX_HEADER_BYTES) throw new ProxyTunnelError("Response headers too large");
      if (!(await this.fill())) throw new ProxyTunnelError("Connection closed before response headers were received");
    }
  }

  release() {
    try {
      this.reader.releaseLock();
    } catch {}
  }
}

function indexOfDoubleCrlf(bytes) {
  for (let i = 0; i + 3 < bytes.byteLength; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  }
  return -1;
}

async function writeAll(socket, bytes) {
  const writer = socket.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

async function httpConnectHandshake(socket, proxy, host, port) {
  const authority = `${host.includes(":") ? `[${host}]` : host}:${port}`;
  let request = `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Connection: Keep-Alive\r\n`;
  if (proxy.username || proxy.password) {
    request += `Proxy-Authorization: Basic ${btoa(`${proxy.username}:${proxy.password}`)}\r\n`;
  }
  await writeAll(socket, encoder.encode(`${request}\r\n`));
  const reader = new ByteReader(socket.readable);
  try {
    const head = await reader.readHeaderBlock();
    const status = Number(head.split(" ")[1]);
    if (status === 407) throw new ProxyTunnelError("Proxy authentication failed (407)", "PROXY_AUTH_FAILED");
    if (status < 200 || status >= 300) throw new ProxyTunnelError(`Proxy refused CONNECT (HTTP ${status || "?"})`);
  } finally {
    reader.release();
  }
}

const SOCKS_REPLY = {
  1: "general failure", 2: "connection not allowed", 3: "network unreachable", 4: "host unreachable",
  5: "connection refused", 6: "TTL expired", 7: "command not supported", 8: "address type not supported",
};

async function socks5Handshake(socket, proxy, host, port) {
  const reader = new ByteReader(socket.readable);
  try {
    const hasAuth = !!(proxy.username || proxy.password);
    await writeAll(socket, new Uint8Array(hasAuth ? [5, 2, 0, 2] : [5, 1, 0]));
    const [version, method] = await reader.readExact(2);
    if (version !== 5) throw new ProxyTunnelError("Not a SOCKS5 proxy");
    if (method === 2) {
      const user = encoder.encode(proxy.username);
      const pass = encoder.encode(proxy.password);
      if (user.byteLength > 255 || pass.byteLength > 255) throw new ProxyTunnelError("SOCKS5 credentials too long");
      await writeAll(socket, new Uint8Array([1, user.byteLength, ...user, pass.byteLength, ...pass]));
      const [, status] = await reader.readExact(2);
      if (status !== 0) throw new ProxyTunnelError("SOCKS5 authentication failed", "PROXY_AUTH_FAILED");
    } else if (method !== 0) {
      throw new ProxyTunnelError("SOCKS5 proxy offered no acceptable authentication method", "PROXY_AUTH_FAILED");
    }
    const hostBytes = encoder.encode(host);
    if (hostBytes.byteLength > 255) throw new ProxyTunnelError("Target hostname too long for SOCKS5");
    await writeAll(socket, new Uint8Array([5, 1, 0, 3, hostBytes.byteLength, ...hostBytes, (port >> 8) & 0xff, port & 0xff]));
    const [, reply, , addressType] = await reader.readExact(4);
    if (reply !== 0) throw new ProxyTunnelError(`SOCKS5 connect failed: ${SOCKS_REPLY[reply] || `code ${reply}`}`);
    if (addressType === 1) await reader.readExact(4 + 2);
    else if (addressType === 4) await reader.readExact(16 + 2);
    else if (addressType === 3) {
      const [length] = await reader.readExact(1);
      await reader.readExact(length + 2);
    } else throw new ProxyTunnelError("SOCKS5 proxy returned an unknown address type");
  } finally {
    reader.release();
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ProxyTunnelError(message, "PROXY_TIMEOUT")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Open a tunnel to host:port through the proxy; returns a (possibly TLS) socket. */
export async function openTunnel(proxyUrl, host, port, { tls = true, connectImpl } = {}) {
  const proxy = typeof proxyUrl === "string" ? parseProxyUrl(proxyUrl) : proxyUrl;
  const connect = connectImpl || (await import("cloudflare:sockets")).connect;
  let socket = connect(
    { hostname: proxy.hostname, port: proxy.port },
    { secureTransport: tls ? "starttls" : "off", allowHalfOpen: false },
  );
  try {
    await withTimeout(
      (async () => {
        await socket.opened;
        if (proxy.kind === "http") await httpConnectHandshake(socket, proxy, host, port);
        else await socks5Handshake(socket, proxy, host, port);
      })(),
      CONNECT_TIMEOUT_MS,
      `Timed out connecting through proxy ${proxy.label}`,
    );
    if (tls) socket = socket.startTls({ expectedServerHostname: host });
    return socket;
  } catch (error) {
    try {
      await socket.close();
    } catch {}
    if (error instanceof ProxyTunnelError) throw error;
    throw new ProxyTunnelError(`Proxy connection failed: ${error?.message || error}`);
  }
}

function parseResponseHead(head) {
  const lines = head.split("\r\n").filter(Boolean);
  const statusLine = lines.shift() || "";
  const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\s*(.*)$/.exec(statusLine);
  if (!match) throw new ProxyTunnelError("Malformed HTTP response from upstream");
  const headers = new Headers();
  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    try {
      headers.append(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    } catch {}
  }
  return { status: Number(match[1]), statusText: match[2] || "", headers };
}

/** Body stream for a response on `reader`, honouring chunked / content-length framing. */
function createBodyStream(reader, headers, onFinish) {
  const chunked = /\bchunked\b/i.test(headers.get("transfer-encoding") || "");
  const lengthHeader = headers.get("content-length");
  let remaining = !chunked && lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
  // chunked state: "size" → reading the size line, "data" → inside a chunk, "crlf" → after chunk data, "trailer"
  let state = "size";
  let chunkRemaining = 0;
  let finished = false;

  const finish = (controller) => {
    if (finished) return;
    finished = true;
    try {
      controller.close();
    } catch {}
    onFinish();
  };

  const pumpChunked = (controller) => {
    let produced = false;
    for (;;) {
      if (state === "data") {
        if (!reader.buffer.byteLength) return produced;
        const part = reader.take(Math.min(chunkRemaining, reader.buffer.byteLength));
        chunkRemaining -= part.byteLength;
        controller.enqueue(part);
        produced = true;
        if (chunkRemaining === 0) state = "crlf";
        continue;
      }
      if (state === "crlf") {
        if (reader.buffer.byteLength < 2) return produced;
        reader.take(2);
        state = "size";
        continue;
      }
      const lineEnd = indexOfCrlf(reader.buffer);
      if (lineEnd === -1) return produced;
      const line = decoder.decode(reader.take(lineEnd + 2)).trim();
      if (state === "trailer") {
        if (line === "") {
          finish(controller);
          return true;
        }
        continue;
      }
      const size = parseInt(line.split(";")[0], 16);
      if (!Number.isFinite(size) || size < 0) throw new ProxyTunnelError("Malformed chunked encoding from upstream");
      if (size === 0) {
        state = "trailer";
        continue;
      }
      chunkRemaining = size;
      state = "data";
    }
  };

  return new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          if (finished) return;
          if (chunked) {
            if (pumpChunked(controller)) return;
          } else if (remaining !== null) {
            if (remaining === 0) return finish(controller);
            if (reader.buffer.byteLength) {
              const part = reader.take(Math.min(remaining, reader.buffer.byteLength));
              remaining -= part.byteLength;
              controller.enqueue(part);
              if (remaining === 0) finish(controller);
              return;
            }
          } else if (reader.buffer.byteLength) {
            controller.enqueue(reader.take(reader.buffer.byteLength));
            return;
          }
          if (!(await reader.fill())) {
            // EOF: legitimate end only for close-delimited bodies.
            if (chunked || (remaining !== null && remaining > 0)) {
              finished = true;
              onFinish();
              controller.error(new ProxyTunnelError("Upstream closed the connection mid-response"));
              return;
            }
            return finish(controller);
          }
        }
      } catch (error) {
        finished = true;
        onFinish();
        controller.error(error);
      }
    },
    cancel() {
      finished = true;
      onFinish();
    },
  });
}

function indexOfCrlf(bytes) {
  for (let i = 0; i + 1 < bytes.byteLength; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10) return i;
  }
  return -1;
}

async function readBodyBytes(url, method, headers, body) {
  if (body === undefined || body === null || method === "GET" || method === "HEAD") return { bytes: null, headers };
  // Request normalises every BodyInit (string, FormData, Blob, stream…) and
  // fills in the matching content-type (e.g. the multipart boundary).
  const request = new Request(url, { method, headers, body, ...(typeof body?.getReader === "function" ? { duplex: "half" } : {}) });
  const bytes = new Uint8Array(await request.arrayBuffer());
  return { bytes, headers: request.headers };
}

async function sendOnce(targetUrl, method, headers, bodyBytes, proxy, { signal, connectImpl }) {
  const target = new URL(targetUrl);
  const tls = target.protocol === "https:";
  if (!tls && target.protocol !== "http:") throw new ProxyTunnelError(`Unsupported target scheme ${target.protocol}`);
  const host = target.hostname.replace(/^\[|\]$/g, "");
  const port = Number(target.port) || (tls ? 443 : 80);
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");

  const socket = await openTunnel(proxy, host, port, { tls, connectImpl });
  let closed = false;
  const closeSocket = () => {
    if (closed) return;
    closed = true;
    signal?.removeEventListener?.("abort", onAbort);
    socket.close().catch(() => {});
  };
  const onAbort = () => closeSocket();
  signal?.addEventListener?.("abort", onAbort, { once: true });

  try {
    const defaultPort = tls ? 443 : 80;
    let head = `${method} ${target.pathname || "/"}${target.search} HTTP/1.1\r\n`;
    head += `Host: ${target.hostname}${port === defaultPort ? "" : `:${port}`}\r\n`;
    for (const [name, value] of headers) {
      if (HOP_BY_HOP.has(name.toLowerCase())) continue;
      if (/[\r\n]/.test(value)) continue;
      head += `${name}: ${value}\r\n`;
    }
    head += "Accept-Encoding: gzip\r\nConnection: close\r\n";
    if (bodyBytes) head += `Content-Length: ${bodyBytes.byteLength}\r\n`;
    else if (method !== "GET" && method !== "HEAD") head += "Content-Length: 0\r\n";
    await writeAll(socket, encoder.encode(`${head}\r\n`));
    if (bodyBytes?.byteLength) await writeAll(socket, bodyBytes);

    const reader = new ByteReader(socket.readable);
    let parsed;
    do {
      parsed = parseResponseHead(await reader.readHeaderBlock());
    } while (parsed.status >= 100 && parsed.status < 200 && parsed.status !== 101);

    const responseHeaders = parsed.headers;
    if (method === "HEAD" || NULL_BODY_STATUS.has(parsed.status)) {
      closeSocket();
      return new Response(null, { status: parsed.status, statusText: parsed.statusText, headers: responseHeaders });
    }

    let stream = createBodyStream(reader, responseHeaders, closeSocket);
    const encoding = (responseHeaders.get("content-encoding") || "").trim().toLowerCase();
    if (encoding === "gzip" || encoding === "x-gzip" || encoding === "deflate") {
      stream = stream.pipeThrough(new DecompressionStream(encoding === "deflate" ? "deflate" : "gzip"));
      responseHeaders.delete("content-encoding");
      responseHeaders.delete("content-length");
    }
    responseHeaders.delete("transfer-encoding");
    return new Response(stream, { status: parsed.status, statusText: parsed.statusText, headers: responseHeaders });
  } catch (error) {
    closeSocket();
    if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
    throw error;
  }
}

/**
 * fetch()-compatible request routed through `proxyUrl`.
 * @param {string|URL} url
 * @param {RequestInit & { connectImpl?: Function }} init
 * @param {string} proxyUrl
 */
export async function fetchViaProxy(url, init = {}, proxyUrl) {
  const proxy = parseProxyUrl(proxyUrl);
  let method = String(init.method || "GET").toUpperCase();
  let currentUrl = typeof url === "string" ? url : url.toString();
  const prepared = await readBodyBytes(currentUrl, method, new Headers(init.headers || {}), init.body);
  let headers = new Headers(prepared.headers);
  let bodyBytes = prepared.bytes;
  const followRedirects = init.redirect !== "manual" && init.redirect !== "error";

  for (let hop = 0; ; hop++) {
    const response = await sendOnce(currentUrl, method, headers, bodyBytes, proxy, { signal: init.signal, connectImpl: init.connectImpl });
    const location = response.headers.get("location");
    const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && !!location;
    if (!isRedirect) return response;
    if (init.redirect === "error") {
      await response.body?.cancel().catch(() => {});
      throw new TypeError("Redirect encountered with redirect: 'error'");
    }
    if (!followRedirects) return response;
    await response.body?.cancel().catch(() => {});
    if (hop >= MAX_REDIRECTS) throw new ProxyTunnelError("Too many redirects");
    const nextUrl = new URL(location, currentUrl);
    if (nextUrl.origin !== new URL(currentUrl).origin) {
      headers = new Headers(headers);
      headers.delete("authorization");
      headers.delete("cookie");
    }
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      method = "GET";
      bodyBytes = null;
      headers.delete("content-type");
    }
    currentUrl = nextUrl.toString();
  }
}
