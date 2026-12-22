// `next/font/google` compatibility. Inter is self-hosted (@fontsource-variable/inter,
// imported in web/main.jsx) — no request ever goes to Google.
export function Inter() {
  return { className: "font-sans", variable: "font-inter-variable", style: { fontFamily: "'Inter Variable', Inter, sans-serif" } };
}
