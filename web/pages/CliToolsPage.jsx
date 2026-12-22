import { useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { listTools } from "../lib/cliConfigs.js";

const KIND = {
  config: { label: "Config generator", cls: "bg-green-500/10 text-green-600 dark:text-green-400" },
  guide: { label: "Setup guide", cls: "bg-blue-500/10 text-blue-600 dark:text-blue-400" },
  unavailable: { label: "Not available", cls: "bg-gray-500/10 text-text-muted" },
};

export default function CliToolsPage() {
  const tools = useMemo(() => listTools(), []);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const visible = q ? tools.filter((t) => `${t.name} ${t.description} ${t.id}`.toLowerCase().includes(q)) : tools;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-1 sm:px-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-text-main">CLI Tools</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            Point your coding tools at this router. Pick a tool, choose an API key and model, then copy or download the generated configuration.
          </p>
        </div>
        <label className="relative block w-full sm:w-64">
          <span className="sr-only">Search tools</span>
          <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[18px] text-text-muted">search</span>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tools" className="jb-focus h-9 w-full rounded-full border border-border bg-transparent pl-9 pr-3 text-sm text-text-main placeholder:text-text-muted" />
        </label>
      </div>

      <div className="flex items-start gap-2 rounded-[14px] border border-border px-3 py-2.5 text-xs text-text-muted lg-inset">
        <span className="material-symbols-outlined mt-px text-[16px] text-primary">info</span>
        <p>
          JB-Router runs on Cloudflare Workers, so it cannot edit files on your computer. Each tool page generates the exact file contents instead; nothing is written until you paste or save it yourself.
        </p>
      </div>

      {visible.length === 0 ? (
        <p className="py-10 text-center text-sm text-text-muted">No tool matches “{query}”.</p>
      ) : (
        <div className="jb-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {visible.map((tool) => {
            const kind = KIND[tool.kind];
            return (
              <Link key={tool.id} href={`/dashboard/cli-tools/${tool.id}`} className="jb-lift jb-focus block rounded-[18px] lg-surface p-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center">
                    {tool.image ? (
                      <Image src={tool.image} alt="" width={36} height={36} className="size-9 rounded-lg object-contain" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                    ) : (
                      <span className="material-symbols-outlined text-[28px]" style={{ color: tool.color }}>{tool.icon || "terminal"}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-medium text-text-main">{tool.name}</h2>
                    <p className="truncate text-xs text-text-muted">{tool.description}</p>
                  </div>
                  <span className="material-symbols-outlined jb-nav-icon shrink-0 text-[18px] text-text-muted">chevron_right</span>
                </div>
                <span className={`mt-3 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium ${kind.cls}`}>{kind.label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
