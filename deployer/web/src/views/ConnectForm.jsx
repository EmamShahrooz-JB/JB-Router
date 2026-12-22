import { useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n.js";
import { Button, Field, Icon, Note, PasswordInput, useErrorText } from "../ui.jsx";

export function PermissionList({ rows, withDomain }) {
  const t = useT();
  return (
    <ul className="grid grid-cols-1 gap-2">
      {rows.map((row) => {
        const active = row.group === "base" || withDomain;
        return (
          <li key={row.id} className={`lg-inset flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-2xl px-3 py-2.5 transition-opacity ${active ? "" : "opacity-45"}`}>
            <Icon name={active ? "check_circle" : "radio_button_unchecked"} className={active ? "mt-0.5 text-success" : "mt-0.5 text-text-subtle"} size={20} />
            <div className="min-w-[11rem] flex-1">
              <div className="ltr text-start text-sm font-semibold" dir="ltr">
                {row.label}
              </div>
              <div className="text-sm text-text-muted">{t(`permissions.${row.id}`)}</div>
            </div>
            <span className={`chip ${row.group === "base" ? "chip-brand" : ""}`}>{t(row.group === "base" ? "permissions.always" : "permissions.domainOnly")}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Connects a Cloudflare account. With an OAuth client configured, Cloudflare's
 * own sign-in is the main way; the API token guide is always available.
 */
export default function ConnectForm({ state, defaultDomain = false, onConnected, compact = false }) {
  const t = useT();
  const errorText = useErrorText();
  const [withDomain, setWithDomain] = useState(defaultDomain);
  const [showToken, setShowToken] = useState(!state.oauth);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const perms = state.permissions;

  const connect = async () => {
    const value = token.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api("/api/connect/token", { token: value });
      setToken("");
      await onConnected(result.pending);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5">
      {state.oauth && (
        <div className="grid grid-cols-1 gap-3">
          <a className="btn btn-primary btn-lg w-full" href="/api/oauth/start">
            <Icon name="cloud" /> {t("connect.button")}
          </a>
          <p className="text-center text-sm text-text-muted">{t("connect.oauthHint")}</p>
          <button type="button" className="link mx-auto text-sm" onClick={() => setShowToken((v) => !v)} aria-expanded={showToken}>
            {t(showToken ? "connect.hideToken" : "connect.useToken")}
          </button>
        </div>
      )}

      {showToken && (
        <div className="fade-in grid grid-cols-1 gap-5">
          {!compact && !state.oauth && <p className="text-sm text-text-muted">{t("connect.tokenIntro")}</p>}

          <label className="lg-inset flex cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-3">
            <input type="checkbox" className="h-5 w-5 flex-none" checked={withDomain} onChange={(event) => setWithDomain(event.target.checked)} />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{t("connect.wantDomain")}</span>
              <span className="block text-sm text-text-muted">{t("connect.wantDomainHint")}</span>
            </span>
          </label>

          <div>
            <h3 className="mb-2 text-sm font-bold">{t("connect.permissionsTitle")}</h3>
            <PermissionList rows={perms.rows} withDomain={withDomain} />
          </div>

          <ol className="grid grid-cols-1 gap-4">
            <li className="flex gap-3">
              <span className="rail-dot tabular-nums" data-state="todo">1</span>
              <div className="min-w-0 flex-1">
                <div className="mb-1 font-semibold">{t("connect.step1")}</div>
                <p className="mb-2.5 text-sm text-text-muted">{t("connect.step1Hint")}</p>
                <a className="btn btn-ghost" href={withDomain ? perms.tokenUrl.domain : perms.tokenUrl.base} target="_blank" rel="noopener noreferrer">
                  <Icon name="open_in_new" size={18} /> {t("connect.openCloudflare")}
                </a>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="rail-dot tabular-nums" data-state="todo">2</span>
              <div className="min-w-0 flex-1">
                <Field label={t("connect.step2")} hint={t("connect.step2Hint")}>
                  <PasswordInput value={token} onChange={setToken} onEnter={connect} autoComplete="off" mono invalid={!!error} placeholder="cfut_…" />
                </Field>
              </div>
            </li>
          </ol>

          {error && <Note kind="bad">{errorText(error)}</Note>}
          <Button size="lg" icon="link" className="w-full" onClick={connect} busy={busy} disabled={token.trim().length < 20}>
            {t(state.oauth ? "connect.withToken" : "connect.button")}
          </Button>
          <p className="flex items-start gap-2 text-sm text-text-muted">
            <Icon name="encrypted" size={18} className="mt-1" />
            <span>{t("connect.tokenSafety")}</span>
          </p>
        </div>
      )}
    </div>
  );
}
