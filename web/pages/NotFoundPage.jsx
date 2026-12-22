import Link from "next/link";

export default function NotFoundPage({ home = "/dashboard" }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center jb-page-enter">
      <div className="flex size-16 items-center justify-center rounded-[20px] lg-glass">
        <span className="material-symbols-outlined text-[32px] text-primary">explore_off</span>
      </div>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-text-main">Page not found</h1>
        <p className="mt-1 text-sm text-text-muted">This address does not match any page in JB-Router.</p>
      </div>
      <Link href={home} className="jb-press rounded-full bg-primary px-4 py-2 text-sm font-medium text-white hover:opacity-90">
        Back to dashboard
      </Link>
    </div>
  );
}
