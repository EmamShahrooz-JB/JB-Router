import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { LangProvider } from "./i18n.js";
import { ReauthHost, ToastHost } from "./ui.jsx";
import "./styles.css";

// Icon names are ligatures: keep them hidden until the icon font is ready.
const ready = () => document.documentElement.classList.add("fonts-loaded");
if (document.fonts?.load) document.fonts.load('24px "Material Symbols Outlined"').then(ready, ready);
else ready();
setTimeout(ready, 2500);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <LangProvider>
      <ToastHost>
        <ReauthHost>
          <App />
        </ReauthHost>
      </ToastHost>
    </LangProvider>
  </StrictMode>,
);
