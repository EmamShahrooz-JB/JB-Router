import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { CLI_TOOLS } from "@/shared/constants/cliTools";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import CodeBlock from "../components/CodeBlock.jsx";
import NotFoundPage from "./NotFoundPage.jsx";
import { buildToolConfigs, buildToolGuide, getToolFields, UNAVAILABLE_TOOLS, PROVIDER_LABEL } from "../lib/cliConfigs.js";

const NOTE_STYLE = {
  info: { icon: "info", cls: "border-blue-500/25 bg-blue-500/5 text-blue-700 dark:text-blue-300" },
  warning: { icon: "warning", cls: "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300" },
  error: { icon: "error", cls: "border-red-500/30 bg-red-500/5 text-red-700 dark:text-red-300" },
};

function Field({ label, help, children }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[9rem_1fr] sm:items-start sm:gap-3">
      <div className="sm:pt-2">
        <p className="text-sm font-medium text-text-main">{label}</p>
        {help ? <p className="text-[11px] leading-snug text-text-muted">{help}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const inputCls = "jb-focus h-9 w-full min-w-0 rounded-[10px] border border-border bg-transparent px-3 font-mono text-xs text-text-main placeholder:text-text-muted";

function ModelInput({ value, onChange, onPick, placeholder }) {
  return (
    <div className="flex gap-2">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder || "provider/model-id"} spellCheck={false} className={inputCls} />
      <button type="button" onClick={onPick} className="jb-press jb-focus flex h-9 shrink-0 items-center gap-1 rounded-[10px] border border-border px-3 text-xs font-medium text-text-main hover:bg-black/5 dark:hover:bg-white/10">
        <span className="material-symbols-outlined text-[16px]">list</span>
        Browse
      </button>
    </div>
  );
}

export default function CliToolDetailPage() {
  const { toolId } = useParams();
  const tool = CLI_TOOLS[toolId];

  const [keys, setKeys] = useState(null);
  const [keyId, setKeyId] = useState("");
  const [model, setModel] = useState("");
  const [models, setModels] = useState([]);
  const [subagentModel, setSubagentModel] = useState("");
  const [modelMap, setModelMap] = useState({});
  const [picker, setPicker] = useState(null); // { target, alias? }
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/keys")
      .then((r) => (r.ok ? r.json() : { keys: [] }))
      .then((d) => {
        if (!active) return;
        const list = (d.keys || []).filter((k) => k.isActive !== false);
        setKeys(list);
        if (list[0]) setKeyId(list[0].id);
      })
      .catch(() => active && setKeys([]));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (toolId !== "claude" || !tool) return;
    setModelMap(Object.fromEntries((tool.defaultModels || []).map((m) => [m.alias, m.defaultValue || ""])));
  }, [toolId, tool]);

  const fields = getToolFields(toolId);
  const apiKey = keys?.find((k) => k.id === keyId)?.key || "";
  const input = useMemo(
    () => ({ origin: window.location.origin, apiKey, model, models, subagentModel, modelMap }),
    [apiKey, model, models, subagentModel, modelMap],
  );
  const configs = useMemo(() => (tool ? buildToolConfigs(toolId, input) : []), [tool, toolId, input]);
  const guide = useMemo(() => (tool ? buildToolGuide(toolId, input) : { steps: [], notes: [] }), [tool, toolId, input]);
  // Never render the secret unless the user asks: screens get shared.
  const shownConfigs = useMemo(
    () => (showKey || !apiKey ? configs : configs.map((c) => ({ ...c, display: c.content.split(apiKey).join("•".repeat(12)) }))),
    [configs, showKey, apiKey],
  );

  if (!tool) return <NotFoundPage />;
  const unavailable = UNAVAILABLE_TOOLS[toolId];

  const onPicked = (m) => {
    const value = m?.value || "";
    if (!value || !picker) return;
    if (picker.target === "model") setModel(value);
    else if (picker.target === "subagent") setSubagentModel(value);
    else if (picker.target === "map") setModelMap((prev) => ({ ...prev, [picker.alias]: value }));
    else if (picker.target === "models") setModels((prev) => (prev.includes(value) ? prev : [...prev, value]));
    setPicker(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-1 sm:px-0">
      <div>
        <Link href="/dashboard/cli-tools" className="jb-focus inline-flex items-center gap-1 rounded-full text-xs font-medium text-text-muted hover:text-text-main">
          <span className="material-symbols-outlined text-[16px]">arrow_back</span>
          CLI Tools
        </Link>
        <div className="mt-3 flex items-center gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-[14px] lg-inset">
            {tool.image ? (
              <Image src={tool.image} alt="" width={32} height={32} className="size-8 rounded-lg object-contain" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
            ) : (
              <span className="material-symbols-outlined text-[26px]" style={{ color: tool.color }}>{tool.icon || "terminal"}</span>
            )}
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight text-text-main">{tool.name}</h1>
            <p className="text-sm text-text-muted">Connect {tool.name} to {PROVIDER_LABEL}</p>
          </div>
        </div>
      </div>

      {unavailable ? (
        <div className="flex items-start gap-3 rounded-[18px] border border-amber-500/30 bg-amber-500/5 p-4">
          <span className="material-symbols-outlined text-[20px] text-amber-600 dark:text-amber-400">block</span>
          <div>
            <p className="text-sm font-medium text-text-main">Not available on Cloudflare Workers</p>
            <p className="mt-1 text-sm text-text-muted">{unavailable}</p>
          </div>
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-4 rounded-[18px] lg-surface p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-text-main">1. Choose what to use</h2>

            <Field label="Endpoint" help="This router's public address">
              <input readOnly value={`${window.location.origin}/v1`} onFocus={(e) => e.target.select()} className={inputCls} />
            </Field>

            <Field label="API key" help="Sent by the tool on every request">
              {keys === null ? (
                <div className="jb-skeleton h-9 rounded-[10px]" />
              ) : keys.length === 0 ? (
                <p className="flex flex-wrap items-center gap-2 rounded-[10px] border border-dashed border-border px-3 py-2 text-xs text-text-muted">
                  No API key yet.
                  <Link href="/dashboard/endpoint" className="font-medium text-primary hover:underline">Create one on the Endpoint page</Link>
                </p>
              ) : (
                <div className="flex gap-2">
                  <select value={keyId} onChange={(e) => setKeyId(e.target.value)} className={`${inputCls} font-sans`}>
                    {keys.map((k) => (
                      <option key={k.id} value={k.id}>{k.name || "Unnamed key"} — {String(k.key).slice(0, 10)}…</option>
                    ))}
                  </select>
                  <button type="button" onClick={() => setShowKey((v) => !v)} aria-pressed={showKey} className="jb-press jb-focus flex h-9 shrink-0 items-center gap-1 rounded-[10px] border border-border px-3 text-xs font-medium text-text-main hover:bg-black/5 dark:hover:bg-white/10">
                    <span className="material-symbols-outlined text-[16px]">{showKey ? "visibility_off" : "visibility"}</span>
                    {showKey ? "Hide" : "Show"}
                  </button>
                </div>
              )}
            </Field>

            {fields.model && (
              <Field label="Model" help="Any model or combo from this router">
                <ModelInput value={model} onChange={setModel} onPick={() => setPicker({ target: "model" })} />
              </Field>
            )}

            {fields.models && (
              <Field label="Models" help="Listed in the tool's model picker">
                <div className="flex flex-col gap-2">
                  {models.length > 0 && (
                    <ul className="flex flex-wrap gap-1.5">
                      {models.map((m) => (
                        <li key={m} className="jb-fade-in flex items-center gap-1 rounded-full border border-border py-0.5 pl-2.5 pr-1 font-mono text-[11px] text-text-main">
                          {m}
                          <button type="button" aria-label={`Remove ${m}`} onClick={() => setModels((prev) => prev.filter((x) => x !== m))} className="jb-focus flex size-5 items-center justify-center rounded-full text-text-muted hover:bg-black/10 hover:text-text-main dark:hover:bg-white/10">
                            <span className="material-symbols-outlined text-[13px]">close</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" onClick={() => setPicker({ target: "models" })} className="jb-press jb-focus flex h-9 w-fit items-center gap-1 rounded-[10px] border border-border px-3 text-xs font-medium text-text-main hover:bg-black/5 dark:hover:bg-white/10">
                    <span className="material-symbols-outlined text-[16px]">add</span>
                    Add model
                  </button>
                </div>
              </Field>
            )}

            {(fields.subagent || toolId === "hermes") && (
              <Field label="Subagent model" help="Optional. Defaults to the main model">
                <ModelInput value={subagentModel} onChange={setSubagentModel} onPick={() => setPicker({ target: "subagent" })} placeholder="same as main model" />
              </Field>
            )}

            {fields.modelMap &&
              (tool.defaultModels || []).map((m) => (
                <Field key={m.alias} label={m.name} help={m.envKey}>
                  <ModelInput value={modelMap[m.alias] || ""} onChange={(v) => setModelMap((prev) => ({ ...prev, [m.alias]: v }))} onPick={() => setPicker({ target: "map", alias: m.alias })} />
                </Field>
              ))}
          </section>

          {guide.steps.length > 0 && (
            <section className="rounded-[18px] lg-surface p-4 sm:p-5">
              <h2 className="text-sm font-semibold text-text-main">Setup steps</h2>
              <ol className="mt-3 flex flex-col gap-3">
                {guide.steps.map((s, i) => (
                  <li key={`${s.title}-${i}`} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-text-main">{s.title}</p>
                      {s.desc ? <p className="text-xs text-text-muted">{s.desc}</p> : null}
                      {s.value ? <code className="mt-1 block overflow-x-auto rounded-[8px] px-2 py-1 font-mono text-xs text-text-main lg-inset">{s.value}</code> : null}
                      {s.docsUrl ? <a href={s.docsUrl} target="_blank" rel="noreferrer noopener" className="text-xs font-medium text-primary hover:underline">{s.docsUrl}</a> : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {shownConfigs.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="px-1 text-sm font-semibold text-text-main">2. Copy the configuration</h2>
              {shownConfigs.map((c) => (
                <MaskedBlock key={c.filename} config={c} />
              ))}
              <p className="px-1 text-xs text-text-muted">
                If the file already exists, merge these values into it instead of replacing the whole file.
              </p>
            </section>
          )}

          {guide.notes.length > 0 && (
            <section className="flex flex-col gap-2">
              {guide.notes.map((n, i) => {
                const st = NOTE_STYLE[n.type] || NOTE_STYLE.info;
                return (
                  <div key={i} className={`flex items-start gap-2 rounded-[12px] border px-3 py-2 text-xs ${st.cls}`}>
                    <span className="material-symbols-outlined mt-px text-[15px]">{st.icon}</span>
                    <p>{n.text}</p>
                  </div>
                );
              })}
            </section>
          )}
        </>
      )}

      {picker && (
        <ModelSelectModal
          isOpen
          onClose={() => setPicker(null)}
          onSelect={onPicked}
          selectedModel={picker.target === "model" ? model : picker.target === "subagent" ? subagentModel : ""}
          title={`Select a model for ${tool.name}`}
        />
      )}
    </div>
  );
}

/** Shows a masked preview; copy and download always use the real content. */
function MaskedBlock({ config }) {
  return <CodeBlock filename={config.filename} language={config.language} hint={config.hint} content={config.content} display={config.display} />;
}
