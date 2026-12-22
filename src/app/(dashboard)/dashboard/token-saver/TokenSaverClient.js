"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Card, Button, Input, Modal, Select, Toggle, ConfirmModal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { getCurrentLocale, onLocaleChange, translate } from "@/i18n/runtime";
import {
  WENYAN_LOCALES,
  CAVEMAN_LEVELS,
  PONYTAIL_LEVELS,
} from "../endpoint/endpointConstants";

const EMPTY_PRESET = { name: "", system: "", pairs: [] };
const PROMPT_FIELD = "w-full rounded-lg border border-border bg-transparent p-2.5 text-sm focus:border-primary focus:outline-none";

function CustomPromptPresets({ settings, onChange }) {
  const { enabled, presets, active } = settings;
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const selected = presets.find(p => p.name === active);
  const editor = draft || EMPTY_PRESET;

  const closeEditor = () => {
    if (saving) return;
    setActionsOpen(false);
    setDraft(null);
    setError("");
  };

  const persist = async (patch) => {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save preset");
      onChange({ enabled: data.customPromptEnabled, ...data.customPromptConfig });
      if (patch.customPromptConfig) setDraft(null);
    } catch (err) {
      setError(err.message || "Could not save preset");
    } finally {
      setSaving(false);
    }
  };

  const saveConfig = (name, list) => persist({ customPromptConfig: { active: name, presets: list } });
  const edit = (changes) => {
    setError("");
    setDraft({ originalName: active, ...editor, ...changes });
  };
  const savePreset = (event) => {
    event.preventDefault();
    if (!draft || saving) return;
    const { originalName, system, pairs } = draft;
    const name = draft.name.trim();
    if (!name) return setError("Enter a preset name");
    if (presets.some(p => p.name !== originalName && p.name.toLowerCase() === name.toLowerCase())) {
      return setError("Preset names must be unique");
    }
    if (pairs.some(pair => !pair.user.trim() || !pair.assistant.trim())) {
      return setError("Complete both messages in each pair");
    }
    const preset = { name, system, pairs };
    saveConfig(name, originalName
      ? presets.map(p => p.name === originalName ? preset : p)
      : [...presets, preset]);
  };
  const movePair = (index, offset) => {
    const pairs = [...editor.pairs];
    const target = index + offset;
    [pairs[index], pairs[target]] = [pairs[target], pairs[index]];
    edit({ pairs });
  };

  return (
    <section className="pt-4 mt-4 border-t border-border space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Custom prompt presets</p>
          <p className="text-sm text-text-muted">Add a system prompt and example conversations before the original messages.</p>
        </div>
        <Toggle checked={enabled} disabled={saving} onChange={value => persist({ customPromptEnabled: value })} />
      </div>
      {enabled && (
        <div className="flex flex-wrap items-center gap-2">
          {selected ? (
            <>
              <div className="flex min-w-0 basis-full items-center gap-3 sm:flex-1">
                <label htmlFor="active-prompt-preset" className="shrink-0 text-sm text-text-muted">Active preset</label>
                <Select
                  id="active-prompt-preset"
                  data-i18n-skip="true"
                  className="min-w-0 flex-1"
                  selectClassName="truncate"
                  value={active}
                  options={presets.map(p => ({ value: p.name, label: p.name }))}
                  disabled={saving}
                  onChange={e => saveConfig(e.target.value, presets)}
                />
              </div>
              <Button size="sm" variant="secondary" icon="edit" disabled={saving}
                onClick={() => edit(selected)}>Edit</Button>
            </>
          ) : (
            <span className="text-sm text-text-muted">No presets yet</span>
          )}
          <Button size="sm" icon="add" disabled={saving} className="ml-auto"
            onClick={() => edit({ ...EMPTY_PRESET, originalName: "" })}>New preset</Button>
        </div>
      )}
      {!draft && error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {draft && createPortal(confirmDelete ? (
        <ConfirmModal isOpen title="Delete preset" confirmText="Delete" loading={saving}
          message="Delete this preset and all its message pairs? The first remaining preset will become active."
          onClose={() => { if (!saving) setConfirmDelete(false); }}
          onConfirm={async () => {
            const remaining = presets.filter(p => p.name !== active);
            await saveConfig(remaining[0]?.name || "", remaining);
            setConfirmDelete(false);
          }} />
      ) : (
        <Modal isOpen size="xl" title={draft.originalName ? "Edit preset" : "New preset"}
          onClose={closeEditor} closeOnOverlay={false}
          footer={
            <div className="flex w-full flex-wrap items-center justify-end gap-2">
              {error && <p role="alert" className="w-full text-sm text-red-500">{error}</p>}
              {draft.originalName && (
                <div className="relative mr-auto"
                  onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setActionsOpen(false); }}
                  onKeyDown={e => {
                    if (e.key !== "Escape" || !actionsOpen) return;
                    e.stopPropagation();
                    setActionsOpen(false);
                    e.currentTarget.querySelector("button").focus();
                  }}>
                  <Button size="sm" variant="ghost" icon="more_horiz" disabled={saving}
                    aria-label="Actions" title="Actions" aria-expanded={actionsOpen}
                    onClick={e => { e.currentTarget.focus(); setActionsOpen(open => !open); }} />
                  {actionsOpen && (
                    <div className="lg-menu absolute bottom-full left-0 z-10 mb-2 min-w-44 rounded-xl p-1.5"
                      onMouseDown={e => e.preventDefault()}>
                      <Button fullWidth variant="ghost" className="justify-start" icon="content_copy"
                        onClick={() => {
                          setActionsOpen(false);
                          edit({ name: `${active} (2)`, originalName: "" });
                        }}>Duplicate</Button>
                      <Button fullWidth variant="ghost" className="justify-start text-red-500 hover:text-red-500" icon="delete"
                        onClick={() => { setActionsOpen(false); setConfirmDelete(true); }}>Delete preset</Button>
                    </div>
                  )}
                </div>
              )}
              <Button size="sm" variant="ghost" onClick={closeEditor} disabled={saving}>Cancel</Button>
              <Button type="submit" form="prompt-preset-form" size="sm" loading={saving}>
                {draft.originalName ? "Save" : "Save and activate"}
              </Button>
            </div>
          }>
          <form id="prompt-preset-form" onSubmit={savePreset}>
            <fieldset className="space-y-3 min-w-0" disabled={saving}>
              <Input label="Preset name" value={editor.name} required onChange={e => edit({ name: e.target.value })} />
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">System prompt (optional)</span>
                <textarea id="custom-prompt" rows={3} className={PROMPT_FIELD} value={editor.system}
                  placeholder="e.g. Prefer editing existing files over creating new ones."
                  onChange={e => edit({ system: e.target.value })} />
              </label>
              {editor.pairs.map((pair, index) => (
                <fieldset key={index} className="min-w-0 rounded-lg border border-border px-3 pb-2">
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-xs font-medium text-text-muted"><span>Pair</span> {index + 1}</span>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="xs" icon="arrow_upward" aria-label="Move up" title="Move up"
                        disabled={index === 0} onClick={() => movePair(index, -1)} />
                      <Button variant="ghost" size="xs" icon="arrow_downward" aria-label="Move down" title="Move down"
                        disabled={index === editor.pairs.length - 1} onClick={() => movePair(index, 1)} />
                      <Button variant="ghost" size="xs" icon="close" aria-label="Remove pair" title="Remove pair"
                        onClick={() => edit({ pairs: editor.pairs.filter((_, i) => i !== index) })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {[["user", "User"], ["assistant", "Assistant"]].map(([field, label]) => (
                      <label key={field} className="space-y-1 text-sm font-medium">
                        <span>{label}</span>
                        <textarea className={`${PROMPT_FIELD} font-normal`} rows={3} value={pair[field]} required
                          onChange={e => edit({ pairs: editor.pairs.map((p, i) => i === index ? { ...p, [field]: e.target.value } : p) })} />
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              <Button size="sm" variant="secondary" icon="add"
                onClick={() => edit({ pairs: [...editor.pairs, { user: "", assistant: "" }] })}>Add pair</Button>
            </fieldset>
          </form>
          <p className="mt-3 text-xs text-text-muted">The active preset is sent to AI providers. Do not include secrets.</p>
        </Modal>
      ), document.body)}
    </section>
  );
}

export default function TokenSaverClient() {
  const [rtkEnabled, setRtkEnabledState] = useState(true);
  const [headroomEnabled, setHeadroomEnabled] = useState(false);
  const [headroomUrl, setHeadroomUrl] = useState("");
  const [headroomTimeoutMs, setHeadroomTimeoutMs] = useState(3000);
  const [cavemanEnabled, setCavemanEnabled] = useState(false);
  const [cavemanLevel, setCavemanLevel] = useState("full");
  const [ponytailEnabled, setPonytailEnabled] = useState(false);
  const [ponytailLevel, setPonytailLevel] = useState("full");
  const [promptSettings, setPromptSettings] = useState(null);
  const [reaAllowEnabled, setReaAllowEnabled] = useState(false);
  const [locale, setLocale] = useState("en");

  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    setLocale(getCurrentLocale());
    return onLocaleChange(() => setLocale(getCurrentLocale()));
  }, []);

  const isWenyanLocale = WENYAN_LOCALES.includes(locale);
  const visibleCavemanLevels = isWenyanLocale
    ? CAVEMAN_LEVELS
    : CAVEMAN_LEVELS.filter((lvl) => !lvl.wenyan);

  useEffect(() => {
    const current = CAVEMAN_LEVELS.find((lvl) => lvl.id === cavemanLevel);
    if (current?.wenyan && !isWenyanLocale) {
      setCavemanLevel("ultra");
      patchSetting({ cavemanLevel: "ultra" });
    }
  }, [isWenyanLocale, cavemanLevel]);

  const patchSetting = async (patch) => {
    try {
      await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
    } catch (error) {
      console.log("Error updating setting:", error);
    }
  };

  const handleRtkEnabled = async (value) => {
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rtkEnabled: value }),
      });
      if (res.ok) setRtkEnabledState(value);
    } catch (error) {
      console.log("Error updating rtkEnabled:", error);
    }
  };

  const handleCavemanEnabled = (value) => {
    setCavemanEnabled(value);
    patchSetting({ cavemanEnabled: value });
  };

  const handleHeadroomEnabled = (value) => {
    const nextUrl = headroomUrl.trim();
    setHeadroomUrl(nextUrl);
    setHeadroomEnabled(value);
    patchSetting({ headroomEnabled: value, headroomUrl: nextUrl });
  };

  const handleHeadroomUrlBlur = async () => {
    const next = headroomUrl.trim();
    setHeadroomUrl(next);
    await patchSetting({ headroomUrl: next });
  };

  const handleCavemanLevel = (level) => {
    setCavemanLevel(level);
    patchSetting({ cavemanLevel: level });
  };

  const handlePonytailEnabled = (value) => {
    setPonytailEnabled(value);
    patchSetting({ ponytailEnabled: value });
  };

  const handlePonytailLevel = (level) => {
    setPonytailLevel(level);
    patchSetting({ ponytailLevel: level });
  };

  const handleReaAllowEnabled = (value) => {
    setReaAllowEnabled(value);
    patchSetting({ reaAllowEnabled: value });
  };

  const handleHeadroomTimeoutBlur = () => {
    const raw = Math.round(Number(headroomTimeoutMs));
    const next = Number.isFinite(raw) && raw > 0 ? raw : 3000;
    setHeadroomTimeoutMs(next);
    patchSetting({ headroomTimeoutMs: next });
  };

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const res = await fetch("/api/settings");
        if (res.ok) {
          const data = await res.json();
          setRtkEnabledState(data.rtkEnabled !== false);
          setHeadroomEnabled(!!data.headroomEnabled);
          setHeadroomUrl(/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(data.headroomUrl || "") ? "" : (data.headroomUrl || ""));
          if (typeof data.headroomTimeoutMs === "number") setHeadroomTimeoutMs(data.headroomTimeoutMs);
          setCavemanEnabled(!!data.cavemanEnabled);
          setCavemanLevel(data.cavemanLevel || "full");
          setPonytailEnabled(!!data.ponytailEnabled);
          setPonytailLevel(data.ponytailLevel || "full");
          setPromptSettings({ enabled: !!data.customPromptEnabled, ...data.customPromptConfig });
          setReaAllowEnabled(!!data.reaAllowEnabled);
        }
      } catch {}
    };
    loadSettings();
  }, []);

  // A Worker has no localhost: loopback addresses can never reach a Headroom server.
  const isLoopbackUrl = (value) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(String(value || "").trim());
  const headroomReady = /^https?:\/\/\S+/.test(String(headroomUrl || "").trim()) && !isLoopbackUrl(headroomUrl);

  return (
    <div className="space-y-6 p-6">
      <Card id="rtk">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">
              bolt
            </span>
            Token Saver
          </h2>
        </div>
        <div className="flex items-center justify-between pt-2 pb-4 border-b border-border gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              Compress tool output{" "}
              <a
                href="https://github.com/rtk-ai/rtk"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-normal text-primary underline hover:opacity-80"
              >
                (RTK)
              </a>
            </p>
            <p className="text-sm text-text-muted">
              git/grep/ls/tree/logs → 60-90% fewer input tokens
            </p>
          </div>
          <Toggle
            checked={rtkEnabled}
            onChange={() => handleRtkEnabled(!rtkEnabled)}
          />
        </div>
        <div className="flex items-center justify-between py-4 gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3 flex-wrap">
              <p className="font-medium">
                Compress context{" "}
                <a
                  href="https://github.com/chopratejas/headroom"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-normal text-primary underline hover:opacity-80"
                >
                  (Headroom)
                </a>
              </p>
              <span
                className={`text-xs px-2 py-0.5 rounded ${headroomReady ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}
              >
                {headroomReady ? "External service" : "Needs a URL"}
              </span>
            </div>
            <p className="text-sm text-text-muted mt-1">
              Compress prompts via /v1/compress before routing to the model
            </p>
          </div>
          <Toggle
            checked={headroomEnabled}
            onChange={() => handleHeadroomEnabled(!headroomEnabled)}
          />
        </div>
        <div className="mb-3 ml-1 pl-3 pb-4 border-l-2 border-border">
          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <Input
              label="Headroom URL"
              placeholder="https://headroom.example.com"
              value={headroomUrl}
              onChange={(e) => setHeadroomUrl(e.target.value)}
              onBlur={handleHeadroomUrlBlur}
            />
            <Input
              label="Timeout (ms)"
              type="number"
              value={String(headroomTimeoutMs)}
              onChange={(e) => setHeadroomTimeoutMs(e.target.value)}
              onBlur={handleHeadroomTimeoutBlur}
            />
          </div>
          <p className="mt-2 text-xs text-text-muted">
            JB-Router runs on Cloudflare Workers and cannot start Headroom itself. Host Headroom on a server
            you control and enter its public address here. When the address is empty or unreachable, requests
            go through uncompressed.
          </p>
        </div>
        <div className="flex items-center justify-between pt-4 border-t border-border gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              Compress LLM output{" "}
              <a
                href="https://github.com/JuliusBrussee/caveman"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-normal text-primary underline hover:opacity-80"
              >
                (Caveman)
              </a>
            </p>
            <p className="text-sm text-text-muted">
              Terse-style system prompt → ~65% fewer output tokens (up to 87%)
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {cavemanEnabled && (
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-1.5">
                  {visibleCavemanLevels.map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      aria-pressed={cavemanLevel === lvl.id}
                      onClick={() => handleCavemanLevel(lvl.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        cavemanLevel === lvl.id
                          ? "bg-primary/10 text-primary border-primary/40"
                          : "bg-transparent border-border text-text-muted hover:bg-surface-2"
                      }`}
                      title={lvl.desc}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-primary">
                  {
                    CAVEMAN_LEVELS.find((lvl) => lvl.id === cavemanLevel)
                      ?.desc
                  }
                </p>
              </div>
            )}
            <Toggle
              checked={cavemanEnabled}
              onChange={() => handleCavemanEnabled(!cavemanEnabled)}
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-4 mt-4 border-t border-border gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              Lazy senior dev{" "}
              <a
                href="https://github.com/DietrichGebert/ponytail"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-normal text-primary underline hover:opacity-80"
              >
                (Ponytail)
              </a>
            </p>
            <p className="text-sm text-text-muted">
              Bias the model toward minimal code: YAGNI, reuse stdlib,
              deletion over addition
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {ponytailEnabled && (
              <div className="flex flex-col items-end gap-1">
                <div className="flex items-center gap-1.5">
                  {PONYTAIL_LEVELS.map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      aria-pressed={ponytailLevel === lvl.id}
                      onClick={() => handlePonytailLevel(lvl.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        ponytailLevel === lvl.id
                          ? "bg-primary/10 text-primary border-primary/40"
                          : "bg-transparent border-border text-text-muted hover:bg-surface-2"
                      }`}
                      title={lvl.desc}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-primary">
                  {
                    PONYTAIL_LEVELS.find((lvl) => lvl.id === ponytailLevel)
                      ?.desc
                  }
                </p>
              </div>
            )}
            <Toggle
              checked={ponytailEnabled}
              onChange={() => handlePonytailEnabled(!ponytailEnabled)}
            />
          </div>
        </div>
        {promptSettings && (
          <CustomPromptPresets settings={promptSettings} onChange={setPromptSettings} />
        )}
        <div className="flex items-center justify-between pt-4 mt-4 border-t border-border gap-4 flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              REA allow{" "}
              <a
                href="https://github.com/morluto/rea"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-normal text-primary underline hover:opacity-80"
              >
                morluto/rea
              </a>
            </p>
            <p className="text-sm text-text-muted">
              Replaces the built-in security-policy paragraphs with REA
              reverse-engineering guidance and injects it into requests that
              carry none
            </p>
          </div>
          <Toggle
            checked={reaAllowEnabled}
            onChange={() => handleReaAllowEnabled(!reaAllowEnabled)}
          />
        </div>
      </Card>

    </div>
  );
}
