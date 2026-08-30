import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createOfflineFetch } from "./security/index.ts";
import "./styles.css";

// Defense in depth for any future renderer code: only bundled/local resources may fetch.
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = createOfflineFetch(nativeFetch);

// Vite folds DEV=false in release builds, removing the test-only module from the graph.
if (import.meta.env.DEV && window.location.search.includes("test-harness=1")) {
  void import("./test-harness/renderer.ts").then(({ installRendererHarness }) => {
    installRendererHarness();
  });
}

const root = document.getElementById("root");

if (!root) {
  throw new Error("Desktop root element was not found");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
