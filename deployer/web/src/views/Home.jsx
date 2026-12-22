import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { useT } from "../i18n.js";
import { Button, Card, Modal, Note, isCancelled, useErrorText, useReauth, useToast } from "../ui.jsx";
import AddressForm from "./AddressForm.jsx";
import Panel from "./Panel.jsx";
import Rail from "./Rail.jsx";
import RunView from "./RunView.jsx";

/** Signed in: the first installation, a run under way, or the panel. */
export default function Home({ state, refresh }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const reauth = useReauth();
  const [panel, setPanel] = useState(null);
  const [failure, setFailure] = useState(null);
  const [runId, setRunId] = useState(null);

  const load = useCallback(async () => {
    try {
      const next = await api("/api/panel");
      setPanel(next);
      setFailure(null);
      return next;
    } catch (error) {
      if (error.code === "signed_out") refresh();
      else setFailure(error);
      return null;
    }
  }, [refresh]);

  useEffect(() => {
    load().then((next) => next?.activeRun && setRunId(next.activeRun));
    if (location.search || location.pathname !== "/") history.replaceState(null, "", "/");
  }, [load]);

  // A fresh connection made while signed in (Cloudflare sign-in comes back here).
  const adoptPending = async (accept) => {
    try {
      if (accept) {
        if (state.pending.chosen !== state.session.accountId) await api("/api/connect/account", { accountId: state.session.accountId });
        await reauth.run((password) => api("/api/connection/replace", { password }));
        toast(t("connection.replaced"));
      } else await api("/api/connect/cancel", {});
    } catch (error) {
      await api("/api/connect/cancel", {}).catch(() => null);
      if (!isCancelled(error)) toast(errorText(error), "bad");
    }
    await refresh();
    load();
  };

  const closeRun = () => {
    // The run changed things: show the panel only once it is read again.
    setPanel(null);
    setRunId(null);
    load();
  };

  let body;
  if (failure && !panel) {
    body = (
      <Card strong className="mx-auto max-w-xl">
        <Note kind="bad">{errorText(failure)}</Note>
        <Button className="mt-4" icon="refresh" onClick={load}>
          {t("common.retry")}
        </Button>
      </Card>
    );
  } else if (!panel) {
    body = (
      <div className="mx-auto grid grid-cols-1 max-w-3xl gap-4" aria-busy="true">
        <div className="skeleton h-9 w-1/2" />
        <div className="skeleton h-72 !rounded-[26px]" />
      </div>
    );
  } else if (!panel.config.installed) {
    body = (
      <div className="mx-auto max-w-2xl">
        <Rail current={runId ? "deploy" : "address"} />
        <Card strong className="view-enter" key={runId || "form"}>
          {runId ? (
            <RunView runId={runId} onClose={closeRun} onRetry={closeRun} />
          ) : (
            <>
              <h1 className="mb-1 text-xl font-bold sm:text-2xl">{t("address.title")}</h1>
              <p className="mb-5 text-text-muted">{t("address.body")}</p>
              {!panel.connection && <Note kind="warn" className="mb-4">{t("connection.missing")}</Note>}
              <AddressForm kind="install" state={state} panel={panel} onStarted={setRunId} onReconnected={load} />
            </>
          )}
        </Card>
      </div>
    );
  } else {
    body = <Panel state={state} panel={panel} reload={load} refresh={refresh} runId={runId} setRunId={setRunId} closeRun={closeRun} />;
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-10">
      {body}
      {state.pending && panel && (
        <Modal title={t("connection.pendingTitle")} icon="key" onClose={() => adoptPending(false)}>
          <p className="text-sm text-text-muted">{t(state.pending.accounts.some((a) => a.id === state.session.accountId) ? "connection.pendingBody" : "connection.pendingOther")}</p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => adoptPending(false)}>
              {t("common.cancel")}
            </Button>
            {state.pending.accounts.some((a) => a.id === state.session.accountId) && (
              <Button icon="check" onClick={() => adoptPending(true)}>
                {t("connection.useNew")}
              </Button>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
