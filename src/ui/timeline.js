import { invoke } from '@tauri-apps/api/core';
import { transitionPanel } from './workspace-transitions.js';

export function branchHistory(commits, tip) {
  if (!tip) return [];
  const byId = new Map(commits.map(commit => [commit.sha, commit]));
  const seen = new Set();
  const pending = [tip];
  while (pending.length) {
    const oid = pending.pop();
    if (seen.has(oid)) continue;
    seen.add(oid);
    const parents = byId.get(oid)?.parents;
    if (parents) pending.push(...parents.split(' '));
  }
  return commits.filter(commit => seen.has(commit.sha));
}

function tagIndex(tags) {
  const indexed = new Map();
  for (const tag of tags) {
    if (!tag.oid || tag.unavailable) continue;
    if (!indexed.has(tag.oid)) indexed.set(tag.oid, []);
    indexed.get(tag.oid).push(tag.name);
  }
  return indexed;
}

export function filterHistory(commits, tags, query, tagged) {
  const needle = query.trim().toLowerCase();
  if (!needle && !tagged) return commits;
  const indexed = tagIndex(tags);
  return commits.filter(commit => {
    const names = indexed.get(commit.sha) || [];
    if (tagged && !names.length) return false;
    return !needle || [commit.sha, commit.subject, ...names].some(value => value.toLowerCase().includes(needle));
  });
}

export function tagStations(commits, tags, head) {
  const indexed = tagIndex(tags);
  const stations = [];
  for (const commit of commits) {
    const names = indexed.get(commit.sha) || [];
    if (!names.length && commit.sha !== head) continue;
    stations.push({oid:commit.sha, names, label:names.join(' / ') || 'HEAD', head:commit.sha === head});
  }
  return stations.reverse();
}

function localDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '-' + month + '-' + day;
}

// Git supplies the author's calendar date (%as). Match calendar days directly,
// so timezone offsets and daylight saving changes cannot shift a commit's bar.
export function commitActivity(commits, today = new Date()) {
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29, 12);
  const counts = new Map();
  for (let index = 0; index < 30; index++) {
    counts.set(localDateKey(cursor), 0);
    cursor.setDate(cursor.getDate() + 1);
  }
  for (const commit of commits) {
    if (counts.has(commit.date)) counts.set(commit.date, counts.get(commit.date) + 1);
  }
  const peak = Math.max(1, ...counts.values());
  const days = Array.from(counts, ([date, count]) => ({
    date, count, ratio:count / peak,
    label:date.slice(5).replace('-', '/') + ' · ' + count + ' 次提交'
  }));
  return {
    days, peak, total:days.reduce((sum, day) => sum + day.count, 0),
    activeDays:days.filter(day => day.count > 0).length,
    start:days[0].date.slice(5).replace('-', '/'), end:days.at(-1).date.slice(5).replace('-', '/')
  };
}

export function timelineSession() {
  return { timeline: {
    ready:false, query:'', tagged:false, compactDetail:false, historyError:'', message:'',
    detail:null, patch:null, external:null, pendingOid:null, navigation:0, parents:[],
    position:null, filePosition:null, fraction:0.60, hidden:''
  }};
}

// A parent link can start at an object read by OID after its branch was moved.
// Keep its immutable summary while the user is following that link.
export function timelineVisit(state, position) {
  const tl = state.timeline;
  return {
    sha: state.focusSha, scope: state.scope, query: tl.query, tagged: tl.tagged, position,
    external: tl.external?.sha === state.focusSha ? tl.external : null
  };
}

export function commitForVisit(commits, visit) {
  return commits.find(commit => commit.sha === visit.sha) || visit.external || undefined;
}

export function beginTimelineNavigation(tl, oid = null) {
  tl.pendingOid = oid;
  return ++tl.navigation;
}

export function finishTimelineLookup(tl, request) {
  if (request !== tl.navigation || !tl.pendingOid) return false;
  tl.pendingOid = null;
  return true;
}

const externalNotice = '已从本地对象读取此提交，当前分支记录中没有它。';

function initialScope(repo) {
  return repo.branch && repo.local.some(item => item.name === repo.branch) ? 'local/'+repo.branch : 'head';
}

