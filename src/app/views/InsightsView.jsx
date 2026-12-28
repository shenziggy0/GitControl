import { useEffect, useMemo, useRef, useState } from "react";
import { Button, SegmentedControl, Spinner } from "glisse";
import { Bot, Download, ExternalLink, RefreshCw } from "lucide-react";
import { call } from "../api/client.js";
import {
  buildActivityBuckets,
  relativeTime,
  sanitizeExternalUrl,
  shortSha,
} from "../utils/format.js";

const GH_TABS = [
  { value: "prs", label: "PR" },
  { value: "issues", label: "Issues" },
  { value: "runs", label: "Actions" },
  { value: "releases", label: "Releases" },
];

export function InsightsView({ project, status, onRunAiTask, onToast }) {
  const [insights, setInsights] = useState(null);
  const [activity, setActivity] = useState({ entries: [], more: false });
  const [ghTab, setGhTab] = useState("prs");
  const [ghFeed, setGhFeed] = useState({ slug: "", items: [] });
  const [ghLoading, setGhLoading] = useState(false);
  const [ghError, setGhError] = useState("");
  const coreSeq = useRef(0);
  const ghSeq = useRef(0);

  const loadCore = async () => {
    if (!project) return;
    const seq = ++coreSeq.current;
    const to = Math.floor(Date.now() / 1000) + 60;
    const from = to - 14 * 86400;
    try {
      const [ins, act] = await Promise.all([
        call("project_insights", { projectId: project.id }),
        call("activity_log", { projectId: project.id, from, to }),
      ]);
      if (seq !== coreSeq.current) return;
      setInsights(ins);
      setActivity(act || { entries: [], more: false });
    } catch (err) {
      if (seq === coreSeq.current) onToast?.(String(err), "error");
    }
  };

  const loadGithub = async (category) => {
    if (!project) return;
    const seq = ++ghSeq.current;
    setGhLoading(true);
    setGhError("");
    try {
      const res = await call("github_items", {
        projectId: project.id,
        category,
      });
      if (seq !== ghSeq.current) return;
      setGhFeed(res || { slug: "", items: [] });
    } catch (err) {
      if (seq !== ghSeq.current) return;
      setGhError(String(err));
      setGhFeed({ slug: "", items: [] });
    } finally {
      if (seq === ghSeq.current) setGhLoading(false);
    }
  };

  useEffect(() => {
    loadCore();
    return () => {
      coreSeq.current += 1;
    };
  }, [project?.id, status?.head, status?.branch]);

  useEffect(() => {
    loadGithub(ghTab);
    return () => {
      ghSeq.current += 1;
    };
  }, [project?.id, ghTab]);

  const buckets = useMemo(
    () => buildActivityBuckets(activity.entries || [], 14),
    [activity.entries]
  );
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  const handleAiTask = (purpose) => {
    if (!project || !insights) return;
    const stack = (insights.stack || []).join(" / ") || "未知";
    const commits = (activity.entries || []).slice(0, 80);
    const lines = commits.map(
      (e) =>
        `- ${shortSha(e.sha)} ${e.subject}（${e.author}${
          e.ts ? `，${new Date(e.ts * 1000).toISOString().slice(0, 10)}` : ""
        }）`
    );
    const intro =
      purpose === "release"
        ? `你正在为 Git 仓库「${project.name}」生成中文发布说明。只输出发布说明正文，不要执行 Git 命令。\n当前分支：${insights.status?.branch || "无"}\n技术栈：${stack}\n请按新增、修复、其他分类归纳以下提交。`
        : `你正在为 Git 仓库「${project.name}」生成开发报告总结。只输出中文总结，不要执行 Git 命令。\n当前分支：${insights.status?.branch || "无"}\n技术栈：${stack}\n最近 14 天提交：${activity.entries?.length || 0} 次\n当前改动文件：${insights.status?.files ?? 0} 个\n请概括近期进展、风险与下一步建议。`;
    const question = (
      intro +
      `\n\n最近提交记录（最多 80 条）：\n${
        lines.join("\n") || "（暂无提交记录）"
      }`
    ).slice(0, 29000);
    onRunAiTask?.({
      label: purpose === "release" ? "生成发布说明" : "AI 总结开发报告",
      material: {
        question,
        purpose,
        selected: [],
        commitOid: null,
        paths: [],
      },
    });
  };

  const handleExport = async () => {
    const lines = [
      `# ${project?.name || "GitControl"} 项目动态`,
      "",
      `- 分支：${insights?.status?.branch || "无"}`,
      `- 技术栈：${(insights?.stack || []).join(" / ") || "未知"}`,
      `- 最近 14 天提交：${activity.entries?.length || 0}`,
      "",
      "## 提交记录",
      ...(activity.entries || []).map(
        (e) => `- \`${shortSha(e.sha)}\` ${e.subject} (${e.author})`
      ),
    ];
    try {
      const ok = await call("export_markdown", { body: lines.join("\n") });
      if (ok) onToast?.("已导出 Markdown 报告", "success");
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  return (
    <div className="gc-stack">
      <div className="gc-view-head">
        <div>
          <h1 className="gc-large-title">动态与 GitHub</h1>
          <div className="gc-view-meta">
            {(insights?.stack || []).map((tag) => (
              <span key={tag} className="gc-pill-tag blue">
                {tag}
              </span>
            ))}
          </div>
        </div>
        <div className="gc-row-actions">
          <Button
            icon={<Bot strokeWidth={1.75} />}
            disabled={!insights}
            onClick={() => handleAiTask("report")}
          >
            AI 总结
          </Button>
          <Button
            icon={<Bot strokeWidth={1.75} />}
            disabled={!insights}
            onClick={() => handleAiTask("release")}
          >
            发布说明
          </Button>
          <Button icon={<Download strokeWidth={1.75} />} onClick={handleExport}>
            导出 Markdown
          </Button>
          <Button icon={<RefreshCw strokeWidth={1.75} />} onClick={loadCore}>
            刷新
          </Button>
        </div>
      </div>

      <div className="gc-stat-grid">
        <div className="gc-stat-card">
          <span className="gc-stat-label">近 14 天提交</span>
          <span className="gc-stat-value">{activity.entries?.length || 0}</span>
          <span className="gc-stat-note">{activity.more ? "仅展示前 2000 条" : "本地分支统计"}</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">当前改动文件</span>
          <span className="gc-stat-value">{insights?.status?.files ?? 0}</span>
          <span className="gc-stat-note">{insights?.status?.branch || "无分支"}</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">领先远端</span>
          <span className="gc-stat-value">{insights?.status?.ahead ?? "—"}</span>
          <span className="gc-stat-note">{insights?.status?.source || "unknown"}</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">最近提交</span>
          <span className="gc-stat-value" style={{ fontSize: 18 }}>
            {insights?.last ? relativeTime(insights.last) : "暂无"}
          </span>
          <span className="gc-stat-note">{insights?.subject || "—"}</span>
        </div>
      </div>

      <div className="gc-split-grid equal">
        <section className="gc-card gc-card-padded">
          <h2 className="gc-card-title">近 14 天活跃度</h2>
          <div className="gc-activity-bars" role="img" aria-label="近 14 天提交活跃度柱状图">
            {buckets.map((b, i) => (
              <div key={b.label} className="gc-activity-col" title={`${b.label}: ${b.count} 次`}>
                <div
                  className={`gc-activity-bar ${b.count === 0 ? "is-zero" : ""}`}
                  style={{ height: `${Math.max(6, Math.round((b.count / maxCount) * 80))}px` }}
                />
                <span className="gc-activity-day">{i % 3 === 0 ? b.label.split("/")[1] : ""}</span>
              </div>
            ))}
          </div>

          <div className="gc-list" style={{ marginTop: 12 }}>
            {(activity.entries || []).slice(0, 6).map((e) => (
              <div key={e.sha} className="gc-list-row" style={{ cursor: "default", paddingInline: 4 }}>
                <div className="gc-list-row-main">
                  <span className="gc-list-row-title">{e.subject}</span>
                  <span className="gc-list-row-sub gc-mono">
                    {shortSha(e.sha)} · {e.author} · {relativeTime(e.ts)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="gc-card">
          <div className="gc-card-header" style={{ flexWrap: "wrap" }}>
            <div>
              <h2 className="gc-card-title">GitHub 动态</h2>
              {ghFeed.slug && (
                <div className="gc-card-subtitle gc-mono">{ghFeed.slug}</div>
              )}
            </div>
            <SegmentedControl
              aria-label="GitHub 栏目切换"
              size="sm"
              value={ghTab}
              onValueChange={setGhTab}
              items={GH_TABS}
            />
          </div>

          {ghLoading ? (
            <div className="gc-empty">
              <Spinner aria-label="正在加载 GitHub 动态" />
            </div>
          ) : ghError ? (
            <div className="gc-card-padded">
              <div className="gc-alert-banner">{ghError}</div>
            </div>
          ) : !ghFeed.items?.length ? (
            <div className="gc-empty">
              <div className="gc-empty-title">当前栏目暂无条目</div>
            </div>
          ) : (
            <div className="gc-list">
              {ghFeed.items.map((item, idx) => (
                <div key={`${item.url}-${idx}`} className="gc-list-row">
                  <div className="gc-list-row-main">
                    <span className="gc-list-row-title">{item.title}</span>
                    <span className="gc-list-row-sub">{item.meta}</span>
                  </div>
                  {sanitizeExternalUrl(item.url) && (
                    <Button
                      size="sm"
                      icon={<ExternalLink strokeWidth={1.75} />}
                      aria-label={`打开 ${item.title}`}
                      onClick={() => call("github_open", { url: item.url })}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
