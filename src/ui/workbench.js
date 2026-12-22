import { Channel, invoke } from '@tauri-apps/api/core';

export function workbenchSession() {
  return {
    commitDraft: '', commitError: '', commitBusy: false, commitUncertain: false, commitRequest: null, lastCommit: null,
    summaries: {}, summaryBusy:false, summaryTime:'', sync: null, pushCheck: null,
    snapshots: null, snapshotName: ''
  };
}

// Invalidate outstanding summary requests before scanning. A failed scan keeps the
// last complete list and its timestamp, but it must not look like fresh evidence.
export function activeChildScan(state){
  const discovery=state?.discovery;
  if(!discovery?.result?.scanId||discovery.busy||discovery.error||state.error)return null;
  return discovery.result;
}

export function beginChildScan(state){
  state.summaryToken=null;
  state.summaryBusy=false;
  state.discovery={busy:true,result:state.discovery?.result,error:''};
  return state.discovery;
}

export function failChildScan(state,request,error){
  if(state.discovery!==request)return;
  state.summaryToken=null;
  state.summaryBusy=false;
  state.discovery={busy:false,result:request?.result,error:String(error)};
}

export function publishChildSummaries(state,token,next){
  if(!token||token!==state.summaryToken||state.discovery?.busy||state.discovery?.error)return false;
  state.summaries=next;
  state.summaryTime=new Date().toLocaleTimeString('zh-CN',{hour12:false});
  state.summaryBusy=false;
  state.summaryToken=null;
  return true;
}

const repoKey = repository => repository.projectId || repository.parentProjectId + '/' + repository.relativePath;
const syncLabels = { local: '仅本机', no_upstream: '未关联上游', unknown: '待核对' };

function pushContext(repo) {
  const branch = repo?.local.find(item => item.name === repo.branch);
  return JSON.stringify([repo?.branch, repo?.head, branch?.remote, branch?.merge, repo?.upstream_urls?.push_id]);
}

function pushCount(count, timestamp) {
  const checked = new Date(timestamp * 1000).toLocaleString('zh-CN');
  return {label:'待推送 ' + count, hint:'已于 ' + checked + ' 核对推送目标，点击查看提交'};
}

export async function limited(items, visit) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) await visit(items[next++]);
  }));
}

