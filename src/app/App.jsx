import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Glass,
  Menu,
  ScrollArea,
  SegmentedControl,
  Spinner,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  Switch,
  TabBar,
  Toolbar,
  ToolbarTitle,
  useSidebar,
} from "glisse";
import {
  Activity,
  BookOpen,
  Bot,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  Keyboard,
  Layers,
  LayoutDashboard,
  Menu as MenuIcon,
  Plus,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Terminal as TerminalIcon,
} from "lucide-react";
import brandMark from "../ui/assets/brand-mark.png";
import { call, isTauri, onAppEvent } from "./api/client.js";
import { BranchSwitchModal } from "./components/BranchSwitchModal.jsx";
import { CommandPalette } from "./components/CommandPalette.jsx";
import { DiscoverModal } from "./components/DiscoverModal.jsx";
import { FloatingAiPanel } from "./components/FloatingAiPanel.jsx";
import { GuideModal } from "./components/GuideModal.jsx";
import { FloatingTerminalPanel } from "./components/FloatingTerminalPanel.jsx";
import { ProjectManagerModal } from "./components/ProjectManagerModal.jsx";
import { ProjectSwitcherSheet } from "./components/ProjectSwitcherSheet.jsx";
import { groupProjects } from "./utils/projects.js";
import { ChangesView } from "./views/ChangesView.jsx";
import { HistoryView } from "./views/HistoryView.jsx";
import { InsightsView } from "./views/InsightsView.jsx";
import { OperationsView } from "./views/OperationsView.jsx";
import { OverviewView } from "./views/OverviewView.jsx";

const VIEWS = [
  { value: "overview", label: "总览", icon: <LayoutDashboard strokeWidth={1.75} /> },
  { value: "changes", label: "变更", icon: <GitCompareArrows strokeWidth={1.75} /> },
  { value: "history", label: "历史", icon: <GitCommitHorizontal strokeWidth={1.75} /> },
  { value: "operations", label: "操作", icon: <SlidersHorizontal strokeWidth={1.75} /> },
  { value: "insights", label: "动态", icon: <Activity strokeWidth={1.75} /> },
];

const FOLDER_VIEW_VALUES = new Set(["overview", "changes"]);

