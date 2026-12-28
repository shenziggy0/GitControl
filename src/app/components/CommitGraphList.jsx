import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GitBranch, Tag } from "lucide-react";
import { shortSha } from "../utils/format.js";
import {
  computeGraphLayout,
  LANE_WIDTH,
  PADDING_LEFT,
  ROW_HEIGHT,
} from "../utils/graph.js";

const LANE_COLORS = [
  "var(--apple-blue)",
  "var(--apple-green)",
  "var(--apple-purple)",
  "var(--apple-orange)",
  "var(--apple-teal)",
  "var(--apple-red)",
];

const MAX_VISIBLE_REFS = 2;

function refTitle(ref) {
  if (ref.head) return `${ref.label}（当前分支）`;
  if (ref.kind === "tag") return `${ref.label}（标签）`;
  if (ref.kind === "remote") return `${ref.label}（远端分支）`;
  return ref.label;
}

function laneX(col) {
  return PADDING_LEFT + col * LANE_WIDTH;
}

function laneColor(col) {
  return LANE_COLORS[col % LANE_COLORS.length];
}

const CommitRow = memo(function CommitRow({
  row,
  position,
  total,
  isSelected,
  isHead,
  refs,
  railWidth,
  popoverOpen,
  onSelect,
  onOpenRefs,
}) {

  const { commit, col, incomingCols, edgesToNext, isMerge } = row;
  const visibleRefs = refs.slice(0, MAX_VISIBLE_REFS);
        const hiddenRefs = refs.slice(MAX_VISIBLE_REFS);
        const nodeX = laneX(Math.min(col, 5));
  const nodeColor = laneColor(col);
  const cy = ROW_HEIGHT / 2;

  return (
          <div
            role="option"
            tabIndex={0}
            aria-selected={isSelected}
            aria-posinset={position != null ? position + 1 : undefined}
            aria-setsize={total}
            aria-current={isSelected ? "true" : undefined}
            className={`gc-graph-row ${isSelected ? "is-active" : ""}`}
            onClick={() => onSelect?.(commit)}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect?.(commit);
              }
            }}
          >
            <svg
              className="gc-graph-svg"
              width={railWidth}
              height={ROW_HEIGHT}
              viewBox={`0 0 ${railWidth} ${ROW_HEIGHT}`}
              aria-hidden="true"
            >
              {/* Incoming rails from top to center */}
              {incomingCols.map((inc, idx) => {
                const c = Math.min(inc.col, 5);
                const x1 = laneX(c);
                const color = laneColor(inc.col);
                if (inc.isTarget && inc.col !== col) {
                  return (
                    <path
                      key={`in-m-${idx}`}
                      d={`M ${x1} 0 C ${x1} ${cy * 0.55}, ${nodeX} ${cy * 0.45}, ${nodeX} ${cy}`}
                      fill="none"
                      stroke={color}
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  );
                }
                if (inc.isTarget) {
                  return (
                    <line
                      key={`in-${idx}`}
                      x1={x1}
                      y1={0}
                      x2={nodeX}
                      y2={cy}
                      stroke={color}
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  );
                }
                // Pass-through rail continuing straight top-to-bottom
                return (
                  <line
                    key={`pass-${idx}`}
                    x1={x1}
                    y1={0}
                    x2={x1}
                    y2={ROW_HEIGHT}
                    stroke={color}
                    strokeWidth="2"
                    strokeOpacity="0.65"
                  />
                );
              })}

              {/* Outgoing rails from center to bottom */}
              {edgesToNext.map((edge, idx) => {
                const toC = Math.min(edge.toCol, 5);
                const x2 = laneX(toC);
                const color = laneColor(edge.colorCol);
                if (edge.fromCol === edge.toCol) {
                  return (
                    <line
                      key={`out-${idx}`}
                      x1={nodeX}
                      y1={cy}
                      x2={x2}
                      y2={ROW_HEIGHT}
                      stroke={color}
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  );
                }
                return (
                  <path
                    key={`out-c-${idx}`}
                    d={`M ${nodeX} ${cy} C ${nodeX} ${cy + (ROW_HEIGHT - cy) * 0.55}, ${x2} ${cy + (ROW_HEIGHT - cy) * 0.45}, ${x2} ${ROW_HEIGHT}`}
                    fill="none"
                    stroke={color}
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Commit node */}
              {isHead ? (
                <>
                  <circle
                    cx={nodeX}
                    cy={cy}
                    r={6.5}
                    fill="var(--apple-grouped-bg-secondary)"
                    stroke={nodeColor}
                    strokeWidth="2.5"
                  />
                  <circle cx={nodeX} cy={cy} r={2.8} fill={nodeColor} />
                </>
              ) : isMerge ? (
                <circle
                  cx={nodeX}
                  cy={cy}
                  r={5}
                  fill="var(--apple-grouped-bg-secondary)"
                  stroke={nodeColor}
                  strokeWidth="2.2"
                />
              ) : (
                <circle
                  cx={nodeX}
                  cy={cy}
                  r={4.2}
                  fill={nodeColor}
                  stroke="var(--apple-grouped-bg-secondary)"
                  strokeWidth="1.5"
                />
              )}
            </svg>

            <div className="gc-graph-row-body">
              <div className="gc-graph-subject-line">
                <span className="gc-list-row-title">{commit.subject}</span>
              </div>
              <div className="gc-graph-meta-line">
                {refs.length > 0 && (
                  <span
                    className="gc-graph-refs"
                    title={refs.map(refTitle).join("、")}
                    aria-label={`引用：${refs.map(refTitle).join("、")}`}
                  >
                    {visibleRefs.map((ref) => (
                      <span
                        key={`${ref.kind}-${ref.label}`}
                        className={`gc-ref-chip ${
                          ref.kind === "tag"
                            ? "tag"
                            : ref.kind === "remote"
                            ? "remote"
                            : ref.head
                            ? "head"
                            : "branch"
                        }`}
                        title={refTitle(ref)}
                      >
                        {ref.kind === "tag" ? (
                          <Tag size={9} aria-hidden="true" />
                        ) : (
                          <GitBranch size={9} aria-hidden="true" />
                        )}
                        <span className="gc-ref-chip-label">{ref.label}</span>
                      </span>
                    ))}
                    {hiddenRefs.length > 0 && (
                      <button
                        type="button"
                        className="gc-ref-chip more gc-ref-more-btn"
                        title={`查看全部 ${refs.length} 个引用：${hiddenRefs
                          .map(refTitle)
                          .join("、")}`}
                        aria-haspopup="dialog"
                        aria-expanded={popoverOpen}
                        aria-label={`展开该提交的全部 ${refs.length} 个引用`}
                        onClick={(event) => onOpenRefs(event, commit, refs)}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        +{hiddenRefs.length}
                      </button>
                    )}
                  </span>
                )}
                <span className="gc-list-row-sub gc-mono">
                  {shortSha(commit.sha)} · {commit.author} · {commit.date}
                </span>
              </div>
            </div>
          </div>
        );
});

