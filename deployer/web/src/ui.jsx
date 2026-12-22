import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "./api.js";
import { useT } from "./i18n.js";

export function Icon({ name, className = "", fill = false, size }) {
  return (
    <span aria-hidden="true" className={`material-symbols-outlined ${fill ? "fill-1" : ""} ${className}`} style={size ? { fontSize: size } : undefined}>
      {name}
    </span>
  );
}

export function Spinner({ size = 18, className = "" }) {
  return (
    <svg className={`spin ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Button({ variant = "primary", size, icon, busy = false, children, className = "", ...rest }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${className}`}>
      {busy ? <Spinner /> : icon ? <Icon name={icon} size={20} /> : null}
      {children}
    </button>
  );
}

export function Card({ className = "", strong = false, children, ...rest }) {
  return (
    <section {...rest} className={`card ${strong ? "lg-glass-strong" : "lg-glass"} p-5 sm:p-6 ${className}`}>
      {children}
    </section>
  );
}

export function Note({ kind = "info", icon, children, className = "" }) {
  const icons = { info: "info", warn: "warning", bad: "error", ok: "check_circle" };
  return (
    <div role={kind === "bad" ? "alert" : undefined} className={`note ${kind === "info" ? "" : `note-${kind}`} ${className}`}>
      <Icon name={icon || icons[kind]} />
      <div className="note-body min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
}

export function Field({ label, hint, error, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {error ? <span className="mt-1.5 block text-sm text-danger">{error}</span> : hint ? <span className="mt-1.5 block text-sm text-text-muted">{hint}</span> : null}
    </label>
  );
}

/** A password box with a show/hide button. Never autofilled into anything else. */
export function PasswordInput({ value, onChange, autoComplete = "current-password", invalid = false, mono = false, placeholder, autoFocus, id, onEnter }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block" dir={mono ? "ltr" : undefined}>
      <input
        id={id}
        className={`field pe-12 ${mono ? "field-mono" : ""}`}
        type={shown ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && onEnter?.()}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        placeholder={placeholder}
        autoFocus={autoFocus}
        spellCheck={false}
        autoCapitalize="off"
        dir={mono ? "ltr" : undefined}
      />
      <button type="button" className="icon-btn absolute end-1 top-1" onClick={() => setShown((v) => !v)} aria-label={shown ? t("common.hide") : t("common.show")} aria-pressed={shown} title={shown ? t("common.hide") : t("common.show")}>
        <Icon name={shown ? "visibility_off" : "visibility"} />
      </button>
    </span>
  );
}

export function CopyButton({ value, label }) {
  const t = useT();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      /* clipboard refused: the text stays selectable */
    }
  };
  return (
    <button type="button" className="icon-btn" onClick={copy} aria-label={label || t("common.copy")} title={done ? t("common.copied") : label || t("common.copy")}>
      <Icon name={done ? "check" : "content_copy"} className={done ? "text-success" : ""} size={20} />
    </button>
  );
}

// Open dialogs, oldest first: only the one on top answers Escape.
const openDialogs = [];

export function Modal({ title, icon, onClose, children, wide = false }) {
  const ref = useRef(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const self = {};
    openDialogs.push(self);
    const onKey = (event) => {
      if (event.key !== "Escape" || openDialogs[openDialogs.length - 1] !== self) return;
      event.stopPropagation();
      close.current?.();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.querySelector("input, select, button:not([data-close])")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      openDialogs.splice(openDialogs.indexOf(self), 1);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);
  // Rendered under <body>: a glass ancestor would otherwise become the box a fixed layer is measured against.
  return createPortal(
    <div className="sheet-wrap lg-scrim fade-in fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`sheet card lg-glass-strong w-full ${wide ? "sm:max-w-2xl" : "sm:max-w-md"} p-5 sm:p-6`}>
        <div className="mb-4 flex items-center gap-3">
          {icon && (
            <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-primary/12 text-primary-hover dark:text-brand-200">
              <Icon name={icon} />
            </span>
          )}
          <h2 id={titleId} className="min-w-0 flex-1 text-lg font-bold">
            {title}
          </h2>
          {onClose && (
            <button type="button" data-close className="icon-btn" onClick={onClose} aria-label="×">
              <Icon name="close" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Turns any failure into a sentence in the user's language, keeping the real reason. */
export function useErrorText() {
  const t = useT();
  return useCallback(
    (error) => {
      if (!error) return "";
      if (!(error instanceof ApiError)) return t("errors.unexpected");
      const known = t(`errors.${error.code}`, error.extra, null);
      if (error.code?.startsWith("cloudflare_")) return `${known || t("errors.cloudflare")} — Cloudflare: ${error.message}`;
      if (error.code === "wrong_password" && error.extra?.remaining != null) return `${known} ${t("errors.remaining", error.extra)}`;
      return known || error.message;
    },
    [t],
  );
}

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastHost({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, kind = "ok") => {
    const id = Math.random().toString(36).slice(2);
    setItems((list) => [...list.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((list) => list.filter((item) => item.id !== id)), kind === "bad" ? 7000 : 3800);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className="toast lg-glass-strong pointer-events-auto flex max-w-md items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium shadow-lg">
            <Icon name={item.kind === "bad" ? "error" : "check_circle"} className={item.kind === "bad" ? "text-danger" : "text-success"} size={20} />
            <span className="min-w-0 break-words">{item.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * Sensitive actions: the server asks for the password again when it was not
 * entered in the last ten minutes. `run(fn)` calls fn(password|undefined) and,
 * when asked, shows the password dialog and calls it once more.
 */
const ReauthContext = createContext(null);
export const useReauth = () => useContext(ReauthContext);

export function ReauthHost({ children }) {
  const t = useT();
  const errorText = useErrorText();
  const [ask, setAsk] = useState(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const run = useCallback(async (fn, { always = false } = {}) => {
    if (!always) {
      try {
        return await fn(undefined);
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.code !== "reauth_required") throw failure;
      }
    }
    return new Promise((resolve, reject) => {
      setPassword("");
      setError(null);
      setAsk({ fn, resolve, reject });
    });
  }, []);

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const value = await ask.fn(password);
      setAsk(null);
      ask.resolve(value);
    } catch (failure) {
      if (failure instanceof ApiError && (failure.code === "wrong_password" || failure.code === "locked")) setError(failure);
      else {
        setAsk(null);
        ask.reject(failure);
      }
    } finally {
      setBusy(false);
      setPassword("");
    }
  };
  const cancel = () => {
    ask?.reject(new ApiError(0, "cancelled", "cancelled"));
    setAsk(null);
  };

  const value = useMemo(() => ({ run }), [run]);
  return (
    <ReauthContext.Provider value={value}>
      {children}
      {ask && (
        <Modal title={t("reauth.title")} icon="lock" onClose={cancel}>
          <p className="mb-4 text-sm text-text-muted">{t("reauth.body")}</p>
          <PasswordInput value={password} onChange={setPassword} onEnter={submit} autoFocus invalid={!!error} placeholder={t("password.current")} />
          {error && <p className="mt-2 text-sm text-danger">{errorText(error)}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={cancel}>
              {t("common.cancel")}
            </Button>
            <Button onClick={submit} busy={busy} disabled={!password}>
              {t("common.confirm")}
            </Button>
          </div>
        </Modal>
      )}
    </ReauthContext.Provider>
  );
}

export const isCancelled = (error) => error instanceof ApiError && error.code === "cancelled";
