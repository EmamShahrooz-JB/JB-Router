"use client";

import { useLayoutEffect, useRef } from "react";
import PropTypes from "prop-types";

const defaultFormat = (n) => new Intl.NumberFormat().format(n);

/**
 * A number that counts from the value it showed before to the new one.
 * The text is written straight to the element, so counting does not re-render
 * the parent. With "reduce motion" the new value appears at once.
 */
export default function AnimatedNumber({ value, format = defaultFormat, duration = 800, ...props }) {
  const ref = useRef(null);
  const shown = useRef(0);
  const formatRef = useRef(format);
  formatRef.current = format;
  const target = Number(value) || 0;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const from = shown.current;
    const write = (n) => { el.textContent = formatRef.current(n); };
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || from === target || duration <= 0) {
      shown.current = target;
      write(target);
      return undefined;
    }
    const whole = Number.isInteger(target) && Number.isInteger(from);
    write(from);
    let frame = 0;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 4;
      const current = t === 1 ? target : from + (target - from) * eased;
      shown.current = current;
      write(whole ? Math.round(current) : current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      shown.current = whole ? Math.round(shown.current) : shown.current;
    };
  }, [target, duration]);

  return <span ref={ref} {...props}>{format(target)}</span>;
}

AnimatedNumber.propTypes = {
  value: PropTypes.number,
  format: PropTypes.func,
  duration: PropTypes.number,
};
