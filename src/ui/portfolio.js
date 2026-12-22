import './portfolio.css';

export function portfolioSession() {
  return { portfolioFilter: 'all' };
}

const sourceLabels = {
  tracking: '本地跟踪记录',
  local: '仅本机',
  no_upstream: '未关联上游',
  unknown: '待核对'
};

function metric(total, known, value, fallback) {
  if (!total) return '0';
  if (known === total) return String(value);
  if (value > 0) return '≥' + value;
  return fallback;
}

export function portfolio() {
  return {
    get portfolioRows() {
      return this.childrenWithSummary.map(child => {
        const summary = this.s.summaries[child.relativePath];
        const loaded = !!summary && !summary.error;
        const source = summary?.source;
        const verifiedAt = summary?.timestamp != null ? this.shortDate(summary.timestamp) : '';
        let evidence = sourceLabels[source] || '待核对';
        if (!summary) evidence = '正在读取摘要…';
        else if (summary.error) evidence = summary.error;
        else if (source === 'verified') evidence = '已核对';
        return {
          ...child, summary, loaded, evidence, verifiedAt,
          name: child.relativePath.split('/').at(-1),
          pushCount: loaded && summary.ahead != null ? summary.ahead : null,
          fullStatus: this.summaryText(summary)
        };
      });
    },
    get portfolioMetrics() {
      const rows = this.portfolioRows;
      const loaded = rows.filter(row => row.loaded);
      const counted = loaded.filter(row => row.pushCount != null);
      const files = loaded.reduce((sum, row) => sum + row.summary.files, 0);
      const changed = loaded.filter(row => row.summary.files > 0).length;
      const ahead = counted.reduce((sum, row) => sum + row.pushCount, 0);
      const discovered = !!this.s.discovery?.result;
      const filesTotal = value => discovered ? metric(rows.length, loaded.length, value, '待统计') : '—';
      return [
        { label:'发现仓库', value:discovered ? String(rows.length) : '—' },
        { label:'有改动的仓库', value:filesTotal(changed) },
        { label:'改动文件', value:filesTotal(files) },
        { label:'待推送提交', value:discovered ? metric(rows.length, counted.length, ahead, '待核对') : '—' }
      ];
    },
    get portfolioIssues(){return this.portfolioRows.filter(row=>row.summary?.error||row.summary?.source==='unknown').length;},
    get portfolioVisibleRows() {
      const mode = this.s.portfolioFilter;
      if (mode === 'issues') return this.portfolioRows.filter(row=>row.summary?.error||row.summary?.source==='unknown');
      if (mode === 'changes') return this.portfolioRows.filter(row => row.loaded && row.summary.files > 0);
      if (mode === 'ahead') return this.portfolioRows.filter(row => row.pushCount > 0);
      return this.portfolioRows;
    },
    get portfolioEmptyFilterText() {
      if (this.portfolioRows.some(row => !row.summary)) return '正在读取仓库摘要…';
      if(this.s.portfolioFilter==='issues')return '没有读取失败或待核对的仓库。';
      return this.s.portfolioFilter === 'ahead'
        ? '已读摘要中没有发现待推送提交。'
        : '已读摘要中没有发现工作区改动。';
    }
  };
}
