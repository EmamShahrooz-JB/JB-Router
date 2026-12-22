"use client";

import { flushSync } from "react-dom";
import { useTheme } from "@/shared/hooks/useTheme";
import { cn } from "@/shared/utils/cn";

export default function ThemeToggle({ className, variant = "default" }) {
  const { isDark, toggleTheme } = useTheme();

  // The new theme spreads out from the button in a circle. Browsers without
  // view transitions, and users who ask for reduced motion, switch at once.
  const handleClick = (event) => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (typeof document.startViewTransition !== "function" || reduce) {
      toggleTheme();
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const root = document.documentElement;
    root.classList.add("jb-theme-switching");
    const done = () => root.classList.remove("jb-theme-switching");
    try {
      const transition = document.startViewTransition(() => {
        flushSync(() => toggleTheme());
      });
      transition.ready
        .then(() => {
          root.animate(
            { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
            { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" },
          );
        })
        .catch(() => {});
      transition.finished.then(done, done);
    } catch {
      done();
      toggleTheme();
    }
  };

  const variants = {
    default: cn(
      "flex items-center justify-center size-8 rounded-full",
      "text-text-muted hover:text-text-main",
      "hover:bg-white/45 dark:hover:bg-white/8 transition-colors"
    ),
    card: cn(
      "flex items-center justify-center size-11 rounded-full",
      "lg-glass lg-interactive",
      "text-text-muted hover:text-brand-600",
      "group"
    ),
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(variants[variant], className)}
      aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
      title={`Switch to ${isDark ? "light" : "dark"} mode`}
    >
      <span
        key={isDark ? "dark" : "light"}
        className={cn(
          "material-symbols-outlined jb-icon-swap",
          variant === "card" && "transition-transform duration-300 group-hover:rotate-12"
        )}
        style={{ fontSize: "18px" }}
      >
        {isDark ? "light_mode" : "dark_mode"}
      </span>
    </button>
  );
}
