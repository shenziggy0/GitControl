export const LANE_WIDTH = 14;
export const ROW_HEIGHT = 54;
export const PADDING_LEFT = 10;

export function computeGraphLayout(commits, initialState) {
  // Active parent SHAs occupying each visual lane column
  const lanes = initialState?.lanes ? [...initialState.lanes] : [];
  const rows = [];
  let maxCols = 1;

  for (let rowIndex = 0; rowIndex < commits.length; rowIndex++) {
    const commit = commits[rowIndex];
    const sha = commit.sha;
    const parents = (commit.parents || "")
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    // Snapshot incoming active lanes before mutating for this commit
    const incoming = [...lanes];

    // Find which lane is expecting this commit
    let col = lanes.indexOf(sha);
    if (col === -1) {
      col = lanes.indexOf(null);
      if (col === -1) {
        col = lanes.length;
        lanes.push(sha);
      } else {
        lanes[col] = sha;
      }
    }

    const incomingCols = [];
    for (let i = 0; i < incoming.length; i++) {
      if (incoming[i] !== null) {
        incomingCols.push({
          col: i,
          sha: incoming[i],
          isTarget: incoming[i] === sha,
        });
      }
    }

    // Update lanes for next row: replace this commit's slot(s) with its parents
    const mergeSources = [];
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i] === sha) {
        if (i !== col) {
          mergeSources.push(i);
          lanes[i] = null;
        }
      }
    }

    const edgesToNext = [];
    if (parents.length === 0) {
      lanes[col] = null;
    } else {
      // First parent continues straight down in the same lane if not already active elsewhere
      const firstParent = parents[0];
      const existingFirst = lanes.indexOf(firstParent);
      if (existingFirst !== -1 && existingFirst !== col) {
        edgesToNext.push({ fromCol: col, toCol: existingFirst, colorCol: col });
        lanes[col] = null;
      } else {
        lanes[col] = firstParent;
        edgesToNext.push({ fromCol: col, toCol: col, colorCol: col });
      }

      // Additional merge parents branch into existing or new lanes
      for (let p = 1; p < parents.length; p++) {
        const parentSha = parents[p];
        let pCol = lanes.indexOf(parentSha);
        if (pCol === -1) {
          pCol = lanes.indexOf(null);
          if (pCol === -1) {
            pCol = lanes.length;
            lanes.push(parentSha);
          } else {
            lanes[pCol] = parentSha;
          }
        }
        edgesToNext.push({ fromCol: col, toCol: pCol, colorCol: pCol });
      }
    }

    // Trim trailing null lanes cleanly
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }

    const outgoing = [...lanes];
    const rowCols = Math.max(col + 1, incoming.length, outgoing.length, 1);
    if (rowCols > maxCols) maxCols = rowCols;

    rows.push({
      commit,
      col,
      incomingCols,
      mergeSources,
      edgesToNext,
      outgoing,
      isMerge: parents.length > 1,
      isRoot: parents.length === 0,
    });
  }

  return {
    rows,
    maxCols: Math.min(maxCols, 6),
    lanes: [...lanes],
  };
}
