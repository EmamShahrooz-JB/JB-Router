import { useEffect, useState } from "react";
import { api, followRun } from "../api.js";
import { useT } from "../i18n.js";
import { Button, CopyButton, Icon, Note, Spinner, isCancelled, useErrorText, useReauth } from "../ui.jsx";

// One icon per step (the icon font subset is built from the names on this line).
const STEP_ICONS = { connect: "cloud", permissions: "admin_panel_settings", account: "badge", release: "download", prepare: "inventory_2", settings: "tune", worker: "memory", domain: "language", health: "monitor_heart", done: "flag" }; // icon names

function Check() {
  return (
    <svg className="step-check" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StepRow({ step, kind }) {
  const t = useT();
  const key = step.detail?.k === "permissions" && step.detail.p?.zone ? "permissions_zone" : step.detail?.k;
  const detail = step.detail ? t(`details.${key}`, { ...step.detail.p, via: step.detail.p?.via ? t(`connection.${step.detail.p.via}`) : "" }, "") : "";
  const took = step.endedAt && step.startedAt ? step.endedAt - step.startedAt : null;
  const warn = step.detail?.p?.warn;
  return (
    <li className="step-row" data-status={step.status}>
      <span className="step-icon">{step.status === "done" ? <Check /> : step.status === "running" ? <Spinner size={16} /> : <Icon name={step.status === "failed" ? "close" : STEP_ICONS[step.id] || "circle"} />}</span>
      <div className="min-w-0">
        <div className="font-semibold">{t(`steps.${kind === "domain" && step.id === "domain" ? "domainChange" : step.id}`)}</div>
        {detail && <div className="break-words text-sm text-text-muted">{detail}</div>}
        {step.detail?.p?.released && <div className="text-sm text-text-muted">{t("details.released", { hostname: step.detail.p.released })}</div>}
        {warn && <div className="text-sm text-warning">{t("details.detach_failed", warn)}</div>}
      </div>
      <span className="ltr pt-0.5 text-xs tabular-nums text-text-subtle">{took != null ? (took < 1000 ? `${took} ms` : `${(took / 1000).toFixed(1)} s`) : ""}</span>
    </li>
  );
}

function InitialPassword({ onShown }) {
  const t = useT();
  const errorText = useErrorText();
  const reauth = useReauth();
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reveal = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await reauth.run((password) => api("/api/reveal", { password }));
      setSecret(result.password);
      onShown?.();
    } catch (failure) {
      if (!isCancelled(failure)) setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lg-inset rounded-2xl p-4">
      <div className="mb-1 flex items-center gap-2 font-bold">
        <Icon name="key" className="text-primary" /> {t("initial.title")}
      </div>
      <p className="mb-3 text-sm text-text-muted">{t("initial.body")}</p>
      {secret ? (
        <>
          <div className="pop-in flex items-center gap-2 rounded-2xl border border-primary/40 bg-primary/8 py-1.5 ps-4 pe-1.5">
            <code className="ltr min-w-0 flex-1 text-start font-mono text-base font-semibold break-all select-all sm:text-lg">{secret}</code>
            <CopyButton value={secret} />
          </div>
          <Note kind="warn" className="mt-3">
            {t("initial.once")}
          </Note>
        </>
      ) : (
        <Button icon="visibility" onClick={reveal} busy={busy}>
          {t("initial.show")}
        </Button>
      )}
      {error && <p className="mt-2 text-sm text-danger">{errorText(error)}</p>}
    </div>
  );
}

export { InitialPassword };

/** A run, live: every step as it happens, the real error if one fails. */
export default function RunView({ runId, initial = null, onClose, onRetry, embedded = false }) {
  const t = useT();
  const [run, setRun] = useState(initial);
  const [now, setNow] = useState(Date.now());
  const live = run && (run.status === "queued" || run.status === "running");

  useEffect(() => {
    if (initial && (initial.status === "succeeded" || initial.status === "failed")) return undefined;
    return followRun(runId, setRun);
  }, [runId, initial]);
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);

  if (!run) {
    return (
      <div className="grid grid-cols-1 gap-3" aria-busy="true">
        <div className="skeleton h-8 w-1/2" />
        <div className="skeleton h-56" />
      </div>
    );
  }

  const done = run.steps.filter((s) => s.status === "done").length;
  const percent = run.status === "succeeded" ? 100 : Math.round(((done + (live ? 0.5 : 0)) / run.steps.length) * 100);
  const elapsed = Math.max(0, Math.round(((run.finishedAt || now) - (run.startedAt || run.createdAt)) / 1000));
  const failedStep = run.error?.step;
  const result = run.result;

  return (
    <div className="grid grid-cols-1 gap-5">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className={`min-w-0 flex-1 font-bold ${embedded ? "text-base" : "text-xl sm:text-2xl"}`}>{t(`run.${run.kind}.${run.status === "queued" ? "running" : run.status}`)}</h2>
          <span className="ltr text-sm tabular-nums text-text-muted" aria-live="off">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
        </div>
        <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="progress-bar" data-live={live} data-state={run.status} style={{ width: `${percent}%` }} />
        </div>
      </div>

      <ol className="grid grid-cols-1 gap-0.5" aria-live="polite">
        {run.steps.map((step) => (
          <StepRow key={step.id} step={step} kind={run.kind} />
        ))}
      </ol>

      {run.status === "failed" && (
        <div className="pop-in grid grid-cols-1 gap-3">
          <Note kind="bad">
            <div className="font-bold">{failedStep ? t("run.failedAt", { step: t(`steps.${failedStep}`) }) : t("run.failed")}</div>
            <div className="mt-1">{t(`runErrors.${run.error?.kind}`, run.error?.data, t("runErrors.other"))}</div>
            {run.error?.message && (
              <div className="ltr mt-2 rounded-lg bg-black/5 px-2.5 py-1.5 text-start font-mono text-xs break-words dark:bg-white/5" dir="ltr">
                {run.error.message}
              </div>
            )}
          </Note>
          <p className="flex items-start gap-2 text-sm text-text-muted">
            <Icon name="info" size={18} className="mt-1" /> {t(failedStep && ["worker", "domain", "health"].includes(failedStep) ? "run.partial" : "run.untouched")}
          </p>
          <div className="flex flex-wrap gap-2">
            {onRetry && (
              <Button icon="refresh" onClick={onRetry}>
                {t("run.retry")}
              </Button>
            )}
            {onClose && (
              <Button variant="ghost" onClick={onClose}>
                {t("common.back")}
              </Button>
            )}
          </div>
        </div>
      )}

      {run.status === "succeeded" && result && (
        <div className="pop-in grid grid-cols-1 gap-4">
          <Note kind="ok">
            <div className="font-bold">{t(`run.${run.kind}.done`)}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2">
              <a className="link ltr break-all" href={result.url} target="_blank" rel="noopener noreferrer">
                {result.url}
              </a>
              <span className="chip ltr">v{result.version}</span>
            </div>
          </Note>
          {result.hasInitialPassword && !embedded && <InitialPassword />}
          {!embedded && (
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-primary" href={result.url} target="_blank" rel="noopener noreferrer">
                <Icon name="open_in_new" size={20} /> {t("run.open")}
              </a>
              {onClose && (
                <Button variant="ghost" icon="dashboard" onClick={onClose}>
                  {t("run.toPanel")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
