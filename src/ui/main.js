import Alpine from 'alpinejs';
import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Star, Pin, Ellipsis, Wrench, BookOpen, Check, Copy, LayoutGrid, Moon, Sun, ArrowRight, createIcons, ArrowDownToLine, ArrowLeft, ArrowUp, ArrowUpFromLine, ArrowUpRight,
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, Cloud, CornerDownLeft, FileDiff,
  FileText, FolderGit2, FolderOpen, GitBranch, GitCommitHorizontal, GitCompareArrows,
  GitGraph, History, Layers, ListFilter, MessageSquare, PanelLeft, PanelRight,
  Plus, RefreshCw, Search, Settings2, Square, SquareTerminal, Tag, X
} from 'lucide';
import template from './workspace.html?raw';
import libraryTemplate from './library.html?raw';
import { dashboard } from './dashboard.js';
import { operations, operationsSession } from './operations.js';
import { revisions, revisionSession } from './revisions.js';
import { analysis } from './analysis.js';
import dashboardTemplate from './dashboard.html?raw';
import operationsTemplate from './operations.html?raw';
import revisionsTemplate from './revisions.html?raw';
import revisionPatch from './revision-patch.html?raw';
import analysisTemplate from './analysis.html?raw';
import { library } from './library.js';
import { projectLocations, workspaceSearchHits } from './project-locations.js';
import { beginComparison, unchangedSelection, isChangeSelected } from './repository-state.js';
import { registerRollingNumbers, registerSelectionSlide } from './workspace-transitions.js';
import timelineTemplate from './timeline.html?raw';
import reviewTemplate from './review.html?raw';
import portfolioTemplate from './portfolio.html?raw';
import { timeline, timelineSession } from './timeline.js';
import { review, reviewSession } from './review.js';
import { portfolio, portfolioSession } from './portfolio.js';
import diffTemplate from './diff-panel.html?raw';
import { activeChildScan, beginChildScan, failChildScan, workbench, workbenchSession } from './workbench.js';
import { mountGraph } from './graph.js';
import { renderAgentMarkdown } from './markdown.js';
import { showTerminal, closeTerminal, hasRunningTerminal, updateTerminalAppearance } from './terminal.js';

const agentLoginTerminal = 'antigravity-login';
import './style.css';
import './workstation.css';
import './library.css';
import './timeline.css';
import './review.css';
import './operations.css';
import './workspace-v1.css';

const PAGE_SIZE = 60;
let selectionQueue = Promise.resolve();
let searchTrigger = null;
let searchExit = null;
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const compactLayout = matchMedia('(max-width: 960px)');
const appearanceKey = 'gitcontrol.appearance';
const groups = [
  {id:'staged', label:'已暂存'}, {id:'unstaged', label:'未暂存'},
  {id:'untracked', label:'未跟踪'}, {id:'conflict', label:'冲突'}
];

function session() {
  return {
    mode:'history', tool:null, toolOrigin:'history', chatCommit:null, term:false, messages:[], draft:'', running:null, selected:[],
    watchDegraded:false, watchRetry:false, lastRead:'', repo:null, discovery:null, remotes:{}, counts:{}, comparisonKey:null, comparisonError:'', error:'', refreshing:false, refreshTask:null, wantNetwork:false, refreshingRemote:false, remoteGeneration:0, dirty:false, remoteDirty:false,
    all:[], revision:0, graphBusy:false, historyKey:null,
    scope:'all', page:0, focusSha:null, focusSerial:0,
    ...workbenchSession(), ...timelineSession(), ...reviewSession(), ...portfolioSession(), ...operationsSession(), ...revisionSession()
  };
}

// A successful terminal push normally moves a local remote-tracking ref.
// Use that change to request fresh server data for the cloud labels.
function remoteStateChanged(previous, current) {
  if (previous?.kind!=='git') return true;
  return current.upstream_urls?.push_id!==previous.upstream_urls?.push_id ||
    current.remotes.length!==previous.remotes.length ||
    current.remotes.some((name,i)=>name!==previous.remotes[i]) ||
    current.tracking.length!==previous.tracking.length ||
    current.tracking.some(({name,oid},i)=>name!==previous.tracking[i].name || oid!==previous.tracking[i].oid);
}

