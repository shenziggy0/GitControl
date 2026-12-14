import {invoke} from '@tauri-apps/api/core';

export function revisionSession(){
  return {baseOid:'', comparison:null, fileLog:null, feed:null, chatOpen:false};
}

export function revisionInput(s,value){
  const key=value.trim();
  const tag=s.repo?.tags.find(t=>t.name===key);
  if(tag?.oid)return tag.oid;
  const branch=s.repo?.local.find(b=>b.name===key);
  if(branch?.oid)return branch.oid;
  if(/^[0-9a-f]{40}$|^[0-9a-f]{64}$/i.test(key))return key;
  if(!/^[0-9a-f]{4,}$/i.test(key))throw Error('请输入提交号、本地分支或标签。');
  const matches=s.all.filter(c=>c.sha.startsWith(key.toLowerCase()));
  if(matches.length!==1)throw Error('短提交号没有唯一匹配，请输入完整提交号。');
  return matches[0].sha;
}

function revisionSummary(result){
  const total=result.files.reduce((sum,f)=>[sum[0]+(+f.plus||0),sum[1]+(+f.minus||0)],[0,0]);
  return result.files.length+' 个文件，新增 '+total[0]+' 行，删除 '+total[1]+' 行。';
}

export function revisionNotes(base,tip,result){
  return ['# 版本变更 · '+base.slice(0,8)+' → '+tip.slice(0,8),
    revisionSummary(result),
    '## 目标版本独有的提交',result.subjects.map(s=>'- '+s).join('\n')||'无',
    result.more?'仅列出最近 100 条提交。':'',
    '## 文件变化',result.files.map(f=>'- '+f.kind+' '+f.path+' '+(f.plus==='-'?'二进制':'+'+f.plus+' / -'+f.minus)).join('\n')].filter(Boolean).join('\n\n');
}

export function revisions(){
  return {
    githubTabs:{prs:'拉取请求',issues:'议题',runs:'工作流',releases:'发行版'},
    async openGithub(category='prs'){
      this.openTool('github');
      const s=this.s;
      s.feed={category,loading:true,error:'',items:[]};
      const feed=s.feed;
      try{Object.assign(feed,await invoke('github_items',{projectId:this.projectId,category}));}
      catch(e){feed.error=String(e);}
      finally{feed.loading=false;}
    },
    async openGithubItem(url){
      try{await invoke('github_open',{url});}catch(e){this.report(e);}
    },
    openComparison(tip){
      const s=this.s;
      tip ||= this.timelineCommit?.sha || s.repo?.head || '';
      const base=s.baseOid || s.all.find(c=>c.sha===tip)?.parents.split(' ')[0] || '';
      s.comparison={base,tip,busy:false,result:null,error:'',selected:'',patch:null,notes:''};
      this.openTool('compare');
      if(base && tip && base!==tip)void this.compareRevisions();
    },
    async compareRevisions(){
      const s=this.s, view=s.comparison, projectId=this.projectId;
      if(view.busy)return;
      Object.assign(view,{busy:true,result:null,error:'',patch:null,selected:'',notes:''});
      try{
        const base=revisionInput(s,view.base),tip=revisionInput(s,view.tip);
        if(base===tip)throw Error('请选择两个不同的提交。');
        const result=await invoke('compare_revisions',{projectId,base,tip});
        Object.assign(view,{result,base,tip,summary:revisionSummary(result),notes:revisionNotes(base,tip,result)});
        if(s.comparison===view && this.s===s && result.files.length)void this.compareFile(result.files[0].path);
      }catch(e){view.error=String(e);}
      finally{view.busy=false;}
    },
    async compareFile(file){
      const view=this.s.comparison;
      view.selected=file;
      view.patch={loading:true};
      const panel=view.patch;
      try{Object.assign(panel,await invoke('compare_revisions',{projectId:this.projectId,base:view.base,tip:view.tip,file}));}
      catch(e){panel.error=String(e);}
      finally{panel.loading=false;}
    },
    async openFileHistory(path='',start=this.s.repo?.head){
      const s=this.s, projectId=this.projectId;
      if(s.fileLog?.saving)return;
      s.fileLog={path,start,versions:[],busy:false,error:'',detail:null,saving:false,success:''};
      const view=s.fileLog;
      this.openTool('fileHistory');
      if(!path)return;
      if(!start){view.error='请先创建首次提交。';return;}
      view.busy=true;
      try{
        view.versions=await invoke('file_history',{projectId,path,start});
        if(!view.versions.length)view.error='没有找到此文件的提交记录，请检查仓库相对路径。';
        if(view.versions.length && s.fileLog===view && this.s===s) void this.fileVersion(view.versions[0]);
      }catch(e){view.error=String(e);}
      finally{view.busy=false;}
    },
    async fileVersion(row){
      const s=this.s,view=s.fileLog,projectId=this.projectId;
      if(view.saving)return;
      view.detail={row,loading:true,error:'',patch:null,preview:null,head:s.repo?.head};
      const detail=view.detail;
      try{
        detail.patch=await invoke('repo_patch',{projectId,oid:row.sha,path:row.path,group:'',structured:true});
      }catch(e){detail.error=String(e);}
      finally{detail.loading=false;}
    },
    async restoreVersion(confirm=false){
      const s=this.s,view=s.fileLog,d=view.detail,projectId=this.projectId;
      if(view.saving || (confirm&&!d.preview))return;
      view.saving=true;d.error='';view.success='';
      try{
        const preview=await invoke('revision_file',{projectId,oid:d.row.sha,path:view.path,source:d.row.path,
          expected:confirm?d.preview.version:null,head:d.head});
        if(!confirm){d.preview=preview;return;}
        d.preview=null;
        view.success='已恢复至工作区。可在工作树快照中撤回。';
        await this.refresh(projectId,false);
      }catch(e){d.preview=null;d.error=String(e);}
      finally{view.saving=false;}
    }
  };
}
