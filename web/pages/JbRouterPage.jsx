import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import BrandMark from "@/shared/components/BrandMark";
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { fetchSystemInfo } from "../lib/session.js";
import { Skeleton } from "../components/Loaders.jsx";
import { Panel, Row, Pill, ExternalLink, formatAgo, formatBytes, formatDateTime, formatInterval } from "../components/Panels.jsx";

const JOB_LABELS = {
  "token-refresh": "Refresh provider tokens",
  "quota-auto-ping": "Quota auto-ping",
  retention: "Trim old usage and logs",
  "connection-cleanup": "Clean up stale connections",
  "model-catalog-sync": "Sync model catalog",
};

const FEATURE_LABELS = {
  outboundSocketProxy: "Outbound HTTP / SOCKS5 proxy",
  oidcSso: "OIDC single sign-on",
  samlSso: "SAML single sign-on",
  localOAuthCallback: "Automatic OAuth callback on localhost",
  credentialAutoImport: "Import credentials from local apps",
  cliToolAutoConfig: "Write CLI tool config files",
  mitmProxy: "MITM proxy for IDEs",
  tunnel: "Built-in tunnel",
};

const SECRET_SOURCE = {
  env: { tone: "ok", label: "Cloudflare secret" },
  generated: { tone: "info", label: "Generated, stored in the database" },
  missing: { tone: "bad", label: "Not set" },
};

function VersionPanel({ version, onCheck, checking }) {
  const disabled = version.updateCheck !== "enabled";
  let state;
  if (disabled) state = { tone: "muted", icon: "notifications_off", text: "Update check is turned off" };
  else if (version.error) state = { tone: "warn", icon: "cloud_off", text: "Could not check for updates" };
  else if (version.hasUpdate) state = { tone: "ok", icon: "upgrade", text: `Version ${version.latestVersion} is available` };
  else state = { tone: "ok", icon: "check_circle", text: "You are on the latest version" };

  return (
    <Panel
      title="Version"
      icon="deployed_code"
      action={
        <button type="button" onClick={onCheck} disabled={checking || disabled} className="jb-press jb-focus flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-text-main hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/10">
          <span aria-hidden="true" className={`material-symbols-outlined text-[15px] ${checking ? "jb-spin" : ""}`}>refresh</span>
          {checking ? "Checking…" : "Check now"}
        </button>
      }
    >
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Installed</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-text-main">v{version.installedVersion}</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-text-muted">Latest release</p>
          <p className="font-mono text-2xl font-semibold tracking-tight text-text-main">{version.latestVersion ? `v${version.latestVersion}` : "—"}</p>
        </div>
        <div className="pb-1"><Pill tone={state.tone} icon={state.icon}>{state.text}</Pill></div>
      </div>

      <div className="jb-fade-in mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border/60 p-3 text-sm">
        <p className="min-w-0 text-xs text-text-muted">
          {version.hasUpdate ? "Read what changed and install it when you are ready. Nothing is installed without your confirmation." : "Install updates, go back to an earlier version and read update reports."}
        </p>
        <Link href="/dashboard/versions" className="jb-press jb-focus flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium text-text-main hover:bg-black/5 dark:hover:bg-white/10">
          <span aria-hidden="true" className="material-symbols-outlined text-[15px]">history</span>
          Version Management
        </Link>
      </div>

      <dl className="mt-3">
        <Row label="Last checked">{disabled ? "—" : `${formatAgo(version.checkedAt)}`}</Row>
        {version.publishedAt && <Row label="Latest published">{formatDateTime(version.publishedAt)}</Row>}
        {version.error && <Row label="Check error">{String(version.error)}</Row>}
      </dl>
    </Panel>
  );
}

