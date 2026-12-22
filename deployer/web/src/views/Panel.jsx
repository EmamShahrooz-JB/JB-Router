import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useFormat, useT } from "../i18n.js";
import { Button, Card, CopyButton, Field, Icon, Modal, Note, PasswordInput, Spinner, isCancelled, useErrorText, useReauth, useToast } from "../ui.jsx";
import AddressForm, { ReplaceConnection } from "./AddressForm.jsx";
import { NewPassword } from "./PasswordStep.jsx";
import RunView, { InitialPassword } from "./RunView.jsx";

/** Compares "1.2.10" and "1.2.9" the way versions are meant to be compared. */
function newer(a, b) {
  const pa = String(a || "").split("-")[0].split(".").map(Number);
  const pb = String(b || "").split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

function Head({ icon, title, children, wrap = false }) {
  return (
    <div className={`mb-4 flex items-center gap-3 ${wrap ? "flex-wrap" : ""}`}>
      <span className="grid h-10 w-10 flex-none place-items-center rounded-2xl bg-primary/12 text-primary-hover dark:text-brand-200">
        <Icon name={icon} />
      </span>
      <h2 className="min-w-0 flex-1 text-base font-bold sm:text-lg">{title}</h2>
      {children}
    </div>
  );
}

function Fact({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="flex-none text-text-muted">{label}</dt>
      <dd className="min-w-0 text-end font-semibold break-words">{children}</dd>
    </div>
  );
}

const RUN_ICON = { install: "rocket_launch", update: "upgrade", redeploy: "replay", domain: "swap_horiz" };

export default function Panel({ state, panel, reload, refresh, runId, setRunId, closeRun }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const reauth = useReauth();
  const { config, connection, release } = panel;
  const installed = config.installed;
  const latest = release?.latest;
  const hasUpdate = latest && newer(latest.version, installed.version);

  const [status, setStatus] = useState(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [dialog, setDialog] = useState(null); // update | redeploy | address | replace | disconnect | password | delete | { run }
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState("runs");

  const loadStatus = useCallback(async () => {
    setStatusBusy(true);
    try {
      setStatus(await api("/api/panel/status"));
    } catch (error) {
      setStatus({ failed: errorText(error) });
    } finally {
      setStatusBusy(false);
    }
  }, [errorText]);
  useEffect(() => {
    if (!runId) loadStatus();
  }, [runId, loadStatus, config.url, installed.version]);

  const act = async (fn, okText) => {
    setBusy(true);
    try {
      const result = await fn();
      if (okText) toast(okText);
      return result;
    } catch (error) {
      if (!isCancelled(error)) toast(errorText(error), "bad");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const startRun = async (kind) => {
    const result = await act(() => reauth.run((password) => api("/api/deploy", { kind, password })));
    setDialog(null);
    if (result) setRunId(result.runId);
  };
  const checkRelease = async () => {
    setChecking(true);
    const result = await act(() => api("/api/release/check", {}));
    setChecking(false);
    if (result) {
      await reload();
      toast(result.error ? t("version.checkFailed") : result.latest && newer(result.latest.version, installed.version) ? t("version.found", { version: result.latest.version }) : t("version.none"), result.error ? "bad" : "ok");
    }
  };
  const disconnect = async () => {
    const result = await act(() => reauth.run((password) => api("/api/connection/disconnect", { password }), { always: true }), t("connection.removed"));
    setDialog(null);
    if (result) reload();
  };
  const remove = async () => {
    const result = await act(() => reauth.run((password) => api("/api/space/delete", { password }), { always: true }), t("security.deleted"));
    setDialog(null);
    if (result) refresh();
  };

  const health = status?.health;
  const live = !status ? "wait" : status.failed || status.worker?.exists === false || (health && !health.ok) ? "bad" : health?.ok ? "ok" : "wait";
  const drift = health?.ok && health.version && health.version !== installed.version;

  if (runId) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card strong className="view-enter">
          <RunView runId={runId} onClose={closeRun} onRetry={closeRun} />
        </Card>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="view-enter flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold sm:text-3xl">{t("panel.title")}</h1>
          <p className="text-sm text-text-muted [overflow-wrap:anywhere] sm:text-base">
            <bdi>{panel.account.name}</bdi>
          </p>
        </div>
        <a className="btn btn-primary max-sm:w-full" href={config.url} target="_blank" rel="noopener noreferrer">
          <Icon name="open_in_new" size={20} /> {t("panel.open")}
        </a>
      </div>

      {panel.hasInitialPassword && <InitialPassword onShown={reload} />}
      {!connection && (
        <Note kind="warn">
          {t("connection.missing")}
          <div className="mt-2">
            <Button size="sm" icon="link" onClick={() => setDialog("replace")}>
              {t("connection.connect")}
            </Button>
          </div>
        </Note>
      )}
      {connection?.broken && <Note kind="bad">{t("connection.broken")}</Note>}

      <div className="stagger grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Status */}
        <Card className="card-hover lg:col-span-2">
          <Head icon="monitor_heart" title={t("status.title")}>
            <button type="button" className="icon-btn" onClick={loadStatus} aria-label={t("common.recheck")} title={t("common.recheck")} disabled={statusBusy}>
              {statusBusy ? <Spinner size={18} /> : <Icon name="refresh" />}
            </button>
          </Head>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[1.4fr_1fr] md:gap-8">
            <div className="lg-inset flex items-center gap-3 rounded-2xl py-2.5 ps-4 pe-2">
              <span className="live-dot" data-state={live} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold">{t(`status.${live}`)}</div>
                <a className="link ltr block text-start text-sm [overflow-wrap:anywhere] sm:truncate" href={config.url} target="_blank" rel="noopener noreferrer">
                  {config.url}
                </a>
              </div>
              <CopyButton value={config.url} />
            </div>
            <dl className="divide-y divide-border-subtle">
              <Fact label={t("status.worker")}>
                <span className="ltr font-mono text-[0.82rem]">{config.workerName}</span>
                {status?.worker?.exists === false && <span className="chip chip-bad ms-2">{t("status.workerGone")}</span>}
              </Fact>
              <Fact label={t("status.response")}>{health ? (health.ok ? <span className="ltr tabular-nums">{health.ms} ms</span> : t(`status.reason.${health.reason || "http"}`, { status: health.status })) : "—"}</Fact>
              <Fact label={t("status.lastDeploy")}>{fmt.dateTime(config.lastDeploy?.at)}</Fact>
            </dl>
          </div>
          {status?.failed && <Note kind="bad" className="mt-4">{status.failed}</Note>}
          {status?.worker?.error && <Note kind="warn" className="mt-4">{t("status.cannotAsk")} <span className="ltr text-xs">{status.worker.error.message}</span></Note>}
          {status?.worker?.exists === false && <Note kind="bad" className="mt-4">{t("status.workerGoneBody")}</Note>}
          {drift && <Note kind="warn" className="mt-4">{t("status.drift", { running: health.version, recorded: installed.version })}</Note>}
        </Card>

        {/* Version */}
        <Card className="card-hover">
          <Head icon="deployed_code" title={t("version.title")}>
            {hasUpdate ? <span className="chip chip-brand">{t("version.updateChip")}</span> : <span className="chip chip-ok">{t("version.current")}</span>}
          </Head>
          <div className="mb-3 flex items-baseline gap-2">
            <span className="ltr text-3xl font-extrabold tabular-nums">v{installed.version}</span>
            <span className="ltr font-mono text-sm text-text-muted">{installed.commit}</span>
          </div>
          <dl className="divide-y divide-border-subtle">
            <Fact label={t("version.latest")}>
              {latest ? (
                <a className="link ltr" href={latest.releaseUrl} target="_blank" rel="noopener noreferrer">
                  v{latest.version}
                </a>
              ) : (
                "—"
              )}
            </Fact>
            <Fact label={t("version.signedBy")}>
              <span className="ltr font-mono text-[0.82rem]">{installed.signedBy || latest?.signedBy || "—"}</span>
            </Fact>
            <Fact label={t("version.checked")}>{fmt.ago(release?.checkedAt)}</Fact>
          </dl>
          {release?.error && <Note kind="warn" className="mt-3">{t("version.checkFailed")} <span className="ltr text-xs">{release.error}</span></Note>}
          {hasUpdate && (
            <Note kind="info" icon="new_releases" className="mt-3">
              <div className="font-bold">{t("version.available", { version: latest.version })}</div>
              {latest.summary && <div className="mt-0.5 text-sm" dir="auto">{latest.summary}</div>}
            </Note>
          )}
          <div className="actions mt-4">
            {hasUpdate && (
              <Button icon="upgrade" onClick={() => setDialog("update")} disabled={!connection}>
                {t("version.install", { version: latest.version })}
              </Button>
            )}
            <Button variant="ghost" icon="sync" onClick={checkRelease} busy={checking}>
              {t("version.check")}
            </Button>
            <Button variant="ghost" icon="replay" onClick={() => setDialog("redeploy")} disabled={!connection}>
              {t("version.redeploy")}
            </Button>
          </div>
        </Card>

        {/* Address */}
        <Card className="card-hover">
          <Head icon="language" title={t("domain.title")}>
            <span className="chip">{t(config.mode === "custom" ? "domain.custom" : "domain.workersDev")}</span>
          </Head>
          <div className="lg-inset flex items-center gap-2 rounded-2xl py-2 ps-4 pe-2">
            <span className="ltr min-w-0 flex-1 py-1.5 text-start font-mono text-sm font-semibold [overflow-wrap:anywhere] sm:truncate">{config.url.replace("https://", "")}</span>
            <CopyButton value={config.url} />
          </div>
          <p className="mt-3 text-sm text-text-muted">{t(config.mode === "custom" ? "domain.customBody" : "domain.workersDevBody")}</p>
          <div className="actions mt-4">
            <Button variant="ghost" icon="swap_horiz" onClick={() => setDialog("address")} disabled={!connection}>
              {t("domain.change")}
            </Button>
          </div>
        </Card>

        {/* Cloudflare connection */}
        <Card className="card-hover">
          <Head icon="cloud" title={t("connection.title")}>
            <span className={`chip ${connection && !connection.broken ? "chip-ok" : "chip-bad"}`}>{t(connection ? (connection.broken ? "connection.brokenChip" : "connection.active") : "connection.none")}</span>
          </Head>
          <dl className="divide-y divide-border-subtle">
            <Fact label={t("connection.account")}>
              <span dir="auto">{panel.account.name}</span>
            </Fact>
            <Fact label={t("connection.method")}>{connection ? t(`connection.${connection.kind}`) : "—"}</Fact>
            <Fact label={t("connection.since")}>{fmt.dateTime(connection?.connectedAt)}</Fact>
            {connection?.expiresOn && <Fact label={t("connection.expires")}>{fmt.dateTime(connection.expiresOn)}</Fact>}
          </dl>
          <p className="mt-3 flex items-start gap-2 text-sm text-text-muted">
            <Icon name="encrypted" size={18} className="mt-1" /> {t("connection.safety")}
          </p>
          <div className="actions mt-4">
            <Button variant="ghost" icon="key" onClick={() => setDialog("replace")}>
              {t(connection ? "connection.replace" : "connection.connect")}
            </Button>
            {connection && (
              <Button variant="danger" icon="link_off" onClick={() => setDialog("disconnect")}>
                {t("connection.disconnect")}
              </Button>
            )}
          </div>
        </Card>

        {/* Security */}
        <Card className="card-hover">
          <Head icon="shield_lock" title={t("security.title")} />
          <dl className="divide-y divide-border-subtle">
            <Fact label={t("security.passwordChanged")}>{fmt.dateTime(panel.account.passwordChangedAt)}</Fact>
            <Fact label={t("security.spaceCreated")}>{fmt.dateTime(panel.account.createdAt)}</Fact>
          </dl>
          <p className="mt-3 text-sm text-text-muted">{t("security.body")}</p>
          <div className="actions mt-4">
            <Button variant="ghost" icon="password" onClick={() => setDialog("password")}>
              {t("security.change")}
            </Button>
            <Button variant="danger" icon="delete" onClick={() => setDialog("delete")}>
              {t("security.delete")}
            </Button>
          </div>
        </Card>

        {/* History */}
        <Card className="lg:col-span-2">
          <Head icon="history" title={t("history.title")} wrap>
            <div className="lg-inset flex gap-1 rounded-full p-1 max-sm:order-last max-sm:w-full" role="tablist">
              {["runs", "audit"].map((id) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={`rounded-full px-3 py-1.5 text-sm font-semibold transition-colors max-sm:flex-1 sm:py-1 ${tab === id ? "bg-surface text-text-main shadow-sm" : "text-text-muted"}`} onClick={() => setTab(id)}>
                  {t(`history.${id}`)}
                </button>
              ))}
            </div>
          </Head>
          {tab === "runs" ? (
            <ul className="divide-y divide-border-subtle">
              {panel.runs.length === 0 && <li className="py-4 text-sm text-text-muted">{t("history.empty")}</li>}
              {panel.runs.map((run) => (
                <li key={run.id}>
                  <button type="button" className="flex w-full items-center gap-3 rounded-xl px-1.5 py-2.5 text-start transition-colors hover:bg-surface-2" onClick={() => setDialog({ run: run.id })}>
                    <Icon name={RUN_ICON[run.kind] || "bolt"} className="text-text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 text-sm font-semibold">
                          {t(`history.kind.${run.kind}`)} {run.version && <bdi className="font-normal text-text-muted">v{run.version}</bdi>}
                        </span>
                        <span className={`chip flex-none ${run.status === "succeeded" ? "chip-ok" : run.status === "failed" ? "chip-bad" : "chip-warn"}`}>{t(`history.status.${run.status}`)}</span>
                      </span>
                      <span className="block text-xs text-text-muted">{fmt.dateTime(run.createdAt)}</span>
                      {run.address && (
                        <span className="block text-xs text-text-muted [overflow-wrap:anywhere]">
                          <bdi dir="ltr">{run.address}</bdi>
                        </span>
                      )}
                    </span>
                    <Icon name="chevron_right" className="text-text-subtle rtl:rotate-180" size={20} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="scroll-thin max-h-96 divide-y divide-border-subtle overflow-y-auto">
              {panel.audit.map((entry, i) => (
                <li key={i} className="flex items-start gap-3 px-1.5 py-2.5 text-sm sm:items-center">
                  <Icon name={entry.outcome === "ok" ? "check_circle" : entry.outcome === "denied" ? "block" : "error"} size={18} className={entry.outcome === "ok" ? "text-success" : "text-danger"} />
                  <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                    <span className="block min-w-0 flex-1">
                      <span className="block font-semibold">{t(`audit.${entry.action.replace(/\./g, "_")}`, null, entry.action)}</span>
                      {entry.data?.reason && (
                        <span className="block text-xs text-text-muted [overflow-wrap:anywhere]">
                          <bdi dir="ltr">{entry.data.reason}</bdi>
                        </span>
                      )}
                    </span>
                    <span className="block flex-none text-xs text-text-muted">{fmt.dateTime(entry.at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {(dialog === "update" || dialog === "redeploy") && (
        <Modal title={t(dialog === "update" ? "version.updateTitle" : "version.redeployTitle")} icon={dialog === "update" ? "upgrade" : "replay"} onClose={() => !busy && setDialog(null)}>
          <p className="text-sm text-text-muted">{dialog === "update" ? t("version.updateBody", { from: installed.version, to: latest.version }) : t("version.redeployBody", { version: installed.version })}</p>
          {dialog === "update" && latest.summary && (
            <div className="lg-inset mt-3 rounded-2xl p-3 text-sm" dir="auto">
              {latest.summary}{" "}
              <a className="link" href={latest.releaseUrl} target="_blank" rel="noopener noreferrer">
                {t("version.notes")}
              </a>
            </div>
          )}
          <ul className="mt-3 grid grid-cols-1 gap-1.5 text-sm text-text-muted">
            <li className="flex items-start gap-2"><Icon name="database" size={18} className="mt-1" /> {t("version.keeps")}</li>
            <li className="flex items-start gap-2"><Icon name="verified" size={18} className="mt-1" /> {t("version.verified")}</li>
          </ul>
          <div className="dialog-actions mt-5">
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>{t("common.cancel")}</Button>
            <Button icon="check" busy={busy} onClick={() => startRun(dialog)}>{t(dialog === "update" ? "version.updateGo" : "version.redeployGo")}</Button>
          </div>
        </Modal>
      )}

      {dialog === "address" && (
        <Modal title={t("domain.changeTitle")} icon="swap_horiz" wide onClose={() => setDialog(null)}>
          <AddressForm kind="domain" state={state} panel={panel} onStarted={(id) => (setDialog(null), setRunId(id))} onReconnected={reload} />
        </Modal>
      )}

      {dialog === "replace" && (
        <Modal title={t("connection.replaceTitle")} icon="key" wide onClose={() => setDialog(null)}>
          <ReplaceConnection state={state} defaultDomain={config.mode === "custom"} onDone={() => (setDialog(null), toast(t("connection.replaced")), reload())} />
        </Modal>
      )}

      {dialog === "disconnect" && (
        <Modal title={t("connection.disconnectTitle")} icon="link_off" onClose={() => !busy && setDialog(null)}>
          <p className="text-sm text-text-muted">{t("connection.disconnectBody")}</p>
          <Note kind="info" className="mt-3">
            {t(connection?.kind === "oauth" ? "connection.disconnectOauth" : "connection.disconnectToken")}{" "}
            <a className="link" href={connection?.kind === "oauth" ? state.permissions.manageOauthUrl : state.permissions.manageTokensUrl} target="_blank" rel="noopener noreferrer">
              {t("connection.manageAtCloudflare")}
            </a>
          </Note>
          <div className="dialog-actions mt-5">
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>{t("common.cancel")}</Button>
            <Button variant="solid-danger" icon="link_off" busy={busy} onClick={disconnect}>{t("connection.disconnect")}</Button>
          </div>
        </Modal>
      )}

      {dialog === "password" && <ChangePassword onClose={() => setDialog(null)} onDone={() => (setDialog(null), toast(t("security.changed")), reload())} />}

      {dialog === "delete" && (
        <Modal title={t("security.deleteTitle")} icon="delete" onClose={() => !busy && setDialog(null)}>
          <p className="text-sm text-text-muted">{t("security.deleteBody")}</p>
          <Note kind="info" className="mt-3">{t("security.deleteKeeps", { url: config.url })}</Note>
          <div className="dialog-actions mt-5">
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>{t("common.cancel")}</Button>
            <Button variant="solid-danger" icon="delete" busy={busy} onClick={remove}>{t("security.delete")}</Button>
          </div>
        </Modal>
      )}

      {dialog?.run && (
        <Modal title={t("history.details")} icon="receipt_long" wide onClose={() => setDialog(null)}>
          <RunView runId={dialog.run} embedded />
        </Modal>
      )}
    </div>
  );
}

function ChangePassword({ onClose, onDone }) {
  const t = useT();
  const errorText = useErrorText();
  const [current, setCurrent] = useState("");
  const [fresh, setFresh] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    if (!fresh || !current || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/password", { current, ...fresh });
      onDone();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("security.changeTitle")} icon="password" onClose={() => !busy && onClose()}>
      <div className="grid grid-cols-1 gap-4">
        <Field label={t("password.current")}>
          <PasswordInput value={current} onChange={setCurrent} autoFocus invalid={error?.code === "wrong_password"} />
        </Field>
        <NewPassword onValid={setFresh} onEnter={submit} autoFocus={false} />
        {error && <Note kind="bad">{errorText(error)}</Note>}
        <p className="text-sm text-text-muted">{t("security.changeNote")}</p>
      </div>
      <div className="dialog-actions mt-5">
        <Button variant="ghost" onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
        <Button icon="check" busy={busy} disabled={!fresh || !current} onClick={submit}>{t("security.change")}</Button>
      </div>
    </Modal>
  );
}
