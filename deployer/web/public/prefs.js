// Applies the saved theme and language before the first paint (no flash).
// Only these two display preferences are kept in the browser; nothing else is.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem("jbd-theme");
    if (theme !== "light" && theme !== "dark") theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    root.classList.toggle("dark", theme === "dark");
    var lang = localStorage.getItem("jbd-lang");
    if (lang !== "fa" && lang !== "en") lang = /^fa\b/i.test(navigator.language || "") ? "fa" : "fa";
    root.lang = lang;
    root.dir = lang === "fa" ? "rtl" : "ltr";
  } catch (e) {}
})();
