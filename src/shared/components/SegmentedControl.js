"use client";

import { useRef } from "react";
import { cn } from "@/shared/utils/cn";
import { useSlidingIndicator, pillStyle } from "@/shared/hooks/useSlidingIndicator";

export default function SegmentedControl({
  options = [],
  value,
  onChange,
  size = "md",
  ariaLabel = "View",
  className,
}) {
  const sizes = {
    sm: "h-7 text-xs",
    md: "h-9 text-sm",
    lg: "h-11 text-base",
  };

  // One chip slides between the options; until it is measured (or when the
  // control is hidden) the active option keeps its own background.
  const groupRef = useRef(null);
  const { rect, animate } = useSlidingIndicator(groupRef, '[aria-pressed="true"]', `${value}|${options.length}`);

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex items-center p-1 rounded-full overflow-x-auto lg-inset",
        className
      )}
    >
      <span aria-hidden="true" data-animate={animate} className="jb-pill jb-seg-pill lg-segment-active bg-white/90 dark:bg-white/12" style={pillStyle(rect)} />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={cn(
            "lg-btn relative shrink-0 px-4 rounded-full font-medium transition-all duration-300 [transition-timing-function:var(--lg-ease-spring)]",
            sizes[size],
            value === option.value
              ? (rect ? "text-text-main" : "lg-segment-active bg-white/90 text-text-main dark:bg-white/12")
              : "text-text-muted hover:text-text-main"
          )}
        >
          {option.icon && (
            <span className="material-symbols-outlined text-[16px] mr-1.5">
              {option.icon}
            </span>
          )}
          {option.label}
        </button>
      ))}
    </div>
  );
}
