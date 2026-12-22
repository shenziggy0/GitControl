const searchable = text => text.normalize('NFC').toLowerCase();

// Count path suffixes by whole components so that tools/api and devtools/api stay distinct.
export function projectLocations(projects) {
  const suffixCounts = new Map();
  const nameCounts = new Map();
  const rows = projects.map(project => {
    const parts = project.path.split('/').filter(Boolean);
    const suffixes = [];
    let suffix = '';
    for (let i = parts.length - 1; i >= 0; i--) {
      suffix = suffix ? parts[i] + '/' + suffix : parts[i];
      suffixes.push(suffix);
      const key = searchable(suffix);
      suffixCounts.set(key, (suffixCounts.get(key) || 0) + 1);
    }
    const name = searchable(project.name);
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    return {project, name, suffixes};
  });
  return rows.map(({project, name, suffixes}) => {
    const duplicate = nameCounts.get(name) > 1;
    const location = duplicate
      ? suffixes.find(path => suffixCounts.get(searchable(path)) === 1) || project.path
      : suffixes[1] || project.path;
    return {...project, location, displayName:duplicate ? location : project.name};
  });
}

export function projectSearchHits(projects, query, limit=12) {
  const q = searchable(query.trim());
  const hits = [];
  for (const project of projects) {
    if (!searchable('项目 ' + project.name).includes(q) && !searchable(project.path).includes(q)) continue;
    hits.push({key:'project/'+project.id, kind:'项目', label:project.name, location:project.location,
      project:project.id, path:project.path});
    if (hits.length === limit) break;
  }
  return hits;
}

// Keep the empty picker useful for switching projects. Once typing starts,
// rank the active scope before incidental matches in shared parent paths.
export function workspaceSearchHits(view, limit=12) {
  const q = searchable(view.query.trim());
  const projects = projectSearchHits(view.listedProjects, q, limit);
  if (view.searchScope === 'all') {
    if(view.searchRepository)return view.crossHits.filter(hit=>hit.path===view.searchRepository).slice(0,limit);
    // Cross-repository results have already been sorted by SHA and location.
    const byHash = hit => !!q && hit.commit?.sha.startsWith(q);
    const named = hit => searchable('项目 ' + hit.label).includes(q);
    return [
      ...view.crossHits.filter(byHash), ...projects.filter(named),
      ...view.crossHits.filter(hit => !byHash(hit)), ...projects.filter(hit => !named(hit))
    ].slice(0, limit);
  }
  const hits = q ? [] : projects;
  if (hits.length === limit) return hits;
  const shaQuery = /^[a-f0-9]{4,64}$/.test(q);
  const commitHit = commit => ({key:commit.sha, label:commit.subject, kind:commit.sha.slice(0, 7), commit});
  if (shaQuery) {
    for (const commit of view.s.all) {
      if (commit.sha.startsWith(q)) hits.push(commitHit(commit));
      if (hits.length === limit) return hits;
    }
  }
  for (const ref of view.refs) {
    const kind = ref.kind === 'local' ? '本地' : '云端';
    if (searchable(kind + ' ' + ref.name).includes(q)) hits.push({key:ref.kind+'/'+ref.name, label:ref.name, kind, ref});
    if (hits.length === limit) return hits;
  }
  for (const commit of view.s.all) {
    if (shaQuery && commit.sha.startsWith(q)) continue;
    if (searchable(commit.sha.slice(0, 7) + ' ' + commit.subject).includes(q)) hits.push(commitHit(commit));
    if (hits.length === limit) return hits;
  }
  return q ? hits.concat(projects).slice(0, limit) : hits;
}
