/**
 * Minimal model of the Cloudflare Workers API surface the updater calls.
 * Keeps versions and deployments in memory and records every request.
 */
const uuid = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;

export function createFakeCloudflare({ account = "a".repeat(32), script = "jb-router", token = "cf-test-token" } = {}) {
  const state = {
    calls: [],
    versions: [],
    deployments: [],
    knownAssets: new Set(),
    failNext: null,
    lastVersionForm: null,
    lastUploadAuth: null,
    requireForceFor: null,
  };
  let counter = 0;

  const baseBindings = () => [
    { name: "ASSETS", type: "assets" },
    { name: "ROUTER_CORE", type: "durable_object_namespace", class_name: "RouterCore", namespace_id: "ns" },
    { name: "CF_VERSION", type: "version_metadata" },
    { name: "ENABLE_REQUEST_LOGS", type: "plain_text", text: "true" },
    { name: "INITIAL_PASSWORD", type: "secret_text" },
    { name: "CLOUDFLARE_DEPLOY_TOKEN", type: "secret_text" },
  ];

  function addVersion({ bindings = baseBindings(), triggeredBy = "version_upload", migrationTag = "v1", source = "wrangler", message, tag } = {}) {
    counter += 1;
    const version = { id: uuid(counter), number: counter, metadata: { created_on: new Date(Date.now() + counter).toISOString(), source, author_email: "owner@example.com" }, annotations: { "workers/triggered_by": triggeredBy, ...(message ? { "workers/message": message } : {}), ...(tag ? { "workers/tag": tag } : {}) }, bindings, migrationTag };
    state.versions.push(version);
    return version;
  }

  function deploy(versionId, message, source = "wrangler") {
    const deployment = { id: `d-${state.deployments.length + 1}`, created_on: new Date().toISOString(), source, strategy: "percentage", author_email: "owner@example.com", annotations: { "workers/triggered_by": "deployment", ...(message ? { "workers/message": message } : {}) }, versions: [{ version_id: versionId, percentage: 100 }] };
    state.deployments.unshift(deployment);
    return deployment;
  }

  const ok = (result, status = 200) => new Response(JSON.stringify({ success: true, errors: [], result }), { status, headers: { "content-type": "application/json" } });
  const fail = (status, message, code) => new Response(JSON.stringify({ success: false, errors: [{ code, message }], result: null }), { status, headers: { "content-type": "application/json" } });

  async function handle(url, init = {}) {
    const u = new URL(url);
    const method = (init.method || "GET").toUpperCase();
    const prefix = `/client/v4/accounts/${account}`;
    if (!u.pathname.startsWith(prefix)) return fail(404, "unknown account", 10007);
    const path = u.pathname.slice(prefix.length);
    const auth = new Headers(init.headers).get("authorization") || "";
    state.calls.push({ method, path, query: u.search });

    if (state.failNext && state.failNext.match(method, path)) {
      const f = state.failNext;
      state.failNext = null;
      return fail(f.status, f.message, f.code);
    }

    const scriptPath = `/workers/scripts/${script}`;
    if (path === "/workers/assets/upload") {
      state.lastUploadAuth = auth;
      if (auth !== "Bearer upload-session-jwt") return fail(401, "bad upload token", 10000);
      for (const [hash] of init.body.entries()) state.knownAssets.add(hash);
      return ok({ jwt: "completion-jwt" }, 201);
    }
    if (auth !== `Bearer ${token}`) return fail(403, "Authentication error", 10000);
    if (!path.startsWith(scriptPath)) return fail(404, "script not found", 10007);
    const rest = path.slice(scriptPath.length);

    if (rest === "/deployments" && method === "GET") return ok({ deployments: state.deployments });
    if (rest === "/deployments" && method === "POST") {
      const body = JSON.parse(init.body);
      const target = state.versions.find((v) => v.id === body.versions[0].version_id);
      if (!target) return fail(404, "version not found", 10021);
      if (state.requireForceFor === target.id && u.searchParams.get("force") !== "true") return fail(400, "Cannot rollback: The following secrets have changed: INITIAL_PASSWORD", 10220);
      const d = deploy(target.id, body.annotations?.["workers/message"], "api");
      d.code_update_strategy = body.code_update_strategy;
      return ok({ id: d.id });
    }
    if (rest === "/versions" && method === "GET") return ok({ items: state.versions.map(({ bindings, migrationTag, ...v }) => v) });
    if (rest === "/versions" && method === "POST") {
      const form = init.body;
      const metadata = JSON.parse(await form.get("metadata").text());
      state.lastVersionForm = { metadata, modules: [...form.keys()].filter((k) => k !== "metadata"), strict: u.searchParams.get("bindings_inherit") };
      if (metadata.assets?.jwt !== "completion-jwt") return fail(400, "invalid assets token", 10021);
      const live = state.versions.find((v) => v.id === state.deployments[0]?.versions[0].version_id);
      const bindings = [];
      for (const b of metadata.bindings) {
        if (b.type === "inherit") {
          const old = live?.bindings.find((x) => x.name === b.name);
          if (!old) return fail(400, `binding ${b.name} cannot be inherited`, 10057);
          bindings.push({ ...old });
        } else bindings.push({ ...b });
      }
      const version = addVersion({ bindings, source: "api", message: metadata.annotations?.["workers/message"] });
      return ok({ id: version.id, number: version.number, startup_time_ms: 12 });
    }
    const one = /^\/versions\/([0-9a-f-]{36})$/.exec(rest);
    if (one && method === "GET") {
      const v = state.versions.find((x) => x.id === one[1]);
      if (!v) return fail(404, "version not found", 10021);
      return ok({ id: v.id, number: v.number, metadata: v.metadata, annotations: v.annotations, resources: { script: { handlers: ["fetch", "scheduled"] }, script_runtime: { migration_tag: v.migrationTag, compatibility_date: "2026-11-01", compatibility_flags: ["nodejs_compat"] }, bindings: v.bindings } });
    }
    if (rest === "/assets-upload-session" && method === "POST") {
      const { manifest } = JSON.parse(init.body);
      const missing = Object.values(manifest).map((f) => f.hash).filter((h) => !state.knownAssets.has(h));
      return ok({ jwt: missing.length ? "upload-session-jwt" : "completion-jwt", buckets: missing.length ? [missing] : [] }, missing.length ? 200 : 201);
    }
    return fail(404, `unhandled ${method} ${rest}`, 10000);
  }

  return {
    account,
    script,
    token,
    state,
    addVersion,
    deploy,
    handle,
    activeId: () => state.deployments[0]?.versions[0].version_id,
    writes: () => state.calls.filter((c) => c.method !== "GET"),
    failOnce: (method, pathEnd, status, message, code = 10000) => {
      state.failNext = { match: (m, p) => m === method && p.endsWith(pathEnd), status, message, code };
    },
  };
}