function branchPairs(s) {
  const cloud = Object.values(s.remotes).flatMap(r=>r.refs);
  const used = new Set();
  const rows = (s.repo?.local||[]).map(local => {
    const state = s.remotes[local.remote];
    const name = local.remote+'/'+local.merge.replace(/^refs\/heads\//,'');
    const remote = state?.refs.find(r=>r.name===name);
    if (remote) used.add(remote.name);
    return { key:'local/'+local.name, name:local.name, local:{...local,
      gone:!!local.merge&&!!state?.timestamp&&!state.error&&!remote,
      counts:s.counts[local.name]}, remote };
  });
  for (const remote of cloud) {
    if (!used.has(remote.name)) rows.push({key:'remote/'+remote.name,name:remote.name,local:null,remote});
  }
  return rows;
}

Alpine.data('workspace',()=>Object.defineProperties({
  desktopApp:isTauri(), darkAppearance:false, projects:[], sessions:{}, projectId:null, empty:session(), menu:false,
  palette:false, query:'', notice:'', appearance:'system', selectedSearchKey:null, loadingProjects:isTauri(),
  removalTarget:null, removalHistory:[], removalBusy:false, removalError:'',
  agentOptions:[], selectedAgent:'', scanningAgents:false, switchingAgent:false, lastAgentScan:0,
  agentLoginError:'', agentTerminalMode:false,
  renderAgentMarkdown,
  selectionVersion:0, openingChild:false,
  get project(){return this.projects.find(p=>p.id===this.projectId)},
  get listedProjects(){return projectLocations(this.projects);},
  get selectedProjectLabel(){return this.listedProjects.find(p=>p.id===this.projectId)?.displayName || '选择仓库';},
  get selectedAgentOption(){return this.agentOptions.find(option=>option.kind===this.selectedAgent);},
  get s(){return this.sessions[this.projectId]||this.empty},
  get scopeLabel(){
    const scope=this.s.scope;
    let label=scope.slice(scope.indexOf('/')+1);
    if (scope==='head') label=this.s.repo?.head ? 'HEAD · '+this.short(this.s.repo.head) : 'HEAD';
    if (scope==='all') label='所有分支';
    return this.browsingOtherScope ? '浏览 '+label : label;
  },
  get toolTitle(){return {operations:'Git 操作',fileHistory:'文件历史',compare:'版本对比',github:'GitHub',branches:'分支与远端位置',snapshots:'工作树快照',chat:'Agent 问答',sync:'同步预览'}[this.s.tool]||'';},
  get cloudStatus(){
    if (!this.s.repo?.remotes.length) return '仅本地';
    if (this.remoteChecks.some(r=>r.error || r.history_error)) return '远端核对异常';
    if (this.remoteChecks.some(r=>r.pending || !r.timestamp)) return '正在核对远端';
    return '已核对远端';
  },
  get active(){return this.s.repo?.kind==='git'&&!this.s.error},
  get projectGroups(){
    const projects=this.listedProjects;
    const projectsByPath=new Map(projects.map(project=>[project.path,project]));
    const owners=new Map();
    for (const parent of projects) {
      const scan=activeChildScan(this.sessions[parent.id]);
      for (const candidate of scan?.repositories||[]) {
        const path=parent.path.replace(/\/$/,'')+'/'+candidate.relativePath;
        const currentOwner=owners.get(path);
        if (!currentOwner||parent.path.length>currentOwner.parent.path.length) {
          const project=projectsByPath.get(path);
          const label=project && project.displayName!==project.name ? project.displayName : candidate.relativePath;
          owners.set(path,{parent,candidate,project,path,label,scanId:scan.scanId});
        }
      }
    }
    const childrenByParent=new Map();
    for (const child of owners.values()) {
      const {id}=child.parent;
      if (!childrenByParent.has(id)) childrenByParent.set(id,[]);
      childrenByParent.get(id).push(child);
    }
    return projects.filter(project=>!owners.has(project.path)).map(project=>({
      project,
      children:(childrenByParent.get(project.id)||[]).sort((a,b)=>a.candidate.relativePath.localeCompare(b.candidate.relativePath)),
      discovered:activeChildScan(this.sessions[project.id])?.repositories.length
    }));
  },
  get cloud(){return Object.values(this.s.remotes).flatMap(r=>r.refs)},
  get remoteChecks(){return (this.s.repo?.remotes||[]).map(name=>this.s.remotes[name]||{name,refs:[],pending:true});},
  get refs(){return [
    ...(this.s.repo?.local||[]).map(r=>({...r,kind:'local'})),
    ...this.cloud.map(r=>({...r,kind:'remote'}))
  ]},
  get pairs(){return branchPairs(this.s)},
  get current(){return this.pairs.find(p=>p.local?.name===this.s.repo?.branch)?.local},
  get stale(){return (this.s.repo?.tracking||[]).filter(ref=>
    Object.values(this.s.remotes).some(r=>r.timestamp&&!r.error&&ref.name.startsWith(r.name+'/')&&!r.refs.some(x=>x.name===ref.name)))},
  get changeGroups(){return groups.map(group=>({...group,files:(this.s.repo?.files||[]).filter(f=>f.group===group.id)}))},
  get fileCount(){return new Set((this.s.repo?.files||[]).map(f=>f.path)).size},
  get searchResults(){return this.palette ? workspaceSearchHits(this,Infinity) : [];},
  get matches(){return this.searchResults.slice(0,this.searchLimit);},
  expandResults(){
    const first=this.searchResults[this.searchLimit];
    this.searchLimit+=24;
    if(!first)return;
    this.selectedSearchKey=first.key;
    this.$nextTick(()=>{
      this.$refs.search.focus({preventScroll:true});
      document.getElementById(this.searchOptionId(first.key))?.scrollIntoView({block:'nearest'});
    });
  },
  get selectedSearchHit(){
    const hits=this.matches;
    return hits.find(hit=>hit.key===this.selectedSearchKey)??hits[0];
  },
  async init(){
    this.$watch(()=>({query:this.query,keys:this.matches.map(hit=>hit.key)}),({query,keys},previous)=>{
      const selected=this.selectedSearchKey;
      if (query===previous.query && keys.includes(selected)) return;
      const index=query===previous.query
        ? Math.min(Math.max(previous.keys.indexOf(selected),0),keys.length-1)
        : 0;
      this.selectedSearchKey=keys[index]??null;
    });
    try {
      const saved=localStorage.getItem(appearanceKey);
      if (['system','light','dark'].includes(saved)) this.appearance=saved;
    } catch { /* The system appearance also works without local storage. */ }
    this.applyAppearance();
    systemDark.addEventListener('change',()=>this.applyAppearance());
    reducedMotion.addEventListener('change',()=>updateTerminalAppearance());
    if (isTauri() && /Mac/.test(navigator.platform)) {
      const root=document.documentElement;
      root.classList.add('native-mac');
      if (!matchMedia('(prefers-reduced-transparency: reduce), (prefers-reduced-transparency: no-preference)').matches) {
        const syncMaterial=async()=>{
          try { root.toggleAttribute('data-solid-material',await invoke('prefers_solid_surfaces')); }
          catch { root.setAttribute('data-solid-material',''); }
        };
        root.setAttribute('data-solid-material','');
        void syncMaterial();
        window.addEventListener('focus',syncMaterial);
      }
    }
    mountGraph(this,Alpine,PAGE_SIZE);
    compactLayout.addEventListener('change', event => { this.compactWorkbench=event.matches; });
    if (!isTauri()) return;
    try {
      await listen('watch-degraded',({payload})=>{
        if(payload===this.projectId)this.s.watchDegraded=true;
      });
      setInterval(()=>{if(this.projectId && this.s.watchDegraded)void this.retryWatcher();},15000);
      await listen('workspace-changed',({payload})=>{if(payload===this.projectId)this.refresh(payload,false)});
      window.addEventListener('focus',()=>{
        if (!this.projectId) return;
        this.refresh(this.projectId,false);
        this.refreshSummaries(this.projectId);
      });
      const config=await invoke('project_list');
      this.projects=config.projects;
      void this.initDashboard().catch(error=>this.report(error));
      void this.discoverAgents();
      const id=config.selected||this.projects[0]?.id;
      if(id)await this.selectProject(id,true,this.projects.length>1);
    } catch(error){this.report(error);}
    finally {this.loadingProjects=false;}
  },
  setAppearance(mode){
    this.appearance=mode;
    this.applyAppearance();
    try { localStorage.setItem(appearanceKey,mode); } catch { /* Keep the choice for this window. */ }
  },
  applyAppearance(){
    document.documentElement.dataset.theme=this.appearance==='system' ? (systemDark.matches?'dark':'light') : this.appearance;
    this.darkAppearance=document.documentElement.dataset.theme==='dark';
    updateTerminalAppearance();
  },
  report(error){this.notice=String(error);},
  openTool(name){
    const s=this.s;
    this.menu=false;
    if (s.mode!=='tools') {
      s.toolOrigin=s.mode;
      if (s.mode==='history' && this.active) this.saveTimelinePosition();
      if (s.mode==='review') this.saveReviewPosition();
    }
    s.mode='tools';
    s.tool=name;
    return this.$nextTick(()=>{
      if (this.s!==s || s.mode!=='tools' || s.tool!==name) return;
      document.getElementById('gc-tool-heading')?.focus({preventScroll:true});
    });
  },
  leaveTool(){
    const s=this.s;
    s.mode=['library','review'].includes(s.toolOrigin)?s.toolOrigin:'history';
    if (s.mode==='history' && this.active) this.restoreTimelinePosition();
    if (s.mode==='review') this.refreshReview(this.projectId);
    this.$nextTick(()=>{if(this.s===s && s.mode==='review') document.getElementById('gc-workspace')?.focus({preventScroll:true});});
  },
  short(oid){return oid?.slice(0,7)||'';},
  remoteText(r){
    const last=r.timestamp?' · '+new Date(r.timestamp*1000).toLocaleString('zh-CN'):'';
    if (r.pending) return r.name+' · 正在核对云端…'+(last?' · 上次成功'+last:'');
    if (r.error) return r.name+' · '+r.error+(last?' · 上次成功'+last:'');
    return r.name+(r.history_error?' · '+r.history_error:' · 已核对')+last;
  },
  async addProject(workflow=null){
    if (!isTauri()) {this.openGuide(workflow||'open');return;}
    if (this.choosingFolder) return;
    this.choosingFolder=true;
    try {
      const kind=workflow ? (workflow==='portfolio'?'folder':'git') : null;
      const p=await invoke('project_open',{kind});
      if(!p)return;
      this.rememberProject(p);
      await this.selectProject(p.id);
      if (workflow && this.projectId===p.id && this.s.repo?.kind===kind && !this.s.error) {
        await this.navigateTo(workflow);
      }
    }catch(error){this.report(error);}
    finally{this.choosingFolder=false;}
  },
  rememberProject(project){
    this.removalHistory=this.removalHistory.filter(item=>item.id!==project.id);
    if (!this.projects.some(item=>item.id===project.id)) this.projects.push(project);
  },
  async selectProject(id,focusTerminal=true,startAtLibrary=false){
    if (this.projectId && this.s.mode==='history' && this.active) this.saveTimelinePosition();
    if (this.projectId && this.s.mode==='review') this.saveReviewPosition();
    this.menu=false;
    this.notice='';
    if(!this.sessions[id])this.sessions[id]=session();
    this.selectionVersion++;
    // Switch off the previous input surface before Alpine exposes the next repo.
    // The new shell is fitted after its dock has taken its final dimensions.
    if (this.projectId!==id) showTerminal(null,false,document.getElementById('gc-project-terminals'));
    this.projectId=id;
    if(startAtLibrary)this.s.mode='library';
    else if (this.s.mode==='library') this.s.mode='history';
    if(this.active && this.s.mode==='history')this.restoreTimelinePosition();
    if(this.active && this.s.mode==='review')this.restoreReviewScroll();
    this.$nextTick(()=>this.syncTerminal(focusTerminal));
    const selected=this.sessions[id];
    selectionQueue=selectionQueue.then(async()=>{
      selected.watchDegraded=!(await invoke('project_select',{projectId:id}));
    }).catch(error=>{selected.watchDegraded=true;this.report(error);});
    await selectionQueue;
    if (this.projectId===id) await this.refresh(id,true);
  },
  async retryWatcher(){
    const id=this.projectId, state=this.s, version=this.selectionVersion;
    if(!id||state.watchRetry)return;
    state.watchRetry=true;
    try{
      const ready=await invoke('project_watch',{projectId:id});
      if(this.selectionVersion!==version||this.s!==state)return;
      state.watchDegraded=!ready;
    }catch{state.watchDegraded=true;}
    finally{state.watchRetry=false;}
    if(this.s!==state||this.selectionVersion!==version)return;
    await this.refresh(id,false);
    if(state.repo?.kind==='folder')await this.scanChildren(id);
  },
  async scanChildren(id){
    const s=this.sessions[id];
    if (s?.repo?.kind!=='folder'||s.discovery?.busy) return;
    s.childOpenError='';
    const request=beginChildScan(s);
    try {
      const result=await invoke('project_scan_children',{parentProjectId:id});
      if (this.sessions[id]===s&&s.discovery===request) {
        s.discovery={busy:false,result,error:''};
        s.error='';
        this.refreshSummaries(id);
      }
    } catch(error) {
      if (this.sessions[id]===s) failChildScan(s,request,error);
    }
  },
  async openChild(parentId,relativePath,after,expectedScan){
    if (this.openingChild) return;
    const scan=activeChildScan(this.sessions[parentId]);
    if(!scan||(expectedScan&&expectedScan!==scan.scanId)||!scan.repositories.some(row=>row.relativePath===relativePath)){
      this.report('子仓库清单已失效，请重新扫描。');
      return;
    }
    this.openingChild=true;
    this.notice='';
    const parent=this.sessions[parentId];
    if (parent) parent.childOpenError='';
    const version=this.selectionVersion;
    try {
      const project=await invoke('project_open_child',{parentProjectId:parentId,relativePath,scanId:scan.scanId});
      this.rememberProject(project);
      if (this.selectionVersion===version) {
        await this.selectProject(project.id);
        if (this.selectionVersion===version+1 && this.projectId===project.id && this.active) after?.();
      }
    } catch(error) {
      if (this.selectionVersion===version) {
        if (this.projectId===parentId&&parent) parent.childOpenError=String(error);
        else this.report(error);
      }
    } finally {
      this.openingChild=false;
    }
  },
  removalBlocker(id){
    const state=this.sessions[id];
    if (state?.ops?.busy==='apply'||state?.fileLog?.saving) return '正在更新仓库，请稍后移除。';
    if (state?.commitBusy) return '正在处理提交，请等待操作完成。';
    if (state?.running) return 'Agent 任务正在运行，请等待完成或先停止任务。';
    if (state?.sync?.busy) return '正在推送，请等待推送与核对完成。';
    if (state?.sync?.pending) return '正在核对远端，请等待核对完成。';
    if (state?.snapshots?.busy) return '正在处理工作树快照，请等待操作完成。';
    return '';
  },
  removalEffects(id){
    const state=this.sessions[id];
    const effects=[];
    if (state?.commitDraft) effects.push('丢弃未提交的说明');
    if (state?.selected.length) effects.push('清除已勾选的 '+state.selected.length+' 组改动');
    if (state?.commitUncertain) effects.push('关闭当前提交结果的核对界面');
    if (state?.messages.length || state?.draft) effects.push('清除本项目的 Agent 对话和输入草稿');
    if (state?.snapshotName) effects.push('清除未保存的快照名称');
    if (hasRunningTerminal(id)) effects.push('结束项目终端及其中运行的命令');
    return effects;
  },
  get lastRemoval(){return this.removalHistory.at(-1);},
  async removeProject(id,confirmed=false){
    const project=this.listedProjects.find(item=>item.id===id);
    if (!project || this.removalBusy) return;
    this.removalError='';
    const effects=this.removalEffects(id);
    if (this.removalBlocker(id) || (effects.length && !confirmed)) {
      this.removalTarget=project;
      if (!this.$refs.removeDialog.open) this.$refs.removeDialog.showModal();
      return;
    }
    this.removalBusy=true;
    try{
      await selectionQueue;
      const settings=await invoke('project_remove',{projectId:id});
      await closeTerminal(id).catch(()=>{});
      delete this.sessions[id];
      this.projects=settings.projects;
      const wasCurrent=this.projectId===id;
      this.removalHistory.push({id,name:project.displayName,wasCurrent,fallback:settings.selected,discarded:effects.length>0});
      if (this.$refs.removeDialog.open) this.$refs.removeDialog.close();
      if(this.projectId===id){
        this.selectionVersion++;
        this.projectId=null;
        if(settings.selected)await this.selectProject(settings.selected,false);
      }
      this.$nextTick(()=>{if(this.$refs.repoPicker.open)this.$refs.undoRemoval?.focus();});
    }catch(error){this.removalError=String(error);}
    finally{this.removalBusy=false;}
  },
  async undoProjectRemoval(){
    const item=this.lastRemoval;
    if (!item || this.removalBusy) return;
    this.removalBusy=true;
    this.removalError='';
    try {
      const settings=await invoke('project_restore',{projectId:item.id});
      this.projects=settings.projects;
      this.removalHistory.pop();
      if (!this.projectId || (item.wasCurrent && this.projectId===item.fallback)) {
        await this.selectProject(item.id,false);
      }
      this.$nextTick(()=>this.$refs.repoPicker.querySelector('[data-project-id="'+CSS.escape(item.id)+'"]')?.focus());
    } catch(error){this.removalError=String(error);}
    finally{this.removalBusy=false;}
  },
  refresh(id, network=false){
    const s=this.sessions[id];
    if (!s) return;
    s.wantNetwork ||= network;
    if (s.refreshTask) {
      s.dirty=true;
      return s.refreshTask;
    }
    // A submit or project switch can overlap a filesystem notification. Its
    // caller must await the final read, including changes made during the first.
    s.refreshTask=this.drainStatusReads(id,s);
    return s.refreshTask;
  },
  async drainStatusReads(id,s){
    s.refreshing=true;
    try {
      do {
        s.dirty=false;
        const network=s.wantNetwork;
        s.wantNetwork=false;
        await this.readProjectStatus(id,s,network);
      } while (s.dirty && this.sessions[id]===s);
    } finally {
      s.refreshTask=null;
      s.refreshing=false;
    }
  },
  async readProjectStatus(id,s,network){
    let repository;
    try{
      repository=await invoke('repo_status',{projectId:id});
      if (this.sessions[id]!==s) return;
      const upstream=repository.local.find(item=>item.name===repository.branch)?.remote;
      const previousUpstream=s.repo?.local.find(item=>item.name===s.repo.branch)?.remote;
      const upstreamChanged=upstream!==previousUpstream || s.repo?.upstream_urls?.fetch_id!==repository.upstream_urls?.fetch_id;
      if (repository.kind==='git' && (upstreamChanged || remoteStateChanged(s.repo,repository))) network=true;
      if (network || s.repo?.branch!==repository.branch || s.repo?.head!==repository.head) s.pushCheck=null;
      if (upstreamChanged) {
        // Two remote names can point to the same URL after a configuration change.
        // Cached results and in-flight reads belong to the previous upstream context.
        s.remoteGeneration++;
        if (upstream) delete s.remotes[upstream];
      }
      const sameVersion=!s.repo || (s.repo.branch===repository.branch && s.repo.head===repository.head);
      s.repo=repository;
      s.lastRead=new Date().toLocaleTimeString('zh-CN',{hour12:false});
      if (!sameVersion || this.cards[id]?.status?.files!==new Set(repository.files.map(file=>file.path)).size) this.scheduleCards();
      const selected=sameVersion ? unchangedSelection(s.selected,repository.files) : [];
      if (!s.commitBusy && selected.length!==s.selected.length) s.commitError='部分已选改动发生变化，请查看差异后重新选择。';
      s.selected=selected;
      s.error='';
      for (const name of Object.keys(s.remotes)) if (!repository.remotes.includes(name)) delete s.remotes[name];
      if (repository.kind==='folder') {
        if (!s.discovery||s.discovery.error) this.scanChildren(id);
        else if (network && s.discovery.result) this.refreshSummaries(id);
      } else {
        s.discovery=null;
      }
      this.refreshReview(id);
      this.updateGraph(id);
    } catch(error){
      if(this.sessions[id]!==s)return;
      s.error=String(error);
      if(s.repo?.kind==='folder' && s.discovery?.result)failChildScan(s,s.discovery,error);
      else {s.repo=null;s.discovery=null;}
    }
    if (repository?.kind==='git'&&network) this.refreshRemotes(id);
  },
  async refreshRemotes(id){
    const s=this.sessions[id];
    if (s.refreshingRemote) {s.remoteDirty=true;return;}
    s.refreshingRemote=true;
    try {
      do {
        s.remoteDirty=false;
        const names=s.repo.remotes;
        const generation=s.remoteGeneration;
        await Promise.allSettled(names.map(async name=>{
          s.remotes[name]={name,refs:[],...s.remotes[name],pending:true};
          const stillConfigured=()=>this.sessions[id]===s&&s.repo?.remotes.includes(name)&&s.remoteGeneration===generation;
          const events=new Channel();
          let finished=false;
          events.onmessage=remote=>{
            if (!finished&&stillConfigured()) {
              s.remotes[name]={...remote,pending:true};
              this.updateGraph(id);
            }
          };
          try {
            const remote=await invoke('remote_refresh',{projectId:id,name,events});
            if (stillConfigured()) s.remotes[name]=remote;
          } catch(error){
            if (stillConfigured()) s.remotes[name]={...s.remotes[name],pending:false,error:String(error)};
          } finally {finished=true;}
        }));
        if (this.sessions[id]!==s) return;
        this.updateGraph(id);
      } while (s.remoteDirty && s.repo?.kind==='git');
    } finally {s.refreshingRemote=false; if(this.atLibrary)this.scheduleCards();}
  },
  async updateGraph(id){
    const s=this.sessions[id], repo=s?.repo;
    if(repo?.kind!=='git')return;
    const pairs=branchPairs(s).filter(p=>p.local);
    const targets=pairs.map(({local,remote})=>{
      const upstream=local.remote==='.'?repo.local.find(b=>'refs/heads/'+b.name===local.merge)?.oid:remote?.available?remote.oid:null;
      return [local.name,local.oid,upstream];
    }).filter(row=>row[2]);
    const comparison=beginComparison(s,targets);
    if (comparison) {
      invoke('repo_compare',{projectId:id,pairs:comparison.pairs})
        .then(comparison.succeed).catch(comparison.fail);
    }
    const tips=Array.from(new Set([
      repo.head, ...repo.local.map(ref=>ref.oid), ...repo.tags.map(tag=>tag.oid),
      ...Object.values(s.remotes).flatMap(remote=>remote.refs.filter(ref=>ref.available).map(ref=>ref.oid))
    ].filter(Boolean))).sort();
    const key=tips.join('|');
    if(s.historyKey===key){if(!s.graphBusy)this.refreshTimeline(id);return;}
    s.historyKey=key;
    s.graphBusy=true;
    s.timeline.historyError='';
    try {
      const history=await invoke('repo_history',{projectId:id,tips});
      if(s.historyKey!==key)return;
      s.all=history;
      s.revision++;
      this.refreshTimeline(id);
    } catch(error){
      if(s.historyKey===key){s.historyKey=null;s.timeline.historyError=String(error);}
    } finally{if(s.historyKey===key||s.historyKey===null)s.graphBusy=false;}
  },
  isSelected(file){return isChangeSelected(this.s.selected,file);},
  toggleFile(file){if(this.s.commitBusy||file.group==='conflict')return;this.s.selected=this.isSelected(file)?this.s.selected.filter(f=>f.path!==file.path||f.group!==file.group):this.s.selected.concat(file);},
  inspect(commit){if(commit?.sha)return this.openTimeline(commit.sha);},
  branchView(branch,cloud){
    if (branch?.available===false){this.report('此分支的提交尚未下载。');return;}
    if (branch) this.timelineBranch((cloud?'remote/':'local/')+branch.name);
  },
  openSearch(trigger){
    if (document.querySelector('dialog[open]') && !this.palette) return;
    this.menu=false;
    searchExit?.cancel();
    searchExit=null;
    if (!this.palette) {
      searchTrigger=trigger||document.activeElement;
      this.query='';
      this.searchScope='project';
      this.crossHits=[];
      this.crossBusy=false;
      this.crossFailures=0;
      this.crossErrors=[];
      this.searchLimit=12;
      this.searchRepository='';
      this.selectedSearchKey=null;
      this.palette=true;
      const dialog=this.$refs.searchDialog;
      dialog.showModal();
      const sheet=dialog.firstElementChild;
      const anchor=searchTrigger?.getBoundingClientRect();
      if (anchor?.width && searchTrigger!==document.body) {
        const bounds=sheet.getBoundingClientRect();
        sheet.style.transformOrigin=(anchor.left+anchor.width/2-bounds.left)+'px '+(anchor.top+anchor.height/2-bounds.top)+'px';
      } else sheet.style.removeProperty('transform-origin');
    }
    this.$refs.search.focus();
  },
  moveSearch(amount){
    const hits=this.matches;
    if (!hits.length) return;
    const current=Math.max(0,hits.findIndex(hit=>hit.key===this.selectedSearchKey));
    const next=hits[(current+amount+hits.length)%hits.length];
    this.selectedSearchKey=next.key;
    document.getElementById(this.searchOptionId(next.key))?.scrollIntoView({block:'nearest'});
  },
  searchOptionId(key){return 'search-hit-'+encodeURIComponent(key);},
  searchKey(event){
    if (event.isComposing || event.keyCode===229) return;
    if (!['ArrowDown','ArrowUp','Enter'].includes(event.key)) return;
    event.preventDefault();
    if (searchExit) return;
    if (event.key==='Enter') this.choose(this.selectedSearchHit?.key);
    else this.moveSearch(event.key==='ArrowDown'?1:-1);
  },
  closeSearch(restore=true){
    if (!this.palette) return;
    const dialog=this.$refs.searchDialog;
    const finish=()=>{
      const trigger=searchTrigger;
      searchTrigger=null;
      this.palette=false;
      dialog.close();
      if (restore) {
        const target=trigger?.getClientRects().length&&trigger!==document.body&&!trigger.disabled ? trigger : this.$refs.launch;
        target.focus({preventScroll:true});
      }
    };
    // A chosen result must navigate immediately. Esc keeps the actual sheet
    // in the top layer until it fades, including on older macOS WebViews.
    if (!restore) {
      searchExit?.cancel();
      searchExit=null;
      finish();
      return;
    }
    if (searchExit) return;
    const sheet=dialog.firstElementChild;
    const style=getComputedStyle(sheet);
    const reduced=reducedMotion.matches;
    const exit=sheet.animate([
      {opacity:style.opacity,transform:reduced?'none':style.transform},
      {opacity:0,transform:reduced?'none':'scale(.94)'}
    ],{duration:reduced?150:200,easing:'cubic-bezier(.22,1,.36,1)',fill:'forwards'});
    searchExit=exit;
    exit.finished.then(()=>{
      if (searchExit!==exit) return;
      searchExit=null;
      finish();
      exit.cancel();
    },()=>{});
  },
  choose(key){
    if (searchExit) return;
    const hit=key&&this.matches.find(item=>item.key===key);
    if (!hit) return;
    this.closeSearch(false);
    if(hit.repository){this.openCrossHit(hit);return;}
    if(hit.project)this.selectProject(hit.project,false);
    if(hit.commit)this.inspect(hit.commit);
    if(hit.ref)this.branchView(hit.ref,hit.ref.kind==='remote');
  },
  shortcut(event){
    if(event.isComposing||event.keyCode===229)return;
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='p'){
      event.preventDefault();
      event.stopPropagation();
      this.openSearch();
    }
    if(event.key==='Escape'&&this.palette){
      event.preventDefault();
      event.stopPropagation();
      this.closeSearch();
    }
  },
  openChat(){
    if (!this.project) return;
    const s=this.s;
    if(!s.chatOpen)s.chatCommit=s.mode==='history'&&this.active?s.timeline.detail?.commit?.sha??null:null;
    s.chatOpen=true;
    void this.discoverAgents();
    return this.$nextTick(()=>{if(this.s===s)this.$refs.agentInput.focus({preventScroll:true});});
  },
  toggleChat(){
    if(this.s.chatOpen){this.s.chatOpen=false;this.$refs.editor.focus({preventScroll:true});}
    else this.openChat();
  },
  toggleTerminal(){
    if(!this.project)return;
    this.s.term=!this.s.term;
    this.$nextTick(()=>this.syncTerminal());
  },
  openProjectTerminal(){this.s.term=true;this.$nextTick(()=>this.syncTerminal());},
  syncTerminal(stealFocus=true){
    const id=this.projectId;
    showTerminal(id,this.s.term,document.getElementById('gc-project-terminals'),error=>this.report(error),
      ()=>stealFocus&&this.projectId===id&&this.s.term&&!this.palette);
  },
  async closeTerminal(){this.s.term=false;try{await closeTerminal(this.projectId);}catch(error){this.report(error);}},
  async discoverAgents(){
    if (!isTauri() || this.scanningAgents || this.switchingAgent || Date.now()-this.lastAgentScan<10000) return;
    this.scanningAgents=true;
    try {
      const {options, selected}=await invoke('agent_list');
      this.agentOptions=options;
      this.selectedAgent=selected||'';
      this.lastAgentScan=Date.now();
      this.$nextTick(()=>{this.$refs.agentChoice.value=this.selectedAgent;});
    } catch(error){this.report(error);}
    finally {this.scanningAgents=false;}
  },
  async chooseAgent(event){
    const choice=event.target;
    const kind=choice.value;
    if (!kind || kind===this.selectedAgent) return;
    this.switchingAgent=true;
    try {
      await invoke('agent_select',{kind});
      this.selectedAgent=kind;
    } catch(error){
      choice.value=this.selectedAgent;
      this.report(error);
    }
    finally {this.switchingAgent=false;}
  },
  async openAgentLogin(message){
    const dialog=this.$refs.agentLoginDialog;
    if (dialog.open) return;
    const session=this.s;
    this.agentTerminalMode=false;
    this.agentLoginError='';
    dialog.showModal();
    await showTerminal(agentLoginTerminal,true,this.$refs.agentLoginTerminal,
      error=>{this.agentLoginError=String(error);},()=>dialog.open,{
        command:'agent_login_open',
        onExit:exit=>{
          if (exit !== 0) {
            this.agentLoginError='登录未完成。可以关闭窗口后再试一次。';
            return;
          }
          message.authRequired=false;
          message.text='Antigravity 已登录。可以重新发送问题。';
          if (!session.draft) session.draft=message.question;
          void this.closeAgentLogin();
        }
      });
  },
  async openAgentTerminal(){
    const dialog=this.$refs.agentLoginDialog;
    if (dialog.open || this.selectedAgentOption?.questions !== false) return;
    this.agentTerminalMode=true;
    this.agentLoginError='';
    dialog.showModal();
    await showTerminal(agentLoginTerminal,true,this.$refs.agentLoginTerminal,
      error=>{this.agentLoginError=String(error);},()=>dialog.open,{
        command:'agent_terminal_open',
        args:{projectId:this.projectId}
      });
  },
  async closeAgentLogin(){
    this.$refs.agentLoginDialog.close();
    try {await closeTerminal(agentLoginTerminal);}
    catch(error){this.report(error);}
    if (this.agentTerminalMode) this.$refs.agentChoice.focus({preventScroll:true});
    else this.$refs.agentInput.focus({preventScroll:true});
  },
  scrollChat(){this.$nextTick(()=>{const area=this.$refs.messages;if(area)area.scrollTop=area.scrollHeight;});},
  async ask(question,purpose=null,analysisTask=null){
    const text=purpose?question:question.trim(), id=this.projectId, s=this.s;
    if(!text||!id||s.running||this.switchingAgent)return;
    if(!analysisTask)return this.startAnalysis('chat',text);
    const requestId=crypto.randomUUID(), events=new Channel();
    if(!purpose && s.draft.trim()===text)s.draft='';
    const label=purpose?this.aiTasks[purpose].title:text;
    s.running=requestId;
    s.messages.push({id:requestId+':user',who:'你',text:label},{id:requestId+':assistant',who:'Agent',text:'',markdown:'',question:label,analysis:!!purpose,links:[]});
    const answer=s.messages.at(-1);
    events.onmessage=event=>{
      if(event.kind==='started')answer.who=event.agent;
      if(event.kind==='delta')answer.markdown+=event.text;
      if(event.kind==='auth_required')answer.authRequired=true;
      if(event.kind==='commit'){
        s.lastCommit=event.oid;
        answer.who='Git';
        answer.text='已提交 '+this.short(event.oid)+' · '+event.message;
        this.refresh(id,false);
      }
      if(this.projectId===id)this.scrollChat();
    };
    try {await invoke('agent_send',{projectId:id,requestId,events,...analysisTask.request});}
    catch(error){
      answer.text=String(error);
      if(!purpose&&analysisTask.text&&!s.draft)s.draft=text;
    }
    finally{
      if(purpose==='audit')answer.links=this.reviewLinks(answer.markdown,analysisTask.files);
      s.running=null;
      if(this.projectId===id)this.scrollChat();
    }
  },
  async cancel(){if(this.s.running)try{await invoke('agent_cancel',{projectId:this.projectId,requestId:this.s.running});}catch(error){this.report(error);}}
}, {
  ...Object.getOwnPropertyDescriptors(library),
  ...Object.getOwnPropertyDescriptors(dashboard()),
  ...Object.getOwnPropertyDescriptors(operations()),
  ...Object.getOwnPropertyDescriptors(revisions()),
  ...Object.getOwnPropertyDescriptors(analysis),
  ...Object.getOwnPropertyDescriptors(workbench(compactLayout)),
  ...Object.getOwnPropertyDescriptors(timeline(compactLayout, PAGE_SIZE)),
  ...Object.getOwnPropertyDescriptors(review()),
  ...Object.getOwnPropertyDescriptors(portfolio())
}));

