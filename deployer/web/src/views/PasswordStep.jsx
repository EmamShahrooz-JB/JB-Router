import { useEffect, useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n.js";
import { Button, Card, Field, Icon, Note, PasswordInput, Spinner, useErrorText } from "../ui.jsx";
import Rail from "./Rail.jsx";

export const PASSWORD_MIN = 8;

/** Two password boxes that must agree. Reports the value only when they do. */
export function NewPassword({ onValid, onEnter, labels, autoFocus = true }) {
  const t = useT();
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const long = first.length >= PASSWORD_MIN;
  const same = second.length > 0 && first === second;
  useEffect(() => {
    onValid(long && same ? { password: first, confirm: second } : null);
  }, [first, second, long, same, onValid]);
  const Rule = ({ ok, children }) => (
    <li className={`flex items-center gap-2 text-sm transition-colors ${ok ? "text-success" : "text-text-muted"}`}>
      <Icon name={ok ? "check_circle" : "radio_button_unchecked"} size={18} fill={ok} /> {children}
    </li>
  );
  return (
    <div className="grid grid-cols-1 gap-4">
      <Field label={labels?.first || t("password.new")}>
        <PasswordInput value={first} onChange={setFirst} autoComplete="new-password" autoFocus={autoFocus} />
      </Field>
      <Field label={labels?.second || t("password.repeat")}>
        <PasswordInput value={second} onChange={setSecond} autoComplete="new-password" invalid={second.length > 0 && !same} onEnter={onEnter} />
      </Field>
      <ul className="grid grid-cols-1 gap-1.5">
        <Rule ok={long}>{t("password.ruleLength", { min: PASSWORD_MIN })}</Rule>
        <Rule ok={same}>{t("password.ruleMatch")}</Rule>
      </ul>
    </div>
  );
}

function Probe({ probe }) {
  const t = useT();
  if (!probe) {
    return (
      <div className="flex items-center gap-2 text-sm text-text-muted">
        <Spinner size={16} /> {t("probe.checking")}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex flex-wrap gap-2">
        <span className={`chip ${probe.workers.ok ? "chip-ok" : "chip-bad"}`}>
          <Icon name={probe.workers.ok ? "check" : "close"} /> {t(probe.workers.ok ? "probe.workersOk" : "probe.workersBad")}
        </span>
        {probe.subdomain.ok && probe.subdomain.name && (
          <span className="chip">
            <Icon name="language" /> <span className="ltr">{probe.subdomain.name}.workers.dev</span>
          </span>
        )}
        <span className={`chip ${probe.zones.ok ? "chip-ok" : ""}`}>
          <Icon name={probe.zones.ok ? "check" : "remove"} /> {probe.zones.ok ? t("probe.zonesOk", { count: probe.zones.count }) : t("probe.zonesNone")}
        </span>
      </div>
      {!probe.workers.ok && <Note kind="bad">{t("probe.workersFix")}</Note>}
      {probe.workers.ok && !probe.zones.ok && <p className="text-sm text-text-muted">{t("probe.zonesHint")}</p>}
    </div>
  );
}

export default function PasswordStep({ state, refresh }) {
  const t = useT();
  const errorText = useErrorText();
  const pending = state.pending;
  const [probe, setProbe] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState("login"); // login | reset, when the space already exists
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const account = pending.accounts.find((a) => a.id === pending.chosen);

  useEffect(() => {
    if (location.search || location.pathname !== "/") history.replaceState(null, "", "/");
  }, []);

  useEffect(() => {
    if (!pending.chosen) return undefined;
    let live = true;
    setProbe(null);
    api("/api/connect/probe").then(
      (result) => live && setProbe(result.probe),
      () => live && setProbe({ workers: { ok: false }, subdomain: { ok: false }, zones: { ok: false } }),
    );
    return () => {
      live = false;
    };
  }, [pending.chosen]);

  const send = async (path, body) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(path, body);
      await refresh();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => send("/api/connect/cancel", {});

  let body;
  if (!pending.chosen) {
    body = (
      <>
        <h1 className="mb-1 text-xl font-bold sm:text-2xl">{t("accounts.title")}</h1>
        <p className="mb-5 text-text-muted">{t("accounts.body")}</p>
        <div className="grid grid-cols-1 gap-2.5" role="radiogroup">
          {pending.accounts.map((item) => (
            <button key={item.id} type="button" role="radio" aria-checked="false" className="choice !flex items-center gap-3" onClick={() => send("/api/connect/account", { accountId: item.id })} disabled={busy}>
              <Icon name="account_circle" className="text-text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold" dir="auto">{item.name}</span>
                <span className="ltr block truncate text-start text-xs text-text-muted">{item.id}</span>
              </span>
              <Icon name="chevron_right" className="text-text-subtle rtl:rotate-180" />
            </button>
          ))}
        </div>
      </>
    );
  } else {
    const canWork = probe?.workers.ok !== false;
    const head = (
      <div className="lg-inset mb-5 grid grid-cols-1 gap-3 rounded-2xl p-3.5">
        <div className="flex items-center gap-3">
          <Icon name="cloud_done" className="text-success" />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-text-muted">{t("probe.connected")}</div>
            <div className="truncate font-semibold" dir="auto">{account?.name}</div>
          </div>
          <span className="chip">{t(pending.kind === "oauth" ? "connection.oauth" : "connection.token")}</span>
        </div>
        <Probe probe={probe} />
      </div>
    );
    if (!pending.exists) {
      body = (
        <>
          <h1 className="mb-1 text-xl font-bold sm:text-2xl">{t("setup.title")}</h1>
          <p className="mb-5 text-text-muted">{t("setup.body")}</p>
          {head}
          <NewPassword onValid={setFresh} onEnter={() => fresh && canWork && send("/api/setup", fresh)} />
          {error && <Note kind="bad" className="mt-4">{errorText(error)}</Note>}
          <Button size="lg" icon="arrow_forward" className="mt-5 w-full [&>.material-symbols-outlined]:rtl:rotate-180" onClick={() => send("/api/setup", fresh)} busy={busy} disabled={!fresh || !canWork}>
            {t("setup.continue")}
          </Button>
          <p className="mt-3 flex items-start gap-2 text-sm text-text-muted">
            <Icon name="key" size={18} className="mt-1" /> <span>{t("setup.safety")}</span>
          </p>
        </>
      );
    } else if (mode === "login") {
      body = (
        <>
          <h1 className="mb-1 text-xl font-bold sm:text-2xl">{t("login.title")}</h1>
          <p className="mb-5 text-text-muted">{t("login.body")}</p>
          {head}
          <Field label={t("password.deployer")}>
            <PasswordInput value={password} onChange={setPassword} autoFocus invalid={!!error} onEnter={() => password && send("/api/login", { password })} />
          </Field>
          {error && <Note kind="bad" className="mt-4">{errorText(error)}</Note>}
          <Button size="lg" icon="login" className="mt-5 w-full" onClick={() => send("/api/login", { password })} busy={busy} disabled={!password}>
            {t("login.signIn")}
          </Button>
          <button type="button" className="link mt-4 text-sm" onClick={() => (setMode("reset"), setError(null))}>
            {t("login.forgot")}
          </button>
        </>
      );
    } else {
      body = (
        <>
          <h1 className="mb-1 text-xl font-bold sm:text-2xl">{t("reset.title")}</h1>
          <p className="mb-5 text-text-muted">{t("reset.body")}</p>
          {head}
          <NewPassword onValid={setFresh} onEnter={() => fresh && send("/api/reset", fresh)} />
          {error && <Note kind="bad" className="mt-4">{errorText(error)}</Note>}
          <Button size="lg" icon="lock_reset" className="mt-5 w-full" onClick={() => send("/api/reset", fresh)} busy={busy} disabled={!fresh}>
            {t("reset.submit")}
          </Button>
          <button type="button" className="link mt-4 text-sm" onClick={() => (setMode("login"), setError(null))}>
            {t("reset.back")}
          </button>
        </>
      );
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 pt-6 sm:px-6 sm:pt-10">
      <Rail current={pending.chosen ? "password" : "connect"} />
      <Card strong className="view-enter" key={`${pending.chosen}-${mode}`}>
        {body}
      </Card>
      <div className="mt-4 text-center">
        <button type="button" className="link text-sm" onClick={cancel}>
          {t("probe.cancel")}
        </button>
      </div>
    </div>
  );
}
