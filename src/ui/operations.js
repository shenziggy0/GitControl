import { invoke } from '@tauri-apps/api/core';

const groups = [
  {label:'分支', actions:['create','switch','rename','delete']},
  {label:'同步与合并', actions:['fetch','pull','merge','rebase']},
  {label:'暂存工作进度', actions:['saveStash','applyStash','dropStash']},
  {label:'提交', actions:['pick','undo']},
  {label:'标签', actions:['tag','deleteTag']},
  {label:'工作树', actions:['addTree','removeTree']},
  {label:'恢复', actions:['recover','recoverTag','recoverStash']}
];

const choices = {
  create: {label:'新建分支', name:'新分支名称', sha:true, hint:'默认从当前提交创建，不会自动切换。'},
  switch: {label:'切换分支', select:'切换到', hint:'切换前请先保存工作区改动。'},
  rename: {label:'重命名', select:'本地分支', name:'新分支名称'},
  delete: {label:'删除分支', select:'本地分支', hint:'仅可删除已合入当前提交且未被任何工作树使用的分支。'},
  fetch: {label:'获取远端', select:'远端', hint:'更新本地的远端跟踪分支，工作区保持不变。'},
  pull: {label:'仅快进拉取', hint:'核对当前分支的远端上游。历史已分叉时不会生成合并提交。'},
  merge: {label:'合并', select:'合入当前分支的来源'},
  rebase: {label:'变基', select:'新基底', hint:'变基会重写本地提交历史，已推送的分支请谨慎使用。'},
  saveStash: {label:'保存 stash', name:'备注（可选）', hint:'保存暂存区、工作区和未跟踪文件，随后清理这些改动。'},
  applyStash: {label:'应用 stash', select:'工作进度', hint:'恢复文件和暂存状态，原记录仍保留。'},
  dropStash: {label:'删除 stash', select:'工作进度'},
  pick: {label:'拣选提交', sha:true, required:true, hint:'将选中的提交应用到当前分支并生成新提交。'},
  undo: {label:'软撤销', hint:'将当前分支回退一次提交，保留文件和暂存内容。'},
  tag: {label:'新建标签', name:'标签名称', sha:true, hint:'仅创建本地轻量标签，不推送到远端。'},
  deleteTag: {label:'删除标签', select:'本地标签'},
  addTree: {label:'添加工作树', name:'同级目录名称', select:'检出分支', hint:'请选择未使用的本地分支。需要新分支时，请先在「分支」中创建。'},
  removeTree: {label:'移除工作树', select:'同级工作树', hint:'只允许移除同级、未锁定的关联工作树。含未保存或忽略文件时会停止。'},
  recover: {label:'恢复为新分支', name:'新分支名称', sha:true, required:true, hint:'可从下面的恢复点或引用日志选择提交，也可填写完整 SHA。'},
  recoverTag: {label:'恢复标签', select:'已删除的标签对象', name:'标签名称'},
  recoverStash: {label:'恢复 stash', select:'已删除的工作进度', hint:'直接将内容应用到工作区和暂存区。'}
};

const pointNames = {head:'操作前提交', branch:'分支提交', tree:'工作树提交', tag:'标签对象', stash:'工作进度'};
const pointKind = item => item.key.split('/').at(-1);
const pointDate = item => new Date(Number(item.key.split('/').at(-2).split('-')[0]) * 1000).toLocaleString('zh-CN');
const pointLabel = item => [pointDate(item), pointNames[pointKind(item)], item.oid.slice(0,10), item.label].join(' · ');

export function operationsSession() {
  return {ops:{info:null, kind:'create', target:'', name:'', busy:'', error:'', success:'', preview:null}};
}

