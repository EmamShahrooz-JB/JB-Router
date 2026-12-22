import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@/app/globals.css";
import "./styles/motion.css";
import App from "./App.jsx";
import { installSessionExpiryHandler } from "./lib/session.js";

installSessionExpiryHandler();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
