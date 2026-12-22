"use client";

import PropTypes from "prop-types";
import { BRAND_CORAL, MONOGRAM, WORDMARK } from "./brandArt";

/**
 * JB-Router logo, drawn inline so it needs no request and follows the theme:
 * the letters take the current text colour, the route keeps the brand colour.
 *
 * `size` is the height in pixels; the width follows from the artwork.
 * variant "monogram" is J and B joined by the route, "wordmark" is the full name.
 * Pass an empty `title` where the name is already written next to the mark.
 */
export default function BrandMark({ size = 28, variant = "monogram", className = "", title = "JB-Router", animate = true }) {
  const art = variant === "wordmark" ? WORDMARK : MONOGRAM;
  const [x, y, w, h] = art.viewBox;
  const [dx, dy, dw, dh, dr] = art.dash;
  const dotXs = art.dots.map(([cx]) => cx);
  const fromX = Math.min(...dotXs);
  const travel = Math.max(...dotXs) - fromX;
  return (
    <svg
      height={size}
      width={Math.round((size * w) / h * 100) / 100}
      viewBox={`${x} ${y} ${w} ${h}`}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      className={className}
    >
      <path d={art.letters} fill="currentColor" />
      {art.dots.map(([cx, cy, r]) => (
        <circle key={cx} cx={cx} cy={cy} r={r} fill={BRAND_CORAL} />
      ))}
      <rect className={animate ? "jb-mark-route" : undefined} x={dx} y={dy} width={dw} height={dh} rx={dr} fill={BRAND_CORAL} />
      {/* A signal that travels along the route: once when the mark appears, again on hover. */}
      {animate && (
        <circle className="jb-mark-signal" cx={fromX} cy={art.dots[0][1]} r={dh * 0.42} fill="#FFE4DD" style={{ "--jb-signal-dx": `${travel}px` }} />
      )}
    </svg>
  );
}

BrandMark.propTypes = {
  size: PropTypes.number,
  variant: PropTypes.oneOf(["monogram", "wordmark"]),
  className: PropTypes.string,
  title: PropTypes.string,
  animate: PropTypes.bool,
};

/** The full "JB-Router" wordmark. */
export function BrandWordmark(props) {
  return <BrandMark {...props} variant="wordmark" />;
}
