export function combineReport(raw, { author = "all", dedupe = false } = {}) {
  if (!raw) return null;
  const seen = new Set();
  const allEntries = [];
  const rows = raw.rows.map((row) => {
    const entries = row.entries.filter(
      (entry) => author === "all" || entry.author === author
    );
    let count = 0;
    for (const entry of entries) {
      if (dedupe) {
        const key = `${row.common}\u0000${entry.sha}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      count += 1;
      allEntries.push({
        ...entry,
        projectName: row.project.name,
        common: row.common,
      });
    }
    return { ...row, count };
  });
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return { rows, total, allEntries };
}
