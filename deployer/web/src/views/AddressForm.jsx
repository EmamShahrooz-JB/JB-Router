import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n.js";
import { Button, Icon, Modal, Note, Spinner, isCancelled, useErrorText, useReauth } from "../ui.jsx";
import ConnectForm from "./ConnectForm.jsx";

const WORKER_NAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function useDebounced(value, ms) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return out;
}

function CheckRow({ check, accountId }) {
  const t = useT();
  const icon = check.level === "ok" ? "check_circle" : check.level === "warn" ? "warning" : "cancel";
  const tone = check.level === "ok" ? "text-success" : check.level === "warn" ? "text-warning" : "text-danger";
  const data = check.data || {};
  let variant = check.level;
  if (check.id === "worker_domain") variant = check.level === "ok" ? (data.already ? "already" : "ok") : data.service ? "error" : "lookup";
  else if (check.id === "zone_active" && check.level !== "ok") variant = data.status;
  else if (check.id === "dns_free" && check.level === "warn") variant = data.reason;
  return (
    <li className="flex items-start gap-2.5 py-1.5">
      <Icon name={icon} className={`mt-0.5 ${tone}`} size={20} fill={check.level === "ok"} />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-semibold">{t(`checks.${check.id}.title`)}</div>
        <div className="break-words text-text-muted">{t(`checks.${check.id}.${variant}`, data, t(`checks.${check.id}.${check.level}`, data, data.message || ""))}</div>
        {check.id === "dns_free" && check.level === "error" && (
          <>
            <ul className="ltr mt-2 grid grid-cols-1 gap-1 text-start font-mono text-xs">
              {data.records.map((record, i) => (
                <li key={i} className="lg-inset truncate rounded-lg px-2 py-1">
                  {record.type} → {record.content} {record.proxied ? "(proxied)" : ""}
                </li>
              ))}
            </ul>
            <a className="link mt-2 inline-flex items-center gap-1" href={`https://dash.cloudflare.com/${accountId}/${data.zoneName || ""}/dns/records`} target="_blank" rel="noopener noreferrer">
              <Icon name="open_in_new" size={16} /> {t("checks.dns_free.open")}
            </a>
          </>
        )}
        {data.message && check.level !== "ok" && <div className="ltr mt-1 text-start text-xs text-text-subtle">{data.message}</div>}
      </div>
    </li>
  );
}

/**
 * Chooses where JB-Router is reachable: the free workers.dev address, or a
 * host name on one of the user's own domains. Used for the first installation
 * (kind "install") and for changing the address later (kind "domain").
 */
