// Applied before first paint so a reload never flashes the wrong theme.
// Mirrors the zustand-persist "theme" key and the `dark` class the app sets.
// Kept as an external file (not inline) so the Content-Security-Policy can
// forbid inline scripts.
(function () {
  // The page itself is served without the Worker, so the move to HTTPS happens
  // here. Local addresses (localhost, IP literals, *.local) are left alone.
  var host = location.hostname;
  if (location.protocol === "http:" && host !== "localhost" && !/^[\d.]+$/.test(host) && host.charAt(0) !== "[" && !/\.local$/.test(host)) {
    location.replace("https://" + location.host + location.pathname + location.search + location.hash);
    return;
  }
  try {
    var stored = localStorage.getItem("theme");
    var theme = stored ? (JSON.parse(stored).state || {}).theme : "system";
    theme = theme || "system";
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (theme === "dark" || (theme === "system" && prefersDark)) document.documentElement.classList.add("dark");
  } catch (e) {}
  var root = document.documentElement;
  var done = function () { root.classList.add("fonts-loaded"); };
  if (document.fonts && document.fonts.load) {
    document.fonts.load('24px "Material Symbols Outlined"').then(done, done);
    setTimeout(done, 3000);
  } else {
    done();
  }
})();
