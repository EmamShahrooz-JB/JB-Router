import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import BrandMark from "@/shared/components/BrandMark";

/** Shimmering placeholder block. */
export function Skeleton({ className = "", style }) {
  return <div aria-hidden="true" className={`jb-skeleton rounded-[14px] ${className}`} style={style} />;
}

/** Route-level placeholder that mirrors the usual page layout (title, stats, cards). */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading page" className="space-y-5 jb-fade-in">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72 max-w-[60vw]" />
        </div>
        <Skeleton className="h-9 w-28 rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20" style={{ animationDelay: `${i * 80}ms` }} />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" style={{ animationDelay: "120ms" }} />
      </div>
      <Skeleton className="h-40" style={{ animationDelay: "200ms" }} />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

/** Full-screen brand loader used while the session is being checked. */
export function BrandLoader({ label, idle = false }) {
  return (
    <div role="status" className="flex flex-col items-center gap-4 jb-fade-in">
      <div className={`relative flex size-16 items-center justify-center rounded-[20px] border border-border bg-surface text-text-main shadow-lg ${idle ? "" : "jb-breathe"}`}>
        <BrandMark size={21} title="" animate={!idle} className={idle ? "" : "jb-mark-live"} />
        {!idle && <span aria-hidden="true" className="jb-orbit absolute -inset-2 rounded-[26px] border-2 border-transparent border-t-primary/70" />}
      </div>
      <div className="text-center">
        <p className="text-base font-semibold tracking-tight text-text-main">{APP_INFO.name}</p>
        {label ? <p className="mt-0.5 text-sm text-text-muted">{label}</p> : null}
      </div>
    </div>
  );
}