export default function AddressForm({ kind, state, panel, onStarted, onReconnected }) {
  const t = useT();
  const errorText = useErrorText();
  const reauth = useReauth();
  const config = panel.config || {};
  const installing = kind === "install";
  const latest = panel.release?.latest;

  const [mode, setMode] = useState(config.mode === "custom" ? "custom" : "workers_dev");
  const [workerName, setWorkerName] = useState(config.workerName || "jb-router");
  const [adopt, setAdopt] = useState(false);
  const [pre, setPre] = useState(null);
  const [preError, setPreError] = useState(null);

  const [zones, setZones] = useState(null);
  const [zonesError, setZonesError] = useState(null);
  const [filter, setFilter] = useState("");
  const [zone, setZone] = useState(null);
  const [atRoot, setAtRoot] = useState(false);
  const [sub, setSub] = useState("router");
  const [inspect, setInspect] = useState(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState(null);
  const [nonce, setNonce] = useState(0);

  const [confirming, setConfirming] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Is the Worker name free, and does the account have a workers.dev name?
  const nameOk = WORKER_NAME.test(workerName);
  const debouncedName = useDebounced(workerName, 450);
  useEffect(() => {
    if (!WORKER_NAME.test(debouncedName)) return undefined;
    let live = true;
    setPre(null);
    setPreError(null);
    api("/api/preflight", { workerName: debouncedName }).then(
      (result) => live && setPre(result),
      (failure) => live && setPreError(failure),
    );
    return () => {
      live = false;
    };
  }, [debouncedName, nonce]);
  useEffect(() => setAdopt(false), [workerName]);

  const loadZones = useCallback(async () => {
    setZones(null);
    setZonesError(null);
    try {
      const result = await api("/api/zones");
      setZones(result.zones);
    } catch (failure) {
      setZonesError(failure);
    }
  }, []);
  useEffect(() => {
    if (mode === "custom" && zones === null && !zonesError) loadZones();
  }, [mode, zones, zonesError, loadZones]);

  useEffect(() => {
    if (!zones || zone || config.mode !== "custom" || !config.domain) return;
    const current = zones.find((z) => z.id === config.domain.zoneId);
    if (!current) return;
    setZone(current);
    const host = config.domain.hostname;
    if (host === current.name) setAtRoot(true);
    else setSub(host.slice(0, -current.name.length - 1));
  }, [zones, zone, config]);

  const subOk = atRoot || LABEL.test(sub);
  const hostname = zone ? (atRoot ? zone.name : `${sub}.${zone.name}`) : "";
  const debouncedHost = useDebounced(zone && subOk ? hostname : "", 500);
  const request = useRef(0);
  useEffect(() => {
    setInspect(null);
    setInspectError(null);
    if (!debouncedHost || !zone || mode !== "custom") return;
    const mine = ++request.current;
    setInspecting(true);
    api("/api/domain/check", { zoneId: zone.id, hostname: debouncedHost, workerName }).then(
      (result) => mine === request.current && (setInspect(result), setInspecting(false)),
      (failure) => mine === request.current && (setInspectError(failure), setInspecting(false)),
    );
  }, [debouncedHost, zone, mode, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const shownZones = useMemo(() => (zones || []).filter((z) => z.name.includes(filter.trim().toLowerCase())), [zones, filter]);

  const nameBlocked = installing && pre && pre.exists && !pre.ours && (!pre.isJbRouter || !adopt);
  const sameAsNow = !installing && ((mode === "workers_dev" && config.mode === "workers_dev") || (mode === "custom" && config.domain?.hostname === hostname));
  const ready =
    nameOk && !!pre && !nameBlocked && !sameAsNow && (mode === "workers_dev" ? !!pre.subdomain : !!zone && subOk && !!inspect?.ok && inspect.hostname === hostname && !inspecting) && (!installing || !!latest);
  const target = mode === "workers_dev" ? (pre?.subdomain ? `${workerName}.${pre.subdomain}.workers.dev` : "") : hostname;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { kind, mode, workerName, ...(mode === "custom" ? { zoneId: zone.id, hostname } : {}), ...(installing && adopt ? { adopt: true } : {}) };
      const result = await reauth.run((password) => api("/api/deploy", { ...body, password }));
      setConfirming(false);
      onStarted(result.runId);
    } catch (failure) {
      if (!isCancelled(failure)) setError(failure);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const needsZoneAccess = zonesError && (zonesError.code === "cloudflare_permission" || zonesError.code === "cloudflare_auth");

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("address.choose")}>
        <button type="button" role="radio" aria-checked={mode === "workers_dev"} className="choice" onClick={() => setMode("workers_dev")}>
          <span className="mb-1.5 flex items-center gap-2 font-bold">
            <Icon name="bolt" className="text-primary" /> {t("address.workersDev")}
            <span className="chip chip-brand ms-auto">{t("address.recommended")}</span>
          </span>
          <span className="block text-sm text-text-muted">{t("address.workersDevBody")}</span>
        </button>
        <button type="button" role="radio" aria-checked={mode === "custom"} className="choice" onClick={() => setMode("custom")}>
          <span className="mb-1.5 flex items-center gap-2 font-bold">
            <Icon name="language" className="text-primary" /> {t("address.custom")}
          </span>
          <span className="block text-sm text-text-muted">{t("address.customBody")}</span>
        </button>
      </div>

      {mode === "workers_dev" && (
        <div className="fade-in grid grid-cols-1 gap-3">
          {!pre && !preError && nameOk && (
            <div className="flex items-center gap-2 text-sm text-text-muted">
              <Spinner size={16} /> {t("address.checkingAccount")}
            </div>
          )}
          {pre?.subdomain && !sameAsNow && (
            <div className="lg-inset rounded-2xl px-4 py-3">
              <div className="text-sm text-text-muted">{t("address.willBe")}</div>
              <div className="ltr mt-0.5 text-start font-mono text-sm font-semibold [overflow-wrap:anywhere]" dir="ltr">
                https://{target}
              </div>
            </div>
          )}
          {pre && !pre.subdomain && (
            <Note kind="warn">
              {t("address.noSubdomain")}{" "}
              <a className="link" href={`https://dash.cloudflare.com/${state.session.accountId}/workers-and-pages`} target="_blank" rel="noopener noreferrer">
                {t("address.openWorkers")}
              </a>
              <div className="mt-2">
                <Button variant="ghost" size="sm" icon="refresh" onClick={() => setNonce((n) => n + 1)}>
                  {t("common.recheck")}
                </Button>
              </div>
            </Note>
          )}
        </div>
      )}

      {mode === "custom" && (
        <div className="fade-in grid grid-cols-1 gap-4">
          {!zones && !zonesError && (
            <div className="grid grid-cols-1 gap-2" aria-busy="true">
              <div className="skeleton h-12" />
              <div className="skeleton h-12" />
              <div className="skeleton h-12" />
            </div>
          )}
          {zonesError && (
            <Note kind={needsZoneAccess ? "warn" : "bad"}>
              {needsZoneAccess ? t("address.needZoneAccess") : errorText(zonesError)}
              <div className="mt-3 flex flex-wrap gap-2">
                {needsZoneAccess && (
                  <Button size="sm" icon="key" onClick={() => setReconnect(true)}>
                    {t("address.reconnect")}
                  </Button>
                )}
                <Button variant="ghost" size="sm" icon="refresh" onClick={loadZones}>
                  {t("common.retry")}
                </Button>
              </div>
            </Note>
          )}
          {zones && zones.length === 0 && (
            <Note kind="warn">
              {t("address.noZones")}{" "}
              <a className="link" href="https://dash.cloudflare.com/?to=/:account/add-site" target="_blank" rel="noopener noreferrer">
                {t("address.addZone")}
              </a>
            </Note>
          )}
          {zones && zones.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold">{t("address.yourDomains", { count: zones.length })}</h3>
                {zones.length > 6 && <input className="field !min-h-[38px] max-w-[11rem] text-sm" dir="ltr" placeholder={t("address.search")} value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={t("address.search")} />}
              </div>
              <div className="scroll-thin grid grid-cols-1 max-h-64 gap-2 overflow-y-auto p-1" role="radiogroup" aria-label={t("address.yourDomains", { count: zones.length })}>
                {shownZones.map((item) => {
                  const usable = item.status === "active" && !item.paused;
                  return (
                    <button key={item.id} type="button" role="radio" aria-checked={zone?.id === item.id} className="choice !flex items-center gap-3 !rounded-2xl !py-2.5" onClick={() => setZone(item)}>
                      <Icon name="public" className="text-text-muted" size={20} />
                      <span className="ltr min-w-0 flex-1 text-start font-semibold [overflow-wrap:anywhere]">{item.name}</span>
                      <span className={`chip ${usable ? "chip-ok" : "chip-warn"}`}>{t(`zoneStatus.${item.paused ? "paused" : item.status}`, null, item.status)}</span>
                    </button>
                  );
                })}
                {shownZones.length === 0 && <p className="px-2 py-3 text-sm text-text-muted">{t("address.noMatch")}</p>}
              </div>
            </div>
          )}

          {zone && (
            <div className="fade-in grid grid-cols-1 gap-3">
              <div className="lg-inset inline-flex w-fit gap-1 rounded-full p-1" role="radiogroup" aria-label={t("address.where")}>
                {[false, true].map((root) => (
                  <button key={String(root)} type="button" role="radio" aria-checked={atRoot === root} className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors ${atRoot === root ? "bg-surface text-text-main shadow-sm" : "text-text-muted"}`} onClick={() => setAtRoot(root)}>
                    {t(root ? "address.root" : "address.subdomain")}
                  </button>
                ))}
              </div>
              {!atRoot && (
                <div className="ltr flex items-stretch" dir="ltr">
                  <input className="field field-mono min-w-0 flex-1 !rounded-e-none" value={sub} onChange={(event) => setSub(event.target.value.trim().toLowerCase())} aria-label={t("address.subdomain")} aria-invalid={!subOk || undefined} spellCheck={false} autoCapitalize="off" placeholder="router" />
                  <span className="lg-inset flex max-w-[58%] min-w-0 items-center rounded-e-[14px] border-s-0 px-3 font-mono text-sm text-text-muted">
                    <span className="truncate">.{zone.name}</span>
                  </span>
                </div>
              )}
              {!subOk && <p className="text-sm text-danger">{t("address.badSubdomain")}</p>}

              {subOk && (
                <div className="lg-inset rounded-2xl p-3.5">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="ltr min-w-0 flex-1 text-start font-mono text-sm font-semibold [overflow-wrap:anywhere]">{hostname}</span>
                    {inspecting || (!inspect && !inspectError) ? <Spinner size={16} /> : null}
                    <button type="button" className="icon-btn !h-8 !w-8" onClick={() => setNonce((n) => n + 1)} aria-label={t("common.recheck")} title={t("common.recheck")}>
                      <Icon name="refresh" size={18} />
                    </button>
                  </div>
                  {inspectError && <p className="text-sm text-danger">{errorText(inspectError)}</p>}
                  {inspect && (
                    <ul className="divide-y divide-border-subtle">
                      {inspect.checks.map((check) => (
                        <CheckRow key={check.id} check={{ ...check, data: { ...(check.data || {}), zoneName: zone.name, hostname } }} accountId={state.session.accountId} />
                      ))}
                    </ul>
                  )}
                  {inspect?.ok && <p className="mt-2 text-sm text-text-muted">{t("address.dnsAuto")}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {installing && (
        <details className="lg-inset rounded-2xl px-3.5 py-2.5">
          <summary className="flex items-center gap-2 text-sm font-semibold">
            <Icon name="tune" size={18} /> {t("address.advanced")}
            <span className="ltr ms-auto font-mono text-xs text-text-muted">{workerName}</span>
          </summary>
          <div className="mt-3 grid grid-cols-1 gap-2 pb-1.5">
            <label className="text-sm font-semibold" htmlFor="jbd-worker-name">
              {t("address.workerName")}
            </label>
            <input id="jbd-worker-name" className="field field-mono" value={workerName} onChange={(event) => setWorkerName(event.target.value.trim().toLowerCase())} aria-invalid={!nameOk || undefined} spellCheck={false} autoCapitalize="off" />
            <p className="text-sm text-text-muted">{t("address.workerNameHint")}</p>
            {!nameOk && <p className="text-sm text-danger">{t("errors.bad_worker_name")}</p>}
          </div>
        </details>
      )}
      {preError && <Note kind="bad">{errorText(preError)}</Note>}
      {installing && pre?.exists && !pre.ours && !pre.isJbRouter && <Note kind="bad">{t("address.nameTaken", { name: pre.workerName })}</Note>}
      {installing && pre?.exists && !pre.ours && pre.isJbRouter && (
        <Note kind="warn">
          <p>{t("address.adoptFound", { name: pre.workerName })}</p>
          <label className="mt-2 flex cursor-pointer items-start gap-2.5">
            <input type="checkbox" className="mt-1 h-5 w-5 flex-none" checked={adopt} onChange={(event) => setAdopt(event.target.checked)} />
            <span className="font-semibold">{t("address.adoptConfirm")}</span>
          </label>
        </Note>
      )}
      {installing && !latest && <Note kind="bad">{t("address.noRelease")}</Note>}
      {sameAsNow && <Note>{t("address.sameAsNow")}</Note>}
      {error && <Note kind="bad">{errorText(error)}</Note>}

      <Button size="lg" icon={installing ? "rocket_launch" : "swap_horiz"} className="w-full" disabled={!ready} onClick={() => setConfirming(true)}>
        {installing ? t("address.install", { version: latest?.version || "" }) : t("address.change")}
      </Button>

      {confirming && (
        <Modal title={t(installing ? "confirm.installTitle" : "confirm.domainTitle")} icon={installing ? "rocket_launch" : "swap_horiz"} onClose={() => !busy && setConfirming(false)}>
          <p className="mb-3 text-sm text-text-muted">{t(installing ? "confirm.installBody" : "confirm.domainBody")}</p>
          <dl className="lg-inset grid grid-cols-1 gap-2 rounded-2xl p-3.5 text-sm">
            <Row label={t("confirm.account")} value={state.session.accountName} />
            <Row label={t("confirm.worker")} value={workerName} mono />
            <Row label={t("confirm.address")} value={`https://${target}`} mono />
            {installing && <Row label={t("confirm.version")} value={`v${latest.version} (${latest.commit})`} mono />}
          </dl>
          <ul className="mt-3 grid grid-cols-1 gap-1.5 text-sm text-text-muted">
            {installing && adopt && <Bullet icon="warning">{t("confirm.adoptNote")}</Bullet>}
            {mode === "custom" && <Bullet icon="dns">{t("confirm.dnsNote", { hostname })}</Bullet>}
            {mode === "custom" && <Bullet icon="link_off">{t("confirm.workersDevOff")}</Bullet>}
            {!installing && config.mode === "custom" && config.domain && config.domain.hostname !== hostname && <Bullet icon="link_off">{t("confirm.releaseOld", { hostname: config.domain.hostname })}</Bullet>}
            {installing && !adopt && <Bullet icon="key">{t("confirm.passwordNote")}</Bullet>}
          </ul>
          <div className="dialog-actions mt-5">
            <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button onClick={start} busy={busy} icon="check">
              {t(installing ? "confirm.installGo" : "confirm.domainGo")}
            </Button>
          </div>
        </Modal>
      )}

      {reconnect && (
        <Modal title={t("connection.replaceTitle")} icon="key" wide onClose={() => setReconnect(false)}>
          <ReplaceConnection state={state} defaultDomain onDone={() => (setReconnect(false), setZonesError(null), setZones(null), onReconnected?.())} />
        </Modal>
      )}
    </div>
  );
}

function Row({ label, value, mono }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4">
      <dt className="flex-none text-text-muted">{label}</dt>
      <dd className={`min-w-0 text-end font-semibold [overflow-wrap:anywhere] ${mono ? "font-mono text-[0.82rem]" : ""}`} dir={mono ? "ltr" : "auto"}>
        {value}
      </dd>
    </div>
  );
}

function Bullet({ icon, children }) {
  return (
    <li className="flex items-start gap-2">
      <Icon name={icon} size={18} className="mt-1" /> <span>{children}</span>
    </li>
  );
}

/** Makes a new connection and puts it in place of the stored one (same account only). */
export function ReplaceConnection({ state, defaultDomain = false, onDone }) {
  const t = useT();
  const errorText = useErrorText();
  const reauth = useReauth();
  const [error, setError] = useState(null);
  const connected = async (pending) => {
    setError(null);
    try {
      if (pending.accounts.length > 1 && pending.chosen !== state.session.accountId) await api("/api/connect/account", { accountId: state.session.accountId });
      await reauth.run((password) => api("/api/connection/replace", { password }));
      onDone();
    } catch (failure) {
      await api("/api/connect/cancel", {}).catch(() => null);
      if (!isCancelled(failure)) setError(failure);
    }
  };
  return (
    <div className="grid grid-cols-1 gap-4">
      <p className="text-sm text-text-muted">{t("connection.replaceBody")}</p>
      {error && <Note kind="bad">{errorText(error)}</Note>}
      <ConnectForm state={state} defaultDomain={defaultDomain} onConnected={connected} compact />
    </div>
  );
}
