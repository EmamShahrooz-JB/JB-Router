import { useEffect, useState } from "react";
import Modal from "@/shared/components/Modal";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";

/**
 * Asks for the dashboard password again before a sensitive action.
 * `onConfirm(password, extra)` must return a promise; a 403/429 from the server
 * is shown here and the dialog stays open, anything else is passed to `onError`.
 */
export default function OwnerConfirm({ isOpen, onClose, onConfirm, title, confirmLabel, tone = "primary", icon = "lock", children, typeToConfirm, acknowledgement }) {
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const focusPassword = () => document.getElementById("jb-owner-password")?.focus();

  useEffect(() => {
    if (!isOpen) return undefined;
    setPassword("");
    setTyped("");
    setAcknowledged(false);
    setError("");
    setBusy(false);
    const timer = setTimeout(focusPassword, 80);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const ready = password.length > 0 && (!typeToConfirm || typed.trim() === typeToConfirm) && (!acknowledgement || acknowledged);

  const submit = async (event) => {
    event?.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm(password, { acknowledged });
    } catch (e) {
      setError(e?.message || "The request failed");
      if (e?.code === "invalid_password") {
        setPassword("");
        focusPassword();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={busy ? () => {} : onClose}
      title={title}
      size="md"
      closeOnOverlay={false}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={tone} icon={icon} onClick={submit} loading={busy} disabled={!ready}>{confirmLabel}</Button>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="text-sm text-text-muted">{children}</div>
        {acknowledgement && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-[14px] border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-text-main">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-amber-600" />
            <span>{acknowledgement}</span>
          </label>
        )}
        {typeToConfirm && (
          <Input label={`Type ${typeToConfirm} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        )}
        <Input
          id="jb-owner-password"
          type="password"
          label="Dashboard password"
          hint="Asked again because this changes what is running."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          error={error || undefined}
          icon="key"
        />
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
      </form>
    </Modal>
  );
}
