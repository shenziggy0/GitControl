import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, Select, Spinner, Switch } from "glisse";
import { Copy, Download, RefreshCw } from "lucide-react";
import { call } from "../api/client.js";
import { mapConcurrent } from "../utils/async.js";
import { shortSha } from "../utils/format.js";
import { projectMeta } from "../utils/projects.js";
import { combineReport } from "../utils/report.js";

function reportTimestamp(ts) {
  const d = new Date((ts || 0) * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function ReportModal({ open, onOpenChange, settings, onToast }) {
  const [days, setDays] = useState(30);
  const [author, setAuthor] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [dedupe, setDedupe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [raw, setRaw] = useState(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [reportError, setReportError] = useState("");
  const loadSeq = useRef(0);

  const loadReport = async (
    rangeDays,
    { keepCurrent = false, onlyFailed = false } = {}
  ) => {
    const seq = ++loadSeq.current;
    const allTargets = (settings.projects || []).filter(
      (p) => p.gitExpected !== false
    );
    let targets = allTargets;
    if (onlyFailed) {
      const failed = new Set(
        (raw?.rows || []).filter((row) => row.error).map((row) => row.project.id)
      );
      targets = allTargets.filter((project) => failed.has(project.id));
      if (targets.length === 0) return;
    }
    const to = Math.floor(Date.now() / 1000) + 60;
    const from = to - rangeDays * 86400;
    if (!keepCurrent && !onlyFailed) setRaw(null);
    setReportError("");
    setProgress({ done: 0, total: targets.length });
    setLoading(true);
    try {
      const results = await mapConcurrent(
        targets,
        4,
        (project) => call("activity_log", { projectId: project.id, from, to }),
        (done, total) => {
          if (seq === loadSeq.current) setProgress({ done, total });
        }
      );
      if (seq !== loadSeq.current) return;
      const rows = results.map((result, index) => {
        const project = targets[index];
        if (result.status === "fulfilled") {
          return {
            project,
            entries: result.value?.entries || [],
            more: Boolean(result.value?.more),
            common: result.value?.common || project.path,
            error: null,
          };
        }
        return {
          project,
          entries: [],
          more: false,
          common: project.path,
          error: String(result.reason),
        };
      });
      if (onlyFailed) {
        const byId = new Map(rows.map((row) => [row.project.id, row]));
        setRaw((previous) =>
          previous
            ? {
                ...previous,
                rows: previous.rows.map((row) => byId.get(row.project.id) || row),
              }
            : { from, to, rows }
        );
      } else {
        setRaw({ from, to, rows });
      }
    } catch (err) {
      if (seq === loadSeq.current) setReportError(String(err));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    setAuthor("all");
    setGroupFilter("all");
    setRaw(null);
    loadReport(days);
    return () => {
      loadSeq.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, days]);

  const groupItems = useMemo(() => {
    const names = new Set();
    for (const project of settings.projects || []) {
      const { group } = projectMeta(settings, project.id);
      if (group) names.add(group);
    }
    return [
      { value: "all", label: "全部分组" },
      { value: "__none__", label: "未分组" },
      ...[...names]
        .sort((a, b) => a.localeCompare(b, "zh-CN"))
        .map((name) => ({ value: name, label: name })),
    ];
  }, [settings]);

  const scopedRows = useMemo(() => {
    if (!raw) return [];
    return raw.rows.filter((row) => {
      const { group } = projectMeta(settings, row.project.id);
      if (groupFilter === "__none__") return !group;
      if (groupFilter !== "all") return group === groupFilter;
      return true;
    });
  }, [raw, groupFilter, settings]);

  const authors = useMemo(() => {
    const names = new Set();
    for (const row of scopedRows) {
      for (const entry of row.entries) names.add(entry.author);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [scopedRows]);

  useEffect(() => {
    if (raw && author !== "all" && !authors.includes(author)) {
      setAuthor("all");
    }
  }, [raw, authors, author]);

  const report = useMemo(() => {
    if (!raw) return null;
    return combineReport({ ...raw, rows: scopedRows }, { author, dedupe });
  }, [raw, author, dedupe, scopedRows]);

  const buildMarkdown = () => {
    if (!raw || !report) return "";
    const lines = [
      "# GitControl 开发报告",
      "",
      `- 时间范围：最近 ${days} 天（${reportTimestamp(raw.from)} ~ ${reportTimestamp(raw.to)}）`,
      `- 作者：${author === "all" ? "全部作者" : author}`,
      `- 分组：${
        groupFilter === "all"
          ? "全部分组"
          : groupFilter === "__none__"
          ? "未分组"
          : groupFilter
      }`,
      `- 关联工作树去重：${dedupe ? "是" : "否"}`,
      `- 提交总数：${report.total}`,
      "",
      "## 按项目统计",
      ...report.rows.map((row) => {
        const { group } = projectMeta(settings, row.project.id);
        return `- ${row.project.name}${group ? `（${group}）` : ""}：${row.count} 条${
          row.error
            ? `（读取失败：${row.error}）`
            : row.more
            ? "（超过 2000 条，仅读取前 2000 条）"
            : ""
        }`;
      }),
      "",
      "## 提交记录",
      ...report.allEntries
        .sort((a, b) => (b.ts || 0) - (a.ts || 0))
        .map(
          (entry) =>
            `- ${shortSha(entry.sha)} ${entry.subject}（${
              entry.projectName
            } · ${entry.author} · ${reportTimestamp(entry.ts)}）`
        ),
    ];
    return lines.join("\n");
  };

  const handleCopy = async () => {
    const body = buildMarkdown();
    try {
      await navigator.clipboard.writeText(body);
      onToast?.("已复制开发报告 Markdown", "success");
    } catch (err) {
      onToast?.(`复制失败：${String(err)}`, "error");
    }
  };

  const handleExport = async () => {
    try {
      const ok = await call("export_markdown", { body: buildMarkdown() });
      if (ok) onToast?.("已导出开发报告", "success");
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const authorItems = [
    { value: "all", label: "全部作者" },
    ...authors.map((name) => ({ value: name, label: name })),
  ];

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="开发报告"
      size="md"
      footer={
        <>
          <Button
            icon={<RefreshCw strokeWidth={1.75} />}
            loading={loading}
            onClick={() => loadReport(days, { keepCurrent: true })}
          >
            生成报告
          </Button>
          <Button
            icon={<Copy strokeWidth={1.75} />}
            disabled={!report || report.total === 0}
            onClick={handleCopy}
          >
            复制 Markdown
          </Button>
          <Button
            variant="filled"
            icon={<Download strokeWidth={1.75} />}
            disabled={!report || report.total === 0}
            onClick={handleExport}
          >
            导出
          </Button>
        </>
      }
    >
      <div className="gc-stack">
        <div className="gc-form-grid">
          <div className="gc-field">
            <span className="gc-field-label">时间范围</span>
            <Select
              aria-label="报告时间范围"
              items={[
                { value: "1", label: "最近 1 天" },
                { value: "7", label: "最近 7 天" },
                { value: "30", label: "最近 30 天" },
                { value: "90", label: "最近 90 天" },
              ]}
              value={String(days)}
              onValueChange={(value) => setDays(Number(value))}
            />
          </div>
          <div className="gc-field">
            <span className="gc-field-label">作者</span>
            <Select
              aria-label="报告作者筛选"
              items={authorItems}
              value={author}
              onValueChange={setAuthor}
            />
          </div>
          <div className="gc-field">
            <span className="gc-field-label">分组</span>
            <Select
              aria-label="报告分组筛选"
              items={groupItems}
              value={groupFilter}
              onValueChange={setGroupFilter}
            />
          </div>
        </div>
        <div className="gc-theme-row" style={{ padding: 0 }}>
          <span>关联工作树去重（同一 Git 公共目录的同一提交只计一次）</span>
          <Switch
            aria-label="关联工作树去重"
            checked={dedupe}
            onCheckedChange={setDedupe}
          />
        </div>

        {reportError && (
          <div className="gc-alert-banner error">
            <span style={{ flex: 1 }}>报告生成失败：{reportError}</span>
            <Button
              size="sm"
              onClick={() => loadReport(days, { keepCurrent: true })}
            >
              重试
            </Button>
          </div>
        )}
        {!loading && report?.rows.some((row) => row.error) && (
          <div className="gc-alert-banner error">
            <span style={{ flex: 1 }}>
              {report.rows.filter((row) => row.error).length} 个项目读取失败，可重试或查看下方逐项原因。
            </span>
            <Button
              size="sm"
              onClick={() =>
                loadReport(days, { keepCurrent: true, onlyFailed: true })
              }
            >
              重试失败项
            </Button>
          </div>
        )}
        {loading && report && (
          <div className="gc-card-subtitle">
            正在刷新报告：{progress.done}/{progress.total || "…"} 个项目
          </div>
        )}
        {loading && !report ? (
          <div className="gc-empty">
            <Spinner aria-label="正在汇总开发报告" />
            <div className="gc-empty-title">
              正在读取各项目提交…
              {progress.total > 0 ? `（${progress.done}/${progress.total}）` : ""}
            </div>
          </div>
        ) : !report ? (
          <div className="gc-empty">暂无报告数据。</div>
        ) : (
          <>
            <div className="gc-card-subtitle">
              共 {report.rows.length} 个 Git 项目 · 合计 {report.total} 条提交
              {dedupe ? "（已按工作树去重）" : ""}
            </div>
            <div className="gc-card" style={{ boxShadow: "none" }}>
              <div className="gc-list gc-list-scroll">
                {report.rows.map((row) => (
                  <div
                    key={row.project.id}
                    className="gc-list-row"
                    style={{ cursor: "default" }}
                  >
                    <div className="gc-list-row-main">
                      <span className="gc-list-row-title">{row.project.name}</span>
                      <span className="gc-list-row-sub gc-mono">
                        {row.project.path}
                      </span>
                    </div>
                    {row.error ? (
                      <span className="gc-pill-tag red" title={row.error}>
                        读取失败
                      </span>
                    ) : (
                      <span className="gc-pill-tag blue">{row.count} 条</span>
                    )}
                    {row.more && (
                      <span className="gc-pill-tag orange">仅前 2000 条</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {report.allEntries.length > 0 && (
              <div className="gc-card" style={{ boxShadow: "none" }}>
                <div className="gc-list gc-list-scroll">
                  {report.allEntries
                    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
                    .slice(0, 100)
                    .map((entry, index) => (
                      <div
                        key={`${entry.sha}-${index}`}
                        className="gc-list-row"
                        style={{ cursor: "default" }}
                      >
                        <div className="gc-list-row-main">
                          <span className="gc-list-row-title">
                            {entry.subject}
                          </span>
                          <span className="gc-list-row-sub gc-mono">
                            {shortSha(entry.sha)} · {entry.projectName} ·{" "}
                            {entry.author} · {reportTimestamp(entry.ts)}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
            {report.allEntries.length > 100 && (
              <div className="gc-card-subtitle">
                下方仅预览最近 100 条，复制或导出包含全部{" "}
                {report.allEntries.length} 条记录。
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
