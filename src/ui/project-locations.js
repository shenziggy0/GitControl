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

export function projectSearchHits(projects, query) {
  const q = searchable(query.trim());
  const hits = [];
  for (const project of projects) {
    if (!searchable('项目 ' + project.name).includes(q) && !searchable(project.path).includes(q)) continue;
    hits.push({key:'project/'+project.id, kind:'项目', label:project.name, location:project.location,
      project:project.id, path:project.path});
    if (hits.length === 12) break;
  }
  return hits;
}
