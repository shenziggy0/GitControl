import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {limited} from './workbench.js';
import {analysisBudget} from './analysis.js';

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

// Allocate whole lines in rounds. A large first project cannot consume every other project's space.
export function reportPreview(header,sections,budget=30000){
  const chars=text=>Array.from(text).length;
  const active=[], omitted=[], partial=[];
  const capacity=Math.min(budget,analysisBudget('report'));
  let left=capacity-chars(header);
  if(left<0)return {text:'',coverage:'报告标题超长，请缩短筛选条件。',incomplete:true};
  for(const {name,lines} of sections){
    const heading='## '+name;
    const size=chars(heading)+2;
    if(size>left){omitted.push(name);continue;}
    active.push({name,lines,text:heading,index:0});
    left-=size;
  }
  let added;
  do{
    added=false;
    for(const row of active){
      if(row.index>=row.lines.length)continue;
      const line=row.lines[row.index];
      const cost=1+chars(line);
      if(cost>left)continue;
      row.text+='\n'+line;
      row.index++;
      left-=cost;
      added=true;
    }
  }while(added&&left);
  for(const row of active){
    if(!row.index)omitted.push(row.name);
    else if(row.index<row.lines.length)partial.push(row.name);
  }
  const text=[header,...active.filter(r=>r.index).map(r=>r.text)].join('\n\n');
  const coverage=['AI 资料覆盖 '+(sections.length-omitted.length)+' / '+sections.length+' 个项目'];
  if(partial.length)coverage.push('部分记录 '+partial.join('、'));
  if(omitted.length)coverage.push('未包含 '+omitted.join('、'));
  return {text,coverage:coverage.join('。'),incomplete:!!(partial.length||omitted.length)};
}

export function buildReport(rows,days,{author='',dedupe=false}={}){
  const counts=new Map(days.map(day=>[day,0]));
  const sections=[], seen=new Set(), failed=[], capped=[];
  let total=0, duplicates=0;
  for(const row of rows){
    const lines=[], records=[];
    if(row.error){
      lines.push('未能读取记录。');
      failed.push(row.displayName);
    }else{
      for(const entry of row.entries){
        const day=dateKey(new Date(entry.ts*1000));
        if(!counts.has(day)||(author&&entry.author!==author))continue;
        if(dedupe&&row.common){
          const key=row.common+'\0'+entry.sha;
          if(seen.has(key)){duplicates++;continue;}
          seen.add(key);
        }
        counts.set(day,counts.get(day)+1);
        total++;
        records.push('- '+day+' · '+entry.author+' · '+entry.subject+' ('+entry.sha.slice(0,7)+')');
      }
      if(row.more){
        lines.push('仅从最近 2,000 条记录中统计。');
        capped.push(row.displayName);
      }
      if(row.files) lines.push('当前有 '+row.files+' 个文件尚未提交。');
      if(row.ahead) lines.push('按已有记录，当前待推送 '+row.ahead+' 次提交。');
      if(row.status?.source==='unknown')lines.push('推送状态待核对。');
      lines.push('本次计入 '+records.length+' 次提交。',...records);
    }
    sections.push({name:row.displayName,lines});
  }
  const label=days.length===1?'开发日报':days.length===7?'开发周报':'开发记录';
  const title=label+' · '+days[0]+(days.length===1?'':' 至 '+days.at(-1));
  const active=Array.from(counts.values()).filter(Boolean).length;
  const coverage=['成功读取 '+(rows.length-failed.length)+' / '+rows.length+' 个项目'];
  if(failed.length)coverage.push('失败 '+failed.join('、'));
  if(capped.length)coverage.push('超过 2,000 条 '+capped.join('、'));
  const scope=(author?'作者 '+author:'所有作者')+(dedupe?' · 已去除 '+duplicates+' 条关联工作树重复记录':' · 按项目计数');
  const header='# '+title+'\n\n'+scope+'，共计 '+total+' 次提交，活跃 '+active+' 天。';
  const preview=reportPreview(header,sections);
  preview.incomplete||=!!(failed.length||capped.length);
  return {total,active,duplicates,coverage:coverage.join('。'),preview,counts:Array.from(counts,([day,value])=>({day,value})),
    text:[header,coverage.join('。'),...sections.map(s=>['## '+s.name,...s.lines].join('\n'))].join('\n\n')};
}

export const filters=[
  ['all','全部',()=>true],
  ['favorite','收藏',row=>row.favorite],
  ['changed','有改动',row=>row.status?.files>0],
  ['ahead','待推送',row=>row.status?.ahead>0],
  ['failed','读取失败',row=>!!row.error],
  ['unknown','待核对',row=>row.status?.kind==='git' && row.status.source==='unknown']
];

