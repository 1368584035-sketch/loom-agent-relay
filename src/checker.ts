export function checkArtifact(markdown: string, review: boolean) {
  const source = markdown.replace(/^[ \t]*(?:`{3,}|~{3,}).*$/gm, "");
  const characters = [...source.replace(/[\s`*_#~>|-]/g, "")].length;
  const conclusions = new Set<string>();
  let fence: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    const conclusion = /^结论[：:]\s*(通过|需修订)\s*$/.exec(
      line.replace(/^ {0,3}#{1,4}\s*/, "").replace(/\*\*|__/g, "").trim(),
    );
    if (conclusion) conclusions.add(conclusion[1]);
  }
  const reason = review && conclusions.size !== 1
    ? conclusions.size ? "核对结果同时写了「通过」和「需修订」，请确认结论后重试。"
      : "核对结果缺少「通过」或「需修订」结论，请确认后重试。"
    : characters < 20 ? "产物少于 20 个有效字符，请补充正文后再交接。" : undefined;
  const verdict = review && !reason ? conclusions.has("通过") ? "pass" as const : "block" as const : undefined;
  return { characters, reason, verdict };
}

export function checkMaterials(characters: number) {
  return { characters, nearContextLimit: characters > 120_000, passed: characters <= 180_000 };
}

export function extractDecisionOptions(markdown: string) {
  const options: Array<{ title: string; detail: string }> = [];
  let found = false;
  let fence: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (found) break;
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    if (!found) { found = /^待拍板[：:]\s*\S/.test(line); continue; }
    if (!line.trim() && !options.length) continue;
    const option = /^ {0,3}- \[ \]\s+([^：:]+)[：:]\s*(\S.*)$/.exec(line);
    if (!option) break;
    options.push({ title: option[1].trim(), detail: option[2].trim() });
    if (options.length === 6) break;
  }
  return options;
}
