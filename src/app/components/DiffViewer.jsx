import { useMemo, useState } from "react";
import { Button, SegmentedControl, Slider, Spinner } from "glisse";
import { GitCommitHorizontal, FileCode2, Link2, Binary } from "lucide-react";
import { shortSha } from "../utils/format.js";

function buildSplitRows(lines) {
  const rows = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === "context") {
      rows.push({ left: cur, right: cur });
      i += 1;
    } else if (cur.kind === "remove") {
      const next = lines[i + 1];
      if (next && next.kind === "add") {
        rows.push({ left: cur, right: next });
        i += 2;
      } else {
        rows.push({ left: cur, right: null });
        i += 1;
      }
    } else {
      rows.push({ left: null, right: cur });
      i += 1;
    }
  }
  return rows;
}

export function DiffViewer({
  file,
  diff,
  loading,
  error,
  blame,
  blameLoading,
  onInspectLine,
  onExplainLine,
  onClearBlame,
}) {
  const [viewMode, setViewMode] = useState("unified");
  const [fontSize, setFontSize] = useState(12.5);
  const [selectedRowKey, setSelectedRowKey] = useState(null);
  const [selectedLineInfo, setSelectedLineInfo] = useState(null);

  const splitRows = useMemo(
    () => (diff?.lines ? buildSplitRows(diff.lines) : []),
    [diff]
  );

  if (loading) {
    return (
      <section className="gc-card gc-empty" aria-label="加载差异">
        <Spinner aria-label="正在加载差异" />
        <div className="gc-empty-title">正在读取文件差异</div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="gc-card gc-card-padded">
        <div className="gc-alert-banner error">{error}</div>
      </section>
    );
  }

  if (!file || !diff) {
    return (
      <section className="gc-card gc-empty">
        <FileCode2 size={28} strokeWidth={1.6} aria-hidden="true" />
        <div className="gc-empty-title">选择一个文件查看差异</div>
        <span>点击任意代码行可回溯最近一次修改该行的提交</span>
      </section>
    );
  }

  const handleLineClick = (line, oldSide) => {
    if (!line) return;
    const number = oldSide ? line.old : line.new;
    if (!number) return;
    const key = `${oldSide ? "o" : "n"}:${number}:${line.text.slice(0, 12)}`;
    setSelectedRowKey(key);
    setSelectedLineInfo({ line, oldSide, number });
    onInspectLine?.({ line, oldSide, number });
  };

  return (
    <section className="gc-card gc-diff-surface" aria-label="文件差异预览">
      <div className="gc-diff-toolbar">
        <div className="gc-diff-path">
          <strong title={diff.newPath || file.path}>
            {diff.newPath || file.path}
          </strong>
          <span>
            {diff.oldPath && diff.oldPath !== diff.newPath
              ? `${diff.oldPath} → ${diff.newPath}`
              : diff.kind === "new"
              ? "新文件"
              : diff.kind === "binary"
              ? "二进制文件"
              : diff.kind === "link"
              ? "符号链接"
              : `${diff.lines?.length || 0} 行变更上下文`}
            {diff.truncated ? " · 内容已截断" : ""}
          </span>
        </div>

        <div className="gc-diff-controls">
          <div className="gc-slider-control">
            <span>字号</span>
            <Slider
              aria-label="Diff 代码字号"
              min={11}
              max={16}
              step={0.5}
              value={fontSize}
              onValueChange={setFontSize}
            />
            <span className="gc-mono">{fontSize.toFixed(1)}</span>
          </div>
          <SegmentedControl
            aria-label="差异视图模式"
            size="sm"
            value={viewMode}
            onValueChange={setViewMode}
            items={[
              { value: "unified", label: "统一" },
              { value: "split", label: "分栏" },
            ]}
          />
        </div>
      </div>

      {diff.kind === "binary" ? (
        <div className="gc-empty">
          <Binary size={26} strokeWidth={1.6} aria-hidden="true" />
          <div className="gc-empty-title">二进制文件</div>
          <span>不支持文本差异预览，可在终端或编辑器中检查。</span>
        </div>
      ) : diff.kind === "link" ? (
        <div className="gc-empty">
          <Link2 size={26} strokeWidth={1.6} aria-hidden="true" />
          <div className="gc-empty-title">符号链接改动</div>
          <pre className="gc-code-block">{diff.raw}</pre>
        </div>
      ) : viewMode === "unified" ? (
        <div className="gc-diff-table-wrap">
          <table className="gc-diff-table" style={{ fontSize }}>
            <tbody>
              {(diff.lines || []).map((line, idx) => {
                const oldSide = line.kind === "remove";
                const num = oldSide ? line.old : line.new;
                const rowKey = `${oldSide ? "o" : "n"}:${num}:${line.text.slice(0, 12)}`;
                const sign =
                  line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " ";
                return (
                  <tr
                    key={`${idx}-${line.old ?? ""}-${line.new ?? ""}`}
                    className={`gc-diff-row ${line.kind} ${
                      selectedRowKey === rowKey ? "selected" : ""
                    }`}
                    onClick={() => handleLineClick(line, oldSide)}
                    title="点击查看该行溯源"
                  >
                    <td className="gc-diff-num">{line.old ?? ""}</td>
                    <td className="gc-diff-num">{line.new ?? ""}</td>
                    <td className="gc-diff-sign">{sign}</td>
                    <td className="gc-diff-code">{line.text || " "}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="gc-diff-table-wrap">
          <div className="gc-diff-split-grid" style={{ fontSize }}>
            <div className="gc-diff-split-pane">
              <table className="gc-diff-table">
                <tbody>
                  {splitRows.map((pair, idx) => (
                    <tr
                      key={`l-${idx}`}
                      className={`gc-diff-row ${pair.left?.kind || "empty"}`}
                      onClick={() => pair.left && handleLineClick(pair.left, true)}
                    >
                      <td className="gc-diff-num">{pair.left?.old ?? ""}</td>
                      <td className="gc-diff-sign">
                        {pair.left?.kind === "remove" ? "-" : " "}
                      </td>
                      <td className="gc-diff-code">{pair.left?.text ?? " "}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="gc-diff-split-pane">
              <table className="gc-diff-table">
                <tbody>
                  {splitRows.map((pair, idx) => (
                    <tr
                      key={`r-${idx}`}
                      className={`gc-diff-row ${pair.right?.kind || "empty"}`}
                      onClick={() => pair.right && handleLineClick(pair.right, false)}
                    >
                      <td className="gc-diff-num">{pair.right?.new ?? ""}</td>
                      <td className="gc-diff-sign">
                        {pair.right?.kind === "add" ? "+" : " "}
                      </td>
                      <td className="gc-diff-code">{pair.right?.text ?? " "}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {(blameLoading || blame || (onExplainLine && selectedLineInfo)) && (
        <div className="gc-blame-banner" aria-live="polite">
          {blameLoading ? (
            <span className="gc-row-actions">
              <Spinner size="sm" aria-label="正在查询行溯源" />
              正在溯源该行来源…
            </span>
          ) : blame?.error ? (
            <span>{blame.error}</span>
          ) : blame?.origin ? (
            <span className="gc-row-actions">
              <GitCommitHorizontal size={15} aria-hidden="true" />
              <span>
                <strong className="gc-mono">{shortSha(blame.origin.commit.sha)}</strong>{" "}
                {blame.origin.commit.subject} · {blame.origin.commit.author} ·{" "}
                {blame.origin.commit.date}（{blame.origin.path}:{blame.origin.line}）
              </span>
            </span>
          ) : blame ? (
            <span>该行尚未提交到 Git 历史。</span>
          ) : (
            <span>
              已选中第 {selectedLineInfo?.number} 行，可让 AI 解释这次改动。
            </span>
          )}
          <div className="gc-row-actions">
            {onExplainLine && selectedLineInfo && (
              <Button
                size="sm"
                onClick={() => onExplainLine(selectedLineInfo)}
              >
                问 AI 解释
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                setSelectedRowKey(null);
                setSelectedLineInfo(null);
                onClearBlame?.();
              }}
            >
              收起
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
