import { useState } from "react";

function download(filename, content) {
  const name = filename.split(/[\\/]/).pop().replace(/[<>:"|?*\s]+/g, "_") || "config.txt";
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

/** A labelled, copyable (and optionally downloadable) block of config text. */
export default function CodeBlock({ filename, language, content, hint, display, downloadable = true }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    if (await copyText(content)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };
  return (
    <div className="overflow-hidden rounded-[16px] border border-border lg-inset">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0">
          <p className="truncate font-mono text-xs font-medium text-text-main" title={filename}>{filename}</p>
          {hint ? <p className="mt-0.5 text-[11px] text-text-muted">{hint}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {language ? <span className="rounded-full bg-black/5 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-text-muted dark:bg-white/10">{language}</span> : null}
          {downloadable && (
            <button type="button" onClick={() => download(filename, content)} aria-label={`Download ${filename}`} title="Download" className="jb-press jb-focus flex size-7 items-center justify-center rounded-full text-text-muted hover:bg-black/5 hover:text-text-main dark:hover:bg-white/10">
              <span className="material-symbols-outlined text-[16px]">download</span>
            </button>
          )}
          <button type="button" onClick={onCopy} aria-label={`Copy ${filename}`} className={`jb-press jb-focus flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium ${copied ? "bg-green-500/15 text-green-600 dark:text-green-400" : "text-text-muted hover:bg-black/5 hover:text-text-main dark:hover:bg-white/10"}`}>
            <span className="material-symbols-outlined text-[14px]">{copied ? "check" : "content_copy"}</span>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre className="max-h-80 overflow-auto px-3 py-3 font-mono text-xs leading-relaxed text-text-main"><code>{display ?? content}</code></pre>
    </div>
  );
}
