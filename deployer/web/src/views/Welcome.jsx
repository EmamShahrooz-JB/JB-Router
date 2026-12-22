import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n.js";
import { Button, Card, Field, Icon, Note, PasswordInput, useErrorText } from "../ui.jsx";
import ConnectForm from "./ConnectForm.jsx";
import Rail from "./Rail.jsx";

const FEATURES = [
  ["bolt", "noCli"],
  ["shield_lock", "yours"],
  ["verified", "signed"],
  ["update", "updates"],
];

function Returning({ state, refresh }) {
  const t = useT();
  const errorText = useErrorText();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const signIn = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/login", { password });
      await refresh();
    } catch (failure) {
      setError(failure);
      setPassword("");
    } finally {
      setBusy(false);
    }
  };
  const other = async () => {
    await api("/api/forget", {}).catch(() => null);
    refresh();
  };
  return (
    <Card strong className="pop-in">
      <div className="mb-4 flex items-center gap-3">
        <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-primary/12 text-primary-hover dark:text-brand-200">
          <Icon name="waving_hand" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-bold">{t("returning.title")}</h2>
          <p className="truncate text-sm text-text-muted" dir="auto">
            {state.remembered.accountName || t("returning.yourAccount")}
          </p>
        </div>
      </div>
      <Field label={t("password.deployer")} error={error ? errorText(error) : null}>
        <PasswordInput value={password} onChange={setPassword} onEnter={signIn} autoFocus invalid={!!error} />
      </Field>
      <Button size="lg" icon="login" className="mt-4 w-full" onClick={signIn} busy={busy} disabled={!password}>
        {t("returning.signIn")}
      </Button>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <span className="text-text-muted">{t("returning.forgot")}</span>
        <button type="button" className="link text-start" onClick={other}>
          {t("returning.other")}
        </button>
      </div>
    </Card>
  );
}

export default function Welcome({ state, refresh }) {
  const t = useT();
  const [oauthResult, setOauthResult] = useState(null);
  const latest = state.release?.latest;

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const result = params.get("oauth");
    if (result && result !== "ok") setOauthResult(result);
    if (result || location.pathname !== "/") history.replaceState(null, "", "/");
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-10">
      <Rail current="connect" />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.05fr_1fr] lg:grid-rows-[auto_1fr] lg:gap-x-10">
        <div className="stagger pt-1 lg:col-start-1 lg:row-start-1 lg:pt-6">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {latest ? (
              <a className="chip chip-brand no-underline" href={latest.releaseUrl} target="_blank" rel="noopener noreferrer">
                <Icon name="new_releases" /> <span className="ltr">JB-Router v{latest.version}</span>
              </a>
            ) : (
              <span className="chip chip-warn">
                <Icon name="cloud_off" /> {t("welcome.noRelease")}
              </span>
            )}
            {latest && (
              <span className="chip chip-ok">
                <Icon name="verified" /> {t("welcome.signed")}
              </span>
            )}
          </div>
          <h1 className="text-[2rem] leading-[1.25] font-extrabold text-balance sm:text-[2.7rem] lg:text-[3.1rem]">
            {t("welcome.title1")} <span className="text-primary">{t("welcome.title2")}</span>
          </h1>
          <p className="mt-4 max-w-xl text-base text-text-muted sm:text-lg">{t("welcome.lead")}</p>
        </div>

        <div className="order-3 lg:order-none lg:col-start-1 lg:row-start-2 lg:self-start">
          <ul className="stagger grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FEATURES.map(([icon, key]) => (
              <li key={key} className="card card-hover lg-glass-clear flex gap-3 p-4">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-2xl bg-primary/12 text-primary-hover dark:text-brand-200">
                  <Icon name={icon} />
                </span>
                <div className="min-w-0">
                  <div className="font-bold">{t(`welcome.features.${key}.title`)}</div>
                  <div className="text-sm text-text-muted">{t(`welcome.features.${key}.body`)}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="view-enter order-2 grid grid-cols-1 gap-4 lg:order-none lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {oauthResult && <Note kind="bad">{t(`oauth.${oauthResult}`, null, t("oauth.failed"))}</Note>}
          {state.release?.error && !latest && <Note kind="warn">{t("welcome.releaseError")}</Note>}
          {state.remembered ? (
            <Returning state={state} refresh={refresh} />
          ) : (
            <Card strong>
              <div className="mb-5 flex items-center gap-3">
                <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-primary text-white shadow-[0_8px_22px_-10px_rgba(229,106,74,0.9)]">
                  <Icon name="cloud" />
                </span>
                <div>
                  <h2 className="text-lg font-bold">{t("connect.title")}</h2>
                  <p className="text-sm text-text-muted">{t("connect.subtitle")}</p>
                </div>
              </div>
              <ConnectForm state={state} onConnected={refresh} />
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