export function workbench(compactLayout) {
  let searchVersion = 0;
  let searchTimer;


  return {
    searchLimit:12, searchRepository:'', crossErrors:[], searchScope: 'project', crossHits: [], crossBusy: false, crossFailures: 0,
    compactWorkbench: compactLayout.matches,
    get selectedFileCount() { return new Set(this.s.selected.map(file => file.path)).size; },
    get selectedText() {
      const count = this.selectedFileCount;
      return count + ' 个文件' + (count !== this.s.selected.length ? ' · ' + this.s.selected.length + ' 组改动' : '');
    },
    get browsingOtherScope() {
      const {mode, scope, repo} = this.s;
      if (mode !== 'history' || repo?.kind !== 'git') return false;
      return scope !== (repo.branch ? 'local/' + repo.branch : 'head');
    },
    get pushBranchLabel() {
      return this.browsingOtherScope ? this.s.repo.branch || '' : '';
    },
    get pushLabel() {
      return [this.pushBranchLabel, this.pushStatus.label].filter(Boolean).join(' ');
    },
    get pushStatus() {
      const state = this.s, repo = state.repo, branch = this.current;
      if (repo?.head && !repo.branch) return {label:'分离 HEAD', hint:'切换到本地分支后可核对推送目标'};
      if (!repo?.remotes.length) return {label:'仅本地', hint:'这个仓库尚未配置远端'};
      if (!repo.head) return {label:'尚无提交', hint:'先创建本地提交'};
      if (!branch?.remote || !branch.merge) return {label:'未关联上游', hint:'当前分支尚未关联远端分支'};
      if (branch.remote === '.') return {label:'本地上游', hint:'上游是本地分支'};
      const check = state.pushCheck;
      if (check?.key === pushContext(repo)) {
        if (check.pending) return {label:'核对中', hint:'正在核对实际推送目标'};
        if (check.error) return {label:'核对失败', hint:check.error + '，点击重新核对'};
        return pushCount(check.total, check.timestamp);
      }
      const urls = repo.upstream_urls;
      const unknown = {label:'待核对', hint:'点击核对实际推送目标'};
      if (!urls?.push_id || urls.push_id !== urls.fetch_id) return unknown;
      const remote = state.remotes[branch.remote];
      if (remote?.pending) return {label:'核对中', hint:'正在读取远端分支与历史'};
      if (remote?.error) return {label:'核对失败', hint:remote.error + '，点击重新核对'};
      if (!remote?.timestamp) return unknown;
      if (branch.gone) return {label:'上游已删除', hint:'已核对远端，目标分支已不存在'};
      if (branch.counts) return pushCount(branch.counts[0], remote.timestamp);
      if (remote.history_error) return {label:'核对失败', hint:remote.history_error};
      return unknown;
    },
    get childrenWithSummary() {
      const rows = this.s.discovery?.result?.repositories || [];
      const score = row => {
        const summary = this.s.summaries[row.relativePath];
        return Number(!!(summary?.files || summary?.ahead));
      };
      return [...rows].sort((a, b) => score(b) - score(a) || a.relativePath.localeCompare(b.relativePath));
    },
    summaryText(summary) {
      if (!summary) return '读取状态中…';
      if (summary.error) return '无法读取状态';
      const sync = summary.ahead == null ? syncLabels[summary.source] || '待核对'
        : summary.source === 'verified'
          ? summary.ahead + ' 次待推送 · ' + this.shortDate(summary.timestamp)
          : summary.ahead + ' 次待推送 · 按本地记录';
      return [summary.branch || '分离 HEAD', summary.files + ' 个改动文件', sync].join(' · ');
    },
    shortDate(timestamp) {
      return timestamp == null ? '' : new Date(timestamp * 1000).toLocaleString('zh-CN', {hour12:false});
    },
    bytesLabel(bytes) {
      return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
    },
    async refreshSummaries(id) {
      const state = this.sessions[id];
      const scan=activeChildScan(state);
      if (!scan) return;
      const token = crypto.randomUUID();
      state.summaryToken = token;
      // Keep the last complete snapshot visible until this batch is ready.
      const next = {};
      state.summaryBusy = true;
      const current = () => this.sessions[id] === state && state.summaryToken === token;
      await limited(scan.repositories, async child => {
        if (!current()) return;
        try {
          const summary = await invoke('project_child_summary', { parentProjectId:id, scanId:scan.scanId, relativePath:child.relativePath });
          if (current()) next[child.relativePath] = summary;
        } catch (error) {
          if (current()) next[child.relativePath] = { error:String(error) };
        }
      });
      if(current())publishChildSummaries(state,token,next);
    },
    openChildChanges(path) {
      return this.openChild(this.projectId, path, () => this.openReview());
    },
    openChildSync(path) {
      return this.openChild(this.projectId, path, () => this.openSync(true));
    },
    async submitSelected() {
      const state = this.s;
      const id = this.projectId;
      if (state.commitBusy || state.commitUncertain || !state.selected.length || !state.commitDraft.trim()) return;
      const payload = {
        projectId:id, branch:state.repo?.branch, head:state.repo?.head,
        selected:state.selected.map(change => ({...change})), message:state.commitDraft.trim()
      };
      const signature = JSON.stringify(payload);
      if (state.commitRequest?.signature !== signature) {
        state.commitRequest = { signature, id:crypto.randomUUID() };
      }
      state.commitBusy = true;
      state.commitError = '';
      try {
        const oid = await invoke('repo_commit_selected', { ...payload, requestId:state.commitRequest.id });
        state.lastCommit = oid;
        state.commitDraft = '';
        state.commitRequest = null;
        const captured = new Set(payload.selected.map(file => file.group + '\0' + file.path));
        state.selected = state.selected.filter(file => !captured.has(file.group + '\0' + file.path));
        await this.refresh(id, false);
      } catch (error) {
        state.commitError = String(error);
        if (/待核查|已生成/.test(state.commitError)) state.commitUncertain = true;
      } finally { state.commitBusy = false; }
    },
    async recheckCommit() {
      const state = this.s;
      const id = this.projectId;
      const expected = state.commitRequest?.id;
      if (!expected || state.commitBusy) return;
      state.commitBusy = true;
      try {
        const oid = await invoke('repo_commit_outcome', {projectId:id, requestId:expected});
        await this.refresh(id, false);
        if (oid) {
          state.lastCommit = oid;
          state.commitDraft = '';
          state.selected = [];
          state.commitRequest = null;
          state.commitUncertain = false;
          state.commitError = '';
        }
      } catch (error) { state.commitError = String(error); }
      finally { state.commitBusy = false; }
    },
    async generateDraft(task) {
      const state = this.s;
      const id = this.projectId;
      if (!state.selected.length || state.running || state.commitBusy) return;
      const startingDraft = task.startingDraft;
      const startingSelection = JSON.stringify(state.selected);
      const requestId = crypto.randomUUID();
      const events = new Channel();
      let draft = '';
      events.onmessage = event => { if (event.kind === 'delta') draft += event.text; };
      state.running = requestId;
      state.commitError = '';
      try {
        await invoke('agent_send', {
          projectId:id, requestId, events, ...task.request
        });
        if (state.commitDraft === startingDraft && JSON.stringify(state.selected) === startingSelection) {
          const line = draft.trim().split('\n')[0]?.replace(/^[`「"“]+|[`」"”]+$/g, '');
          if (line && /[\u3400-\u9fff]/.test(line)) state.commitDraft = line;
          else state.commitError = '未收到可用的中文说明，可以直接输入。';
        }
      } catch (error) { state.commitError = String(error); }
      finally { state.running = null; }
    },
    currentPatchChange(detail) {
      return detail?.file && !detail.oid && this.s.repo?.head === detail.head
        ? this.s.repo?.files.find(file => file.path === detail.file.path && file.group === detail.file.group && file.stamp === detail.file.stamp)
        : null;
    },
    async loadDiff(detail) {
      try {
        detail.patch = await invoke('repo_patch', {
          projectId:this.projectId, oid:detail.oid, path:detail.file.path, group:detail.file.group || '',
          stamp:detail.file.stamp ?? null, structured:true
        });
      } catch (error) { detail.error = String(error); }
      finally { detail.pending = false; }
    },
    async lookupLine(detail, line, oldSide) {
      const number = oldSide ? line.old : line.new;
      detail.lookup = { pending:true, error:'', value:null, line, oldSide };
      const lookup = detail.lookup;
      try {
        lookup.value = await invoke('repo_line_origin', {
          projectId:this.projectId, selection:{
            oid:detail.oid, path:detail.file.path, group:detail.file.group || '', stamp:detail.file.stamp ?? null,
            head:detail.head, oldSide, number, text:line.text
          }
        });
      } catch (error) { lookup.error = String(error); }
      finally { lookup.pending = false; }
    },
    explainLine(detail) {
      const lookup = detail.lookup;
      if (!lookup || lookup.pending || lookup.error) return;
      const path = lookup.oldSide ? detail.patch.oldPath : detail.patch.newPath;
      const number = lookup.oldSide ? lookup.line.old : lookup.line.new;
      const commit=lookup.value?.commit;
      this.startAnalysis('explain_line','文件：'+path+'\n行号：'+number+'\n所选内容：'+lookup.line.text+
        (commit?'\n来源提交：'+commit.sha+' '+commit.subject:'\n该行尚未提交。'),'',false,
        [detail.file?.path,detail.file?.old,detail.patch.oldPath,detail.patch.newPath,lookup.value?.path].filter(Boolean));
    },
    async openSync(pushing) {
      const id = this.projectId;
      const state = this.s;
      this.openTool('sync');
      if (state.sync?.busy) return;
      state.sync = { pushing, pending:true, busy:false, error:'', result:null };
      const view = state.sync;
      const key = pushContext(state.repo);
      if (pushing) state.pushCheck = {key, pending:true};
      const check = state.pushCheck;
      this.$nextTick(() => { if (this.s === state) this.$refs.syncPanel?.scrollIntoView({block:'nearest'}); });
      try {
        view.result = await invoke('repo_sync_preview', { projectId:id, pushing });
        if (pushing && state.pushCheck === check) {
          const preview = view.result.preview;
          const branch = state.repo?.local.find(item => item.name === state.repo.branch);
          const matches = preview.targetId === state.repo?.upstream_urls?.push_id &&
            preview.localOid === state.repo?.head && preview.branch === branch?.name &&
            preview.remote === branch?.remote && preview.remoteRef === branch?.merge;
          state.pushCheck = matches ? {key, total:preview.total, timestamp:preview.timestamp} : null;
        }
      } catch (error) {
        view.error = String(error);
        if (pushing && state.pushCheck === check) state.pushCheck = {key, error:view.error};
      }
      finally { view.pending = false; }
    },
    async sendPush() {
      const id = this.projectId;
      const state = this.s;
      const view = state.sync;
      if (!view?.result?.preview.canPush || view.busy) return;
      view.busy = true;
      const key = pushContext(state.repo);
      state.pushCheck = {key, pending:true};
      try {
        const oid = await invoke('repo_push', { projectId:id, token:view.result.token });
        view.success = '已核对远端包含 ' + this.short(oid);
        await this.refresh(id, true);
        if (view.result.preview.targetId === state.repo?.upstream_urls?.push_id && oid === state.repo.head && key === pushContext(state.repo)) {
          state.pushCheck = {key, total:0, timestamp:Math.floor(Date.now() / 1000)};
        }
      } catch (error) {
        view.error = String(error);
        state.pushCheck = {key, error:view.error};
      }
      finally {
        view.result.preview.canPush = false;
        view.busy = false;
      }
    },
    changeSearchScope(scope) {
      this.searchScope = scope;
      this.selectedSearchKey = null;
      this.scheduleSearch();
      this.$refs.search.focus();
    },
    scheduleSearch() {
      clearTimeout(searchTimer);
      const version = ++searchVersion;
      this.crossHits = [];
      this.crossBusy = false;
      this.crossFailures = 0;
      this.crossErrors = [];
      this.searchLimit = 12;
      this.searchRepository = '';
      const query = this.query.trim();
      if (!this.palette || this.searchScope !== 'all' || !query) return;
      this.crossBusy = true;
      searchTimer = setTimeout(() => this.runCrossSearch(version, query), 180);
    },
    async runCrossSearch(version, query) {
      const matches = new Map();
      for (const project of this.projects) {
        const session = this.sessions[project.id];
        if ((session?.repo?.kind ?? this.cards[project.id]?.status?.kind) !== 'folder') matches.set(project.path, { projectId:project.id });
        const scan=activeChildScan(session);
        for (const child of scan?.repositories || []) {
          const path = project.path.replace(/\/$/, '') + '/' + child.relativePath;
          if (!matches.has(path)) matches.set(path, { parentProjectId:project.id, scanId:scan.scanId, relativePath:child.relativePath });
        }
      }
      const current = () => this.palette && this.searchScope === 'all' && searchVersion === version;
      const results = [];
      const failures = [];
      await limited([...matches], async ([path,repository]) => {
        if (!current()) return;
        try {
          const response = await invoke('workspace_search', { repository, query });
          for (const hit of response.hits) {
            const ref = hit.branch ? {...hit.branch, kind:hit.cloud ? 'remote' : 'local'} : null;
            const identity = hit.commit?.sha || ref?.kind + '/' + ref?.name;
            results.push({ key:repoKey(repository)+'/'+identity, repository, path:response.path,
              kind:response.label, location:this.searchLocation(response.path), label:hit.commit?.subject || ref?.name, commit:hit.commit, ref });
          }
        } catch { failures.push(this.searchLocation(path)); }
      });
      if (!current()) return;
      const queryLower = query.toLowerCase();
      const exact = hit => Number(!!hit.commit?.sha.startsWith(queryLower));
      results.sort((a,b) => exact(b)-exact(a) || a.path.localeCompare(b.path) || a.label.localeCompare(b.label));
      this.crossHits = results;
      this.crossErrors = failures.sort();
      this.crossFailures = failures.length;
      this.crossBusy = false;
    },
    get searchRepositories(){
      const counts=new Map();
      for(const hit of this.crossHits)counts.set(hit.path,(counts.get(hit.path)||0)+1);
      return [...counts].map(([path,count])=>({path,count,label:this.searchLocation(path)}));
    },
    searchLocation(path) {
      const parent = this.projects.filter(project => path.startsWith(project.path.replace(/\/$/, '')+'/'))
        .sort((a,b) => b.path.length-a.path.length)[0];
      return parent ? parent.name+'/'+path.slice(parent.path.replace(/\/$/, '').length+1) : path;
    },
    async openCrossHit(hit) {
      const show = () => {
        if (hit.commit) this.inspect(hit.commit);
        else if (hit.ref?.kind === 'remote' && !this.cloud.some(ref => ref.name === hit.ref.name)) this.openTimeline(hit.ref.oid);
        else if (hit.ref) this.branchView(hit.ref, hit.ref.kind === 'remote');
      };
      const source = hit.repository;
      if (source.projectId) {
        const version = this.selectionVersion + 1;
        await this.selectProject(source.projectId, false);
        if (this.selectionVersion === version && this.projectId === source.projectId && this.active) show();
      } else {
        await this.openChild(source.parentProjectId, source.relativePath, show,source.scanId);
      }
    },
    async showSnapshots() {
      const state = this.s;
      this.openTool('snapshots');
      if (state.snapshots?.busy) return;
      state.snapshots = { busy:false, error:'', items:null, target:null, file:null, selected:null };
      this.$nextTick(() => { if (this.s === state) this.$refs.snapshotPanel?.scrollIntoView({block:'nearest'}); });
      await this.reloadSnapshots(state, this.projectId);
    },
    async reloadSnapshots(state, id) {
      const view = state.snapshots;
      if (!view) return;
      try { view.items = await invoke('snapshot_list', { projectId:id }); }
      catch (error) { view.error = String(error); }
    },
    async snapshotAction(command, args, after) {
      const state = this.s;
      const id = this.projectId;
      const view = state.snapshots;
      if (!view || view.busy) return;
      view.busy = true;
      view.error = '';
      try { await after(await invoke(command, {projectId:id, ...args}), view, state, id); }
      catch (error) { view.error = String(error); }
      finally { view.busy = false; }
    },
    createSnapshot() {
      return this.snapshotAction('snapshot_create', {name:this.s.snapshotName}, async (_, view, state, id) => {
        state.snapshotName = '';
        await this.reloadSnapshots(state, id);
      });
    },
    chooseSnapshot(item) {
      return this.snapshotAction('snapshot_preview', {snapshotId:item.id, path:null}, async (rows, view) => {
        view.target = item;
        view.rows = rows;
        view.selected = null;
        view.file = null;
        view.confirmDelete = false;
      });
    },
    previewSnapshotFile(row) {
      const view = this.s.snapshots;
      if (view.busy) return;
      const target = view.target;
      view.file = null;
      return this.snapshotAction('snapshot_preview', {snapshotId:target.id, path:row.path}, async (file, view) => {
        view.selected = row;
        view.file = file;
      });
    },
    restoreSnapshotFile() {
      const view = this.s.snapshots;
      return this.snapshotAction('snapshot_restore_file', {
        snapshotId:view.target.id, path:view.selected.path, version:view.file.version
      }, async (undo, view, state, id) => {
        view.undo = undo;
        view.selected = null;
        view.file = null;
        await this.reloadSnapshots(state, id);
        view.rows = await invoke('snapshot_preview', {projectId:id, snapshotId:view.target.id, path:null});
        await this.refresh(id, false);
      });
    },
    deleteSnapshot() {
      const target = this.s.snapshots.target;
      return this.snapshotAction('snapshot_delete', {snapshotId:target.id}, async (_, view, state, id) => {
        view.target = null;
        view.rows = [];
        view.file = null;
        view.selected = null;
        view.confirmDelete = false;
        await this.reloadSnapshots(state, id);
      });
    }
  };
}
