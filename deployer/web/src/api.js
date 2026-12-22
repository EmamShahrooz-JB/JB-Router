/**
 * The only way the pages talk to the Deployer. Same origin, cookies are
 * HttpOnly; nothing here reads or stores a credential.
 */
export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export async function api(path, body) {
  let response;
  try {
    response = await fetch(path, body === undefined ? { headers: { accept: "application/json" }, credentials: "same-origin" } : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", accept: "application/json", "x-jbd": "1" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "network", "The Deployer could not be reached");
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const { code = `http_${response.status}`, message = `HTTP ${response.status}`, ...extra } = data?.error || {};
    throw new ApiError(response.status, code, message, extra);
  }
  return data;
}

/** Follows a run live (server-sent events), with polling as the fallback. */
export function followRun(runId, onRun) {
  let closed = false;
  let source = null;
  let timer = null;
  const done = (run) => run.status === "succeeded" || run.status === "failed";
  const poll = async () => {
    if (closed) return;
    try {
      const run = await api(`/api/runs/${runId}`);
      onRun(run);
      if (done(run)) return;
    } catch {
      /* keep trying: the run goes on without us */
    }
    timer = setTimeout(poll, 2000);
  };
  const open = () => {
    source = new EventSource(`/api/runs/${runId}/events`);
    source.onmessage = (event) => {
      const run = JSON.parse(event.data);
      onRun(run);
      if (done(run)) source.close();
    };
    source.onerror = () => {
      source.close();
      if (!closed) timer = setTimeout(poll, 1200);
    };
  };
  if (typeof EventSource === "function") open();
  else poll();
  return () => {
    closed = true;
    source?.close();
    clearTimeout(timer);
  };
}
