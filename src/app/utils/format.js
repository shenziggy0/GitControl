import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

export function renderMarkdown(text = "") {
  return md.render(String(text));
}

export function shortSha(sha) {
  if (!sha) return "无";
  return sha.slice(0, 7);
}

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTimestamp(ts) {
  if (!ts) return "暂无记录";
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "未知时间";
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function relativeTime(ts) {
  if (!ts) return "未知";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} 天前`;
  return new Date(ts * 1000).toLocaleDateString("zh-CN");
}

export function groupLabel(group) {
  switch (group) {
    case "conflict":
      return "存在冲突";
    case "staged":
      return "已暂存";
    case "unstaged":
      return "未暂存";
    case "untracked":
      return "未跟踪";
    default:
      return group;
  }
}

export function statusCodeLabel(code) {
  switch (code) {
    case "A":
      return "新增";
    case "M":
      return "修改";
    case "D":
      return "删除";
    case "R":
      return "重命名";
    case "C":
      return "复制";
    case "U":
      return "冲突";
    case "?":
      return "未跟踪";
    default:
      return code || "变更";
  }
}

export function changeKey(change) {
  return `${change.group}:${change.path}`;
}

export function buildActivityBuckets(entries = [], days = 14) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const buckets = [];
  const map = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400 * 1000);
    const key = `${d.getMonth() + 1}/${d.getDate()}`;
    const bucket = { label: key, count: 0 };
    buckets.push(bucket);
    map.set(d.toDateString(), bucket);
  }
  for (const entry of entries) {
    const d = new Date((entry.ts || 0) * 1000);
    d.setHours(0, 0, 0, 0);
    const hit = map.get(d.toDateString());
    if (hit) hit.count += 1;
  }
  return buckets;
}

export function sanitizeExternalUrl(url) {
  return typeof url === "string" && url.startsWith("https://github.com/");
}
