"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

const same = (a, b) => a === b || (a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/**
 * Measures the active item of a group so that one "pill" can slide from the
 * old item to the new one instead of each item switching its own background.
 *
 * containerRef  a positioned element that holds the items and the pill
 * selector      matches the active item inside the container (first match wins)
 * activeKey     changes when another item becomes active; that move is animated
 *
 * Returns { rect, animate }. `rect` stays null until an active item is visible,
 * so the caller can keep its static look as a fallback. Layout changes that
 * only move the active item (resize, a group opening) are followed without
 * animation, otherwise the pill would lag behind the item.
 */
export function useSlidingIndicator(containerRef, selector, activeKey) {
  const [state, setState] = useState({ rect: null, animate: false });
  const last = useRef(null);

  const measure = useCallback((animate) => {
    const container = containerRef.current;
    if (!container) return;
    const el = container.querySelector(selector);
    let rect = null;
    if (el && el.offsetParent !== null && el.offsetWidth > 0) {
      let x = 0;
      let y = 0;
      let node = el;
      while (node && node !== container) {
        x += node.offsetLeft;
        y += node.offsetTop;
        node = node.offsetParent;
      }
      if (node === container) rect = { x, y, w: el.offsetWidth, h: el.offsetHeight };
    }
    const previous = last.current;
    if (same(previous, rect)) return;
    last.current = rect;
    setState({ rect, animate: Boolean(animate && previous && rect) });
  }, [containerRef, selector]);

  useLayoutEffect(() => {
    measure(true);
  }, [measure, activeKey]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(container);
    for (const child of container.children) observer.observe(child);
    return () => observer.disconnect();
  }, [containerRef, measure]);

  return state;
}

/** Inline style of the pill for a measured rect. */
export function pillStyle(rect) {
  if (!rect) return { opacity: 0 };
  return { transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`, width: rect.w, height: rect.h, opacity: 1 };
}
