import { useCallback, useEffect, useState } from "react";
import Modal from "@/shared/components/Modal";
import Button from "@/shared/components/Button";
import { Skeleton } from "../components/Loaders.jsx";
import { Panel, Row, Pill, ExternalLink, formatAgo, formatBytes, formatDateTime } from "../components/Panels.jsx";
import OwnerConfirm from "../components/updates/OwnerConfirm.jsx";
import { UpdateFlow } from "../components/updates/UpdatePrompt.jsx";
import { RunStatusPill, RunView, useRun } from "../components/updates/RunView.jsx";
import {
  ACTIVE_STATUSES, formatDuration, getRollbackPlan, getRun, listAudit, listBackups, listRuns, listVersions,
  loadUpdateStatus, recordRestore, restoreData, rollbackTo, shortId, useUpdateStatus,
} from "@/shared/services/updatesClient.js";

const AUDIT_LABELS = {
  "update.detected": "New version detected",
  "update.rejected": "Release rejected (verification failed)",
  "update.checked": "Checked for updates",
  "update.postponed": "Update postponed",
  "update.approved": "Update approved",
  "update.denied": "Update refused (wrong password)",
  "update.verification_failed": "Release failed verification",
  "update.deployed": "New version published",
  "update.succeeded": "Update succeeded",
  "update.failed": "Update failed",
  "update.auto_rollback": "Automatic rollback started",
  "update.rolled_back": "Previous version restored",
  "update.rollback_failed": "Automatic rollback failed",
  "rollback.approved": "Rollback approved",
  "rollback.denied": "Rollback refused (wrong password)",
  "rollback.deployed": "Rollback published",
  "rollback.succeeded": "Rollback succeeded",
  "rollback.failed": "Rollback failed",
  "rollback.auto_rollback": "Rollback undone automatically",
  "rollback.rolled_back": "Rollback undone, earlier version restored",
  "rollback.rollback_failed": "Undoing the rollback failed",
  "data.restore_requested": "Data restore requested",
  "data.restore.denied": "Data restore refused (wrong password)",
  "data.restored": "Data restored to a snapshot",
};
const OUTCOME_TONE = { ok: "ok", info: "muted", denied: "warn", failed: "bad", error: "bad" };

function ErrorNote({ children }) {
  return <p role="alert" className="rounded-[14px] border border-red-500/30 bg-red-500/5 p-3 text-xs text-red-700 dark:text-red-400">{children}</p>;
}

function Empty({ children }) {
  return <p className="py-4 text-center text-xs text-text-muted">{children}</p>;
}

