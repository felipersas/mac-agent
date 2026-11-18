import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles/globals.css";
import { App } from "./app/providers.tsx";
import { installTheme } from "./lib/theme.ts";
import { installVisibilityTracking } from "./lib/visibility.ts";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("missing #root element");
}

installTheme();
installVisibilityTracking();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
