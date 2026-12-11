import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { readDocResult, readStartMs } from "./doc-source.ts";

const container = document.getElementById("root");
if (container === null) throw new Error("index.html 缺少 #root 容器");

createRoot(container).render(
  <StrictMode>
    <App docResult={readDocResult(window.location.search)} startMs={readStartMs(window.location.search)} />
  </StrictMode>,
);
