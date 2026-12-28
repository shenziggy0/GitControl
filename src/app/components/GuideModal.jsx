import { Modal } from "glisse";

const STEPS = [
  {
    title: "打开项目",
    text: "侧栏「仓库」打开 Git 仓库，「目录」打开父目录工作区；父目录页会自动扫描两层内的子仓库并支持逐个登记打开。",
  },
  {
    title: "仓库管理",
    text: "在「更多操作 → 管理仓库…」中置顶项目或设置分组；侧栏会按置顶、分组排列，总览与开发报告也支持按分组筛选。",
  },
  {
    title: "变更与提交",
    text: "在「变更」页查看已暂存、未暂存、未跟踪和冲突文件，点击文件名阅读差异；勾选文件并填写提交说明，按提交按钮或 ⌘Enter 提交。",
  },
  {
    title: "推送与同步",
    text: "点「推送预览」核对分支、目标地址和提交列表后再确认推送；拉取、合并、变基等在「操作」页完成。",
  },
  {
    title: "历史与版本对比",
    text: "在「历史」页查看所有本地与远端分支的提交拓扑，点击提交查看文件与逐行差异；可对比任意两个版本、查看单文件演进并预览恢复。",
  },
  {
    title: "安全操作与恢复",
    text: "「操作」页的所有写操作都先预览、再一次性确认；删除分支、标签、Stash 或工作树前会自动保存恢复点，可从「本地恢复点」找回。",
  },
  {
    title: "快照",
    text: "在做高风险改动前可在「操作」页创建工作区快照，之后查看快照与当前内容的差异并恢复单个文件。",
  },
  {
    title: "AI 与终端",
    text: "右下角或顶栏可随时打开悬浮 AI 问答与终端，二者都不会遮挡页面操作。AI 审查、提交说明、行解释、报告总结与发布说明都会先展示待发送资料，确认后才发送。终端按项目保留独立 shell，最小化不会中断会话。",
  },
  {
    title: "搜索与快捷键",
    text: "⌘K 或 ⌘P 打开快速搜索，可切换「当前仓库 / 所有项目」；⌘⌥G 全局快捷键可在「更多操作」菜单开关；提交说明框内 ⌘Enter 可直接提交。",
  },
];

export function GuideModal({ open, onOpenChange }) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="工作流指南"
      size="md"
    >
      <div className="gc-stack">
        {STEPS.map((step, index) => (
          <section key={step.title} className="gc-card gc-card-padded">
            <h2 className="gc-card-title">
              {index + 1}. {step.title}
            </h2>
            <div className="gc-card-subtitle" style={{ marginTop: 6 }}>
              {step.text}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}
