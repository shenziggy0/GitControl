import { ChevronRight, Cloud, createElement, GitBranch, Tag } from 'lucide';

// Each lane names the next ancestor reached by a line. An unmerged tip
// starts a new lane; it has no incoming edge from the preceding commit.
function historyLayout(commits, head) {
  let lanes = [];
  const trunk = new Set();
  const bySha = new Map(commits.map(c => [c.sha,c]));
  for (let c=bySha.get(head)||commits[0];c;c=bySha.get(c.parents.split(' ')[0])) trunk.add(c.sha);
  return commits.map(commit => {
    if (!lanes.includes(commit.sha)) lanes.push(commit.sha);
    const lane = lanes.indexOf(commit.sha);
    const parents = commit.parents.split(' ').filter(Boolean);
    const next = lanes.slice();
    next.splice(lane,1);
    let insertion = lane;
    for (const sha of parents) {
      if (!next.includes(sha)) next.splice(insertion++,0,sha);
    }
    // Reuse positions for every edge instead of walking all lanes per edge.
    const positions = new Map(next.map((oid,index)=>[oid,index]));
    const edges = [];
    lanes.forEach((sha,from) => {
      const targets = from===lane ? parents : [sha];
      for (const target of targets) {
        edges.push({from,to:positions.get(target),main:trunk.has(target)&&(from!==lane||trunk.has(commit.sha))});
      }
    });
    lanes=next;
    return {commit,lane,edges,main:trunk.has(commit.sha)};
  });
}

function graphElement(name, attributes) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',name);
  for (const [key,value] of Object.entries(attributes)) el.setAttribute(key,value);
  return el;
}

function refBadge(ref) {
  const badge=document.createElement('span');
  badge.className='pointer '+ref.kind;
  badge.dataset.name=ref.name;
  const [origin,icon]={local:['本地',GitBranch],remote:['云端',Cloud],tag:['标签',Tag]}[ref.kind];
  badge.title=origin+' '+ref.name+' · '+ref.oid;
  badge.setAttribute('aria-label',badge.title);
  const svg=createElement(icon,{class:'lucide','aria-hidden':'true'});
  const label=document.createElement('span');
  label.textContent=ref.name;
  badge.append(svg,label);
  return badge;
}

