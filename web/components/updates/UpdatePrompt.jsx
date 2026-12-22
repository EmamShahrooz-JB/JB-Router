import { useCallback, useEffect, useState } from "react";
import { navigate } from "../../lib/router.jsx";
import Modal from "@/shared/components/Modal";
import Button from "@/shared/components/Button";
import { ExternalLink, formatBytes, formatDateTime } from "../Panels.jsx";
import OwnerConfirm from "./OwnerConfirm.jsx";
import { ReleaseNotes, RunView, useRun } from "./RunView.jsx";
import { ACTIVE_STATUSES, dismissUpdate, installUpdate, loadUpdateStatus, setUpdateStatus, useUpdateStatus } from "@/shared/services/updatesClient.js";

/**
 * The update flow as a controlled dialog: release notes → password → live
 * progress → report. Nothing is installed unless "Update now" is pressed and
 * the password is confirmed; closing or "Not now" leaves the installation untouched.
 */
export function UpdateFlow({ isOpen, onClose, release, installed, readiness, initialRunId = null }) {
  const [confirming, setConfirming] = useState(false);
  const [runId, setRunId] = useState(initialRunId);
  const [postponing, setPostponing] = useState(false);

  useEffect(() => {
    if (isOpen) setRunId(initialRunId);
  }, [isOpen, initialRunId]);

  const { run, lost } = useRun(isOpen ? runId : null, {
    onFinished: () => loadUpdateStatus({ force: true }).catch(() => {}),
  });
  const active = runId && (!run || ACTIVE_STATUSES.includes(run.status));
  const succeeded = run?.status === "succeeded";

  const postpone = async () => {
    setPostponing(true);
    try {
      const dismissed = await dismissUpdate(release.version);
      setUpdateStatus((s) => (s ? { ...s, notify: false, dismissed } : s));
    } catch {
      // Postponing is a convenience; if it cannot be saved the dialog simply returns next time.
      setUpdateStatus((s) => (s ? { ...s, notify: false } : s));
    } finally {
      setPostponing(false);
      onClose();
    }
  };

  const start = async (password) => {
    const { run: started } = await installUpdate(release.version, password);
    setConfirming(false);
    setRunId(started.id);
    setUpdateStatus((s) => (s ? { ...s, notify: false, activeRun: { id: started.id, kind: "update", status: started.status } } : s));
  };

  if (!isOpen) return null;

  if (runId) {
    return (
      <Modal
        isOpen
        onClose={onClose}
        title={active ? `Updating to v${run?.toVersion || release?.version || ""}` : succeeded ? "Update report" : "Update did not complete"}
        size="xl"
        closeOnOverlay={false}
        footer={
          active ? (
            <Button variant="ghost" onClick={onClose}>Hide</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={() => { onClose(); navigate("/dashboard/versions"); }}>Version Management</Button>
              {succeeded ? <Button variant="primary" icon="refresh" onClick={() => window.location.reload()}>Reload dashboard</Button> : <Button variant="primary" onClick={onClose}>Close</Button>}
            </>
          )
        }
      >
        <RunView run={run} lost={lost} />
      </Modal>
    );
  }

  if (!release) return null;
  const blocked = !readiness?.canDeploy;

  return (
    <>
      <Modal
        isOpen={!confirming}
        onClose={onClose}
        title={`Version ${release.version} is available`}
        size="xl"
        closeOnOverlay={false}
        footer={
          <>
            <Button variant="ghost" onClick={postpone} loading={postponing}>Not now</Button>
            <Button variant="primary" icon="upgrade" onClick={() => setConfirming(true)} disabled={blocked}>Update now</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
            <span>Installed <span className="font-mono text-text-main">v{installed?.version}</span></span>
            <span aria-hidden="true">→</span>
            <span>New <span className="font-mono text-text-main">v{release.version}</span></span>
            {release.builtAt ? <span>Built {formatDateTime(release.builtAt)}</span> : null}
            <span>{formatBytes(release.bundleBytes)} download</span>
            {release.releaseUrl ? <ExternalLink href={release.releaseUrl}>Release page</ExternalLink> : null}
          </div>
          <ReleaseNotes changelog={release.changelog} changedFiles={release.changedFiles} />
          <div className="rounded-[14px] border border-border/60 bg-black/[0.02] p-3 text-xs text-text-muted dark:bg-white/[0.03]">
            <p className="mb-1 font-medium text-text-main">What happens when you update</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>The release is downloaded and its signature and checksums are verified. A release that fails is not installed.</li>
              <li>A snapshot of your settings and data is taken first. Secrets and variables stay as they are.</li>
              <li>The new version is published and checked. If a check fails, the previous version is restored automatically.</li>
              <li>You get a full report at the end.</li>
            </ul>
          </div>
          {blocked ? (
            <div role="alert" className="rounded-[14px] border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-text-main">
              <p className="font-medium">Updating from the dashboard is not set up yet</p>
              <ul className="mt-1 list-disc pl-5 text-text-muted">{(readiness?.problems || []).map((p) => <li key={p.code}>{p.message}</li>)}</ul>
              <p className="mt-1 text-text-muted">See docs/UPDATES.md in the repository.</p>
            </div>
          ) : null}
        </div>
      </Modal>
      <OwnerConfirm
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={start}
        title={`Install v${release.version}?`}
        confirmLabel="Install update"
        icon="upgrade"
      >
        JB-Router will be replaced with version <span className="font-mono text-text-main">{release.version}</span>. Requests keep being served during the switch.
      </OwnerConfirm>
    </>
  );
}

/** Mounted once in the dashboard shell: shows the dialog when a verified update is waiting. */
export default function UpdatePrompt() {
  const status = useUpdateStatus({ delayMs: 1500 });
  const [open, setOpen] = useState(false);
  const [seenVersion, setSeenVersion] = useState(null);

  useEffect(() => {
    if (status?.notify && status.release && seenVersion !== status.release.version) {
      // Never open on top of another dialog (a report, a confirmation); the
      // sidebar notice stays, and the prompt comes back on the next visit.
      if (typeof document !== "undefined" && document.querySelector('[role="dialog"]')) return;
      setSeenVersion(status.release.version);
      setOpen(true);
    }
  }, [status, seenVersion]);

  const close = useCallback(() => setOpen(false), []);
  if (!status) return null;
  return <UpdateFlow isOpen={open} onClose={close} release={status.release} installed={status.installed} readiness={status.readiness} />;
}