export function operations() {
  return {
    opGroups:groups, opChoices:choices, pointLabel,
    get opGroup(){ return groups.find(group => group.actions.includes(this.s.ops.kind)); },
    get opAction(){ return choices[this.s.ops.kind]; },
    get opOptions(){
      const {kind, info} = this.s.ops;
      if (!info) return [];
      const {repo, trees, stashes, points} = info;
      const local = repo.local.map(b => ({value:b.name,label:b.name+' · '+this.short(b.oid)}));
      switch (kind) {
        case 'rename': return local.filter(b => b.value === repo.branch || !trees.some(t => t.branch === b.value));
        case 'delete': case 'switch': case 'addTree':
          return local.filter(b => !trees.some(t => t.branch === b.value));
        case 'fetch': return repo.remotes.map(value => ({value,label:value}));
        case 'merge': case 'rebase': return [
          ...repo.local.filter(b => b.name !== repo.branch).map(b => ({value:'refs/heads/'+b.name,label:'本地 · '+b.name+' · '+this.short(b.oid)})),
          ...repo.tracking.map(b => ({value:'refs/remotes/'+b.name,label:'远端 · '+b.name+' · '+this.short(b.oid)}))
        ];
        case 'applyStash': case 'dropStash':
          return stashes.map(s => ({value:s.key, label:s.key+' · '+s.label+' · '+this.short(s.oid)}));
        case 'deleteTag': return repo.tags.map(t => ({value:t.name,label:t.name}));
        case 'removeTree': return trees.filter(t => t.removable).map(t => ({value:t.path,label:t.path}));
        case 'recoverTag': case 'recoverStash':
          return points.filter(p => pointKind(p)===(kind==='recoverTag'?'tag':'stash')).map(p => ({value:p.key,label:pointLabel(p)}));
        default: return [];
      }
    },
    async openOperations(oid=''){
      if (!this.active) return;
      this.openTool('operations');
      if (this.s.ops.busy) return;
      this.selectOperation(oid?'pick':'create', oid);
      await this.reloadOperations();
    },
    selectOperation(kind, target=''){
      const view=this.s.ops;
      if (view.busy) return;
      Object.assign(view,{kind,target,name:'',error:'',success:'',preview:null});
    },
    chooseRecovery(item){
      const kind=pointKind(item);
      if (kind==='tag' || kind==='stash') {
        this.selectOperation(kind==='tag'?'recoverTag':'recoverStash',item.key);
      } else this.selectOperation('recover',item.oid);
      this.$nextTick(()=>this.$refs.operationForm?.focus());
    },
    async reloadOperations(){
      const view=this.s.ops;
      if (view.busy) return;
      Object.assign(view,{busy:'read',error:'',success:'',preview:null});
      try {
        view.info=await invoke('repo_operations',{projectId:this.projectId});
        if (this.s.ops===view && this.opAction.select && !this.opOptions.some(o=>o.value===view.target)) view.target='';
      } catch(error) { view.info=null; view.error=String(error); }
      finally { view.busy=''; }
    },
    async previewOperation(){
      const view=this.s.ops;
      if (view.busy || view.preview || !view.info || view.info.blocked) return;
      const request={kind:view.kind, target:view.target, name:view.name};
      Object.assign(view,{busy:'preview',error:'',success:''});
      try {
        view.preview=await invoke('operation_preview',{projectId:this.projectId,request});
        this.$nextTick(()=>{ if (this.s.ops===view) this.$refs.operationPreview?.focus(); });
      } catch(error) { view.error=String(error); }
      finally { view.busy=''; }
    },
    cancelOperation(){
      const view=this.s.ops;
      if (view.busy || !view.preview) return;
      view.preview=null;
      this.$nextTick(()=>this.$refs.operationSubmit?.focus());
    },
    async applyOperation(){
      const view=this.s.ops, id=this.projectId;
      if (view.busy || !view.preview) return;
      const {token}=view.preview;
      view.busy='apply';
      try {
        view.success=await invoke('operation_apply',{projectId:id,token});
        view.name='';
      } catch(error) { view.error=String(error); }
      finally {
        view.preview=null;
        view.target='';
        // A failed merge or interrupted pull can still have changed files or refs.
        try {
          const [info]=await Promise.all([invoke('repo_operations',{projectId:id}),this.refresh(id,['fetch','pull'].includes(view.kind))]);
          view.info=info;
        } catch(error) { view.info=null; view.error+='\n状态刷新失败，操作前请先刷新。'+String(error); }
        view.busy='';
        this.$nextTick(()=>{ if (this.s.ops===view) this.$refs.operationStatus?.focus(); });
      }
    }
  };
}
