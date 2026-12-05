import { transitionPanel } from './workspace-transitions.js';
import folderArtwork from './assets/workspace-folder.webp';

const gitCommands = [
  {label:'查看工作区状态', command:'git status --short --branch'},
  {label:'浏览提交关系', command:'git log --oneline --graph -n 20'},
  {label:'查看分支与上游', command:'git branch -vv'}
];

const guides = {
  open: { title:'在桌面端打开仓库', steps:[
    '在 Mac 上启动 GitControl，点击「打开文件夹」。',
    '选择本地 Git 仓库即可查看提交时间线。选择普通父目录则会进入多仓巡检。'
  ]},
  history: { title:'追踪提交历史', steps:[
    '打开一个本地 Git 仓库，在「提交时间线」选择要查看的分支。',
    '点击提交记录或版本标签，查看作者、父提交和变更文件。',
    '点击文件名查看逐行差异。按 ⌘P 可按提交说明、分支名或短哈希搜索。'
  ]},
  review: { title:'审阅工作区改动', steps:[
    '打开仓库后，进入「工作区改动」，按已暂存、未暂存或未跟踪查看文件。',
    '点击文件名对照修改前后的内容，勾选准备放进这次提交的改动。',
    '写下中文提交说明，再点击「提交所选改动」。'
  ]},
  portfolio: { title:'巡检多个仓库', steps:[
    '点击「打开文件夹」，选择包含多个 Git 仓库的父目录。',
    'GitControl 会扫描两层子目录。按有改动或待推送筛选仓库。',
    '点击仓库名进入提交时间线，或点击改动数直接审阅文件。'
  ]},
  branches: { title:'核对分支与远端', steps:[
    '打开本地 Git 仓库，进入「分支与远端」。',
    '查看本地和远端分支指向的提交，点击提交号可在时间线中定位。'
  ]},
  snapshots: { title:'使用工作树快照', steps:[
    '打开仓库后进入「工作树快照」，点击「记住现在」保存工作树。',
    '选择快照和文件，预览差异后可恢复该文件。'
  ]},
  chat: { title:'使用 Agent 问答', steps:[
    '在本机安装并登录支持的 Agent CLI，打开要询问的仓库。',
    '在「Agent 问答」中选择工具，输入关于当前项目的问题。'
  ]},
  terminal: { title:'打开项目终端', steps:[
    '先打开一个仓库或父目录，再点击「项目终端」。',
    '终端会在项目目录启动，切换项目时会保留各自的会话。'
  ]}
};

export const library = {
  folderArtwork, gitCommands, guideKey:'open',
  get currentGuide(){ return guides[this.guideKey]; },
  get atLibrary(){ return this.s.mode==='library' || (!this.project && !this.loadingProjects); },
  openGuide(key){
    this.menu=false;
    this.guideKey=key;
    this.$refs.guideDialog.showModal();
  },
  async copyCommand(command){
    try {
      await navigator.clipboard.writeText(command);
      this.report('已复制 '+command);
    } catch { this.report('未能访问剪贴板，可直接选中命令复制。'); }
  },
  navigateTo(view){
    this.menu=false;
    if (view==='library' && this.atLibrary) return;
    const requiresProject = view === 'terminal' || view === 'chat';
    const available = requiresProject ? !!this.project : this.active;
    if (view !== 'library' && !available) {
      this.openGuide(view);
      return;
    }
    if (view==='terminal') { this.toggleTerminal(); return; }
    const change=()=>{
      if (view==='library') {
        if (this.s.mode==='history' && this.active) this.saveTimelinePosition();
        if (this.s.mode==='review') this.saveReviewPosition();
        this.s.mode='library';
      } else if (view==='history') this.openTimeline();
      else if (view==='review') this.openReview();
      else if (view==='snapshots') this.showSnapshots();
      else if (view==='chat') return this.openChat();
      else this.openTool(view);
      return this.$nextTick(()=>{
        const heading=this.$refs.editor.querySelector('.gc-home:not([hidden]) #gc-home-title, .gc-workview:not([hidden]) :is(h1,h2), .gc-tools-page:not([hidden]) h1');
        if (heading && heading.getClientRects().length) {
          heading.setAttribute('tabindex','-1');
          heading.focus({preventScroll:true});
        }
      });
    };
    return transitionPanel(this.$refs.editor, change);
  }
};
