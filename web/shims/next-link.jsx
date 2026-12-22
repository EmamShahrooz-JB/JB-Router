// `next/link` compatibility: a real <a> (middle-click, copy link…) that
// navigates client-side for same-origin plain left clicks.
import { forwardRef } from "react";
import { navigate } from "../lib/router.jsx";

function hrefToString(href) {
  if (typeof href === "string") return href;
  if (!href) return "#";
  const query = href.query ? `?${new URLSearchParams(href.query).toString()}` : "";
  return `${href.pathname || ""}${query}${href.hash || ""}`;
}

const Link = forwardRef(function Link(
  { href, replace = false, scroll = true, prefetch: _prefetch, onClick, target, children, ...rest },
  ref,
) {
  const url = hrefToString(href);
  const handleClick = (event) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (target && target !== "_self") return;
    if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) || url.startsWith("mailto:") || rest.download !== undefined) return;
    event.preventDefault();
    navigate(url, { replace, scroll });
  };
  return (
    <a ref={ref} href={url} target={target} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
});

export default Link;