export function CommitGraphList({
  commits,
  status,
  selectedSha,
  onSelect,
  resetKey,
  onNearEnd,
}) {
  const graphCache = useRef({ rows: [], lanes: [], maxCols: 1 });
  const { rows, maxCols } = useMemo(() => {
    const list = commits || [];
    const cache = graphCache.current;
    const canAppend =
      cache.rows.length > 0 &&
      list.length > cache.rows.length &&
      list[0]?.sha === cache.rows[0]?.commit.sha &&
      list[cache.rows.length - 1]?.sha ===
        cache.rows[cache.rows.length - 1]?.commit.sha;
    if (canAppend) {
      const next = computeGraphLayout(list.slice(cache.rows.length), {
        lanes: cache.lanes,
      });
      const merged = {
        rows: [...cache.rows, ...next.rows],
        lanes: next.lanes,
        maxCols: Math.max(cache.maxCols, next.maxCols),
      };
      graphCache.current = merged;
      return merged;
    }
    const fresh = computeGraphLayout(list);
    graphCache.current = fresh;
    return fresh;
  }, [commits]);
  const [refPopover, setRefPopover] = useState(null);
  const [scrollTop, setScrollTop] = useState(0);
  const popoverRef = useRef(null);
  const [viewportHeight, setViewportHeight] = useState(640);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const scrollFrameRef = useRef(0);
  // 实测 1,200 行未虚拟化时 JS 堆已超过 1 GB，因此在 400 行就切换到虚拟列表
  const virtualize = rows.length >= 400;

  useEffect(() => {
    if (!virtualize) return undefined;
    const el = listRef.current;
    if (!el) return undefined;
    const measure = () => setViewportHeight(el.clientHeight || 640);
    measure();
    setScrollTop(el.scrollTop);
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [virtualize]);

  useEffect(() => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [resetKey]);

  useEffect(
    () => () => {
      if (scrollFrameRef.current) {
        window.cancelAnimationFrame(scrollFrameRef.current);
      }
    },
    []
  );

  const closePopover = (restoreFocus = true) => {
    setRefPopover(null);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus?.());
    }
  };

  useEffect(() => {
    if (!refPopover) return undefined;
    window.requestAnimationFrame(() => popoverRef.current?.focus?.());
    const onKeyDown = (event) => {
      if (event.key === "Escape") closePopover();
    };
    const onPointerDown = (event) => {
      if (
        event.target.closest?.(".gc-ref-popover") ||
        event.target.closest?.(".gc-ref-more-btn")
      ) {
        return;
      }
      closePopover(false);
    };
    const onViewportChange = () => closePopover(false);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [refPopover]);

  const openRefs = useCallback((event, commit, refs) => {
    event.stopPropagation();
    if (refPopover?.sha === commit.sha) {
      closePopover();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 280;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top =
      rect.bottom + 180 > window.innerHeight
        ? Math.max(12, rect.top - 172)
        : rect.bottom + 8;
    triggerRef.current = event.currentTarget;
    setRefPopover({ sha: commit.sha, refs, left, top });
  }, [refPopover]);

  const refsByOid = useMemo(() => {
    const map = new Map();
    const pushRef = (oid, ref) => {
      if (!oid) return;
      if (!map.has(oid)) map.set(oid, []);
      map.get(oid).push(ref);
    };
    for (const b of status?.local || []) {
      pushRef(b.oid, {
        kind: "branch",
        label: b.name,
        head: status?.branch === b.name,
      });
    }
    for (const b of status?.tracking || []) {
      pushRef(b.oid, { kind: "remote", label: b.name });
    }
    for (const t of status?.tags || []) {
      if (t.oid) pushRef(t.oid, { kind: "tag", label: t.name });
    }
    // 当前分支、main/master 优先，其次本地分支、远端跟踪分支，最后标签
    const rank = (ref) => {
      if (ref.kind === "tag") return 4;
      if (ref.head) return 0;
      if (ref.kind === "branch" && (ref.label === "main" || ref.label === "master")) {
        return 1;
      }
      if (ref.kind === "branch") return 2;
      return 3;
    };
    for (const list of map.values()) {
      list.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
    }
    return map;
  }, [status]);

  const railWidth = PADDING_LEFT * 2 + Math.max(0, maxCols - 1) * LANE_WIDTH;

  const renderRow = (row, position) => (
    <CommitRow
      key={row.commit.sha}
      row={row}
      position={position}
      total={rows.length}
      isSelected={selectedSha === row.commit.sha}
      isHead={status?.head === row.commit.sha}
      refs={refsByOid.get(row.commit.sha) || []}
      railWidth={railWidth}
      popoverOpen={refPopover?.sha === row.commit.sha}
      onSelect={onSelect}
      onOpenRefs={openRefs}
    />
  );

  const overscan = 4;
  const start = virtualize
    ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - overscan)
    : 0;
  const end = virtualize
    ? Math.min(rows.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + overscan)
    : rows.length;
  const visibleRows = rows.slice(start, end);

  return (
    <>
    <div
      ref={listRef}
      className={`gc-graph-list ${virtualize ? "is-virtualized" : ""}`}
      role="listbox"
      aria-label="提交历史时间线"
      onScroll={(event) => {
        const el = event.currentTarget;
        if (
          onNearEnd &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 160
        ) {
          onNearEnd();
        }
        if (!virtualize || scrollFrameRef.current) return;
        scrollFrameRef.current = window.requestAnimationFrame(() => {
          scrollFrameRef.current = 0;
          if (listRef.current) setScrollTop(listRef.current.scrollTop);
        });
      }}
    >
      {virtualize ? (
        <div
          className="gc-graph-virtual-spacer"
          style={{ height: rows.length * ROW_HEIGHT }}
        >
          <div
            className="gc-graph-virtual-window"
            style={{ transform: `translateY(${start * ROW_HEIGHT}px)` }}
          >
            {visibleRows.map((row, index) => renderRow(row, start + index))}
          </div>
        </div>
      ) : (
        rows.map((row, index) => renderRow(row, index))
      )}
    </div>
    {refPopover &&
      createPortal(
        <div
          ref={popoverRef}
          className="gc-ref-popover"
          role="dialog"
          aria-label="该提交的全部引用"
          tabIndex={-1}
          style={{ left: refPopover.left, top: refPopover.top }}
        >
          <div className="gc-ref-popover-title">
            全部引用（{refPopover.refs.length}）
          </div>
          <div className="gc-ref-popover-list">
            {refPopover.refs.map((ref) => (
              <span
                key={`${ref.kind}-${ref.label}`}
                className={`gc-ref-chip ${
                  ref.kind === "tag"
                    ? "tag"
                    : ref.kind === "remote"
                    ? "remote"
                    : ref.head
                    ? "head"
                    : "branch"
                }`}
              >
                {ref.kind === "tag" ? (
                  <Tag size={10} aria-hidden="true" />
                ) : (
                  <GitBranch size={10} aria-hidden="true" />
                )}
                <span className="gc-ref-chip-label">{ref.label}</span>
                <span className="gc-ref-chip-kind">
                  {ref.head
                    ? "当前"
                    : ref.kind === "tag"
                    ? "标签"
                    : ref.kind === "remote"
                    ? "远端"
                    : "本地"}
                </span>
              </span>
            ))}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