export function boardCounts(rows,group){
  const scoped=rows.filter(row=>!group||row.group===group);
  return filters.map(([key,label,test])=>({key,label,count:scoped.filter(test).length}));
}

export function sortProjects(rows,filter,group){
  const test=filters.find(([key])=>key===filter)?.[2]||filters[0][2];
  return rows.filter(row=>(!group || row.group===group) && test(row))
    .sort((a,b)=>Number(!!b.error)-Number(!!a.error)||Number(!!b.pinned)-Number(!!a.pinned)||
      (b.last||0)-(a.last||0)||a.name.localeCompare(b.name));
}

export function dashboard(){
  let pending=null, rerun=false, scheduled;
  return {
    cards:{}, projectMeta:{}, cardFilter:'all', cardGroup:'', overviewBusy:false, globalSearch:false,
    projectEdit:null, groupDraft:'', reportOpen:false, reportLength:7, reportEnd:dateKey(new Date()),
    reportGroup:'', reportSource:null, reportAuthor:'', reportDedupe:false, reportAuthors:[], reportBusy:false, reportResult:null, reportError:'', exporting:false,
    discoveryPreview:null, discoverySelected:[], discoverySaving:false, discoveryError:'', discoveryGroup:'',
    async findProjects(){
      if(this.choosingFolder||this.discoverySaving)return;
      this.choosingFolder=true;
      try{
        const scan=await invoke('discover_projects');
        if(!scan)return;
        this.discoveryPreview=scan;
        this.discoverySelected=[];
        this.discoveryError='';
        this.discoveryGroup='';
        this.$refs.discoveryDialog.showModal();
      }catch(error){this.report(error);}
      finally{this.choosingFolder=false;}
    },
    async registerProjects(){
      if(this.discoverySaving||!this.discoverySelected.length)return;
      this.discoverySaving=true;
      this.discoveryError='';
      try{
        const projects=await invoke('register_projects',{
          token:this.discoveryPreview.token,indices:this.discoverySelected.map(Number)
        });
        const group=this.discoveryGroup.trim();
        for(const project of projects){
          this.rememberProject(project);
          if(group)this.projectMeta[project.id]={...this.projectMeta[project.id],group};
        }
        if(group)this.saveProjectMeta();
        this.cardGroup=group;
        this.cardFilter='all';
        this.$refs.discoveryDialog.close();
        this.discoveryPreview=null;
      }catch(error){this.discoveryError=String(error);}
      finally{this.discoverySaving=false;}
    },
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
      this.$watch(()=>this.projects.map(p=>p.id).join(','),()=>{
        if(this.cardGroup&&!this.cardGroups.includes(this.cardGroup))this.cardGroup='';
        this.refreshCards();
      });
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
    get cardCounts(){return boardCounts(this.projectCards,this.cardGroup);},
    get attentionCount(){return this.cardCounts.filter(f=>['unknown','failed'].includes(f.key)).reduce((n,f)=>n+f.count,0);},
    get visibleCards(){return sortProjects(this.projectCards,this.cardFilter,this.cardGroup);},
    get cardGroups(){return [...new Set(this.projectCards.map(p=>p.group).filter(Boolean))].sort();},
    updateMeta(id,changes){
      this.projectMeta[id]={...this.projectMeta[id],...changes};
      this.saveProjectMeta();
    },
    saveProjectMeta(){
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
    rebuildReport(){
      if(!this.reportSource)return;
      const {rows,days}=this.reportSource;
      this.reportResult=buildReport(rows,days,{author:this.reportAuthor,dedupe:this.reportDedupe});
    },
    summarizeReport(){
      const {preview,coverage}=this.reportResult;
      return this.startAnalysis('report',preview.text,coverage+'。'+preview.coverage,preview.incomplete);
    },
    async generateReport(){
      if(this.reportBusy)return;
      this.reportOpen=true;this.reportBusy=true;this.reportError='';this.reportResult=null;this.reportSource=null;
      try{
        this.reportGroup=this.cardGroup;
        const {days,from,to}=period(this.reportEnd,Number(this.reportLength));
        await this.refreshCards();
        const rows=this.projectCards.filter(row=>row.status?.kind!=='folder' && (!this.reportGroup||row.group===this.reportGroup));
        if(!rows.length)throw Error('请先添加单个 Git 仓库，或从父目录打开子仓库。');
        await limited(rows,async row=>{
          try{Object.assign(row,await invoke('activity_log',{projectId:row.id,from,to}),{files:row.status?.files,ahead:row.status?.ahead});}
          catch(e){row.error=String(e);}
        });
        this.reportAuthors=[...new Set(rows.flatMap(r=>(r.entries||[]).map(e=>e.author)))].sort();
        if(!this.reportAuthors.includes(this.reportAuthor))this.reportAuthor='';
        this.reportSource={rows,days};
        this.rebuildReport();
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
