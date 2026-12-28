import { Button, Sheet, Switch } from "glisse";
import { Folder, FolderGit2, Plus, ScanSearch } from "lucide-react";

export function ProjectSwitcherSheet({
  open,
  onOpenChange,
  projects,
  selectedId,
  projectCounts,
  theme,
  onToggleTheme,
  onSelectProject,
  onOpenProject,
  onDiscover,
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="项目与设置"
      snapPoints={[0.62, 0.9]}
      closeButton
    >
      <div className="gc-stack" style={{ padding: "8px 4px 18px" }}>
        <div className="gc-card" style={{ boxShadow: "none" }}>
          <div className="gc-list">
            {projects.map((p) => {
              const info = projectCounts[p.id];
              const isSelected = p.id === selectedId;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`gc-list-row ${isSelected ? "is-active" : ""}`}
                  onClick={() => {
                    onSelectProject(p.id);
                    onOpenChange(false);
                  }}
                >
                  {p.gitExpected ? (
                    <FolderGit2 size={18} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Folder size={18} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <div className="gc-list-row-main">
                    <span className="gc-list-row-title">{p.name}</span>
                    <span className="gc-list-row-sub gc-mono">{p.path}</span>
                  </div>
                  {info?.files > 0 && (
                    <span
                      className={`gc-badge-count ${
                        info.conflict ? "is-conflict" : "is-changed"
                      }`}
                    >
                      {info.files}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="gc-row-actions">
          <Button
            icon={<Plus strokeWidth={1.75} />}
            onClick={() => {
              onOpenChange(false);
              onOpenProject("git");
            }}
          >
            打开仓库
          </Button>
          <Button
            icon={<ScanSearch strokeWidth={1.75} />}
            onClick={() => {
              onOpenChange(false);
              onDiscover();
            }}
          >
            发现项目
          </Button>
        </div>

        <div className="gc-card gc-card-padded" style={{ boxShadow: "none" }}>
          <div className="gc-theme-row" style={{ padding: 0 }}>
            <span>深色外观</span>
            <Switch
              aria-label="切换深色外观"
              checked={theme === "dark"}
              onCheckedChange={(checked) => onToggleTheme(checked ? "dark" : "light")}
            />
          </div>
        </div>
      </div>
    </Sheet>
  );
}