function WorkspaceShell({
  settings,
  selectedProject,
  status,
  statusLoading,
  statusError,
  projectCounts,
  activeView,
  setActiveView,
  theme,
  onThemeChange,
  onSelectProject,
  onOpenProject,
  onOpenDiscover,
  onOpenSearch,
  onToggleTerminal,
  terminalOpen,
  onToggleAi,
  aiOpen,
  globalSearchOn,
  onToggleGlobalSearch,
  degraded,
  onRetryWatch,
  onAskAi,
  onRunAiTask,
  onOpenBranchSwitch,
  onOpenGuide,
  onOpenManager,
  onUpdateProjectMeta,
  onOpenProjectSheet,
  onRequestRemove,
  onLaunchEditor,
  onRefresh,
  onOpenChild,
  onToast,
  initialCommitSha,
}) {
  const { open: sidebarOpen } = useSidebar();
  const scrollWrapRef = useRef(null);
  const lastScrollTop = useRef(0);
  const [compactDock, setCompactDock] = useState(false);

  // Scroll-to-minimize for the mobile floating capsule TabBar
  useEffect(() => {
    const root = scrollWrapRef.current;
    if (!root) return;
    const handleScroll = (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      const top = target.scrollTop;
      const delta = top - lastScrollTop.current;
      if (top < 40) {
        setCompactDock(false);
      } else if (delta > 14 && top > 80) {
        setCompactDock(true);
      } else if (delta < -10) {
        setCompactDock(false);
      }
      lastScrollTop.current = top;
    };
    root.addEventListener("scroll", handleScroll, true);
    return () => root.removeEventListener("scroll", handleScroll, true);
  }, []);

  const moreMenuItems = [
    { label: "悬浮 AI 问答", icon: <Bot strokeWidth={1.75} />, onSelect: onToggleAi },
    { label: "悬浮项目终端", icon: <TerminalIcon strokeWidth={1.75} />, onSelect: onToggleTerminal },
    {
      label: "切换分支…",
      icon: <GitBranch strokeWidth={1.75} />,
      disabled: !selectedProject || status?.kind !== "git",
      onSelect: onOpenBranchSwitch,
    },
    { label: "快速搜索", icon: <Search strokeWidth={1.75} />, onSelect: onOpenSearch },
    {
      label: "工作流指南",
      icon: <BookOpen strokeWidth={1.75} />,
      onSelect: onOpenGuide,
    },
    {
      label: "管理仓库…",
      icon: <FolderGit2 strokeWidth={1.75} />,
      onSelect: onOpenManager,
    },
    {
      label: globalSearchOn ? "关闭全局搜索快捷键（⌘⌥G）" : "开启全局搜索快捷键（⌘⌥G）",
      icon: <Keyboard strokeWidth={1.75} />,
      onSelect: onToggleGlobalSearch,
    },
    "separator",
    { label: "打开 Git 仓库…", icon: <Plus strokeWidth={1.75} />, onSelect: () => onOpenProject("git") },
    { label: "打开父目录工作区…", icon: <FolderOpen strokeWidth={1.75} />, onSelect: () => onOpenProject("folder") },
    { label: "发现本机仓库…", icon: <ScanSearch strokeWidth={1.75} />, onSelect: onOpenDiscover },
    "separator",
    { label: "在 Finder 中打开", onSelect: () => onLaunchEditor("Finder") },
    { label: "在 Cursor 中打开", onSelect: () => onLaunchEditor("Cursor") },
    { label: "在 VS Code 中打开", onSelect: () => onLaunchEditor("Visual Studio Code") },
    "separator",
    { label: "切换项目…", icon: <Layers strokeWidth={1.75} />, onSelect: onOpenProjectSheet },
    { label: "切换浅色/深色", onSelect: () => onThemeChange(theme === "dark" ? "light" : "dark") },
    "separator",
    {
      label: "从列表移除当前项目",
      destructive: true,
      disabled: !selectedProject,
      onSelect: () => selectedProject && onRequestRemove(selectedProject),
    },
  ];

  // 父目录工作区只有总览与变更（子仓库巡检）有意义，其余视图不展示
  const availableViews =
    status?.kind === "folder"
      ? VIEWS.filter((v) => FOLDER_VIEW_VALUES.has(v.value))
      : VIEWS;
  const compactMobileTabs = compactDock
    ? availableViews.filter((t) => t.value === activeView)
    : availableViews;

  return (
    <>
      <Sidebar collapsible="offcanvas" className="gc-shell-sidebar">
        <SidebarHeader>
          <div className="gc-sidebar-drag-spacer" data-tauri-drag-region="" />
          <div className="gc-sidebar-brand">
            <img src={brandMark} alt="GitControl" className="gc-sidebar-mark" />
            <div style={{ minWidth: 0 }}>
              <div className="gc-sidebar-brand-title">GitControl</div>
              <div className="gc-sidebar-brand-sub">多仓工作台</div>
            </div>
          </div>
        </SidebarHeader>

        <ScrollArea bar={104} foot={94} style={{ flex: 1, minHeight: 0 }}>
          <SidebarContent>
            {groupProjects(settings.projects, settings).map(({ group, projects }) => (
              <SidebarGroup key={group || "__ungrouped"}>
                <SidebarGroupLabel>
                  {group || "未分组"} ({projects.length})
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {projects.map((p) => {
                      const info = projectCounts[p.id];
                      const isActive = p.id === selectedProject?.id;
                      const meta = settings.projectMeta?.[p.id];
                      return (
                        <SidebarMenuItem key={p.id}>
                          <SidebarMenuButton
                            size="lg"
                            isActive={isActive}
                            onClick={() => onSelectProject(p.id)}
                            tooltip={p.name}
                          >
                            {p.gitExpected ? (
                              <FolderGit2 strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <Folder strokeWidth={1.75} aria-hidden="true" />
                            )}
                            <span className="gc-sidebar-row-body">
                              <span className="gc-sidebar-row-name">
                                {meta?.pinned ? "★ " : ""}
                                {p.name}
                              </span>
                              <span className="gc-sidebar-row-meta">
                                {info?.branch || (p.gitExpected ? "读取中…" : "父目录")}
                              </span>
                            </span>
                          </SidebarMenuButton>
                          {info?.files > 0 && (
                            <SidebarMenuBadge>{info.files}</SidebarMenuBadge>
                          )}
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </SidebarContent>
        </ScrollArea>

        <SidebarFooter>
          <div className="gc-sidebar-footer-stack">
            <div className="gc-theme-row">
              <span>深色外观</span>
              <Switch
                aria-label="切换深色外观"
                checked={theme === "dark"}
                onCheckedChange={(checked) =>
                  onThemeChange(checked ? "dark" : "light")
                }
              />
            </div>
            <div className="gc-sidebar-actions">
              <Button
                size="sm"
                icon={<Plus strokeWidth={1.75} />}
                onClick={() => onOpenProject("git")}
              >
                仓库
              </Button>
              <Button
                size="sm"
                icon={<FolderOpen strokeWidth={1.75} />}
                onClick={() => onOpenProject("folder")}
              >
                目录
              </Button>
              <Button
                size="sm"
                icon={<ScanSearch strokeWidth={1.75} />}
                onClick={onOpenDiscover}
              >
                发现
              </Button>
            </div>
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="gc-inset">
        <header
          data-tauri-drag-region=""
          className={`gc-floating-header ${
            !sidebarOpen ? "needs-traffic-pad" : ""
          }`}
        >
          {/* Desktop floating Liquid Glass Toolbar */}
          <div className="gc-desktop-toolbar-wrap">
            <Toolbar
              aria-label="主工具栏"
              style={{ width: "100%" }}
              items={[
                <SidebarTrigger key="sidebar-toggle" aria-label="展开或收起侧栏" />,
                <ToolbarTitle
                  key="title"
                  title={selectedProject?.name || "GitControl"}
                  subtitle={
                    status?.kind === "folder"
                      ? "父目录工作区"
                      : status?.branch || "未选择仓库"
                  }
                />,
                "spacer",
                <SegmentedControl
                  key="view-switch"
                  aria-label="切换工作视图"
                  size="sm"
                  value={activeView}
                  onValueChange={setActiveView}
                  items={availableViews.map((v) => ({ value: v.value, label: v.label }))}
                />,
                "spacer",
                [
                  {
                    label: "悬浮 AI 问答",
                    icon: <Bot strokeWidth={1.75} />,
                    pressed: aiOpen,
                    onSelect: onToggleAi,
                  },
                  {
                    label: "悬浮终端",
                    icon: <TerminalIcon strokeWidth={1.75} />,
                    pressed: terminalOpen,
                    onSelect: onToggleTerminal,
                  },
                  {
                    label: "切换分支",
                    icon: <GitBranch strokeWidth={1.75} />,
                    disabled: !selectedProject || status?.kind !== "git",
                    onSelect: onOpenBranchSwitch,
                  },
                  {
                    label: "快速搜索",
                    icon: <Search strokeWidth={1.75} />,
                    onSelect: onOpenSearch,
                  },
                ],
                <Menu
                  key="more-menu"
                  aria-label="更多操作"
                  align="end"
                  items={moreMenuItems}
                />,
              ]}
            />
          </div>

          {/* Mobile compact floating header */}
          <div className="gc-mobile-header">
            <Button
              size="md"
              icon={<MenuIcon strokeWidth={1.75} />}
              aria-label="打开项目列表"
              onClick={onOpenProjectSheet}
            >
              {selectedProject?.name || "GitControl"}
            </Button>
            <Menu
              aria-label="更多操作"
              align="end"
              items={moreMenuItems}
            />
          </div>
        </header>

        <div className="gc-scroll-wrap" ref={scrollWrapRef}>
          <ScrollArea bar={72} foot={36} className="gc-scroll-inner">
            <main className="gc-page-container">
              {degraded && selectedProject && (
                <div className="gc-alert-banner gc-degraded-banner" role="alert">
                  <span>
                    文件监听已降级：工作区自动刷新可能不及时，正在每 15 秒自动重试。
                  </span>
                  <Button size="sm" onClick={onRetryWatch}>
                    立即重试
                  </Button>
                </div>
              )}
              {!selectedProject ? (
                <section className="gc-card gc-empty" style={{ marginTop: 24 }}>
                  <FolderGit2 size={34} strokeWidth={1.6} aria-hidden="true" />
                  <div className="gc-empty-title">欢迎使用 GitControl</div>
                  <span>打开一个 Git 仓库或扫描父目录以开始管理代码。</span>
                  <div className="gc-row-actions" style={{ marginTop: 8 }}>
                    <Button variant="filled" onClick={() => onOpenProject("git")}>
                      打开仓库
                    </Button>
                    <Button onClick={() => onOpenProject("folder")}>打开父目录</Button>
                    <Button onClick={onOpenDiscover}>发现项目</Button>
                  </div>
                </section>
              ) : statusError ? (
                <section className="gc-card gc-empty" role="alert">
                  <FolderGit2 size={30} strokeWidth={1.6} aria-hidden="true" />
                  <div className="gc-empty-title">读取仓库状态失败</div>
                  <span style={{ wordBreak: "break-word" }}>{statusError}</span>
                  <Button variant="filled" onClick={onRefresh}>
                    重试
                  </Button>
                </section>
              ) : statusLoading && !status ? (
                <section className="gc-card gc-empty">
                  <Spinner aria-label="正在读取仓库状态" />
                  <div className="gc-empty-title">正在读取仓库状态…</div>
                </section>
              ) : activeView === "overview" ? (
                <OverviewView
                  settings={settings}
                  selectedId={selectedProject.id}
                  status={status}
                  onUpdateProjectMeta={onUpdateProjectMeta}
                  onOpenProject={(id) => {
                    onSelectProject(id);
                    setActiveView("changes");
                  }}
                  onToast={onToast}
                />
              ) : activeView === "changes" ? (
                <ChangesView
                  project={selectedProject}
                  status={status}
                  onRefresh={onRefresh}
                  onOpenChild={onOpenChild}
                  onOpenBranchSwitch={onOpenBranchSwitch}
                  onRunAiTask={onRunAiTask}
                  onToast={onToast}
                />
              ) : activeView === "history" ? (
                <HistoryView
                  project={selectedProject}
                  status={status}
                  initialCommitSha={initialCommitSha}
                  onAskAi={onAskAi}
                  onRunAiTask={onRunAiTask}
                  onRefresh={onRefresh}
                  onToast={onToast}
                />
              ) : activeView === "operations" ? (
                <OperationsView
                  project={selectedProject}
                  status={status}
                  onRefreshRepo={onRefresh}
                  onToast={onToast}
                />
              ) : (
                <InsightsView
                  project={selectedProject}
                  status={status}
                  onRunAiTask={onRunAiTask}
                  onToast={onToast}
                />
              )}
            </main>
          </ScrollArea>
        </div>

        {/* Mobile iOS 26/27 floating capsule TabBar + detached search orb */}
        <div className={`gc-mobile-dock ${compactDock ? "is-compact" : ""}`}>
          <div
            className="gc-mobile-tab-capsule"
            onClick={() => compactDock && setCompactDock(false)}
          >
            <TabBar
              aria-label="主导航"
              items={compactMobileTabs}
              value={activeView}
              onValueChange={(next) => {
                setActiveView(next);
                setCompactDock(false);
              }}
            />
          </div>
          <Glass
            interactive
            role="button"
            tabIndex={0}
            aria-label="快速搜索"
            className="gc-search-orb"
            onClick={onOpenSearch}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenSearch();
              }
            }}
          >
            <Search size={20} strokeWidth={1.9} aria-hidden="true" />
          </Glass>
        </div>
      </SidebarInset>
    </>
  );
}

export function App() {
  const [settings, setSettings] = useState({ projects: [], selected: null });
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState(null);
  const [projectCounts, setProjectCounts] = useState({});
  const [activeView, setActiveView] = useState("changes");
  const [initialCommitSha, setInitialCommitSha] = useState(null);
  const statusSeq = useRef(0);
  const viewInitialized = useRef(false);

  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return "light";
    try {
      const saved = window.localStorage.getItem("gc.theme");
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // 忽略存储不可用
    }
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });

  const [searchOpen, setSearchOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [topFloat, setTopFloat] = useState("ai");
  const [projectSheetOpen, setProjectSheetOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverScan, setDiscoverScan] = useState(null);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSubmitting, setDiscoverSubmitting] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const [degraded, setDegraded] = useState(false);
  const [aiReference, setAiReference] = useState(null);
  const [aiTask, setAiTask] = useState(null);
  const [branchSwitchOpen, setBranchSwitchOpen] = useState(false);
  const [globalSearchOn, setGlobalSearchOn] = useState(() => {
    try {
      return window.localStorage.getItem("gc.globalSearch") === "1";
    } catch {
      return false;
    }
  });

  const toastTimer = useRef(null);
  const showToast = useCallback((message, kind = "info", action = null) => {
    setToast({ message, kind, action });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), action ? 8000 : 3200);
  }, []);

  // Apply explicit theme to <html> and remember the manual choice
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("gc.theme", theme);
    } catch {
      // 忽略存储不可用
    }
  }, [theme]);

  // 搜索结果跳转只在进入历史页时生效，离开后恢复默认选中
  useEffect(() => {
    if (activeView !== "history") setInitialCommitSha(null);
  }, [activeView]);

  // Honor macOS reduce transparency command
  useEffect(() => {
    call("prefers_solid_surfaces")
      .then((solid) => {
        if (solid) {
          document.documentElement.setAttribute("data-solid-surfaces", "true");
        }
      })
      .catch(() => {});
  }, []);

  // Global keyboard shortcut for quick search（⌘K，并兼容旧习惯 ⌘P）
  useEffect(() => {
    const onKeyDown = (e) => {
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && (key === "k" || key === "p")) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 系统级全局搜索快捷键（⌘⌥G）：启动时按已保存的开关同步给后端
  useEffect(() => {
    call("global_search", { enabled: globalSearchOn }).catch((err) => {
      setGlobalSearchOn(false);
      try {
        window.localStorage.setItem("gc.globalSearch", "0");
      } catch {
        // 忽略存储失败
      }
      showToast(String(err), "error");
    });
    try {
      window.localStorage.setItem("gc.globalSearch", globalSearchOn ? "1" : "0");
    } catch {
      // 忽略存储失败
    }
  }, [globalSearchOn, showToast]);

  const loadCounts = useCallback(async (projects) => {
    const entries = await Promise.all(
      projects.map(async (p) => {
        try {
          const st = await call("repo_status", { projectId: p.id });
          return [
            p.id,
            {
              branch: st.kind === "folder" ? "父目录" : st.branch || "分离 HEAD",
              files: st.files?.length || 0,
              conflict: st.files?.some((f) => f.group === "conflict") || false,
            },
          ];
        } catch {
          return [p.id, { branch: "读取失败", files: 0, conflict: false }];
        }
      })
    );
    const map = Object.fromEntries(entries);
    setProjectCounts(map);
  }, []);

  // 托盘/桌面状态跟随各项目计数变化，提交或切换项目后也能及时更新
  useEffect(() => {
    if (!settings.projects.length || Object.keys(projectCounts).length === 0) {
      return;
    }
    const rows = settings.projects
      .map((p) => projectCounts[p.id])
      .filter(Boolean);
    const changed = rows.filter((v) => v.files > 0).length;
    const failed = rows.filter((v) => v.branch === "读取失败").length;
    call("desktop_status", {
      changed,
      failed,
      names: settings.projects
        .filter((p) => (projectCounts[p.id]?.files || 0) > 0)
        .map((p) => p.name),
    }).catch(() => {});
  }, [projectCounts, settings.projects]);

  const loadSelectedStatus = useCallback(
    async (projectId) => {
      const seq = ++statusSeq.current;
      if (!projectId) {
        setStatus(null);
        setStatusError(null);
        setStatusLoading(false);
        return;
      }
      setStatusLoading(true);
      try {
        const st = await call("repo_status", { projectId });
        if (seq !== statusSeq.current) return;
        setStatus(st);
        setStatusError(null);
        setProjectCounts((prev) => ({
          ...prev,
          [projectId]: {
            branch: st.kind === "folder" ? "父目录" : st.branch || "分离 HEAD",
            files: st.files?.length || 0,
            conflict: st.files?.some((f) => f.group === "conflict") || false,
          },
        }));
      } catch (err) {
        if (seq !== statusSeq.current) return;
        setStatus(null);
        setStatusError(String(err));
        setProjectCounts((prev) => ({
          ...prev,
          [projectId]: { branch: "读取失败", files: 0, conflict: false },
        }));
        showToast(String(err), "error");
      } finally {
        if (seq === statusSeq.current) setStatusLoading(false);
      }
    },
    [showToast]
  );

  const bootstrap = useCallback(async () => {
    try {
      const list = await call("project_list");
      setSettings(list || { projects: [], selected: null });
      const projects = list?.projects || [];
      // 多项目工作台首次启动默认进入总览（与原工作流一致）
      if (!viewInitialized.current) {
        viewInitialized.current = true;
        if (projects.length > 1) setActiveView("overview");
      }
      const activeId = list?.selected || projects[0]?.id || null;
      if (activeId) {
        setStatus(null);
        setStatusError(null);
        setStatusLoading(true);
        await call("project_select", { projectId: activeId }).catch(() => {});
        await loadSelectedStatus(activeId);
      } else {
        setStatus(null);
        setStatusError(null);
        setStatusLoading(false);
      }
      if (projects.length) {
        loadCounts(projects);
      }
    } catch (err) {
      showToast(String(err), "error");
      setStatusError(String(err));
      setStatusLoading(false);
    }
  }, [loadCounts, loadSelectedStatus, showToast]);

  useEffect(() => {
    bootstrap();
    let disposeChange = () => {};
    let disposeDesktop = () => {};
    let disposeDegraded = () => {};
    onAppEvent("workspace-changed", (evt) => {
      if (evt?.payload) {
        loadSelectedStatus(evt.payload);
        setDegraded(false);
      }
    }).then((fn) => {
      disposeChange = fn;
    });
    onAppEvent("watch-degraded", () => setDegraded(true)).then((fn) => {
      disposeDegraded = fn;
    });
    onAppEvent("desktop-action", (evt) => {
      if (evt?.payload === "gc-search") setSearchOpen(true);
      if (evt?.payload === "gc-overview" || evt?.payload === "gc-changed") {
        setActiveView("overview");
      }
    }).then((fn) => {
      disposeDesktop = fn;
    });
    return () => {
      disposeChange();
      disposeDesktop();
      disposeDegraded();
    };
  }, [bootstrap, loadSelectedStatus]);

  const selectedProject =
    settings.projects.find((p) => p.id === settings.selected) ||
    settings.projects[0] ||
    null;

  const retryWatch = useCallback(async () => {
    if (!selectedProject) return;
    try {
      const ok = await call("project_watch", { projectId: selectedProject.id });
      if (ok) {
        setDegraded(false);
        loadSelectedStatus(selectedProject.id);
      }
    } catch {
      // 保持降级状态，等待下一次重试
    }
  }, [selectedProject?.id, loadSelectedStatus]);

  // 监听降级后每 15 秒自动重试
  useEffect(() => {
    if (!degraded) return undefined;
    const timer = setInterval(retryWatch, 15000);
    return () => clearInterval(timer);
  }, [degraded, retryWatch]);

  // 切换项目后清除上一项目的提交引用与 AI 任务，避免把旧数据带给新仓库
  useEffect(() => {
    setAiReference(null);
    setAiTask(null);
  }, [selectedProject?.id]);

  const runAiTask = useCallback((task) => {
    if (!task || !task.material) return;
    setAiTask({
      ...task,
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    });
    setAiOpen(true);
    setTopFloat("ai");
  }, []);

  useEffect(() => {
    setDegraded(false);
  }, [selectedProject?.id]);

  // 父目录工作区只保留总览与子仓库巡检（变更页）
  useEffect(() => {
    if (status?.kind === "folder" && !FOLDER_VIEW_VALUES.has(activeView)) {
      setActiveView("changes");
    }
  }, [status?.kind, activeView]);

  const handleSelectProject = async (projectId) => {
    setSettings((prev) => ({ ...prev, selected: projectId }));
    setInitialCommitSha(null);
    // 立即清掉上一个项目的状态，避免新项目标题下短暂显示旧仓库的改动/分支
    setStatus(null);
    setStatusError(null);
    setStatusLoading(true);
    await call("project_select", { projectId }).catch(() => {});
    await loadSelectedStatus(projectId);
  };

  const updateProjectMeta = useCallback(async (projectId, patch) => {
    try {
      const next = await call("project_update_meta", {
        projectId,
        ...patch,
      });
      setSettings(next);
      return next;
    } catch (err) {
      showToast(String(err), "error");
      return null;
    }
  }, [showToast]);

  const renameProjectGroup = useCallback(async (from, to) => {
    try {
      const next = await call("project_rename_group", { from, to });
      setSettings(next);
      return next;
    } catch (err) {
      showToast(String(err), "error");
      return null;
    }
  }, [showToast]);

  const openProjectCommit = async (commit, projectId) => {
    if (!commit) return;
    if (projectId && projectId !== selectedProject?.id) {
      await handleSelectProject(projectId);
    }
    setInitialCommitSha(commit.sha || null);
    setActiveView("history");
  };

  const openProjectBranch = async (projectId) => {
    if (!projectId) return;
    if (projectId !== selectedProject?.id) {
      await handleSelectProject(projectId);
    }
    setActiveView("operations");
  };

  const handleOpenProject = async (kind) => {
    try {
      const project = await call("project_open", { kind });
      if (!project) return;
      await bootstrap();
      showToast(`已打开 ${project.name}`, "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const handleOpenChild = async (parentProjectId, relativePath, scanId) => {
    try {
      const project = await call("project_open_child", {
        parentProjectId,
        relativePath,
        scanId,
      });
      await bootstrap();
      await handleSelectProject(project.id);
      showToast(`已打开 ${project.name}`, "success");
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const handleStartDiscover = async () => {
    setDiscoverOpen(true);
    setDiscoverLoading(true);
    try {
      const res = await call("discover_projects");
      setDiscoverScan(res);
    } catch (err) {
      showToast(String(err), "error");
    } finally {
      setDiscoverLoading(false);
    }
  };

  const handleRegisterDiscovered = async (token, indices) => {
    setDiscoverSubmitting(true);
    try {
      const added = await call("register_projects", { token, indices });
      showToast(`已登记 ${added.length} 个仓库`, "success");
      setDiscoverOpen(false);
      await bootstrap();
    } catch (err) {
      showToast(String(err), "error");
    } finally {
      setDiscoverSubmitting(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    const removed = removeTarget;
    try {
      const next = await call("project_remove", { projectId: removed.id });
      setSettings(next);
      setRemoveTarget(null);
      showToast(`已移除 ${removed.name}`, "success", {
        label: "撤销",
        run: async () => {
          try {
            await call("project_restore", { projectId: removed.id });
            await bootstrap();
            showToast(`已恢复 ${removed.name}`, "success");
          } catch (err) {
            showToast(String(err), "error");
          }
        },
      });
      setStatus(null);
      setStatusError(null);
      if (next.selected) {
        await loadSelectedStatus(next.selected);
      } else {
        setStatusLoading(false);
      }
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  const handleLaunchEditor = async (editor) => {
    if (!selectedProject) return;
    try {
      await call("project_launch", { projectId: selectedProject.id, editor });
    } catch (err) {
      showToast(String(err), "error");
    }
  };

  return (
    <div className={`gc-ambient-canvas ${isTauri ? "is-tauri" : ""}`}>
      <div className="gc-ambient-layer" data-glisse-backdrop="" />

      <div className="gc-shell">
        <SidebarProvider defaultOpen breakpoint={901}>
          <WorkspaceShell
            settings={settings}
            selectedProject={selectedProject}
            status={status}
            statusLoading={statusLoading}
            statusError={statusError}
            projectCounts={projectCounts}
            activeView={activeView}
            setActiveView={setActiveView}
            theme={theme}
            onThemeChange={setTheme}
            onSelectProject={handleSelectProject}
            onOpenProject={handleOpenProject}
            onOpenDiscover={handleStartDiscover}
            onOpenSearch={() => setSearchOpen(true)}
            onToggleTerminal={() => {
              setTerminalOpen((prev) => {
                if (!prev) setTopFloat("terminal");
                return !prev;
              });
            }}
            terminalOpen={terminalOpen}
            onToggleAi={() => {
              setAiOpen((prev) => {
                if (!prev) setTopFloat("ai");
                return !prev;
              });
            }}
            aiOpen={aiOpen}
            globalSearchOn={globalSearchOn}
            onToggleGlobalSearch={() => setGlobalSearchOn((prev) => !prev)}
            degraded={degraded}
            onRetryWatch={retryWatch}
            onAskAi={(commit) => {
              setAiReference(commit);
              setAiOpen(true);
              setTopFloat("ai");
            }}
            onRunAiTask={runAiTask}
            onOpenGuide={() => setGuideOpen(true)}
            onOpenManager={() => setManageOpen(true)}
            onUpdateProjectMeta={updateProjectMeta}
            onOpenBranchSwitch={() => {
              if (selectedProject && status?.kind === "git") {
                setBranchSwitchOpen(true);
              } else {
                showToast("请先打开一个 Git 仓库再切换分支。", "error");
              }
            }}
            onOpenProjectSheet={() => setProjectSheetOpen(true)}
            onRequestRemove={setRemoveTarget}
            onLaunchEditor={handleLaunchEditor}
            onRefresh={() =>
              selectedProject && loadSelectedStatus(selectedProject.id)
            }
            onOpenChild={handleOpenChild}
            onToast={showToast}
            initialCommitSha={initialCommitSha}
          />
        </SidebarProvider>
      </div>

      {toast && (
        <div className="gc-toast" role="status" aria-live="polite">
          <div className={`gc-toast-pill ${toast.kind}`}>
            <span>{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className="gc-toast-action"
                onClick={() => {
                  const run = toast.action.run;
                  setToast(null);
                  run();
                }}
              >
                {toast.action.label}
              </button>
            )}
          </div>
        </div>
      )}

      <CommandPalette
        open={searchOpen}
        onOpenChange={setSearchOpen}
        project={selectedProject}
        projects={settings.projects}
        onSwitchView={setActiveView}
        onJumpCommit={openProjectCommit}
        onOpenBranch={openProjectBranch}
      />

      {/* Non-modal draggable floating AI Assistant */}
      {!aiOpen && (
        <Glass
          interactive
          role="button"
          tabIndex={0}
          aria-label="打开悬浮 AI 问答"
          className="gc-floating-ai-orb"
          onClick={() => {
            setAiOpen(true);
            setTopFloat("ai");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setAiOpen(true);
              setTopFloat("ai");
            }
          }}
        >
          <Bot size={20} strokeWidth={1.85} aria-hidden="true" />
          <span>AI 问答</span>
        </Glass>
      )}

      <FloatingAiPanel
        open={aiOpen}
        onOpenChange={setAiOpen}
        project={selectedProject}
        status={status}
        theme={theme}
        zIndex={topFloat === "ai" ? 44 : 41}
        onFocus={() => setTopFloat("ai")}
        reference={aiReference}
        onClearReference={() => setAiReference(null)}
        task={aiTask}
        onTaskHandled={(taskId) => {
          setAiTask((current) => (current?.id === taskId ? null : current));
        }}
        onToast={showToast}
      />

      <FloatingTerminalPanel
        open={terminalOpen}
        onOpenChange={setTerminalOpen}
        project={selectedProject}
        projects={settings.projects}
        theme={theme}
        zIndex={topFloat === "terminal" ? 44 : 41}
        onFocus={() => setTopFloat("terminal")}
      />

      <BranchSwitchModal
        open={branchSwitchOpen}
        onOpenChange={setBranchSwitchOpen}
        project={selectedProject}
        status={status}
        onRefresh={() =>
          selectedProject ? loadSelectedStatus(selectedProject.id) : undefined
        }
        onToast={showToast}
      />

      <GuideModal open={guideOpen} onOpenChange={setGuideOpen} />

      <ProjectManagerModal
        open={manageOpen}
        onOpenChange={setManageOpen}
        projects={settings.projects}
        settings={settings}
        onUpdateProjectMeta={updateProjectMeta}
        onRenameGroup={renameProjectGroup}
        onToast={showToast}
      />

      <ProjectSwitcherSheet
        open={projectSheetOpen}
        onOpenChange={setProjectSheetOpen}
        projects={settings.projects}
        selectedId={selectedProject?.id}
        projectCounts={projectCounts}
        theme={theme}
        onToggleTheme={setTheme}
        onSelectProject={handleSelectProject}
        onOpenProject={handleOpenProject}
        onDiscover={handleStartDiscover}
      />

      <DiscoverModal
        open={discoverOpen}
        onOpenChange={setDiscoverOpen}
        scan={discoverScan}
        loading={discoverLoading}
        submitting={discoverSubmitting}
        onRescan={handleStartDiscover}
        onRegister={handleRegisterDiscovered}
      />

      <Dialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
        title={`从列表移除「${removeTarget?.name || ""}」？`}
        description="仅移除 GitControl 中的登记记录，不会删除磁盘上的任何文件。"
        actions={
          <>
            <Button onClick={() => setRemoveTarget(null)}>取消</Button>
            <Button destructive onClick={handleConfirmRemove}>
              移除
            </Button>
          </>
        }
      />
    </div>
  );
}
