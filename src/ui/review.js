import { transitionPanel } from './workspace-transitions.js';

// repo_patch returns numbered source lines separately from the unified patch headers.
// Retain those boundaries so independent hunks cannot be paired by the split view.
function reviewHunks(patch) {
  if (patch.kind === 'new') return [{ heading: '', lines: patch.lines }];
  const hunks = [];
  let current;
  let position = 0;
  for (const raw of patch.raw.split('\n')) {
    if (raw.startsWith('diff --git ')) current = null;
    if (raw.startsWith('@@ ')) {
      current = { heading: raw, lines: [] };
      hunks.push(current);
    } else if (current && /^[ +\-]/.test(raw) && position < patch.lines.length) {
      current.lines.push(patch.lines[position++]);
    }
  }
  if (position < patch.lines.length) hunks.push({ heading: '', lines: patch.lines.slice(position) });
  return hunks;
}

export function reviewDiffRows(patch, layout) {
  if (!patch?.lines?.length || layout === 'raw') return [];
  const rows = [];
  for (const hunk of reviewHunks(patch)) {
    if (hunk.heading) rows.push({ heading: hunk.heading });
    if (layout !== 'split') {
      for (const line of hunk.lines) {
        rows.push({ left: line.old == null ? null : line, right: line.new == null ? null : line, line });
      }
      continue;
    }
    let removed = [];
    let added = [];
    const pairChanges = () => {
      for (let i = 0; i < Math.max(removed.length, added.length); i++) {
        rows.push({ left: removed[i], right: added[i] });
      }
      removed = [];
      added = [];
    };
    for (const line of hunk.lines) {
      if (line.kind === 'remove') {
        if (added.length) pairChanges();
        removed.push(line);
      } else if (line.kind === 'add') added.push(line);
      else {
        pairChanges();
        rows.push({ left: line, right: line });
      }
    }
    pairChanges();
  }
  const first = rows.find(row => row.left || row.right);
  if (first) first.firstLine = true;
  return rows;
}

export function conflictPatchFormat(patch, group) {
  if (group !== 'conflict' || !patch || patch.lines.length) return '';
  if (patch.kind === 'binary') return '二进制冲突';
  return /^diff --(?:cc|combined) /m.test(patch.raw) ? '原始合并补丁' : '冲突信息';
}

// A split row can have a line on only one side. Skip hunk headings and keep
// the current side when possible while walking in either direction.
function hasDiffSide(row, side) {
  return row && (row[side] != null || row[side === 'left' ? 'old' : 'new'] != null);
}

export function nextDiffCell(rows, index, side, key) {
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const nextSide = key === 'ArrowLeft' ? 'left' : 'right';
    return hasDiffSide(rows[index], nextSide) ? {index, side:nextSide} : null;
  }
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  const step = key === 'ArrowUp' ? -1 : 1;
  for (let next = index + step; next >= 0 && next < rows.length; next += step) {
    const row = rows[next];
    if (hasDiffSide(row, side)) return {index:next, side};
    const other = side === 'left' ? 'right' : 'left';
    if (hasDiffSide(row, other)) return {index:next, side:other};
  }
  return null;
}

export function reviewSession() {
  return { review: {
    detail: null, query: '', confirmed: false, selectionOpen: false, layout: 'unified', compactPane: 'list', desktopPane: 'both',
    width: 275, listScroll: 0, patchScroll: 0, patchLeft: 0
  } };
}

const sameFile = (a, b) => !!a && !!b && a.path === b.path && a.group === b.group;
const groupTitles = { staged: '已暂存', unstaged: '未暂存', untracked: '未跟踪', conflict: '冲突' };

function matchesReviewQuery(file, query) {
  return !query || (file.path + ' ' + (file.old || '')).toLocaleLowerCase().includes(query);
}