export default function JbRouterPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  const load = useCallback(async (refresh = false) => {
    try {
      if (refresh) setChecking(true);
      setData(await fetchSystemInfo({ force: true, refresh }));
      setError("");
    } catch {
      setError("Could not load the system status.");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);

  if (error && !data) {
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <span aria-hidden="true" className="material-symbols-outlined text-[32px] text-red-500">error</span>
        <p className="text-sm text-text-muted">{error}</p>
        <button type="button" onClick={() => load(false)} className="jb-press jb-focus rounded-full bg-primary px-4 py-2 text-sm font-medium text-white">Retry</button>
      </div>
    );
  }

  if (!data) {
    return (
      <div role="status" aria-label="Loading system status" className="mx-auto grid w-full max-w-5xl gap-4 lg:grid-cols-2">
        <Skeleton className="h-28 lg:col-span-2" />
        <Skeleton className="h-56" /><Skeleton className="h-56" /><Skeleton className="h-48" /><Skeleton className="h-48" />
      </div>
    );
  }

  const { version, runtime, storage, jobs = [], secrets = [], config = {}, features = {}, unsupportedProviders = {} } = data;
  const failedJobs = jobs.filter((j) => j.lastStatus && j.lastStatus !== "ok");
  const missingSecrets = secrets.filter((s) => s.source === "missing" && s.required);
  const healthy = failedJobs.length === 0 && missingSecrets.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      {/* Hero */}
      <section className="flex flex-col gap-4 rounded-[24px] lg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <BrandMark size={52} className="shrink-0 rounded-[16px] shadow-md ring-1 ring-black/5 dark:ring-white/10" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-text-main">{APP_INFO.name}</h1>
              <span className="rounded-full bg-black/5 px-2 py-0.5 font-mono text-[11px] text-text-muted dark:bg-white/10">v{version.installedVersion}</span>
            </div>
            <p className="text-sm text-text-muted">{APP_INFO.tagline}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`size-2 rounded-full jb-live-dot ${healthy ? "bg-green-500 text-green-500" : "bg-amber-500 text-amber-500"}`} aria-hidden="true" />
          <span className="text-sm font-medium text-text-main">{healthy ? "All systems running" : "Needs attention"}</span>
        </div>
      </section>

      <div className="jb-stagger grid gap-4 lg:grid-cols-2">
        <VersionPanel version={version} onCheck={() => load(true)} checking={checking} />

        <Panel title="Runtime" icon="memory">
          <dl>
            <Row label="Platform">{runtime.platform}</Row>
            <Row label="Runtime">{runtime.runtime}</Row>
            <Row label="Storage">{runtime.storage}</Row>
            <Row label="Scheduler">{runtime.scheduler}</Row>
            {runtime.colo && <Row label="Edge location">{runtime.colo}</Row>}
            <Row label="Address" mono>{runtime.origin}</Row>
            <Row label="Deployment ID" mono>{data.machineId || "—"}</Row>
            <Row label="Built">{formatDateTime(runtime.buildTime)}</Row>
            {runtime.commit && <Row label="Commit" mono>{String(runtime.commit).slice(0, 12)}</Row>}
          </dl>
        </Panel>

        <Panel title="Background jobs" icon="schedule">
          {jobs.length === 0 ? (
            <p className="text-sm text-text-muted">No job has run yet. The first run happens within a few minutes of the first request.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {jobs.map((job) => (
                <li key={job.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-text-main">{JOB_LABELS[job.id] || job.id}</p>
                    <p className="text-[11px] text-text-muted">{formatInterval(job.everyMs)} · last run {formatAgo(job.lastRunAt)}</p>
                    {job.lastError && <p className="mt-0.5 break-words text-[11px] text-red-600 dark:text-red-400">{String(job.lastError)}</p>}
                  </div>
                  <Pill tone={!job.lastStatus ? "muted" : job.lastStatus === "ok" ? "ok" : "bad"}>
                    {!job.lastStatus ? "Pending" : job.lastStatus === "ok" ? "OK" : "Failed"}
                  </Pill>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Storage" icon="database" action={<Link href="/dashboard/profile" className="jb-focus rounded text-xs font-medium text-primary hover:underline">Backup &amp; restore</Link>}>
          {storage ? (
            <dl>
              <Row label="Provider connections">{storage.providerConnections}</Row>
              <Row label="API keys">{storage.apiKeys}</Row>
              <Row label="Combos">{storage.combos}</Row>
              <Row label="Usage records">{storage.usageRows}</Row>
              <Row label="Database size">{formatBytes(storage.sizeBytes)}</Row>
              <Row label="Schema version">{storage.schemaVersion ?? "—"}</Row>
              <Row label="Usage kept for">{config.usageRetentionDays ? `${config.usageRetentionDays} days` : "—"}</Row>
            </dl>
          ) : (
            <p className="text-sm text-text-muted">Storage statistics are not available right now.</p>
          )}
        </Panel>

        <Panel title="Secrets" icon="key">
          <p className="mb-2 text-xs text-text-muted">Only names and where each value comes from are shown. Values never leave the server.</p>
          <ul className="divide-y divide-border/60">
            {secrets.map((s) => {
              const src = SECRET_SOURCE[s.source] || { tone: "muted", label: s.source };
              return (
                <li key={s.name} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs text-text-main">{s.name}</p>
                    <p className="text-[11px] text-text-muted">{s.purpose}</p>
                  </div>
                  <Pill tone={src.tone}>{src.label}</Pill>
                </li>
              );
            })}
          </ul>
        </Panel>

        <Panel title="Platform support" icon="rule">
          <ul className="grid gap-1.5">
            {Object.entries(features).map(([key, on]) => (
              <li key={key} className="flex items-center gap-2 text-sm">
                <span aria-hidden="true" className={`material-symbols-outlined text-[16px] ${on ? "text-green-600 dark:text-green-400" : "text-text-muted"}`}>{on ? "check_circle" : "block"}</span>
                <span className={on ? "text-text-main" : "text-text-muted"}>{FEATURE_LABELS[key] || key}</span>
                {!on && <span className="sr-only">(not available on Cloudflare Workers)</span>}
              </li>
            ))}
          </ul>
          {Object.keys(unsupportedProviders).length > 0 && (
            <details className="mt-3 rounded-[12px] px-3 py-2 text-xs lg-inset">
              <summary className="jb-focus cursor-pointer rounded font-medium text-text-main">
                {Object.keys(unsupportedProviders).length} providers cannot run on Workers
              </summary>
              <ul className="mt-2 space-y-1.5 text-text-muted">
                {Object.entries(unsupportedProviders).map(([id, reason]) => (
                  <li key={id}><span className="font-mono text-text-main">{id}</span> — {reason}</li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      </div>
    </div>
  );
}
