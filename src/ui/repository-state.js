// Git paths cannot contain NUL. One path may have both staged and unstaged edits.
const changeKey = file => file.group + '\0' + file.path;

export function unchangedSelection(selected, files) {
  if (!selected.length) return [];
  const versions = new Map(files.map(file => [changeKey(file), file.stamp]));
  return selected.filter(file => versions.get(changeKey(file)) === file.stamp);
}

// Selection edits replace the array, so all checkbox rows share one index.
const selections = new WeakMap();
export function isChangeSelected(selected, file) {
  let keys = selections.get(selected);
  if (!keys) {
    keys = new Set(selected.map(changeKey));
    selections.set(selected, keys);
  }
  return keys.has(changeKey(file));
}

// A request may return after a branch moved away and back to the same OID.
// Distinguish the attempts as well as their targets.
export function beginComparison(state, targets) {
  const key = JSON.stringify(targets);
  if (state.comparisonKey === key) return;
  state.comparisonKey = key;
  state.comparisonError = '';
  state.counts = {};
  const attempt = state.comparisonAttempt = (state.comparisonAttempt || 0) + 1;
  if (!targets.length) return;
  return {
    pairs: targets.map(([,a,b]) => [a,b]),
    succeed(counts) {
      if (state.comparisonAttempt !== attempt) return;
      state.counts = Object.fromEntries(targets.map(([name], i) => [name, counts[i]]));
    },
    fail(error) {
      if (state.comparisonAttempt !== attempt) return;
      state.comparisonKey = null;
      state.comparisonError = String(error);
    }
  };
}