const app = document.querySelector('#app');
app.innerHTML = template
  .replace('<!-- library -->', () => libraryTemplate.replace('<!-- dashboard -->',()=>dashboardTemplate))
  .replace('<!-- operations -->', () => operationsTemplate)
  .replace('<!-- analysis -->', () => analysisTemplate)
  .replace('<!-- revisions -->', () => revisionsTemplate
    .replace('<!-- comparison-patch -->',()=>revisionPatch.replaceAll('PATCH_SOURCE','s.comparison.patch'))
    .replace('<!-- historical-patch -->',()=>revisionPatch.replaceAll('PATCH_SOURCE','s.fileLog.detail.patch')))
  .replace('<!-- timeline -->', () => timelineTemplate.replace('<!-- timeline-diff -->', () => diffTemplate.replaceAll('DIFF_DETAIL','s.timeline.patch')))
  .replace('<!-- review -->', () => reviewTemplate)
  .replace('<!-- portfolio -->', () => portfolioTemplate);
createIcons({
  root: app,
  inTemplates: true,
  attrs: {'aria-hidden':'true','focusable':'false'},
  icons: {
    Star, Pin, Ellipsis, Wrench, BookOpen, Check, Copy, LayoutGrid, Moon, Sun, ArrowRight, ArrowDownToLine, ArrowLeft, ArrowUp, ArrowUpFromLine, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight,
    ChevronUp, CircleCheck, Cloud, CornerDownLeft, FileDiff, FileText, FolderGit2, FolderOpen,
    GitBranch, GitCommitHorizontal, GitCompareArrows, GitGraph, History, Layers,
    ListFilter, MessageSquare, PanelLeft, PanelRight, Plus, RefreshCw, Search,
    Settings2, Square, SquareTerminal, Tag, X
  }
});
app.setAttribute('@keydown.window.capture','shortcut($event)');
registerRollingNumbers(Alpine);
registerSelectionSlide(Alpine);
Alpine.start();