function sumFiles(files) {
  let plus = 0, minus = 0, text = 0;
  for (const file of files || []) {
    if (file.plus === '-' || file.minus === '-') continue;
    plus += Number(file.plus);
    minus += Number(file.minus);
    text++;
  }
  return {plus, minus, text};
}

export function timeline(compactLayout, pageSize = 60) {
  // A repository refresh replaces its commit array. Keep range traversal and tag indexing
  // off the rendering hot path when only focus, paging or a diff result has changed.
  const cache = new WeakMap();
  const activityCache = new WeakMap();
  let drag = null;
  let focusRequest = 0;
  const activityKey = 'gitcontrol.timeline.activityCollapsed';
  let activityCollapsed = false;
  try { activityCollapsed = localStorage.getItem(activityKey) === 'true'; }
  catch { /* The chart stays expanded when preferences are unavailable. */ }

  function changePanels(view, update) {
    const session = view.s;
    const navigation = session.timeline.navigation;
    const region = compactLayout.matches ? view.$refs.timelineRoot : view.$refs.timelinePanes;
    return transitionPanel(region, () => {
      // The old view can disappear while the browser captures its first frame.
      if (view.s !== session || session.mode !== 'history' || session.timeline.navigation !== navigation) return;
      update();
      return view.$nextTick();
    });
  }

  function derived(state) {
    const s = state.s, tl = s.timeline;
    const tags = s.repo?.tags;
    const tip = state.historyTip;
    const old = cache.get(s);
    const rangeSame = old && old.list === s.all && old.scope === s.scope && old.tip === tip && old.revision === s.revision;
    if (rangeSame && old.tags === tags && old.query === tl.query && old.tagged === tl.tagged && old.head === s.repo?.head) return old;
    const range = rangeSame ? old.range : s.scope === 'all' ? s.all : branchHistory(s.all, tip);
    const result = {
      list:s.all, revision:s.revision, scope:s.scope, tip, tags, query:tl.query, tagged:tl.tagged, head:s.repo?.head,
      range, visible:filterHistory(range, tags || [], tl.query, tl.tagged),
      stations:rangeSame && old.tags === tags && old.head === s.repo?.head ? old.stations : tagStations(range, tags || [], s.repo?.head)
    };
    cache.set(s, result);
    return result;
  }

  function elementFocus(view, key) {
    if (!key) return true;
    const nodes = view?.querySelectorAll('[data-tl-focus], [data-sha]') || [];
    for (const node of nodes) {
      if (node.dataset.tlFocus !== key && node.dataset.sha !== key) continue;
      if (!node.getClientRects().length) continue;
      node.focus({preventScroll:true});
      return document.activeElement === node;
    }
    return false;
  }

  return {
    activityCollapsed,
    toggleActivityChart() {
      this.activityCollapsed = !this.activityCollapsed;
      try { localStorage.setItem(activityKey, String(this.activityCollapsed)); }
      catch { /* Keep the choice for the current window. */ }
    },
    get historyTip() {
      if (this.s.scope === 'head') return this.s.repo?.head;
      if (this.s.scope === 'all') return null;
      const ref = this.refs.find(ref => ref.kind+'/'+ref.name === this.s.scope);
      return ref?.available === false ? null : ref?.oid;
    },
    get history() { return derived(this).range; },
    get timelineActivity() {
      const range = this.history;
      const today = new Date();
      const key = localDateKey(today);
      let cached = activityCache.get(range);
      if (!cached || cached.key !== key) {
        cached = {key, activity:commitActivity(range, today)};
        activityCache.set(range, cached);
      }
      return cached.activity;
    },
    get timelineVisible() { return derived(this).visible; },
    get timelineStations() { return derived(this).stations; },
    get timelineRail() {
      const stations = this.timelineStations;
      const limit = this.compactWorkbench ? 5 : 8;
      if (stations.length <= limit) return stations;
      const slots = Array.from({length:limit}, (_, i) => Math.round(i*(stations.length-1)/(limit-1)));
      const selected = stations.findIndex(station => station.oid === this.s.focusSha);
      if (selected >= 0 && !slots.includes(selected)) {
        let closest = 1;
        for (let i=2; i<slots.length-1; i++) {
          if (Math.abs(slots[i]-selected)<Math.abs(slots[closest]-selected)) closest = i;
        }
        slots[closest] = selected;
      }
      return slots.sort((a,b)=>a-b).map(index=>stations[index]);
    },
    get pageCount() { return Math.ceil(this.timelineVisible.length/pageSize); },
    get pageRange() {
      const count = this.timelineVisible.length;
      return count ? (this.s.page*pageSize+1)+'–'+Math.min((this.s.page+1)*pageSize,count)+' / '+count : '0';
    },
    get timelineCommit() { return this.s.timeline.detail?.commit; },
    get timelineTotals() { return sumFiles(this.s.timeline.detail?.files); },
    get timelineRefs() {
      const oid = this.timelineCommit?.sha;
      if (!oid) return [];
      return [...this.refs, ...(this.s.repo?.tags || []).map(tag => ({...tag, kind:'tag'}))].filter(ref => ref.oid === oid);
    },
    get timelineDates() {
      const records = this.history;
      if (!records.length) return '';
      const first = records[records.length-1].date, last = records[0].date;
      return first === last ? last : first+' — '+last;
    },
    timelineScopeLabel() {
      return this.s.scope === 'all' ? '所有分支' : this.s.scope === 'head'
        ? (this.s.repo?.branch || (this.s.repo?.head ? '分离 HEAD · '+this.short(this.s.repo.head) : '尚无提交'))
        : this.s.scope.replace(/^(local|remote)\//,'');
    },
    async copyTimelineOid() {
      const oid = this.timelineCommit?.sha;
      if (!oid) return;
      try {
        await navigator.clipboard.writeText(oid);
        this.notice = '已复制完整提交号。';
      } catch (error) { this.report(error); }
    },
    timelineCapture() {
      const focused = document.activeElement?.closest('[data-tl-focus], [data-sha]');
      return {
        list:this.$refs.historyList?.scrollTop || 0, detail:this.$refs.timelineInspector?.scrollTop || 0,
        focus:this.$refs.timelineRoot?.contains(focused) ? focused?.dataset.tlFocus || focused?.dataset.sha : null
      };
    },
    saveTimelinePosition() {
      if (this.s.mode !== 'history') return;
      const tl = this.s.timeline;
      beginTimelineNavigation(tl);
      focusRequest++;
      if (this.$refs.timelineRoot?.getClientRects().length) tl.position = this.timelineCapture();
    },
    applyTimelinePosition(position, fallback) {
      const s = this.s, request = ++focusRequest;
      // Alpine shows an x-show panel on a later frame. WebKit ignores focus on a
      // descendant that still has display:none during the first reactive tick.
      this.$nextTick(() => {
        let frames = 0;
        const restore = () => {
          if (this.s !== s || s.mode !== 'history' || request !== focusRequest) return;
          const root = this.$refs.timelineRoot;
          if (root?.getClientRects().length) {
            if (position) {
              this.$refs.historyList.scrollTop = position.list;
              this.$refs.timelineInspector.scrollTop = position.detail;
            }
            if (elementFocus(root, position?.focus || fallback)) return;
          }
          if (++frames < 8) requestAnimationFrame(restore);
        };
        requestAnimationFrame(restore);
      });
    },
    restoreTimelinePosition() {
      if (this.s.mode !== 'history' || this.s.repo?.kind !== 'git') return;
      if (!this.s.graphBusy && this.s.historyKey !== null) this.refreshTimeline(this.projectId);
      this.applyTimelinePosition(this.s.timeline.position, null);
    },
    refreshTimeline(id) {
      if (this.projectId !== id || this.s.repo?.kind !== 'git') return;
      const s = this.s, tl = s.timeline;
      if (!tl.ready) {
        s.scope = initialScope(s.repo);
        tl.ready = true;
      } else if (s.scope !== 'head' && s.scope !== 'all' && !this.refs.some(ref => ref.kind+'/'+ref.name === s.scope)) {
        s.scope = initialScope(s.repo);
        tl.message = '原浏览分支已移除，已回到当前工作位置。';
      }
      if (tl.pendingOid) return;
      const visible = this.timelineVisible;
      const selected = visible.find(commit => commit.sha === s.focusSha);
      if (selected) {
        s.page = Math.floor(visible.indexOf(selected)/pageSize);
        if (!tl.detail || tl.detail.commit.sha !== selected.sha) this.timelineSelect(selected, false);
        return;
      }
      if (tl.external && !s.all.some(commit => commit.sha === tl.external.sha)) return;
      if (s.focusSha && tl.detail) tl.message = '刷新后原提交已离开当前范围，已重新定位。';
      tl.parents = [];
      tl.patch = null;
      const target = visible.find(commit => commit.sha === this.historyTip) || visible.find(commit => commit.sha === s.repo.head) || visible[0];
      this.timelineSelect(target || null, false);
    },
    async openTimeline(oid) {
      const id = this.projectId, s = this.s, tl = s.timeline;
      if (!id || s.repo?.kind !== 'git') return;
      if (s.mode === 'review') this.saveReviewPosition();
      s.mode = 'history';
      if (!oid) {
        beginTimelineNavigation(tl);
        this.restoreTimelinePosition();
        return;
      }
      if (!tl.ready) { s.scope = initialScope(s.repo); tl.ready = true; }
      const request = beginTimelineNavigation(tl, oid);
      tl.message = '';
      let commit = s.all.find(item => item.sha === oid);
      if (!commit) {
        try {commit = await invoke('repo_commit_summary',{projectId:id,oid});}
        catch(error) {
          if (finishTimelineLookup(tl, request)) tl.message = String(error);
          return;
        }
      }
      if (!finishTimelineLookup(tl, request) || this.projectId !== id || this.s !== s || s.mode !== 'history') return;
      tl.parents = [];
      this.timelineReveal(commit);
    },
    timelineReveal(commit) {
      const s = this.s, tl = s.timeline;
      if (!this.history.some(item => item.sha === commit.sha)) s.scope = 'all';
      if (!this.timelineVisible.some(item => item.sha === commit.sha)) { tl.query = ''; tl.tagged = false; }
      if (tl.hidden === 'inspector') tl.hidden = '';
      this.timelineSelect(commit, true);
    },
    locate(oid, reveal = true) {
      if (oid && (reveal || this.s.mode === 'history')) return this.openTimeline(oid);
    },
    timelineBranch(scope) {
      if (!this.active || !scope) return;
      const s = this.s, tl = s.timeline;
      if (s.mode === 'review') this.saveReviewPosition();
      s.mode = 'history'; s.scope = scope; tl.ready = true;
      tl.query = ''; tl.tagged = false; tl.parents = []; tl.message = ''; tl.compactDetail = false;
      beginTimelineNavigation(tl);
      this.timelineSelect(this.history.find(commit => commit.sha === this.historyTip) || this.history.find(commit => commit.sha === s.repo.head) || this.history[0], false);
    },
    scopeChanged() { this.timelineBranch(this.s.scope); },
    timelineFilterChanged() {
      const tl = this.s.timeline;
      beginTimelineNavigation(tl); tl.parents = []; tl.message = ''; tl.compactDetail = false;
      const hits = this.timelineVisible;
      this.timelineSelect(hits.find(commit => commit.sha === this.s.focusSha) || hits[0], false);
    },
    clearTimelineFilter() {
      this.s.timeline.tagged = false; this.s.timeline.query = ''; this.timelineFilterChanged();
      this.$nextTick(() => this.$refs.timelineSearch?.focus());
    },
    turnPage(amount) {
      const page = Math.max(0, Math.min(this.pageCount - 1, this.s.page + amount));
      if (page === this.s.page) return;
      beginTimelineNavigation(this.s.timeline);
      this.s.timeline.parents = []; this.s.timeline.message = '';
      this.timelineSelect(this.timelineVisible[page*pageSize], false);
    },
    timelinePick(commit, keyboardFocus) {
      const tl = this.s.timeline;
      tl.parents = []; tl.message = ''; beginTimelineNavigation(tl);
      if (keyboardFocus === 'record') {
        this.timelineSelect(commit, false);
        this.applyTimelinePosition(null, commit.sha);
        return;
      }
      const pick = () => {
        if (tl.hidden === 'inspector') tl.hidden = '';
        this.timelineSelect(commit, true);
        if (keyboardFocus === 'details' && !compactLayout.matches) this.applyTimelinePosition(null, 'details');
      };
      if (tl.hidden === 'inspector' || (compactLayout.matches && !tl.compactDetail)) return changePanels(this, pick);
      pick();
    },
    timelineSelect(commit, reveal) {
      const s = this.s, tl = s.timeline;
      s.focusSha = commit?.sha || null;
      const index = commit ? this.timelineVisible.findIndex(item => item.sha === commit.sha) : -1;
      s.page = Math.max(0, Math.floor(index/pageSize));
      tl.external = commit && index < 0 && !s.all.some(item => item.sha === commit.sha) ? commit : null;
      if (tl.external) tl.message = externalNotice;
      tl.patch = null;
      if (!commit) { tl.detail = null; tl.compactDetail = false; return; }
      if (reveal) {
        s.focusSerial++;
        tl.compactDetail = true;
        if (compactLayout.matches) this.applyTimelinePosition(null,'return');
      }
      if (tl.detail?.commit.sha !== commit.sha) {
        tl.detail = {commit, files:null, error:'', pending:true};
        this.loadTimelineDetail();
        if (this.$refs.timelineInspector) this.$refs.timelineInspector.scrollTop = 0;
      }
    },
    async loadTimelineDetail() {
      const id = this.projectId, s = this.s, detail = s.timeline.detail;
      if (!detail) return;
      detail.error = ''; detail.pending = true;
      try {
        const files = await invoke('repo_detail',{projectId:id,oid:detail.commit.sha});
        if (s.timeline.detail === detail) detail.files = files;
      } catch (error) {
        if (s.timeline.detail === detail) detail.error = String(error);
      } finally { if (s.timeline.detail === detail) detail.pending = false; }
    },
    async timelineParent(oid) {
      const s = this.s, tl = s.timeline;
      if (!oid || !tl.detail) return;
      const history = [...tl.parents, timelineVisit(s, this.timelineCapture())];
      const request = tl.navigation + 1;
      await this.openTimeline(oid);
      if (this.s === s && tl.navigation === request && s.focusSha === oid) tl.parents = history;
    },
    timelineBack() {
      const s = this.s, tl = s.timeline;
      beginTimelineNavigation(tl);
      if (tl.patch) {
        tl.patch = null;
        this.applyTimelinePosition(tl.filePosition, 'return');
        return;
      }
      const previous = tl.parents.pop();
      if (previous) {
        s.scope = previous.scope; tl.query = previous.query; tl.tagged = previous.tagged;
        tl.message = '';
        const commit = commitForVisit(s.all, previous);
        if (commit) { this.timelineSelect(commit, true); this.applyTimelinePosition(previous.position, commit.sha); }
        else this.refreshTimeline(this.projectId);
        return;
      }
      return changePanels(this, () => {
        tl.compactDetail = false;
        this.applyTimelinePosition(null, s.focusSha);
      });
    },
    async timelineFile(file) {
      const s = this.s, tl = s.timeline, commit = tl.detail?.commit;
      if (!commit) return;
      beginTimelineNavigation(tl);
      tl.filePosition = {...this.timelineCapture(), focus:'file/'+file.path};
      tl.patch = {title:file.path, label:commit.sha.slice(0,7), file:{...file}, oid:commit.sha, head:s.repo.head,
        pending:true, patch:null, raw:false, lookup:null, error:''};
      this.$nextTick(() => { if (this.s === s && tl.patch && s.mode === 'history') {
        this.$refs.timelineInspector.scrollTop = 0; this.$refs.timelineBackButton?.focus({preventScroll:true});
      }});
      await this.loadDiff(tl.patch);
    },
    timelinePane(name) {
      const tl = this.s.timeline;
      return changePanels(this, () => { tl.hidden = tl.hidden === name ? '' : name; });
    },
    resizeTimeline(event) {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag = {pointer:event.pointerId, rect:this.$refs.timelinePanes.getBoundingClientRect(), id:this.projectId};
    },
    moveTimeline(event) {
      if (!drag || drag.pointer !== event.pointerId || drag.id !== this.projectId || compactLayout.matches) return;
      this.s.timeline.fraction = Math.max(.29,Math.min(.72,(event.clientX-drag.rect.left)/drag.rect.width));
    },
    endTimeline() {drag = null;},
    timelineResizeKey(event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const delta = (event.key === 'ArrowLeft' ? -24 : 24)/Math.max(1,this.$refs.timelinePanes.clientWidth);
      this.s.timeline.fraction = Math.max(.29,Math.min(.72,this.s.timeline.fraction + delta));
    }
  };
}
