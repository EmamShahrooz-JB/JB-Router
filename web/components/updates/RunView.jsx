import { useEffect, useRef, useState } from "react";
import { Pill, formatBytes, formatDateTime } from "../Panels.jsx";
import { ACTIVE_STATUSES, RUN_STATUS, formatDuration, getRun, shortId } from "@/shared/services/updatesClient.js";

const STEP_ICON = {
  pending: { icon: "radio_button_unchecked", cls: "text-text-muted/60" },
  running: { icon: "progress_activity", cls: "text-primary jb-spin" },
  done: { icon: "check_circle", cls: "text-green-600 dark:text-green-400" },
  failed: { icon: "cancel", cls: "text-red-600 dark:text-red-400" },
  skipped: { icon: "remove_circle_outline", cls: "text-text-muted/60" },
};

/**
 * Follows one run until it ends. The Worker restarts while a new version takes
 * over, so a few failed polls in a row are expected and not shown as an error.
 */
export function useRun(runId, { onFinished } = {}) {
  const [run, setRun] = useState(null);
  const [lost, setLost] = useState(false);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => {
    if (!runId) {
      setRun(null);
      return undefined;
    }
    let active = true;
    let timer;
    let failures = 0;
    const poll = async () => {
      try {
        const data = await getRun(runId);
        if (!active) return;
        failures = 0;
        setLost(false);
        setRun(data.run);
        if (!ACTIVE_STATUSES.includes(data.run.status)) {
          finishedRef.current?.(data.run);
          return;
        }
      } catch (error) {
        if (!active) return;
        if (error?.status === 404) {
          setLost(true);
          return;
        }
        failures += 1;
        if (failures >= 8) setLost(true);
      }
      timer = setTimeout(poll, 2500);
    };
    poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId]);

  return { run, lost };
}

export function RunStatusPill({ status }) {
  const meta = RUN_STATUS[status] || { tone: "muted", icon: "help", label: status };
  return <Pill tone={meta.tone} icon={ACTIVE_STATUSES.includes(status) ? undefined : meta.icon}>{meta.label}</Pill>;
}

