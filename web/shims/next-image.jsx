// `next/image` compatibility: assets are static files served by Workers Static
// Assets, so a plain <img> with lazy loading + async decoding is the right tool.
import { forwardRef } from "react";

const Image = forwardRef(function Image(
  { src, alt = "", width, height, fill, priority, unoptimized: _u, quality: _q, placeholder: _p, blurDataURL: _b, loader: _l, sizes, style, ...rest },
  ref,
) {
  const resolved = typeof src === "string" ? src : src?.src || "";
  const fillStyle = fill ? { position: "absolute", inset: 0, width: "100%", height: "100%" } : null;
  return (
    <img
      ref={ref}
      src={resolved}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      sizes={sizes}
      loading={priority ? "eager" : "lazy"}
      decoding="async"
      style={{ ...fillStyle, ...style }}
      {...rest}
    />
  );
});

export default Image;
