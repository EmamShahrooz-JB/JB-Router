import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState } from "react";
import en from "./locales/en.js";
import fa from "./locales/fa.js";

export const LOCALES = { fa, en };

function lookup(dict, key) {
  let node = dict;
  for (const part of key.split(".")) {
    if (node == null || typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

// In right-to-left text every inserted value (a name, an address, a number with a unit)
// is isolated, so Latin values next to each other keep the order of the sentence.
const ISOLATE = { fa: ["\u2068", "\u2069"] };

/** `{name}` in a text is replaced by params.name. */
export function translate(lang, key, params, fallback) {
  const text = lookup(LOCALES[lang], key) ?? lookup(LOCALES.en, key);
  if (text === undefined) return fallback === undefined ? key : fallback;
  if (!params) return text;
  const [open, close] = ISOLATE[lang] || ["", ""];
  return text.replace(/\{(\w+)\}/g, (_, name) => (params[name] ?? params[name] === 0 ? `${open}${params[name]}${close}` : ""));
}

const LangContext = createContext({ lang: "fa", setLang: () => {}, t: (key) => key });

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(() => (document.documentElement.lang === "en" ? "en" : "fa"));
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";
    document.title = translate(lang, "meta.title");
  }, [lang]);
  const setLang = useCallback((next) => {
    try {
      localStorage.setItem("jbd-lang", next); // a display preference, nothing else is kept in the browser
    } catch {
      /* private mode */
    }
    setLangState(next);
  }, []);
  const t = useCallback((key, params, fallback) => translate(lang, key, params, fallback), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return createElement(LangContext.Provider, { value }, children);
}

export const useT = () => useContext(LangContext).t;
export const useLang = () => useContext(LangContext);

export function useFormat() {
  const { lang } = useLang();
  return useMemo(() => {
    const locale = lang === "fa" ? "fa-IR" : "en-GB";
    const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    return {
      dateTime: (value) => (value ? dateTime.format(new Date(value)) : "—"),
      ago: (value) => {
        if (!value) return "—";
        const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
        const abs = Math.abs(seconds);
        if (abs < 60) return relative.format(Math.round(seconds), "second");
        if (abs < 3600) return relative.format(Math.round(seconds / 60), "minute");
        if (abs < 86400) return relative.format(Math.round(seconds / 3600), "hour");
        return relative.format(Math.round(seconds / 86400), "day");
      },
    };
  }, [lang]);
}
