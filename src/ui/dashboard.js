import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {limited} from './workbench.js';

const settingsKey='gitcontrol.projectMeta.v1';
const shortcutKey='gitcontrol.globalSearch';
const pad=n=>String(n).padStart(2,'0');
export function dateKey(d){
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
}
export function period(end,length){
  const day=new Date(end+'T00:00:00');
  if (!Number.isFinite(+day) || ![1,7,30,90].includes(length)) throw Error('请选择有效的日期和周期。');
  day.setDate(day.getDate()+1);
  const to=day.getTime()/1000, days=[];
  for(let n=0;n<length;n++){
    day.setDate(day.getDate()-1);
    days.unshift(dateKey(day));
  }
  return {from:day.getTime()/1000,to,days};
}

export function buildReport(rows,days){
  const counts=new Map(days.map(day=>[day,0]));
  const sections=[];
  let total=0;
  for(const row of rows){
    const lines=['## '+row.displayName];
    if(row.error) lines.push('未能读取记录。');
    else {
      for(const entry of row.entries){
        const day=dateKey(new Date(entry.ts*1000));
        if(!counts.has(day))continue;
        counts.set(day,counts.get(day)+1);
        total++;
        lines.push('- '+day+' · '+entry.author+' · '+entry.subject+' ('+entry.sha.slice(0,7)+')');
      }
      if(row.more) lines.push('仅列出最近 2,000 条记录。');
      if(row.files) lines.push('当前有 '+row.files+' 个文件尚未提交。');
      if(row.ahead) lines.push('按已有记录，当前待推送 '+row.ahead+' 次提交。');
    }
    if(lines.length>1)sections.push(lines.join('\n'));
  }
  const label=days.length===1?'开发日报':days.length===7?'开发周报':'开发记录';
  const title=label+' · '+days[0]+(days.length===1?'':' 至 '+days.at(-1));
  const active=Array.from(counts.values()).filter(Boolean).length;
  return {total,active,counts:Array.from(counts,([day,value])=>({day,value})),
    text:['# '+title,rows.length+' 个项目，共读取 '+total+' 次提交，活跃 '+active+' 天。',...sections].join('\n\n')};
}

export function sortProjects(rows,filter,group){
  return rows.filter(row=>(!group || row.group===group) &&
    (filter==='all'||filter==='favorite'&&row.favorite||filter==='changed'&&row.status?.files>0||filter==='ahead'&&row.status?.ahead>0))
    .sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(b.last||0)-(a.last||0)||a.name.localeCompare(b.name));
}

