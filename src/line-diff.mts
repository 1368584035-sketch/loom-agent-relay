export type DiffLine = { text: string; type: "same" | "added" | "removed"; before?: number; after?: number };

export function diffLines(before: string, after: string): DiffLine[] | undefined {
  const lines = (source: string) => source.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  const old = lines(before);
  const next = lines(after);
  if (old.length > 2000 || next.length > 2000) return;
  const width = next.length + 1;
  const table = new Uint16Array((old.length + 1) * width);
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      const index = i * width + j;
      table[index] = old[i] === next[j] ? 1 + table[index + width + 1] :
        Math.max(table[index + width], table[index + 1]);
    }
  }
  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      result.push({ type: "same", text: old[i], before: ++i, after: ++j });
    } else if (i < old.length && (j === next.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      result.push({ type: "removed", text: old[i], before: ++i });
    } else result.push({ type: "added", text: next[j], after: ++j });
  }
  return result;
}

export function foldUnchanged(lines: DiffLine[]) {
  const groups: Array<{ lines: DiffLine[]; folded: boolean }> = [];
  for (let index = 0; index < lines.length;) {
    const start = index++;
    const unchanged = lines[start].type === "same";
    while (index < lines.length && (lines[index].type === "same") === unchanged) index++;
    groups.push({ lines: lines.slice(start, index), folded: unchanged && index - start > 6 });
  }
  return groups;
}
