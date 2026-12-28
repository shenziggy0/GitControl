import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const baseUrl = process.env.GC_PREVIEW_URL || "http://127.0.0.1:1420/";

function chromePath() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    if (found.status === 0) return found.stdout.trim();
  }
  return null;
}

async function serveUrl(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

async function waitFor(fn, { timeout = 8000, interval = 80, label = "" } = {}) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(`等待超时${label ? `：${label}` : ""}${lastError ? ` (${lastError})` : ""}`);
}

let viteProcess = null;
let chromeProcess = null;
let chromeDir = null;
let socket = null;

try {
  const chrome = chromePath();
  if (!chrome) {
    console.log("SKIP: 未找到 Chrome/Chromium，跳过浏览器 E2E。可设置 CHROME_PATH。");
    process.exit(0);
  }

  if (!(await serveUrl(baseUrl))) {
    viteProcess = spawn(
      process.execPath,
      [join(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "1420", "--strictPort"],
      { cwd: root, stdio: "ignore" }
    );
    await waitFor(() => serveUrl(baseUrl), { timeout: 15000, label: "启动 Vite" });
  }

  const port = await freePort();
  chromeDir = mkdtempSync(join(tmpdir(), "gc-e2e-"));
  chromeProcess = spawn(
    chrome,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${chromeDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-sandbox",
      "--window-size=1440,900",
      baseUrl,
    ],
    { stdio: "ignore" }
  );

  let target = null;
  await waitFor(
    async () => {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl);
      return target;
    },
    { timeout: 12000, label: "启动 Chrome 页面" }
  );

  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener("open", resolveOpen, { once: true });
    socket.addEventListener("error", rejectOpen, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const exceptions = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve: done, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else done(message.result);
    } else if (message.method === "Runtime.exceptionThrown") {
      exceptions.push(message.params.exceptionDetails?.text || "Runtime exception");
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression:
        typeof expression === "string" ? expression : `(${expression})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result?.value;
  };
  const waitForExpr = (expression, options = {}) =>
    waitFor(async () => evaluate(expression), options);
  const pressKey = (key, code, modifiers = 0) =>
    send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });

  const checks = [];
  const check = (name, condition, extra = "") => {
    assert.ok(condition, `${name}${extra ? ` :: ${extra}` : ""}`);
    checks.push(name);
    console.log(`PASS ${name}${extra ? ` :: ${extra}` : ""}`);
  };

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await waitForExpr(
    `document.querySelector(".gc-large-title")?.textContent === "多仓总览"`,
    { timeout: 12000, label: "启动多仓总览" }
  );
  check("startup overview", true);

  // 主题持久化
  await evaluate(`document.querySelector('[aria-label="切换深色外观"]')?.click()`);
  await waitForExpr(`document.documentElement.getAttribute("data-theme") === "dark"`);
  await waitForExpr(`localStorage.getItem("gc.theme") === "dark"`);
  await send("Page.reload");
  await waitForExpr(
    `document.querySelector(".gc-large-title")?.textContent === "多仓总览"`,
    { timeout: 12000, label: "刷新后首页" }
  );
  await waitForExpr(
    `document.documentElement.getAttribute("data-theme") === "dark"`,
    { timeout: 5000, label: "刷新后主题恢复" }
  );
  check("theme persists across reload", true);
  await evaluate(`document.querySelector('[aria-label="切换深色外观"]')?.click()`);
  await waitForExpr(`document.documentElement.getAttribute("data-theme") === "light"`);
  await evaluate(`(() => {
    window.__errs = [];
    window.addEventListener("error", (event) => window.__errs.push(String(event.message)));
    window.addEventListener("unhandledrejection", (event) => window.__errs.push(String(event.reason)));
  })()`);

  // 历史时间线 + 引用 Popover
  await evaluate(`[...document.querySelectorAll("[role=radio],[role=tab]")].find(e => e.textContent.trim() === "历史")?.click()`);
  await waitForExpr(`document.querySelectorAll(".gc-graph-row").length >= 6`);
  const graph = await evaluate(`(() => ({
    heights: [...document.querySelectorAll(".gc-graph-row")].map(r => Math.round(r.getBoundingClientRect().height)),
    moreButtons: document.querySelectorAll(".gc-ref-more-btn").length,
  }))()`);
  assert.ok(graph.moreButtons >= 1, "应存在折叠 +N 徽标");
  assert.ok(graph.heights.every((height) => height === 54), `行高应统一为 54：${graph.heights}`);
  await evaluate(`document.querySelector(".gc-ref-more-btn")?.click()`);
  await waitForExpr(`Boolean(document.querySelector(".gc-ref-popover"))`);
  const popoverChips = await evaluate(`document.querySelectorAll(".gc-ref-popover .gc-ref-chip").length`);
  check("history ref popover", popoverChips >= 3, `chips=${popoverChips}`);
  await pressKey("Escape", "Escape");
  await waitForExpr(`!document.querySelector(".gc-ref-popover")`);
  check("ref popover closes with Escape", true);

  // 快速搜索（所有项目）
  await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))`);
  await waitForExpr(`document.querySelector(".lg-modal-card")?.textContent?.includes("快速搜索")`);
  await evaluate(`[...document.querySelectorAll(".lg-modal-card [role=radio]")].find(e => e.textContent.trim() === "所有项目")?.click()`);
  await waitForExpr(`document.querySelectorAll(".lg-modal-card .gc-list-row").length >= 12`, { timeout: 8000 });
  const searchText = await evaluate(`document.querySelector(".lg-modal-card")?.textContent || ""`);
  check(
    "cross-project search results",
    ["GitControl", "Meadow Widgets", "SyncCore API"].every((name) => searchText.includes(name))
  );
  await evaluate(`document.querySelector('.lg-modal-card button[aria-label="Close"]')?.click()`);
  await waitForExpr(`!document.querySelector(".lg-modal-card")`, { timeout: 3000 });

  // 仓库管理：置顶 + 分组
  await evaluate(`[...document.querySelectorAll('[aria-label="更多操作"]')].find(b => b.offsetParent !== null)?.click()`);
  await waitForExpr(`[...document.querySelectorAll("button,[role=menuitem]")].some(e => e.textContent.includes("管理仓库"))`);
  await evaluate(`[...document.querySelectorAll("button,[role=menuitem]")].find(e => e.textContent.includes("管理仓库"))?.click()`);
  await waitForExpr(`document.querySelector(".lg-modal-card")?.textContent?.includes("管理仓库")`);
  await evaluate(`document.querySelector('.lg-modal-card button[aria-label="置顶 GitControl"]')?.click()`);
  await waitForExpr(`[...document.querySelectorAll(".gc-toast")].some(e => e.textContent.includes("已置顶项目"))`);
  await evaluate(`(() => {
    const input = document.querySelector('.lg-modal-card input[aria-label="Meadow Widgets 的分组"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(input, "工作");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await evaluate(`(() => {
    const row = [...document.querySelectorAll(".lg-modal-card .gc-list-row")].find(r => r.textContent.includes("Meadow Widgets"));
    [...row.querySelectorAll("button")].find(b => b.textContent.trim() === "保存分组")?.click();
  })()`);
  await waitForExpr(`[...document.querySelectorAll(".gc-toast")].some(e => e.textContent.includes("已保存分组"))`);
  await evaluate(`[...document.querySelectorAll(".lg-modal-card button")].find(b => b.textContent.trim() === "关闭")?.click()`);
  await waitForExpr(`!document.querySelector(".lg-modal-card")`);
  const sidebar = await evaluate(`document.querySelector(".gc-shell-sidebar")?.textContent || ""`);
  check("sidebar pinned/group sections", sidebar.includes("置顶") && sidebar.includes("工作") && sidebar.includes("★ GitControl"));

  // 开发报告分组筛选
  await evaluate(`[...document.querySelectorAll("[role=radio],[role=tab]")].find(e => e.textContent.trim() === "总览")?.click()`);
  await waitForExpr(`document.querySelectorAll(".gc-overview-row").length === 4`);
  await evaluate(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "开发报告")?.click()`);
  await waitForExpr(`document.querySelector(".lg-modal-card")?.textContent?.includes("共 3 个 Git 项目")`, { timeout: 8000 });
  await evaluate(`(() => {
    const select = document.querySelector('.lg-modal-card select[aria-label="报告分组筛选"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
    setter.call(select, "工作");
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitForExpr(`document.querySelector(".lg-modal-card")?.textContent?.includes("共 1 个 Git 项目")`);
  check("report group filter", true);
  await evaluate(`document.querySelector('.lg-modal-card button[aria-label="Close"]')?.click()`);
  await waitForExpr(`!document.querySelector(".lg-modal-card")`);

  // 报告失败项与仅重试失败项
  const failUrl = new URL(baseUrl);
  failUrl.searchParams.set("failActivityOnce", "proj-meadow");
  await send("Page.navigate", { url: failUrl.toString() });
  await waitForExpr(
    `document.querySelector(".gc-large-title")?.textContent === "多仓总览"`,
    { timeout: 12000, label: "失败注入总览" }
  );
  await evaluate(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "开发报告")?.click()`);
  await waitForExpr(`document.querySelector(".lg-modal-card")?.textContent?.includes("1 个项目读取失败")`, { timeout: 8000 });
  await evaluate(`[...document.querySelectorAll(".lg-modal-card button")].find(b => b.textContent.trim() === "重试失败项")?.click()`);
  await waitForExpr(
    `!document.querySelector(".lg-modal-card")?.textContent?.includes("项目读取失败") && document.querySelector(".lg-modal-card")?.textContent?.includes("合计 30 条提交")`,
    { timeout: 8000 }
  );
  check("report failed-item retry only fetches failed projects", true);
  await evaluate(`document.querySelector('.lg-modal-card button[aria-label="Close"]')?.click()`);
  await waitForExpr(`!document.querySelector(".lg-modal-card")`);

  // AI 浮窗尺寸与键盘调整、持久化
  await evaluate(`document.querySelector(".gc-floating-ai-orb")?.click()`);
  await waitForExpr(`Boolean(document.querySelector(".gc-floating-ai"))`);
  const widthBefore = await evaluate(`Math.round(document.querySelector(".gc-floating-ai").getBoundingClientRect().width)`);
  await evaluate(`document.querySelector(".gc-ai-resize-edge.is-left")?.focus()`);
  await pressKey("ArrowLeft", "ArrowLeft");
  await waitForExpr(`localStorage.getItem("gc.aiSize") !== null`);
  await waitForExpr(
    `Math.round(document.querySelector(".gc-floating-ai").getBoundingClientRect().width) > ${widthBefore}`,
    { timeout: 3000 }
  );
  check("AI panel keyboard resize and size persistence", true);
  await evaluate(`document.querySelector('.gc-floating-ai [aria-label="关闭 AI 窗口"]')?.click()`);
  await waitForExpr(`!document.querySelector(".gc-floating-ai")`);

  // 5000 提交压力数据：虚拟列表 + 分页加载
  const stressUrl = new URL(baseUrl);
  stressUrl.searchParams.set("stressHistory", "5000");
  await send("Page.navigate", { url: stressUrl.toString() });
  await waitForExpr(
    `document.querySelector(".gc-large-title")?.textContent === "多仓总览"`,
    { timeout: 12000, label: "压力数据总览" }
  );
  await evaluate(`(() => {
    window.__errs = [];
    window.addEventListener("error", (event) => window.__errs.push(String(event.message)));
    window.addEventListener("unhandledrejection", (event) => window.__errs.push(String(event.reason)));
  })()`);
  await evaluate(`[...document.querySelectorAll("[role=radio],[role=tab]")].find(e => e.textContent.trim() === "历史")?.click()`);
  await waitForExpr(`document.querySelectorAll(".gc-graph-row").length > 0`, { timeout: 10000 });
  for (let page = 0; page < 2; page += 1) {
    await evaluate(`[...document.querySelectorAll("button")].find(b => b.textContent.trim() === "加载更早提交")?.click()`);
    await waitForExpr(
      `Number((document.querySelector(".gc-card-header .gc-pill-tag")?.textContent || "").replace("+", "")) >= ${(page + 2) * 200}`,
      { timeout: 8000 }
    );
  }
  const virtual = await evaluate(`(() => ({
    virtualized: Boolean(document.querySelector(".gc-graph-list.is-virtualized")),
    domRows: document.querySelectorAll(".gc-graph-row").length,
    count: document.querySelector(".gc-card-header .gc-pill-tag")?.textContent,
  }))()`);
  check(
    "5000-commit history virtualization",
    virtual.virtualized && virtual.domRows < 60,
    JSON.stringify(virtual)
  );

  const errors = await evaluate(`window.__errs || []`);
  assert.deepEqual(errors, [], `页面错误：${errors.join("; ")}`);
  check("no browser console errors", exceptions.length === 0, exceptions.join("; "));

  console.log(`\n${checks.length} 项 E2E 检查通过`);
} finally {
  try {
    socket?.close();
  } catch {}
  if (chromeProcess && !chromeProcess.killed) chromeProcess.kill("SIGTERM");
  if (chromeDir) {
    try {
      rmSync(chromeDir, { recursive: true, force: true });
    } catch {}
  }
  if (viteProcess && !viteProcess.killed) viteProcess.kill("SIGTERM");
}