export function dashboard(){
  let pending=null, rerun=false, scheduled;
  return {
    cards:{}, projectMeta:{}, cardFilter:'all', cardGroup:'', overviewBusy:false, globalSearch:false,
    projectEdit:null, groupDraft:'', reportOpen:false, reportLength:7, reportEnd:dateKey(new Date()),
    reportBusy:false, reportResult:null, reportError:'', exporting:false,
    async initDashboard(){
      try{this.projectMeta=JSON.parse(localStorage.getItem(settingsKey))||{};}catch{}
      await listen('desktop-action',({payload})=>{
        if(payload==='gc-search')return this.openSearch();
        if(document.querySelector('dialog[open]'))return;
        this.cardFilter=payload==='gc-changed'?'changed':'all';
        this.cardGroup='';this.reportOpen=false;
        this.navigateTo('library');
        this.refreshCards();
      });
      if(localStorage.getItem(shortcutKey)==='true')void this.setGlobalSearch(true);
      this.$watch(()=>this.projects.map(p=>p.id).join(','),()=>this.refreshCards());
      this.$watch('atLibrary',value=>{ if(value) this.refreshCards(); });
      window.addEventListener('focus',()=>{if(this.atLibrary)this.refreshCards()});
      setInterval(()=>{if(this.projects.length) this.refreshCards()},120000);
      void this.refreshCards();
    },
    async setGlobalSearch(enabled){
      try{
        await invoke('global_search',{enabled});
        this.globalSearch=enabled;
        localStorage.setItem(shortcutKey,String(enabled));
      }catch(e){this.report(e);}
    },
    scheduleCards(){
      if(!this.desktopApp)return;
      clearTimeout(scheduled);
      scheduled=setTimeout(()=>this.refreshCards(),800);
    },
    refreshCards(){
      if(!this.desktopApp)return;
      if(pending){ rerun=true; return pending; }
      this.overviewBusy=true;
      pending=(async()=>{
        do{
          rerun=false;
          const rows=[...this.projects], cards={};
          await limited(rows,async({id})=>{
            try{ cards[id]=await invoke('project_insights',{projectId:id}); }
            catch(e){ cards[id]={error:String(e)}; }
          });
          this.cards=cards;
          const names=rows.filter(p=>cards[p.id].status?.files>0).map(p=>p.name);
          await invoke('desktop_status',{changed:names.length,failed:rows.filter(p=>cards[p.id].error).length,names:names.slice(0,8)}).catch(()=>{});
        }while(rerun);
      })().finally(()=>{this.overviewBusy=false;pending=null;});
      return pending;
    },
    get projectCards(){
      return this.listedProjects.map(p=>({...p,...this.cards[p.id],...this.projectMeta[p.id]}));
    },
    get visibleCards(){return sortProjects(this.projectCards,this.cardFilter,this.cardGroup);},
    get cardGroups(){return [...new Set(this.projectCards.map(p=>p.group).filter(Boolean))].sort();},
    updateMeta(id,changes){
      this.projectMeta[id]={...this.projectMeta[id],...changes};
      try{localStorage.setItem(settingsKey,JSON.stringify(this.projectMeta));}
      catch{this.report('无法保存项目偏好。');}
      if(!this.cardGroups.includes(this.cardGroup))this.cardGroup='';
    },
    editProject(row){
      this.projectEdit=row; this.groupDraft=row.group||'';
      this.$refs.editProject.showModal();
    },
    async launchProject(editor){
      this.$refs.editProject.close();
      try{await invoke('project_launch',{projectId:this.projectEdit.id,editor});}
      catch(e){this.report(e);}
    },
    async openCard(id,view){
      await this.selectProject(id,false);
      if(this.projectId!==id || !this.s.repo)return;
      if(this.active){
        if(view==='review')return this.openReview();
        if(view==='sync')return this.openSync(true);
        return this.openTimeline();
      }
      this.s.mode='history';
    },
    cardTime(row){
      if(!row.last)return row.status?.kind==='folder'?'父目录':'尚无提交';
      const date=new Date(row.last*1000);
      return dateKey(date)===dateKey(new Date())?'今天 '+pad(date.getHours())+':'+pad(date.getMinutes()):dateKey(date);
    },
    async generateReport(){
      if(this.reportBusy)return;
      this.reportOpen=true;this.reportBusy=true;this.reportError='';this.reportResult=null;
      try{
        const {days,from,to}=period(this.reportEnd,Number(this.reportLength));
        await this.refreshCards();
        const rows=this.projectCards.filter(row=>row.status?.kind!=='folder' && (!this.cardGroup||row.group===this.cardGroup));
        if(!rows.length)throw Error('请先添加单个 Git 仓库，或从父目录打开子仓库。');
        await limited(rows,async row=>{
          try{Object.assign(row,await invoke('activity_log',{projectId:row.id,from,to}),{files:row.status?.files,ahead:row.status?.ahead});}
          catch(e){row.error=String(e);}
        });
        this.reportResult=buildReport(rows,days);
        if(rows.some(r=>r.error))this.reportError='部分项目无法读取，已在报告中标注。';
      }catch(e){this.reportError=String(e);}
      finally{this.reportBusy=false;}
    },
    async exportMarkdown(body){
      if(!body || this.exporting)return;
      this.exporting=true;
      try{if(await invoke('export_markdown',{body}))this.report('已保存 Markdown 文件。');}
      catch(e){this.report(e);}
      finally{this.exporting=false;}
    }
  };
}
