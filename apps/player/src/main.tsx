import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (root === null) throw new Error("缺少 #root");
createRoot(root).render(
  <StrictMode>
    <div data-testid="player-skeleton">player skeleton ok</div>
  </StrictMode>,
);
