"use client";

import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";

/** Icons that mean "run this again"; Button gives them the same motion. */
export const REFRESH_ICONS = new Set(["refresh", "sync", "autorenew", "restart_alt", "cached"]);

/**
 * "idle" → "busy" while the work runs → "done" for a moment after it ends →
 * "idle". The styles hang on this one value (data-phase on the button).
 */
export function useBusyPhase(busy) {
  const [phase, setPhase] = useState(busy ? "busy" : "idle");
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      setPhase("busy");
      return undefined;
    }
    if (!wasBusy.current) return undefined;
    wasBusy.current = false;
    setPhase("done");
    const timer = setTimeout(() => setPhase("idle"), 750);
    return () => clearTimeout(timer);
  }, [busy]);
  return phase;
}

/**
 * A refresh button: the arrow turns under the pointer, winds back when
 * pressed, spins while `busy` with a light running around the edge, and
 * settles with a ripple when the work is done. Looks come from `className`,
 * so it replaces any plain <button> that holds a refresh icon.
 */
export default function RefreshButton({ busy = false, icon = "refresh", iconClassName, iconStyle, className, disabled, children, ...props }) {
  const phase = useBusyPhase(busy);
  return (
    <button type="button" {...props} disabled={disabled ?? busy} data-phase={phase} aria-busy={busy || undefined} className={cn("jb-refresh-btn", className)}>
      <span aria-hidden="true" className={cn("material-symbols-outlined jb-refresh-icon", iconClassName)} style={iconStyle}>{icon}</span>
      {children}
    </button>
  );
}

RefreshButton.propTypes = {
  busy: PropTypes.bool,
  icon: PropTypes.string,
  iconClassName: PropTypes.string,
  iconStyle: PropTypes.object,
  className: PropTypes.string,
  disabled: PropTypes.bool,
  children: PropTypes.node,
};
