export function commitFileKind(file) {
  if (file?.kind) return file.kind;
  const plus = String(file?.plus ?? "");
  const minus = String(file?.minus ?? "");
  if (plus === "-" || minus === "-") return "M";
  const added = Number(plus) || 0;
  const removed = Number(minus) || 0;
  if (added > 0 && removed === 0) return "A";
  if (removed > 0 && added === 0) return "D";
  return "M";
}
