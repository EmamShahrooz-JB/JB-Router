"use client";

import { useId } from "react";
import PropTypes from "prop-types";

/**
 * JB-Router logo mark: one inbound node fanning out to three providers.
 * Inline SVG so it needs no network request and follows the size prop.
 */
export default function BrandMark({ size = 36, className = "", title = "JB-Router" }) {
  // Each mark needs its own gradient id: when two marks share one id the browser
  // resolves it to the first, and a gradient inside a hidden element (the
  // collapsed sidebar on phones) paints nothing.
  const gradientId = `jb-brand-gradient-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label={title}
      className={className}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#f08a5d" />
          <stop offset="1" stopColor="#b83b5e" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${gradientId})`} />
      <g stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 16h5" />
        <path className="jb-mark-route" d="M14 16c4 0 4-7 9-7" />
        <path className="jb-mark-route" d="M14 16h9" />
        <path className="jb-mark-route" d="M14 16c4 0 4 7 9 7" />
      </g>
      <g fill="#fff">
        <circle cx="8" cy="16" r="2.6" />
        <circle cx="24" cy="9" r="2.2" />
        <circle cx="24" cy="16" r="2.2" />
        <circle cx="24" cy="23" r="2.2" />
      </g>
    </svg>
  );
}

BrandMark.propTypes = {
  size: PropTypes.number,
  className: PropTypes.string,
  title: PropTypes.string,
};
