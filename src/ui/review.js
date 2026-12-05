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
  return rows;
}

export function reviewSession() {
  return { review: {
    detail: null, query: '', layout: 'unified', compactPane: 'list', desktopPane: 'both',
    width: 275, listScroll: 0, patchScroll: 0, patchLeft: 0
  } };
}

const sameFile = (a, b) => !!a && !!b && a.path === b.path && a.group === b.group;
const groupTitles = { staged: '已暂存', unstaged: '未暂存', untracked: '未跟踪', conflict: '冲突' };

export function review() {
  let renderedState = null;
  let restoreRequest = 0;
  return {
    get reviewGroups() {
      const query = this.s.review.query.trim().toLocaleLowerCase();
      return this.changeGroups.map(group => ({
        ...group,
        files: group.files.filter(file => (file.path + ' ' + (file.old || '')).toLocaleLowerCase().includes(query))
      })).filter(group => group.files.length);
    },
    get reviewBlocker() {
      const state = this.s;
      if (state.commitUncertain) return '请先核对上一次提交的结果。';
      if (!state.selected.length) return '';
      if (!state.repo?.branch) return '分离 HEAD，需在终端切换到分支后再提交。';
      if (state.repo.files.some(file => file.group === 'conflict')) return '请先在终端解决冲突。';
      const staged = new Set(state.repo.files.filter(file => file.group === 'staged').map(file => file.path));
      for (const file of state.selected) if (file.group === 'staged') staged.delete(file.path);
      const missingStaged = state.selected.some(file => file.group === 'unstaged' && staged.has(file.path));
      if (missingStaged) return '同一文件有两组改动。提交未暂存内容时，请同时勾选该文件的已暂存组。';
      if (state.commitDraft.trim() && !/[\u3400-\u9fff]/.test(state.commitDraft)) return '提交说明需要包含中文。';
      return '';
    },
    get reviewRows() {
      return reviewDiffRows(this.s.review.detail?.patch, this.s.review.layout);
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
