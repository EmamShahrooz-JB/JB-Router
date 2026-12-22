"use client";

import { cn } from "@/shared/utils/cn";
import { REFRESH_ICONS, useBusyPhase } from "./RefreshButton";

const variants = {
  primary: "bg-[#e56a4a] hover:bg-[#c24a2f] text-white disabled:bg-surface-3 disabled:text-text-muted",
  secondary: "bg-white/50 hover:bg-white/65 dark:bg-white/10 dark:hover:bg-white/14 border border-border text-text-main disabled:opacity-50",
  outline: "bg-transparent border border-border text-text-main hover:bg-black/[0.03] dark:hover:bg-white/[0.05]",
  ghost: "text-text-muted hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-text-main",
  danger: "bg-red-600 hover:bg-red-700 text-white disabled:bg-surface-3 disabled:text-text-muted",
  success: "bg-green-700 hover:bg-green-800 text-white disabled:bg-surface-3 disabled:text-text-muted",
};

const sizes = {
  xs: "h-6 px-2.5 text-[11px] rounded-full gap-1.5",
  sm: "h-7 px-3 text-xs rounded-full",
  md: "h-9 px-4 text-sm rounded-full",
  lg: "h-11 px-6 text-sm rounded-full",
};

export default function Button({
  children,
  variant = "primary",
  size = "md",
  type = "button",
  icon,
  iconRight,
  disabled = false,
  loading = false,
  fullWidth = false,
  className,
  ...props
}) {
  // Refresh-like buttons keep their own arrow while loading: it spins, a light
  // runs around the edge, and it settles with a ripple when the work is done.
  const isRefresh = REFRESH_ICONS.has(icon);
  const phase = useBusyPhase(isRefresh && loading);
  const iconSize = size === "xs" ? "text-[14px]" : "text-[18px]";

  return (
    <button
      type={type}
      data-phase={isRefresh ? phase : undefined}
      data-variant={isRefresh ? variant : undefined}
      className={cn(
        "lg-btn jb-btn inline-flex items-center justify-center gap-2 font-semibold cursor-pointer whitespace-nowrap",
        isRefresh && "jb-refresh-btn",
        (variant === "primary" || variant === "danger" || variant === "success") && "jb-btn-sheen",
        "transition-all duration-150 ease-out",
        "active:scale-[0.97] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100",
        variants[variant],
        sizes[size],
        fullWidth && "w-full",
        className
      )}
      disabled={disabled || loading}
      {...props}
    >
      {isRefresh ? (
        <span aria-hidden="true" className={cn("material-symbols-outlined jb-refresh-icon", iconSize)}>{icon}</span>
      ) : loading ? (
        <span aria-hidden="true" className={cn("material-symbols-outlined animate-spin", size === "xs" ? "text-[14px]" : "text-[18px]")}>progress_activity</span>
      ) : icon ? (
        <span aria-hidden="true" className={cn("material-symbols-outlined", size === "xs" ? "text-[14px]" : "text-[18px]")}>{icon}</span>
      ) : null}
      {children}
      {iconRight && !loading && (
        <span aria-hidden="true" className={cn("material-symbols-outlined", size === "xs" ? "text-[14px]" : "text-[18px]")}>{iconRight}</span>
      )}
    </button>
  );
}
