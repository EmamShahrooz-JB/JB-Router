/** Small presentational pieces shared by the JB-Router and About pages. */

export function Panel({ title, icon, action, children, className = "" }) {
  return (
    <section className={`rounded-[20px] lg-surface p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-text-main">
            {icon ? <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-primary">{icon}</span> : null}
            {title}
          </h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Row({ label, children, mono = false }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2 text-sm last:border-b-0">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd className={`min-w-0 break-words text-right text-text-main ${mono ? "font-mono text-xs leading-5" : ""}`}>{children}</dd>
    </div>
  );
}

const TONES = {
  ok: "bg-green-500/12 text-green-700 dark:text-green-400",
  warn: "bg-amber-500/12 text-amber-700 dark:text-amber-400",
  bad: "bg-red-500/12 text-red-700 dark:text-red-400",
  info: "bg-blue-500/12 text-blue-700 dark:text-blue-400",
  muted: "bg-black/5 text-text-muted dark:bg-white/10",
};

export function Pill({ tone = "muted", icon, children }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${TONES[tone] || TONES.muted}`}>
      {icon ? <span aria-hidden="true" className="material-symbols-outlined text-[13px]">{icon}</span> : null}
      {children}
    </span>
  );
}

export function ExternalLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="jb-focus inline-flex items-center gap-1 rounded font-medium text-primary hover:underline">
      {children}
      <span aria-hidden="true" className="material-symbols-outlined text-[13px]">open_in_new</span>
    </a>
  );
}

export function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function formatAgo(value, now = Date.now()) {
  if (!value) return "never";
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return "—";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function formatInterval(ms) {
  if (!ms) return "—";
  const m = Math.round(ms / 60000);
  if (m < 60) return `every ${m} min`;
  if (m < 1440) return `every ${Math.round(m / 60)} h`;
  return `every ${Math.round(m / 1440)} d`;
}

export function formatBytes(n) {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