function StatusPanel({ status, onCheck, checking, onUpdate, onOpenRun }) {
  const { installed, release, readiness, branch } = status;
  let state;
  if (status.releaseState === "off") state = { tone: "muted", icon: "notifications_off", text: "Update check is turned off" };
  else if (status.releaseState === "available") state = { tone: "ok", icon: "upgrade", text: `Version ${release.version} is available` };
  else if (status.releaseState === "rejected") state = { tone: "bad", icon: "gpp_bad", text: "A release was found but failed verification" };
  else if (status.releaseState === "error") state = { tone: "warn", icon: "cloud_off", text: "Could not check for updates" };
  else if (status.releaseState === "none") state = { tone: "muted", icon: "inventory_2", text: "No signed release published yet" };
  else if (status.releaseState === "ahead") state = { tone: "info", icon: "science", text: "Running a newer build than the latest release" };
  else if (status.releaseState === "up_to_date") state = { tone: "ok", icon: "check_circle", text: "You are on the latest version" };
  else state = { tone: "muted", icon: "help", text: "Not checked yet" };
  const newer = branch ? (branch.ahead ?? branch.atLeast ?? 0) : 0;

  return (
    <Panel
      title="Installed version"
      icon="deployed_code"
      action={
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" icon="refresh" onClick={onCheck} loading={checking} disabled={status.releaseState === "off"}>Check now</Button>
          {status.available && !status.activeRun ? <Button variant="primary" size="sm" icon="upgrade" onClick={onUpdate}>Update</Button> : null}
        </div>
      }
    >
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Installed</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-text-main">v{installed.version}</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Latest verified release</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-text-main">{release ? `v${release.version}` : "—"}</p>
        </div>
        <div className="pb-1"><Pill tone={state.tone} icon={state.icon}>{state.text}</Pill></div>
      </div>

      {status.activeRun ? (
        <button type="button" onClick={() => onOpenRun(status.activeRun.id)} className="jb-press jb-focus mt-4 flex w-full items-center gap-2 rounded-[14px] border border-blue-500/30 bg-blue-500/5 p-3 text-left text-sm text-text-main">
          <span aria-hidden="true" className="material-symbols-outlined jb-spin text-[18px] text-primary">progress_activity</span>
          <span className="flex-1">{status.activeRun.kind === "update" ? "An update is in progress" : "A rollback is in progress"}</span>
          <span className="text-xs text-primary">Show progress</span>
        </button>
      ) : null}

      {status.dismissed ? <p className="mt-3 text-xs text-text-muted">You chose “Not now” for v{status.dismissed.version}. The reminder returns {formatDateTime(status.dismissed.until)}; you can still update from here at any time.</p> : null}
      {status.releaseNote ? <p className="mt-3 break-words text-xs text-text-muted">{status.releaseNote}</p> : null}

      {!readiness.canDeploy ? (
        <div className="mt-4 rounded-[14px] border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
          <p className="font-medium text-text-main">Updating and rolling back from the dashboard is not set up</p>
          <ul className="mt-1 list-disc pl-5 text-text-muted">{readiness.problems.map((p) => <li key={p.code}>{p.message}</li>)}</ul>
          <p className="mt-1 text-text-muted">The steps are in docs/UPDATES.md. Until then, update with <code className="font-mono text-text-main">npm run deploy</code>.</p>
        </div>
      ) : null}

      <dl className="mt-3">
        <Row label="Commit" mono>{installed.commit || "—"}</Row>
        <Row label="Built">{formatDateTime(installed.buildTime)}</Row>
        <Row label="Cloudflare version" mono>{installed.cfVersionId || "—"}</Row>
        <Row label="Last checked">{status.checkedAt ? formatAgo(status.checkedAt) : "—"}</Row>
        {release ? <Row label="Release signed by" mono>{status.signedBy || "—"}</Row> : null}
        {release?.releaseUrl ? <Row label="Release page"><ExternalLink href={release.releaseUrl}>{release.tag}</ExternalLink></Row> : null}
        {status.error ? <Row label="Check error">{String(status.error)}</Row> : null}
      </dl>

      {newer > 0 ? (
        <div className="mt-3 rounded-[14px] border border-border/60 p-3 text-xs">
          <p className="font-medium text-text-main">
            {branch.ahead == null ? `At least ${newer}` : newer} newer commit{newer === 1 ? "" : "s"} on {branch.branch || "main"}
          </p>
          <p className="mt-0.5 text-text-muted">Commits become installable once they are published as a signed release. Unreleased commits are never installed.</p>
          <ul className="mt-2 space-y-1">
            {(branch.commits || []).slice(0, 6).map((c) => (
              <li key={c.sha} className="flex gap-2"><span className="shrink-0 font-mono text-text-muted">{c.sha}</span><span className="min-w-0 break-words text-text-main">{c.title}</span></li>
            ))}
          </ul>
          {branch.compareUrl ? <p className="mt-2"><ExternalLink href={branch.compareUrl}>Compare on GitHub</ExternalLink></p> : null}
        </div>
      ) : null}
    </Panel>
  );
}

