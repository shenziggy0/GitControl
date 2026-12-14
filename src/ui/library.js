import { transitionPanel } from './workspace-transitions.js';
import folderArtwork from './assets/workspace-folder.webp';

let copyReset;
const gitCommands = [
  {label:'查看工作区状态', command:'git status --short --branch'},
  {label:'浏览提交关系', command:'git log --oneline --graph -n 20'},
  {label:'查看分支与上游', command:'git branch -vv'}
];

const guides = {
  operations:{title:'Git 操作',steps:['先打开仓库，选择要执行的操作。','核对影响预览再确认。操作前的恢复点可在「恢复」中查看。']},
  compare:{title:'版本对比',steps:['在提交详情选择起点，再选择另一条提交进行对比。','也可以直接输入两个提交号、本地分支或标签，选择文件查看差异。']},
  github:{title:'GitHub',steps:['安装并登录 gh，打开 origin 指向 github.com 的仓库。','选取栏目查看记录，点击条目在浏览器中打开。']},
  fileHistory:{title:'文件历史',steps:['从差异页打开文件历史，或输入仓库相对路径。','选择记录，核对恢复预览后再确认。']},

  open: { title:'在桌面端打开仓库', steps:[
    '在 Mac 上启动 GitControl，点击「打开文件夹」。',
    '选择本地 Git 仓库即可查看提交时间线。选择普通父目录则会进入多仓巡检。'
  ]},
  history: { title:'追踪提交历史', steps:[
    '在「提交时间线」选择要浏览的分支。要给记录列表留出更多空间，可以收起「提交活动」。',
    '按 Tab 进入记录列表，上下方向键选择记录，回车进入详情。有引用时，右方向键可查看分支和标签。',
    '点击文件名查看逐行差异。按 ⌘P 可按项目名、目录、提交说明、分支名或短哈希搜索。'
  ]},
  review: { title:'审阅工作区改动', steps:[
    '打开仓库后，进入「工作区改动」，按已暂存、未暂存或未跟踪查看文件。',
    '点击文件名阅读差异。键盘可用上下方向键逐行阅读、左右选择旧版或新版，回车查看来源，Tab 离开。',
    '勾选要提交的改动。展开「已选」核对完整清单，可直接移出被筛选隐藏的改动。',
    '写下中文说明并核对目标分支。点击「提交所选改动」，或在说明框中按 ⌘Enter 提交。'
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
  sync: { title:'核对待推送提交', steps:[
    '点顶栏的推送状态，或在「仓库菜单」打开「推送预览」。',
    '核对检出的分支、目标远端和提交列表后，再确认推送。'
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
  folderArtwork, gitCommands, guideKey:'open', choosingFolder:false,
  guideTopics:Object.entries(guides).map(([key, guide])=>({key, title:guide.title})),
  get currentGuide(){ return guides[this.guideKey]; },
  get atLibrary(){ return this.s.mode==='library' || (!this.project && !this.loadingProjects); },
  get workflowBusy(){ return this.choosingFolder || this.loadingProjects || (!!this.project && !this.s.repo && !this.s.error); },
  openGuide(key){
    this.menu=false;
    this.guideKey=key;
    this.$refs.guideDialog.showModal();
  },
  openWorkspaceGuide(){
    const {mode, tool, repo} = this.s;
    let topic = 'open';
    if (!this.atLibrary && this.project) {
      if (mode === 'tools') topic = tool;
      else if (repo?.kind === 'folder') topic = 'portfolio';
      else if (this.active) topic = mode;
    }
    // Closing the dialog should return to a visible trigger after the menu closes.
    this.$refs.more.focus();
    this.openGuide(guides[topic] ? topic : 'open');
  },
  copying:'', copied:'',
  async copyText(text){
    if (!text || this.copying) return;
    clearTimeout(copyReset);
    this.copied='';
    this.copying=text;
    try {
      await navigator.clipboard.writeText(text);
      this.copied=text;
      copyReset=setTimeout(()=>{ this.copied=''; },1600);
    } catch {
      this.report('无法写入剪贴板，请重试或手动复制。'+text);
    } finally {
      this.copying='';
    }
  },
  navigateTo(view){
    this.menu=false;
    if (view==='library')this.reportOpen=false;
    if (view==='library' && this.atLibrary) return;
    const requiresProject = view === 'terminal' || view === 'chat';
    const available = view==='portfolio' ? this.s.repo?.kind==='folder' :
      requiresProject ? !!this.project : this.active;
    if (view !== 'library' && !available) {
      if (['history','review','portfolio'].includes(view)) {
        return this.addProject(view);
      }
      this.openGuide(view);
      return;
    }
    if (view==='operations')return this.openOperations();
    if (view==='compare')return this.openComparison();
    if (view==='fileHistory')return this.openFileHistory();
    if (view==='github')return this.openGithub();
    if (view==='chat')return this.toggleChat();
    if (view==='terminal') { this.toggleTerminal(); return; }
    const change=()=>{
      if (view==='library') {
        if (this.s.mode==='history' && this.active) this.saveTimelinePosition();
        if (this.s.mode==='review') this.saveReviewPosition();
        this.s.mode='library';
      } else if (view==='history') this.openTimeline();
      else if (view==='review') this.openReview();
      else if (view==='portfolio') this.s.mode='history';
      else if (view==='snapshots') this.showSnapshots();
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