export function mountGraph(state, Alpine, pageSize) {
  const list=document.getElementById('history-list');
  const refDialog=document.getElementById('graph-refs');
  const refList=refDialog.querySelector('ul');
  const inlineRefs=2;
  let refsBySha = new Map();
  const height = row => refsBySha.has(row.commit.sha) ? 80 : 57;
  const nodeOffset = 20;
  const x = lane => 11+lane*12;
  let layoutKey = '';
  let records = [];
  let rows = [];
  let lastFocus = '';
  let renderedPage='';
  let lastEntrance = '';
  let refTrigger;
  refDialog.addEventListener('close',()=>{
    const target = refTrigger?.isConnected ? refTrigger : list.querySelector('.graph-row[tabindex="0"]');
    target?.focus({preventScroll:true});
    refTrigger=null;
  });
  function showRefs(refs, trigger) {
    const items=document.createDocumentFragment();
    for (const ref of refs) {
      const item=document.createElement('li');
      item.append(refBadge(ref));
      items.append(item);
    }
    refList.replaceChildren(items);
    refTrigger=trigger;
    refDialog.showModal();
    refList.scrollTop=0;
  }
  function draw(page, animateEntries) {
    const start=page*pageSize;
    const visible=rows.slice(start,start+pageSize);
    const body=document.createElement('div');
    body.className='graph-body';
    body.classList.toggle('graph-enter', animateEntries);
    const svg=graphElement('svg',{'aria-hidden':'true',class:'lane-canvas'});
    let y=0, maxLane=0;
    function edge(e,top,bottom) {
      maxLane=Math.max(maxLane,e.from,e.to);
      const mid=(top+bottom)/2;
      const d='M '+x(e.from)+' '+top+' C '+x(e.from)+' '+mid+' '+x(e.to)+' '+mid+' '+x(e.to)+' '+bottom;
      const path=graphElement('path',{d,class:e.main?'trunk':'side-edge'});
      if(!e.main)path.dataset.lane=Math.max(e.from,e.to)%3;
      svg.append(path);
    }
    if (start>0 && rows[start] && rows[start-1].index+1===rows[start].index) for (const e of rows[start-1].edges) edge(e,nodeOffset-height(rows[start-1]),nodeOffset);
    const nodes=[];
    for (const [offset,row] of visible.entries()) {
      const {commit,lane,edges}=row;
      const h=height(row), at=y+nodeOffset;
      const next = rows[start+offset+1];
      if (next && row.index+1===next.index) for (const e of edges) edge(e,at,at+h);
      maxLane=Math.max(maxLane,lane);
      const isHead=commit.sha===state.s.repo?.head;
      const merge=commit.parents.includes(' ');
      const style=isHead?'head-node':merge?'merge-node':row.main?'node':'side-node';
      const marker=graphElement('circle',{cx:x(lane),cy:at,r:isHead?5:merge?5:3.5,class:style});
      if(style==='side-node')marker.dataset.lane=lane%3;
      nodes.push(marker);
      if (merge) nodes.push(graphElement('circle',{cx:x(lane),cy:at,r:1.6,class:'merge-core'}));
      const item=document.createElement('div');
      item.className='graph-row-item';
      if (offset < 7) item.style.setProperty('--row-order',offset);
      // Native buttons can prevent a text selection inside the row in WebKit.
      const entry=document.createElement('div');
      entry.className='graph-row';
      entry.tabIndex=-1;
      entry.setAttribute('role','button');
      entry.dataset.sha=commit.sha;
      entry.style.height=h+'px';
      const gutter=Math.max(lane,...edges.map(e=>Math.max(e.from,e.to)));
      item.style.setProperty('--graph-gutter',(x(gutter)+21)+'px');
      if (merge)entry.setAttribute('aria-label','合并提交，'+commit.subject+'，'+commit.author+'，'+commit.date);
      entry.title=commit.subject+' · '+commit.author+' · '+commit.sha;
      entry.setAttribute('aria-pressed','false');
      const heading=document.createElement('span');heading.className='row-heading';
      const subject=document.createElement('span');subject.className='subject';subject.textContent=commit.subject;
      heading.append(subject);
      if (isHead) {
        const label = document.createElement('span'); label.className='tl-head-mark'; label.textContent='HEAD'; heading.append(label);
      }
      const meta=document.createElement('span');
      meta.className='row-meta';
      const hash=document.createElement('code');
      hash.textContent=commit.sha.slice(0,7);
      const author=document.createElement('span');
      author.className='author';author.textContent=commit.author;
      const date=document.createElement('time'); date.dateTime=commit.date; date.textContent=commit.date;
      meta.append(hash,author,date);
      entry.append(heading,meta);
      const inspect = () => state.timelinePick(commit);
      let pointerStart;
      entry.addEventListener('pointerdown', event => {
        if (event.button === 0) pointerStart = {x:event.clientX, y:event.clientY};
      });
      entry.addEventListener('click', event => {
        const moved = pointerStart && (event.clientX !== pointerStart.x || event.clientY !== pointerStart.y);
        const selection = window.getSelection();
        if (event.detail && (moved || event.shiftKey || event.detail > 1) &&
            selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(entry)) return;
        inspect();
      });
      entry.addEventListener('keydown', event => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          const neighbor = rows[start+offset+(event.key === 'ArrowUp' ? -1 : 1)];
          if (neighbor) state.timelinePick(neighbor.commit, 'record');
          return;
        }
        if (event.key === 'ArrowRight' && refs) {
          event.preventDefault();
          if (!event.repeat) showRefs(refs, entry);
          return;
        }
        if (event.key === ' ') event.preventDefault();
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (!event.repeat) state.timelinePick(commit, 'details');
      });
      entry.addEventListener('keyup', event => {
        if (event.key !== ' ' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        state.timelinePick(commit, 'details');
      });
      item.append(entry);
      const refs=refsBySha.get(commit.sha);
      if (refs) {
        const referenceButton=document.createElement('button');
        referenceButton.type='button';
        referenceButton.tabIndex=-1;
        referenceButton.className='row-pointers';
        referenceButton.title='查看 '+refs.length+' 个完整引用';
        referenceButton.setAttribute('aria-label',referenceButton.title);
        referenceButton.setAttribute('aria-haspopup','dialog');
        referenceButton.onclick=()=>showRefs(refs,referenceButton);

        const labels=document.createElement('span');
        labels.className='ref-preview';
        labels.setAttribute('aria-hidden','true');
        for (const ref of refs.slice(0,inlineRefs)) labels.append(refBadge(ref));
        const action=document.createElement('span');
        action.className='ref-action';
        const remaining=refs.length-inlineRefs;
        if (remaining>0) action.textContent='+'+remaining;
        action.append(createElement(ChevronRight,{class:'lucide','aria-hidden':'true'}));
        referenceButton.append(labels,action);
        item.append(referenceButton);
      }
      body.append(item);y+=h;
    }
    svg.append(...nodes);
    svg.style.width=(x(maxLane)+9)+'px';svg.style.height=y+'px';
    body.prepend(svg);
    list.replaceChildren(body);list.scrollTop=0;
  }
  Alpine.effect(()=>{
    const refs=state.refs;
    const scope=state.s.scope;
    const layout = [state.projectId,state.s.revision,scope,state.historyTip,state.s.repo?.head,state.active].join('|');
    if (layout !== layoutKey) {
      records = historyLayout(state.history,state.historyTip||state.s.repo?.head).map((row,index)=>({...row,index}));
      layoutKey = layout;
    }
    const tags = (state.s.repo?.tags||[]).filter(tag=>tag.oid).map(tag=>({...tag,kind:'tag'}));
    const labels = [...refs,...tags];
    const filter = JSON.stringify([state.s.timeline.query,state.s.timeline.tagged]);
    const pageKey = [layout,filter,state.s.page].join('|');
    const key = pageKey+'|'+JSON.stringify(labels.map(r=>[r.kind,r.name,r.oid]));
    const filtered = state.timelineVisible;
    let restoreKeyboardFocus = false;
    if(key!==renderedPage){
      restoreKeyboardFocus = list.contains(document.activeElement);
      const previous = list.scrollTop;
      const samePage = renderedPage.startsWith(pageKey+'|');
      if (state.s.timeline.query.trim() || state.s.timeline.tagged) {
        const matches = new Set(filtered.map(commit => commit.sha));
        rows = records.filter(row => matches.has(row.commit.sha));
      } else rows = records;
      refsBySha = new Map();
      for (const ref of labels) {
        if (!refsBySha.has(ref.oid)) refsBySha.set(ref.oid, []);
        refsBySha.get(ref.oid).push(ref);
      }
      // A refreshed remote label can rebuild these rows while the user reads.
      // Reserve the stagger for a newly opened range or a page change.
      const entrance = JSON.stringify([state.projectId,scope,state.s.timeline.tagged,state.s.page]);
      draw(state.s.page, rows.length > 0 && entrance !== lastEntrance && !state.s.timeline.query.trim());
      if (rows.length) lastEntrance = entrance;
      if (samePage) list.scrollTop = previous;
      renderedPage = key;
    }
    const sha=state.s.focusSha;
    const focusKey = JSON.stringify([state.projectId,sha,state.s.focusSerial]);
    const node=sha&&list.querySelector('[data-sha="'+CSS.escape(sha)+'"]');
    const tabStop = node || list.querySelector('.graph-row');
    for(const entry of list.querySelectorAll('.graph-row')) {
      entry.tabIndex = entry === tabStop ? 0 : -1;
      entry.setAttribute('aria-pressed', String(entry === node));
    }
    if (restoreKeyboardFocus) tabStop?.focus({preventScroll:true});
    if (node && focusKey!==lastFocus && state.s.mode==='history' && list.getClientRects().length) {
      const rowTop = node.parentElement.offsetTop;
      if (rowTop < list.scrollTop || rowTop + node.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0,rowTop - list.clientHeight/2);
      }
    }
    lastFocus=focusKey;
  });
}