export function review() {
  let renderedState = null;
  let restoreRequest = 0;
  return {
    get reviewGroups() {
      const query = this.s.review.query.trim().toLocaleLowerCase();
      return this.changeGroups.map(group => ({
        ...group,
        files: group.files.filter(file => matchesReviewQuery(file, query))
      })).filter(group => group.files.length);
    },
    get reviewSelection() {
      const query = this.s.review.query.trim().toLocaleLowerCase();
      return this.s.selected.map(file => ({file, hidden: !matchesReviewQuery(file, query)}));
    },
    get reviewHiddenCount() {
      return this.s.review.query.trim() ? this.reviewSelection.filter(item => item.hidden).length : 0;
    },
    removeReviewSelection(file, list) {
      const state = this.s;
      if (state.commitBusy || state.commitUncertain) return;
      const index = state.selected.findIndex(change => sameFile(change, file));
      if (index < 0) return;
      state.selected = state.selected.filter((_, i) => i !== index);
      if (!state.selected.length) state.review.selectionOpen = false;
      this.$nextTick(() => {
        if (this.s !== state || state.mode !== 'review') return;
        const buttons = list.querySelectorAll('button');
        (buttons[Math.min(index, buttons.length - 1)] || document.getElementById('review-message'))?.focus({preventScroll:true});
      });
    },
    get reviewRecoveryMessage() {
      const repo = this.s.repo;
      if (repo?.files.some(file => file.group === 'conflict')) {
        return '文件存在冲突，请在项目终端解决冲突' + (repo.operation_in_progress ? '并完成当前 Git 操作。' : '后再提交。');
      }
      return repo?.operation_in_progress ? '请在项目终端完成当前 Git 操作后再提交。' : '';
    },
    get reviewCommitTarget() {
      const repo = this.s.repo;
      if (repo?.branch) return '提交到 ' + repo.branch + (repo.head ? '' : '（首次提交）');
      return repo?.head ? '分离 HEAD · ' + this.short(repo.head) : '';
    },
    get reviewBlocker() {
      const state = this.s;
      if (state.commitUncertain) return '请先核对上一次提交的结果。';
      if (this.reviewRecoveryMessage) return '';
      if (state.repo?.head && !state.repo.branch) return '请在项目终端切换到分支后再提交。';
      if (!state.selected.length || !state.repo) return '';
      const staged = new Set(state.repo.files.filter(file => file.group === 'staged').map(file => file.path));
      for (const file of state.selected) if (file.group === 'staged') staged.delete(file.path);
      const missingStaged = state.selected.some(file => file.group === 'unstaged' && staged.has(file.path));
      if (missingStaged) return '同一文件有两组改动。提交未暂存内容时，请同时勾选该文件的已暂存组。';
      if (state.commitDraft.trim() && !/[\u3400-\u9fff]/.test(state.commitDraft)) return '提交说明需要包含中文。';
      return '';
    },
    async submitReview() {
      if (!this.canSubmitReview) return;
      const state = this.s;
      const before = state.lastCommit;
      state.review.confirmed = false;
      await this.submitSelected();
      if (!state.lastCommit || state.lastCommit === before || state.commitError) return;
      const oid = state.lastCommit;
      state.review.confirmed = true;
      setTimeout(() => {
        if (state.lastCommit === oid) state.review.confirmed = false;
      }, 1600);
    },
    get canSubmitReview() {
      const state = this.s;
      return !!(state.repo?.branch && !state.commitBusy && !this.reviewRecoveryMessage &&
        !this.reviewBlocker && state.selected.length && state.commitDraft.trim());
    },
    get reviewRows() {
      return reviewDiffRows(this.s.review.detail?.patch, this.s.review.layout);
    },
    get reviewConflictFormat() {
      const detail = this.s.review.detail;
      return conflictPatchFormat(detail?.patch, detail?.file.group);
    },
    get reviewCanNavigateLines() {
      const detail = this.s.review.detail;
      return !!(detail?.patch?.lines.length && detail.file.group !== 'conflict' && this.s.review.layout !== 'raw');
    },
    diffCellTabIndex(detail, layout, index, side, initial) {
      if (!detail || detail.file.group === 'conflict') return -1;
      const cursor = detail.cursor;
      if (cursor?.layout === layout) return cursor.index === index && cursor.side === side ? 0 : -1;
      return initial ? 0 : -1;
    },
    focusDiffCell(event, detail, layout) {
      const cell = event.target.closest('button[data-row][data-side]');
      if (cell && !cell.disabled && detail) {
        detail.cursor = {layout, index:Number(cell.dataset.row), side:cell.dataset.side};
      }
    },
    diffLineKey(event, rows) {
      const cell = event.target.closest('button[data-row][data-side]');
      if (!cell || cell.disabled || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const next = nextDiffCell(rows, Number(cell.dataset.row), cell.dataset.side, event.key);
      if (next) event.currentTarget.querySelector('[data-row="'+next.index+'"][data-side="'+next.side+'"]')?.focus();
    },
    reviewIsCurrent(file) { return sameFile(this.s.review.detail?.file, file); },
    reviewLabel(group) { return groupTitles[group] || ''; },
    reviewLineSign(line) { return line?.kind === 'add' ? '+' : line?.kind === 'remove' ? '−' : ''; },
    openReview(file) {
      if (!this.active) return;
      if (this.s.mode === 'history') this.saveTimelinePosition();
      this.s.mode = 'review';
      const target = file && this.s.repo.files.find(item => sameFile(file, item));
      if (target) return this.chooseReviewFile(target);
      return this.refreshReview(this.projectId);
    },
    saveReviewPosition() {
      this.rememberReviewScroll('list', document.getElementById('review-file-list'));
      this.rememberReviewScroll('patch', document.getElementById('review-diff'));
    },
    rememberReviewScroll(pane, element) {
      const state = this.s;
      if (renderedState !== state || state.mode !== 'review' || !element?.clientHeight) return;
      if (pane === 'list') state.review.listScroll = element.scrollTop;
      else if (state.review.detail?.patch) {
        state.review.patchScroll = element.scrollTop;
        state.review.patchLeft = element.scrollLeft;
      }
    },
    restoreReviewScroll() {
      const state = this.s;
      const request = ++restoreRequest;
      // A late scroll event from the shared DOM must never update the next project.
      renderedState = null;
      if (state.mode !== 'review') return;
      this.$nextTick(() => {
        let frames = 0;
        const restore = () => {
          if (request !== restoreRequest || state !== this.s || state.mode !== 'review') return;
          const list = document.getElementById('review-file-list');
          const patch = document.getElementById('review-diff');
          if (!list?.clientHeight && !patch?.clientHeight) {
            if (++frames < 8) requestAnimationFrame(restore);
            return;
          }
          if (list?.clientHeight) list.scrollTop = state.review.listScroll;
          if (patch?.clientHeight && state.review.detail?.patch) {
            patch.scrollTop = state.review.patchScroll;
            patch.scrollLeft = state.review.patchLeft;
          }
          renderedState = state;
        };
        requestAnimationFrame(restore);
      });
    },
    refreshReview(id) {
      const state = this.sessions[id];
      if (!state || state.mode !== 'review' || this.projectId !== id) return;
      const files = state.repo?.files || [];
      const detail = state.review.detail;
      const file = files.find(file => sameFile(file, detail?.file)) || files[0];
      if (!file) {
        state.review.detail = null;
        state.review.patchScroll = 0;
        state.review.patchLeft = 0;
        state.review.compactPane = 'list';
        return;
      }
      if (sameFile(file, detail?.file) && file.stamp === detail.file.stamp && state.repo.head === detail.head && !detail.error) return;
      return this.loadReviewFile(file);
    },
    chooseReviewFile(file, animatePane = false) {
      const view = this.s.review;
      const opensPane = this.compactWorkbench ? view.compactPane !== 'patch' : view.desktopPane === 'list';
      const reveal = () => {
        if (this.s.review !== view || this.s.mode !== 'review') return;
        view.compactPane = 'patch';
        if (this.compactWorkbench) {
          return this.$nextTick(() => document.getElementById('review-patch-title')?.focus({ preventScroll: true }));
        }
        if (view.desktopPane === 'list') view.desktopPane = 'both';
        return this.$nextTick();
      };
      if (animatePane && opensPane) transitionPanel(this.$refs.reviewPanes, reveal);
      else reveal();
      if (!sameFile(file, view.detail?.file) || file.stamp !== view.detail?.file.stamp ||
          this.s.repo.head !== view.detail?.head || view.detail?.error) return this.loadReviewFile(file);
    },
    async loadReviewFile(file) {
      const view = this.s.review;
      const changed = !sameFile(view.detail?.file, file);
      if (changed) {
        view.patchScroll = 0;
        view.patchLeft = 0;
      }
      view.detail = { file: { ...file }, oid: null, head: this.s.repo.head, pending: true, patch: null, error: '', lookup: null };
      const detail = view.detail;
      await this.loadDiff(detail);
      if (this.s.review === view && view.detail === detail) this.restoreReviewScroll();
    },
    showReviewPane(pane) {
      const view = this.s.review;
      return transitionPanel(this.$refs.reviewPanes, () => {
        if (this.s.review !== view || this.s.mode !== 'review') return;
        view.compactPane = pane;
        if (!this.compactWorkbench) view.desktopPane = view.desktopPane === 'both' ? pane : 'both';
        const title = pane === 'list' ? 'review-list-title' : 'review-patch-title';
        return this.$nextTick(() => document.getElementById(title)?.focus({ preventScroll: true }));
      });
    },
    startReviewResize(event) {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    resizeReview(event) {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const box = event.currentTarget.parentElement.getBoundingClientRect();
      this.s.review.width = Math.min(box.width - 320, Math.max(210, event.clientX - box.left));
    },
    stepReviewResize(event) {
      if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const box = event.currentTarget.parentElement.getBoundingClientRect();
      const width = event.currentTarget.previousElementSibling.getBoundingClientRect().width;
      this.s.review.width = Math.min(box.width - 320, Math.max(210, width + (event.key === 'ArrowRight' ? 24 : -24)));
    }
  };
}
