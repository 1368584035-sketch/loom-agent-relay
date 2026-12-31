import { markdownCache as streamCache } from "./ui/state.mjs";

const inlineTokens = /(!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\))|(`+)(.+?)\3(?!`)|(\*\*\*|___|\*\*|__|\*|_)(?=\S)(.+?)(?<=\S)\5(?![*_])|\\([\\*_|`])|(<(?:!--[^]*?--|[!?/]?[A-Za-z][^<>\n]*)>)/g;
const fenceStart = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const listItem = /^(\s*)([-+*]|\d+[.)])[\t ]+(.+)$/;
const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*$/;
const rule = /^ {0,3}(?:(?:-[\t ]*){3,}|(?:\*[\t ]*){3,}|(?:_[\t ]*){3,})$/;

function markdownInline(parent: HTMLElement, input: string, depth = 0) {
  if (depth >= 6) { parent.append(input); return; }
  let offset = 0;
  for (const match of input.matchAll(inlineTokens)) {
    parent.append(input.slice(offset, match.index));
    offset = match.index + match[0].length;
    if (match[1]) {
      markdownInline(parent, match[2], depth + 1);
    } else if (match[3]) {
      const code = document.createElement("code");
      code.textContent = match[4];
      parent.append(code);
    } else if (match[5]) {
      const mark = document.createElement(match[5].length === 1 ? "em" : "strong");
      if (match[5].length === 3) {
        const emphasis = document.createElement("em");
        markdownInline(emphasis, match[6], depth + 1);
        mark.append(emphasis);
      } else markdownInline(mark, match[6], depth + 1);
      parent.append(mark);
    } else parent.append(match[7] || match[8]);
  }
  parent.append(input.slice(offset));
}

function tableCells(line: string) {
  const cells: string[] = [];
  let cell = "";
  let inCode = "";
  const value = line.trim();
  for (let index = value.startsWith("|") ? 1 : 0; index < value.length; index++) {
    const char = value[index];
    if (char === "\\" && index + 1 < value.length) {
      cell += char + value[++index];
    } else if (char === "`") {
      const symbols = /^`+/.exec(value.slice(index))![0];
      inCode = !inCode ? symbols : inCode === symbols ? "" : inCode;
      cell += symbols;
      index += symbols.length - 1;
    } else if (char === "|" && !inCode) {
      cells.push(cell.trim());
      cell = "";
      if (index === value.length - 1) return cells;
    } else cell += char;
  }
  return [...cells, cell.trim()];
}

type MarkdownLine = { text: string; raw: string };

type BlockKind = "fence" | "heading" | "rule" | "quote" | "list" | "table" | "paragraph";
type MarkdownBlock = { kind: BlockKind; start: number; end: number; unclosed?: boolean };
type RenderedBlock = { raw: string; nodes: Node[] };
export type StreamCache = { source: string; headingOffset: number; blocks: RenderedBlock[] };

function markdownLines(source: string): MarkdownLine[] {
  return (source.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) || []).filter(Boolean)
    .map(raw => ({ raw, text: raw.replace(/(?:\r\n|\n|\r)$/, "") }));
}

function* scanBlocks(lines: MarkdownLine[], depth: number): Generator<MarkdownBlock> {
  const textAt = (index: number) => lines[index]?.text ?? "";
  const isTable = (index: number) => {
    const current = textAt(index);
    const next = textAt(index + 1);
    if (!current.includes("|") || !next.includes("|")) return false;
    const definitions = tableCells(next);
    return definitions.length === tableCells(current).length && definitions.every(cell => /^:?-{3,}:?$/.test(cell));
  };
  const startsBlock = (index: number) => {
    const text = textAt(index);
    return !text.trim() || fenceStart.test(text) || heading.test(text) || rule.test(text) ||
      /^ {0,3}>/.test(text) || listItem.test(text) || isTable(index);
  };

  for (let index = 0; index < lines.length;) {
    const start = index;
    const text = textAt(index++);
    if (!text.trim()) continue;
    const fence = fenceStart.exec(text);
    if (fence) {
      const closing = new RegExp("^ {0,3}" + fence[1][0] + "{" + fence[1].length + ",}\\s*$");
      while (index < lines.length && !closing.test(textAt(index))) index++;
      const unclosed = index === lines.length;
      if (!unclosed) index++;
      yield { kind: "fence", start, end: index, unclosed };
    } else if (heading.test(text)) yield { kind: "heading", start, end: index };
    else if (rule.test(text)) yield { kind: "rule", start, end: index };
    else if (depth < 5 && /^ {0,3}>/.test(text)) {
      while (index < lines.length && /^ {0,3}>/.test(textAt(index))) index++;
      yield { kind: "quote", start, end: index };
    } else if (depth < 5 && listItem.test(text)) {
      const first = listItem.exec(text)!;
      const indentation = first[1].length;
      const ordered = /^\d/.test(first[2]);
      index = start;
      while (index < lines.length) {
        const item = listItem.exec(textAt(index));
        if (!item || item[1].length !== indentation || /^\d/.test(item[2]) !== ordered) break;
        index++;
        while (index < lines.length && textAt(index).trim() &&
          /^\s*/.exec(textAt(index))![0].length > indentation) index++;
      }
      yield { kind: "list", start, end: index };
    } else if (isTable(start)) {
      index++;
      while (index < lines.length && textAt(index).includes("|") &&
        !fenceStart.test(textAt(index)) && !heading.test(textAt(index))) index++;
      yield { kind: "table", start, end: index };
    } else {
      while (index < lines.length && !startsBlock(index)) index++;
      yield { kind: "paragraph", start, end: index };
    }
  }
}

export function splitMarkdownBlocks(source: string) {
  const lines = markdownLines(source);
  return [...scanBlocks(lines, 0)].map(block => ({
    ...block, raw: lines.slice(block.start, block.end).map(line => line.raw).join(""),
  }));
}

export function markdownOutline(source: string) {
  const lines = markdownLines(source);
  return [...scanBlocks(lines, 0)].flatMap(block => {
    if (block.kind !== "heading") return [];
    const title = heading.exec(lines[block.start].text)!;
    return title[1].length <= 3 ? [{ level: title[1].length, text: title[2] }] : [];
  });
}

function renderBlock(lines: MarkdownLine[], block: MarkdownBlock, depth: number, offset: number): HTMLElement {
  const { start, end, kind } = block;
  const text = lines[start].text;
  if (kind === "fence") {
    const fence = fenceStart.exec(text)!;
    const code = document.createElement("code");
    code.textContent = lines.slice(start + 1, end - Number(!block.unclosed)).map(line => line.raw).join("");
    const pre = document.createElement("pre");
    pre.tabIndex = 0;
    pre.append(code);
    const wrapper = document.createElement("div");
    wrapper.className = "markdown-code";
    const toolbar = document.createElement("div");
    toolbar.className = "markdown-code-toolbar";
    const language = document.createElement("span");
    language.textContent = fence[2].trim().split(/\s+/)[0] || "代码";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "quiet copy-code";
    copy.dataset.action = "copy-code";
    copy.setAttribute("aria-label", "复制代码");
    copy.textContent = "复制";
    toolbar.append(language, copy);
    wrapper.append(toolbar, pre);
    return wrapper;
  }
  if (kind === "heading") {
    const title = heading.exec(text)!;
    const element = document.createElement("h" + Math.min(6, title[1].length + offset));
    markdownInline(element, title[2]);
    return element;
  }
  if (kind === "rule") return document.createElement("hr");
  if (kind === "quote") {
    const quote = lines.slice(start, end).map(line => {
      const marker = /^ {0,3}> ?/.exec(line.text)![0].length;
      return { text: line.text.slice(marker), raw: line.raw.slice(marker) };
    });
    const wrapper = document.createElement("blockquote");
    renderBlocks(quote, wrapper, depth + 1, offset);
    return wrapper;
  }
  if (kind === "list") {
    const first = listItem.exec(text)!;
    const ordered = /^\d/.test(first[2]);
    const list = document.createElement(ordered ? "ol" : "ul");
    if (list instanceof HTMLOListElement) list.start = Math.min(2147483647, parseInt(first[2], 10));
    const indentation = first[1].length;
    for (let index = start; index < end;) {
      const item = listItem.exec(lines[index++].text)!;
      const element = document.createElement("li");
      markdownInline(element, item[3]);
      const children: MarkdownLine[] = [];
      while (index < end && /^\s*/.exec(lines[index].text)![0].length > indentation) {
        const child = lines[index++];
        const remove = Math.min(indentation + 2, /^\s*/.exec(child.text)![0].length);
        children.push({ text: child.text.slice(remove), raw: child.raw.slice(remove) });
      }
      renderBlocks(children, element, depth + 1, offset);
      list.append(element);
    }
    return list;
  }
  if (kind === "table") {
    const headers = tableCells(text);
    const table = document.createElement("table");
    const row = table.createTHead().insertRow();
    for (const label of headers) {
      const cell = document.createElement("th");
      cell.scope = "col";
      markdownInline(cell, label);
      row.append(cell);
    }
    const body = table.createTBody();
    for (let index = start + 2; index < end; index++) {
      const cells = tableCells(lines[index].text);
      const data = body.insertRow();
      for (let column = 0; column < headers.length; column++) markdownInline(data.insertCell(), cells[column] ?? "");
    }
    const wrapper = document.createElement("div");
    wrapper.className = "markdown-table";
    wrapper.tabIndex = 0;
    wrapper.append(table);
    return wrapper;
  }
  const element = document.createElement("p");
  markdownInline(element, lines.slice(start, end).map(line => line.text).join("\n"));
  return element;
}

function renderBlocks(lines: MarkdownLine[], parent: HTMLElement | DocumentFragment, depth: number, offset: number) {
  for (const block of scanBlocks(lines, depth)) parent.append(renderBlock(lines, block, depth, offset));
}

export function streamRelayMarkdown(source: string, container: HTMLElement) {
  const prior = streamCache.get(container);
  if (prior?.source === source && prior.headingOffset === 2) return;
  const previous = prior?.headingOffset === 2 ? prior.blocks : [];
  const lines = markdownLines(source);
  const blocks = [...scanBlocks(lines, 0)].map(block => ({
    ...block, raw: lines.slice(block.start, block.end).map(line => line.raw).join(""),
  }));
  let matched = 0;
  while (matched < previous.length && blocks[matched]?.raw === previous[matched].raw) matched++;
  const retained = matched === blocks.length && matched === previous.length || blocks.at(-1)?.unclosed
    ? matched : Math.max(0, matched - 2);
  const next = previous.slice(0, retained);
  const fragment = document.createDocumentFragment();
  for (const block of blocks.slice(retained)) {
    const node = renderBlock(lines, block, 0, 2);
    fragment.append(node);
    next.push({ raw: block.raw, nodes: [node] });
  }
  if (!prior || prior.headingOffset !== 2) container.replaceChildren(fragment);
  else {
    const controls = "pre, .markdown-table, .copy-code";
    const removed = previous.slice(retained).flatMap(block => block.nodes);
    const previousControls = removed.flatMap(node => node instanceof HTMLElement ? [...node.querySelectorAll<HTMLElement>(controls)] : []);
    const focused = previousControls.indexOf(document.activeElement as HTMLElement);
    const horizontal = removed.flatMap(node => node instanceof HTMLElement
      ? [...node.querySelectorAll<HTMLElement>("pre, .markdown-table")].map(control => control.scrollLeft) : []);
    const selection = document.getSelection();
    // Updating sibling nodes preserves ranges in the retained blocks.
    for (const node of removed) node.parentNode?.removeChild(node);
    container.append(fragment);
    const added = next.slice(retained).flatMap(block => block.nodes);
    const newControls = added.flatMap(node => node instanceof HTMLElement ? [...node.querySelectorAll<HTMLElement>(controls)] : []);
    newControls.filter(control => control.matches("pre, .markdown-table")).forEach((control, index) => {
      if (horizontal[index]) control.scrollLeft = horizontal[index];
    });
    if (focused !== -1 && (!selection || selection.isCollapsed)) newControls[focused]?.focus({ preventScroll: true });
  }
  streamCache.set(container, { source, headingOffset: 2, blocks: next });
}

export function renderRelayMarkdown(source: string, container: HTMLElement, headingOffset = 2) {
  const prior = streamCache.get(container);
  if (prior?.source === source && prior.headingOffset === headingOffset) return;
  const active = document.activeElement;
  const controls = "pre, .markdown-table, .copy-code";
  const previousControls = [...container.querySelectorAll<HTMLElement>(controls)];
  const focused = previousControls.findIndex(control => control === active);
  const horizontal = [...container.querySelectorAll<HTMLElement>("pre, .markdown-table")].map(control => control.scrollLeft);
  const lines = markdownLines(source);
  const contents = document.createDocumentFragment();
  const blocks: RenderedBlock[] = [];
  for (const block of scanBlocks(lines, 0)) {
    const node = renderBlock(lines, block, 0, headingOffset);
    contents.append(node);
    blocks.push({ raw: lines.slice(block.start, block.end).map(line => line.raw).join(""), nodes: [node] });
  }
  container.replaceChildren(contents);
  streamCache.set(container, { source, headingOffset, blocks });
  container.querySelectorAll<HTMLElement>("pre, .markdown-table").forEach((control, index) => {
    control.scrollLeft = horizontal[index] ?? 0;
  });
  if (focused >= 0) {
    const control = container.querySelectorAll<HTMLElement>(controls)[focused];
    if (control) control.focus({ preventScroll: true });
    else container.focus({ preventScroll: true });
  }
}
