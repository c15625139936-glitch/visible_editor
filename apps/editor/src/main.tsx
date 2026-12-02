import { createRoot } from "react-dom/client";
// 令牌必须加载：Viewport / 面板的配色只引用 var(--color-*)，
// 不引 tokens.css 会退化成浏览器默认色（editor-ui 视口注释里点过这个坑）。
import "@repo/ui/tokens.css";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(<App />);
