import { useState } from "react";
import Button from "@/shared/components/Button";

/** "Reload dashboard": the arrow spins for a moment, then the page reloads. */
export default function ReloadButton({ children = "Reload dashboard", ...props }) {
  const [busy, setBusy] = useState(false);
  const reload = () => {
    if (busy) return;
    setBusy(true);
    setTimeout(() => window.location.reload(), 650);
  };
  return <Button variant="primary" icon="refresh" loading={busy} onClick={reload} {...props}>{children}</Button>;
}
