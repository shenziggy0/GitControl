export function projectMeta(settings, id) {
  const meta = settings?.projectMeta?.[id];
  return {
    pinned: Boolean(meta?.pinned),
    group: meta?.group || null,
  };
}

export function sortProjectsWithMeta(projects, settings) {
  return [...(projects || [])].sort((a, b) => {
    const ma = projectMeta(settings, a.id);
    const mb = projectMeta(settings, b.id);
    if (ma.pinned !== mb.pinned) return ma.pinned ? -1 : 1;
    const ga = ma.group || "";
    const gb = mb.group || "";
    if (ga !== gb) {
      if (!ga) return 1;
      if (!gb) return -1;
      return ga.localeCompare(gb, "zh-CN");
    }
    return (a.name || "").localeCompare(b.name || "", "zh-CN");
  });
}

export function groupProjects(projects, settings) {
  const pinned = [];
  const rest = [];
  for (const project of projects || []) {
    if (projectMeta(settings, project.id).pinned) pinned.push(project);
    else rest.push(project);
  }
  const groups = [];
  if (pinned.length > 0) {
    groups.push({
      group: "置顶",
      pinned: true,
      projects: sortProjectsWithMeta(pinned, settings),
    });
  }
  const map = new Map();
  for (const project of rest) {
    const { group } = projectMeta(settings, project.id);
    const key = group || "";
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(project);
  }
  groups.push(
    ...[...map.entries()]
      .map(([group, list]) => ({
        group,
        pinned: false,
        projects: sortProjectsWithMeta(list, settings),
      }))
      .sort((a, b) => {
        if (!a.group) return 1;
        if (!b.group) return -1;
        return a.group.localeCompare(b.group, "zh-CN");
      })
  );
  return groups;
}
