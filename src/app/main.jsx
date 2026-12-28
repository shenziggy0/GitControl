import { createRoot } from "react-dom/client";
import "glisse/styles.css";
import "./styles/tokens.css";
import "./styles/app.css";
import { App } from "./App.jsx";

// xterm 5.5 在 StrictMode 开发态双重挂载时，已销毁实例的挂起帧回调会读取失效的
// renderService 并抛异常，同时会多开一次 PTY；这里不启用 StrictMode。
createRoot(document.getElementById("root")).render(<App />);