export function StepList({ steps }) {
  return (
    <ol className="flex flex-col gap-1.5">
      {steps.map((s) => {
        const meta = STEP_ICON[s.status] || STEP_ICON.pending;
        const ms = s.ms ?? (s.startedAt && s.finishedAt ? Date.parse(s.finishedAt) - Date.parse(s.startedAt) : null);
        return (
          <li key={s.id} className="flex items-start gap-2.5 text-sm">
            <span aria-hidden="true" className={`material-symbols-outlined mt-0.5 text-[17px] ${meta.cls}`}>{meta.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className={s.status === "pending" || s.status === "skipped" ? "text-text-muted" : "text-text-main"}>{s.title}</span>
                {ms != null && s.status !== "skipped" ? <span className="shrink-0 font-mono text-[11px] text-text-muted">{formatDuration(ms)}</span> : null}
              </div>
              {s.detail && typeof s.detail === "string" ? <p className="break-words text-xs text-text-muted">{s.detail}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ChangeList({ title, icon, tone, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <h4 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-text-main">
        <span aria-hidden="true" className={`material-symbols-outlined text-[15px] ${tone}`}>{icon}</span>
        {title}
      </h4>
      <ul className="list-disc space-y-0.5 pl-6 text-xs text-text-muted">
        {items.map((item, i) => <li key={i} className="break-words">{item}</li>)}
      </ul>
    </div>
  );
}

/** Release notes as carried by the signed manifest. Used before and after an update. */
export function ReleaseNotes({ changelog, changedFiles, compact = false }) {
  if (!changelog) return null;
  const empty = !changelog.summary && !["added", "fixed", "changed", "security", "knownIssues", "other"].some((k) => changelog[k]?.length);
  return (
    <div className="flex flex-col gap-3">
      {changelog.summary ? <p className="whitespace-pre-wrap text-sm text-text-main">{changelog.summary}</p> : null}
      {empty ? <p className="text-xs text-text-muted">This release has no written notes.</p> : null}
      <ChangeList title="New" icon="add_circle" tone="text-green-600 dark:text-green-400" items={changelog.added} />
      <ChangeList title="Fixed" icon="build_circle" tone="text-blue-600 dark:text-blue-400" items={changelog.fixed} />
      <ChangeList title="Changed" icon="change_circle" tone="text-text-muted" items={[...(changelog.changed || []), ...(changelog.other || [])]} />
      <ChangeList title="Security" icon="shield" tone="text-amber-600 dark:text-amber-400" items={changelog.security} />
      <ChangeList title="Known issues" icon="warning" tone="text-amber-600 dark:text-amber-400" items={changelog.knownIssues} />
      {!compact && changedFiles?.total ? (
        <div>
          <h4 className="mb-1 text-xs font-semibold text-text-main">Changed files: {changedFiles.total}{changedFiles.since ? ` since ${changedFiles.since}` : ""}</h4>
          <div className="flex flex-wrap gap-1.5">
            {(changedFiles.areas || []).map((a) => <Pill key={a.area}>{a.area}: {a.files}</Pill>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CheckTable({ title, checks }) {
  if (!checks?.length) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-semibold text-text-main">{title}</h4>
      <ul className="divide-y divide-border/60 rounded-[14px] border border-border/60">
        {checks.map((c) => (
          <li key={c.id} className="flex items-start gap-2.5 px-3 py-2 text-xs">
            <span aria-hidden="true" className={`material-symbols-outlined mt-px text-[15px] ${c.status === "passed" ? "text-green-600 dark:text-green-400" : c.status === "failed" ? "text-red-600 dark:text-red-400" : "text-text-muted"}`}>
              {c.status === "passed" ? "check_circle" : c.status === "failed" ? "cancel" : "remove_circle_outline"}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-text-main">{c.title}{c.critical ? "" : <span className="text-text-muted"> (informational)</span>}</p>
              {c.detail ? <p className="break-words text-text-muted">{c.detail}</p> : null}
            </div>
            <span className="shrink-0 font-mono text-[11px] text-text-muted">{c.status === "skipped" ? "skipped" : formatDuration(c.ms)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Fact({ label, children }) {
  return (
    <div className="rounded-[14px] border border-border/60 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wider text-text-muted">{label}</p>
      <p className="break-words font-mono text-xs text-text-main">{children}</p>
    </div>
  );
}

/** The full written report of a finished run. Every value comes from the run record, nothing is assumed. */
export function RunReport({ report }) {
  if (!report) return null;
  const isUpdate = report.kind === "update";
  return (
    <div className="flex flex-col gap-4">
      {report.failure ? (
        <div role="alert" className="rounded-[14px] border border-red-500/30 bg-red-500/5 p-3 text-sm">
          <p className="font-semibold text-red-700 dark:text-red-400">
            Failed at: {report.steps.find((s) => s.id === report.failure.step)?.title || report.failure.step || "unknown step"}
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-text-main">{report.failure.message}</p>
          {report.failure.code ? <p className="mt-1 font-mono text-[11px] text-text-muted">code: {report.failure.code}</p> : null}
        </div>
      ) : null}

      {report.rollback ? (
        <div className={`rounded-[14px] border p-3 text-xs ${report.status === "rolled_back" ? "border-amber-500/30 bg-amber-500/5" : "border-red-500/30 bg-red-500/5"}`}>
          <p className="font-semibold text-text-main">
            {report.status === "rolled_back" ? "The previous version was restored automatically" : report.status === "rollback_failed" ? "Automatic rollback did not complete" : "Automatic rollback"}
            {report.rollback.by === "watchdog" ? " by the edge watchdog" : ""}
          </p>
          {report.rollback.reason ? <p className="mt-1 break-words text-text-muted">Reason: {report.rollback.reason}</p> : null}
          {report.rollback.error ? <p className="mt-1 break-words text-red-700 dark:text-red-400">{report.rollback.error}</p> : null}
          {report.rollback.health ? <p className="mt-1 text-text-muted">Checks after restoring: {report.rollback.health.passed} passed, {report.rollback.health.failed} failed.</p> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fact label="Previous version">{report.previousVersion ? `v${report.previousVersion}` : "—"}</Fact>
        <Fact label={isUpdate ? "New version" : "Target version"}>{report.newVersion ? `v${report.newVersion}` : "—"}</Fact>
        <Fact label="Duration">{formatDuration(report.durationMs)}</Fact>
        <Fact label="Finished">{formatDateTime(report.finishedAt)}</Fact>
        <Fact label="Previous Cloudflare version">{shortId(report.previousCfVersion)}</Fact>
        <Fact label="New Cloudflare version">{shortId(report.newCfVersion)}</Fact>
        <Fact label="Data snapshot">{report.backup ? `${formatBytes(report.backup.bytes)}${report.backup.hasBookmark ? ", restorable" : ""}` : "not taken"}</Fact>
        <Fact label="Secrets and variables kept">{report.preserved ? report.preserved.secretsAndVariables : "—"}</Fact>
      </div>

      {report.healthSummary ? (
        <p className="text-xs text-text-muted">
          Checks after publishing: <span className="font-medium text-text-main">{report.healthSummary.passed} passed</span>, {report.healthSummary.failed} failed, {report.healthSummary.skipped} skipped.
        </p>
      ) : (
        <p className="text-xs text-text-muted">{report.newCfVersion ? "The published version never started, so it could not check itself." : "No checks were run because nothing was published."}</p>
      )}
      <CheckTable title="Health check" checks={report.healthChecks} />
      <CheckTable title="Service check" checks={report.serviceChecks} />
      <CheckTable title="Checks on the restored version" checks={report.rollback?.checks} />

      {isUpdate ? (
        <div>
          <h4 className="mb-1.5 text-xs font-semibold text-text-main">{report.status === "succeeded" ? "What changed in this version" : "What this version would have changed"}</h4>
          <ReleaseNotes changelog={{ summary: report.summary, added: report.added, fixed: report.fixed, changed: report.changed, security: report.security, knownIssues: report.knownIssues }} changedFiles={report.changedFiles} />
        </div>
      ) : null}

      <div>
        <h4 className="mb-1.5 text-xs font-semibold text-text-main">Steps</h4>
        <StepList steps={report.steps} />
      </div>

      {report.notes?.length ? (
        <ul className="list-disc pl-5 text-xs text-text-muted">{report.notes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul>
      ) : null}
    </div>
  );
}

/** Live progress while a run is active, the report once it has ended. */
export function RunView({ run, lost }) {
  if (!run) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-text-muted">
        <span aria-hidden="true" className="material-symbols-outlined jb-spin text-[18px]">progress_activity</span>
        {lost ? "The run could not be loaded." : "Starting…"}
      </div>
    );
  }
  const active = ACTIVE_STATUSES.includes(run.status);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <RunStatusPill status={run.status} />
        <span className="font-mono text-xs text-text-muted">
          {run.fromVersion ? `v${run.fromVersion}` : "—"} → {run.toVersion ? `v${run.toVersion}` : "—"}
        </span>
        {active ? <span aria-hidden="true" className="material-symbols-outlined jb-spin text-[16px] text-primary">progress_activity</span> : null}
      </div>
      {active ? (
        <>
          <StepList steps={run.steps} />
          <p className="text-xs text-text-muted">
            {run.status === "verifying" || run.status === "rolling_back"
              ? "The dashboard may pause for a few seconds while the other version takes over. This page keeps following the run."
              : "You can leave this page. The run continues on the server and its report is kept under Version Management."}
          </p>
          {lost ? <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">The server has not answered for a while. Still trying…</p> : null}
        </>
      ) : (
        <RunReport report={run.report} />
      )}
    </div>
  );
}