function VersionsPanel({ data, error, busy, onRollback }) {
  return (
    <Panel title="Version history" icon="history">
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!data && !error ? <div className="flex flex-col gap-2"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : null}
      {data?.note ? <p className="mb-2 text-xs text-text-muted">{data.note}</p> : null}
      {data && data.versions.length === 0 ? <Empty>No versions recorded yet.</Empty> : null}
      {data && data.versions.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {data.versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-text-main">{v.appVersion ? `v${v.appVersion}` : "Unlabelled build"}</span>
                  {v.number != null ? <span className="font-mono text-[11px] text-text-muted">#{v.number}</span> : null}
                  {v.current ? <Pill tone="ok" icon="radio_button_checked">Running now</Pill> : null}
                  {v.healthyAt ? <Pill tone="muted" icon="verified">Passed checks</Pill> : null}
                </div>
                <p className="mt-0.5 break-words text-xs text-text-muted">
                  <span className="font-mono">{shortId(v.id)}</span>
                  {v.commit ? <> · commit <span className="font-mono">{String(v.commit).slice(0, 7)}</span></> : null}
                  {" · "}created {formatDateTime(v.createdOn)}
                  {v.lastDeployedAt ? <> · last published {formatDateTime(v.lastDeployedAt)}</> : null}
                  {v.origin ? <> · via {v.origin}</> : null}
                </p>
              </div>
              {v.canRollback ? <Button variant="outline" size="sm" icon="undo" onClick={() => onRollback(v)} loading={busy === v.id} disabled={Boolean(busy)}>Roll back</Button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {data?.source === "cloudflare" ? <p className="mt-2 text-[11px] text-text-muted">Cloudflare keeps the most recent versions only; very old ones may no longer be available. “Unlabelled build” means the version was published before this installation started recording version numbers.</p> : null}
    </Panel>
  );
}

function RunsPanel({ runs, error, onOpen }) {
  return (
    <Panel title="Updates and rollbacks" icon="receipt_long">
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!runs && !error ? <Skeleton className="h-16" /> : null}
      {runs && runs.length === 0 ? <Empty>Nothing has been installed or rolled back from the dashboard yet.</Empty> : null}
      {runs && runs.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {runs.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)} className="jb-focus flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] py-2.5 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
                <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-muted">{r.kind === "update" ? "upgrade" : "undo"}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-text-main">
                    {r.kind === "update" ? "Update" : "Rollback"}{" "}
                    <span className="font-mono text-xs">{r.fromVersion ? `v${r.fromVersion}` : "—"} → {r.toVersion ? `v${r.toVersion}` : "—"}</span>
                  </p>
                  <p className="break-words text-xs text-text-muted">
                    {formatDateTime(r.startedAt)}{r.durationMs != null ? ` · ${formatDuration(r.durationMs)}` : ""}
                    {r.failure?.message ? ` · ${r.failure.message}` : ""}
                  </p>
                </div>
                <RunStatusPill status={r.status} />
                <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-muted">chevron_right</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

function BackupsPanel({ backups, error, onRestore }) {
  return (
    <Panel title="Data snapshots" icon="backup">
      <p className="mb-2 text-xs text-text-muted">A snapshot of settings and data is taken before every update and rollback. Code rollbacks never touch your data; restoring a snapshot is a separate, deliberate step.</p>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!backups && !error ? <Skeleton className="h-12" /> : null}
      {backups && backups.length === 0 ? <Empty>No snapshots yet.</Empty> : null}
      {backups && backups.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {backups.map((b) => (
            <li key={b.runId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-text-main">Before run <span className="font-mono text-xs">{shortId(b.runId)}</span></p>
                <p className="text-xs text-text-muted">
                  {formatDateTime(b.createdAt)} · {formatBytes(b.bytes)}
                  {b.tables ? ` · ${Object.values(b.tables).reduce((a, n) => a + (Number(n) || 0), 0)} rows in ${Object.keys(b.tables).length} tables` : ""}
                </p>
              </div>
              {b.hasBookmark ? <Button variant="outline" size="sm" icon="settings_backup_restore" onClick={() => onRestore(b)}>Restore data</Button> : <Pill>Not restorable in place</Pill>}
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

function AuditPanel({ entries, error, onMore, hasMore, loading }) {
  return (
    <Panel title="Audit log" icon="policy">
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!entries && !error ? <Skeleton className="h-16" /> : null}
      {entries && entries.length === 0 ? <Empty>No entries yet.</Empty> : null}
      {entries && entries.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-xs">
              <span className="w-36 shrink-0 text-text-muted">{formatDateTime(e.at)}</span>
              <div className="min-w-0 flex-1">
                <p className="text-text-main">
                  {AUDIT_LABELS[e.action] || e.action}
                  {e.target ? <span className="font-mono text-text-muted"> · {String(e.target).length > 20 ? shortId(e.target) : e.target}</span> : null}
                </p>
                <p className="break-words text-text-muted">
                  {e.actor || "system"}{e.ip ? ` · ${e.ip}` : ""}
                  {e.data?.reason ? ` · ${e.data.reason}` : ""}
                  {e.data?.message ? ` · ${e.data.message}` : ""}
                </p>
              </div>
              <Pill tone={OUTCOME_TONE[e.outcome] || "muted"}>{e.outcome}</Pill>
            </li>
          ))}
        </ul>
      ) : null}
      {hasMore ? <div className="mt-2 flex justify-center"><Button variant="ghost" size="sm" onClick={onMore} loading={loading}>Show older entries</Button></div> : null}
      <p className="mt-2 text-[11px] text-text-muted">Entries cannot be edited or deleted from the dashboard. The newest 2,000 are kept.</p>
    </Panel>
  );
}

function RunModal({ runId, onClose, onFinished }) {
  const { run, lost } = useRun(runId, { onFinished });
  const active = run && ACTIVE_STATUSES.includes(run.status);
  const changedCode = run && ["succeeded", "rolled_back"].includes(run.status) && run.finishedAt && Date.now() - Date.parse(run.finishedAt) < 10 * 60 * 1000;
  return (
    <Modal
      isOpen={Boolean(runId)}
      onClose={onClose}
      title={!run ? "Run" : `${run.kind === "update" ? "Update" : "Rollback"} ${active ? "in progress" : "report"}`}
      size="xl"
      closeOnOverlay={!active}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{active ? "Hide" : "Close"}</Button>
          {changedCode ? <Button variant="primary" icon="refresh" onClick={() => window.location.reload()}>Reload dashboard</Button> : null}
        </>
      }
    >
      <RunView run={run} lost={lost} />
    </Modal>
  );
}

export default function VersionsPage() {
  const status = useUpdateStatus();
  const [statusError, setStatusError] = useState("");
  const [checking, setChecking] = useState(false);
  const [versions, setVersions] = useState({ data: null, error: "" });
  const [runs, setRuns] = useState({ data: null, error: "" });
  const [backups, setBackups] = useState({ data: null, error: "" });
  const [auditState, setAuditState] = useState({ data: null, error: "", hasMore: false, loading: false });
  const [updateOpen, setUpdateOpen] = useState(false);
  const [openRun, setOpenRun] = useState(null);
  const [planning, setPlanning] = useState(null);
  const [plan, setPlan] = useState(null);
  const [planError, setPlanError] = useState("");
  const [restoring, setRestoring] = useState(null);
  const [restoreNote, setRestoreNote] = useState("");

  const settle = (setter) => (promise, pick) =>
    promise.then((d) => setter({ data: pick(d), error: "" })).catch((e) => setter((prev) => ({ ...prev, error: e?.message || "Could not load" })));

  const reload = useCallback(() => {
    loadUpdateStatus({ force: true }).then(() => setStatusError("")).catch((e) => setStatusError(e?.message || "Could not load the update status"));
    settle(setVersions)(listVersions(), (d) => d);
    settle(setRuns)(listRuns(), (d) => d.runs);
    settle(setBackups)(listBackups(), (d) => d.backups);
    listAudit()
      .then((d) => setAuditState({ data: d.entries, error: "", hasMore: d.entries.length === 50, loading: false }))
      .catch((e) => setAuditState((prev) => ({ ...prev, error: e?.message || "Could not load", loading: false })));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const check = async () => {
    setChecking(true);
    try {
      await loadUpdateStatus({ refresh: true });
      setStatusError("");
      listAudit().then((d) => setAuditState({ data: d.entries, error: "", hasMore: d.entries.length === 50, loading: false })).catch(() => {});
    } catch (e) {
      setStatusError(e?.message || "The check failed");
    } finally {
      setChecking(false);
    }
  };

  const moreAudit = async () => {
    const last = auditState.data?.[auditState.data.length - 1];
    if (!last) return;
    setAuditState((s) => ({ ...s, loading: true }));
    try {
      const d = await listAudit(last.id);
      setAuditState((s) => ({ data: [...(s.data || []), ...d.entries], error: "", hasMore: d.entries.length === 50, loading: false }));
    } catch (e) {
      setAuditState((s) => ({ ...s, error: e?.message || "Could not load", loading: false }));
    }
  };

  const askRollback = async (version) => {
    setPlanning(version.id);
    setPlanError("");
    try {
      setPlan({ ...(await getRollbackPlan(version.id)), version });
    } catch (e) {
      setPlanError(e?.message || "Could not prepare the rollback");
    } finally {
      setPlanning(null);
    }
  };

  const doRollback = async (password, { acknowledged }) => {
    const { run } = await rollbackTo(plan.targetId, password, acknowledged);
    setPlan(null);
    setOpenRun(run.id);
  };

  const doRestore = async (password) => {
    const target = restoring;
    await restoreData(target.runId, password);
    setRestoring(null);
    setRestoreNote("Restoring the database to the snapshot. The dashboard reloads in a few seconds…");
    // The Durable Object restarts on the snapshot; record the action afterwards because the restore discards newer audit entries.
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        await recordRestore({ runId: target.runId, createdAt: target.createdAt }, password);
        break;
      } catch (e) {
        if (e?.code === "invalid_password") break;
      }
    }
    window.location.reload();
  };

  const closeRun = () => {
    setOpenRun(null);
    reload();
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4 pb-10">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-text-main">Version Management</h1>
        <p className="mt-1 text-sm text-text-muted">Install signed releases, go back to an earlier version, and review what every change did. Nothing here runs without your confirmation.</p>
      </header>

      {statusError ? <ErrorNote>{statusError}</ErrorNote> : null}
      {restoreNote ? <p role="status" className="rounded-[14px] border border-blue-500/30 bg-blue-500/5 p-3 text-xs text-text-main">{restoreNote}</p> : null}
      {status ? (
        <StatusPanel status={status} onCheck={check} checking={checking} onUpdate={() => setUpdateOpen(true)} onOpenRun={setOpenRun} />
      ) : !statusError ? (
        <Skeleton className="h-56 rounded-[20px]" />
      ) : null}

      {planError ? <ErrorNote>{planError}</ErrorNote> : null}
      <VersionsPanel data={versions.data} error={versions.error} busy={planning} onRollback={askRollback} />
      <RunsPanel runs={runs.data} error={runs.error} onOpen={setOpenRun} />
      <BackupsPanel backups={backups.data} error={backups.error} onRestore={setRestoring} />
      <AuditPanel entries={auditState.data} error={auditState.error} hasMore={auditState.hasMore} loading={auditState.loading} onMore={moreAudit} />

      {status ? <UpdateFlow isOpen={updateOpen} onClose={() => { setUpdateOpen(false); reload(); }} release={status.release} installed={status.installed} readiness={status.readiness} /> : null}
      {openRun ? <RunModal runId={openRun} onClose={closeRun} onFinished={() => reload()} /> : null}

      <OwnerConfirm
        isOpen={Boolean(plan) && plan.blockers.length === 0}
        onClose={() => setPlan(null)}
        onConfirm={doRollback}
        title={plan ? `Roll back to ${plan.appVersion ? `v${plan.appVersion}` : `build #${plan.targetNumber}`}?` : ""}
        confirmLabel="Roll back"
        tone="danger"
        icon="undo"
        acknowledgement={
          plan?.requiresAcknowledgement
            ? plan.legacy
              ? "I understand this build was published before version tracking existed, so it cannot report back on its own. If it does not answer, the edge watchdog of the current version cannot help and I may have to publish again with npm run deploy."
              : "I understand this restores the secrets and variables that version had at the time. Anything I changed since then is replaced."
            : undefined
        }
      >
        {plan ? (
          <div className="flex flex-col gap-2">
            <p>{plan.explanation}</p>
            {plan.bindingChanges?.length ? (
              <div>
                <p className="font-medium text-text-main">Differences between the two versions</p>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {plan.bindingChanges.slice(0, 12).map((b) => <li key={b.name}><span className="font-mono">{b.name}</span>: {b.change}</li>)}
                </ul>
              </div>
            ) : null}
            <p className="text-xs">Your stored data is not changed. A snapshot is taken first, and if the older version fails its checks the current one is put back.</p>
          </div>
        ) : null}
      </OwnerConfirm>

      <Modal isOpen={Boolean(plan) && plan.blockers.length > 0} onClose={() => setPlan(null)} title="This version cannot be restored" size="md" footer={<Button variant="primary" onClick={() => setPlan(null)}>Close</Button>}>
        <ul className="list-disc pl-5 text-sm text-text-muted">{(plan?.blockers || []).map((b, i) => <li key={i}>{b}</li>)}</ul>
      </Modal>

      <OwnerConfirm
        isOpen={Boolean(restoring)}
        onClose={() => setRestoring(null)}
        onConfirm={doRestore}
        title="Restore data to this snapshot?"
        confirmLabel="Restore data"
        tone="danger"
        icon="settings_backup_restore"
        typeToConfirm="RESTORE"
      >
        {restoring ? (
          <p>
            The database goes back to how it was on <span className="text-text-main">{formatDateTime(restoring.createdAt)}</span>. Everything saved after that moment is discarded: provider connections, API keys, settings, usage and history. The running code version does not change.
          </p>
        ) : null}
      </OwnerConfirm>
    </div>
  );
}
