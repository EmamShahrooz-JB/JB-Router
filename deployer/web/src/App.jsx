import { useCallback, useEffect, useState } from "react";
import BrandMark from "@/shared/components/BrandMark";
import { api } from "./api.js";
import { useLang, useT } from "./i18n.js";
import { Button, Card, Icon, Note, useErrorText, useToast } from "./ui.jsx";
import Welcome from "./views/Welcome.jsx";
import PasswordStep from "./views/PasswordStep.jsx";
import Home from "./views/Home.jsx";

function ThemeToggle() {
  const t = useT();
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next ? "#1a1a1a" : "#FDFAF6");
    try {
      localStorage.setItem("jbd-theme", next ? "dark" : "light");
    } catch {
      /* private mode */
    }
    setDark(next);
  };
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={t("top.theme")} title={t("top.theme")}>
      <Icon name={dark ? "light_mode" : "dark_mode"} />
    </button>
  );
}

function TopBar({ session, onSignOut }) {
  const t = useT();
  const { lang, setLang } = useLang();
  return (
    <header className="topbar-wrap sticky top-0 z-40 px-3 pt-3 sm:px-6">
      <div className="topbar lg-glass-strong mx-auto flex max-w-6xl items-center gap-1.5 rounded-full py-1.5 ps-4 pe-1.5 sm:gap-3 sm:ps-5">
        <a href="/" className="ltr flex flex-none items-center gap-2.5 text-text-main no-underline" aria-label="JB-Router Deployer">
          <BrandMark variant="wordmark" size={20} title="" />
          <span className="chip chip-brand hidden min-[380px]:inline-flex">Deployer</span>
        </a>
        <div className="flex-1" />
        {session && (
          <span className="chip hidden max-w-[16rem] md:inline-flex" title={session.accountName}>
            <Icon name="cloud_done" />
            <span className="truncate" dir="auto">
              {session.accountName}
            </span>
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm !min-h-[40px] !px-3" onClick={() => setLang(lang === "fa" ? "en" : "fa")} aria-label={t("top.language")} title={t("top.language")}>
          <Icon name="translate" size={18} />
          <span className={session ? "max-[430px]:hidden" : ""}>{lang === "fa" ? "English" : "فارسی"}</span>
        </button>
        <ThemeToggle />
        {session && (
          <button type="button" className="icon-btn" onClick={onSignOut} aria-label={t("top.signOut")} title={t("top.signOut")}>
            <Icon name="logout" />
          </button>
        )}
      </div>
    </header>
  );
}

function Footer({ state }) {
  const t = useT();
  return (
    <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-5 gap-y-2 px-6 pt-4 pb-8 text-sm text-text-muted">
      <span>{t("footer.line")}</span>
      {state?.project?.repository && (
        <a className="link inline-flex items-center gap-1" href={state.project.repository} target="_blank" rel="noopener noreferrer">
          <Icon name="code" size={16} /> GitHub
        </a>
      )}
      <span className="inline-flex items-center gap-1">
        <Icon name="lock" size={16} /> {t("footer.secure")}
      </span>
    </footer>
  );
}

function Loading() {
  return (
    <div className="mx-auto grid grid-cols-1 max-w-3xl gap-4 px-4 pt-10 sm:px-6" aria-busy="true">
      <div className="skeleton h-10 w-2/3" />
      <div className="skeleton h-5 w-full" />
      <div className="skeleton h-64 w-full !rounded-[26px]" />
    </div>
  );
}

export default function App() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [state, setState] = useState(null);
  const [failure, setFailure] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const next = await api("/api/state");
      setState(next);
      setFailure(null);
      return next;
    } catch (error) {
      setFailure(error);
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const signOut = async () => {
    try {
      await api("/api/logout", {});
      toast(t("top.signedOut"));
    } catch {
      /* the cookie is cleared on the next answer anyway */
    }
    refresh();
  };

  let view;
  if (failure && !state) {
    view = (
      <div className="view-enter mx-auto max-w-xl px-4 pt-12 sm:px-6">
        <Card strong>
          <h1 className="mb-3 text-xl font-bold">{t("boot.failedTitle")}</h1>
          <Note kind="bad">{failure.code === "not_configured" ? t("boot.notConfigured") : errorText(failure)}</Note>
          <Button className="mt-5" icon="refresh" onClick={refresh}>
            {t("common.retry")}
          </Button>
        </Card>
      </div>
    );
  } else if (!state) view = <Loading />;
  else if (state.session) view = <Home state={state} refresh={refresh} />;
  else if (state.pending) view = <PasswordStep state={state} refresh={refresh} />;
  else view = <Welcome state={state} refresh={refresh} />;

  return (
    <div className="stage flex flex-col">
      <div className="stage-light" aria-hidden="true">
        <div className="stage-orb a" />
        <div className="stage-orb b" />
        <div className="stage-orb c" />
        <div className="stage-grid" />
      </div>
      <TopBar session={state?.session} onSignOut={signOut} />
      <main className="flex-1 pb-10">{view}</main>
      <Footer state={state} />
    </div>
  );
}
