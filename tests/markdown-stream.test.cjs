const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { renderRelayMarkdown, streamRelayMarkdown, splitMarkdownBlocks } = require("../dist/markdown.mjs");

class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.attrs = {}; }
  append(...items) {
    for (const child of items.flatMap(item => item instanceof Fragment ? item.children.slice() : [item])) {
      if (child instanceof Element) {
        child.parentNode?.removeChild(child);
        child.parentNode = this;
      }
      if (child !== "") this.children.push(child);
    }
  }
  removeChild(child) {
    this.children.splice(this.children.indexOf(child), 1);
    child.parentNode = undefined;
  }
  replaceChildren(...items) {
    for (const item of this.children) if (item instanceof Element) item.parentNode = undefined;
    this.children.length = 0;
    this.append(...items);
  }
  set textContent(text) { this.replaceChildren(text); }
  setAttribute(key, value) { this.attrs[key] = value; }
  createTHead() { return this.add("thead"); }
  createTBody() { return this.add("tbody"); }
  insertRow() { return this.add("tr"); }
  insertCell() { return this.add("td"); }
  add(tag) { const e = document.createElement(tag); this.append(e); return e; }
  matches(selector) {
    return selector.split(", ").some(token => token.startsWith(".") ?
      this.className?.split(" ").includes(token.slice(1)) : this.tagName === token);
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => child instanceof Element ?
      [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)] : []);
  }
  focus() { document.activeElement = this; }
  toJSON() {
    return [this.tagName, this.className, this.tabIndex, this.start, this.scope, this.dataset, this.attrs, this.children];
  }
}
class Fragment extends Element {}
class OrderedList extends Element {}
global.HTMLElement = Element;
global.HTMLOListElement = OrderedList;
global.document = {
  activeElement: null,
  getSelection: () => null,
  createElement: tag => tag === "ol" ? new OrderedList(tag) : new Element(tag),
  createDocumentFragment: () => new Fragment("fragment"),
};

test("blocks identify partially written fences, nested lists, and tables", () => {
  const source = "# 标题\n\n- 第一项\n  - 子内容\n\n| a | b |\n| --- | --- |\n|\\| | 2 |\n\n```ts\nlet result";
  const blocks = splitMarkdownBlocks(source);
  assert.deepEqual(blocks.map(block => block.kind), ["heading", "list", "table", "fence"]);
  assert.equal(blocks.at(-1).unclosed, true);
  assert.equal(splitMarkdownBlocks(source + "\n```").at(-1).unclosed, false);
  const document = new Element("document");
  renderRelayMarkdown(source, document);
  assert.equal(document.children[1].children[0].children[1].tagName, "ul");
  assert.equal(document.querySelectorAll("th").length, 2);
  assert.equal(document.querySelectorAll("pre")[0].children[0].children[0], "let result");
});

test("research report prefixes render identically and preserve stable nodes", () => {
  const sample = fs.readFileSync(path.join(__dirname, "../../tasks/04-第四轮优化/01-gemini-research.md"), "utf8");
  const source = "# 首段\n\n首段正文与 \\* 转义。\n\n```txt\n测试 <b>\n```\n\n- 条目\n  - 内层\n\n" + sample;
  const full = new Element("full");
  const streamed = new Element("full");
  let stable;
  let iterations = 0;
  for (let index = 1; ; index = Math.min(source.length, index + (iterations * 7) % 17 + 1)) {
    const prefix = source.slice(0, index);
    streamRelayMarkdown(prefix, streamed);
    renderRelayMarkdown(prefix, full);
    assert.equal(JSON.stringify(streamed), JSON.stringify(full), "prefix " + index);
    if (index > 200) {
      stable ??= streamed.children.slice(0, 3);
      stable.forEach((node, offset) => assert.equal(streamed.children[offset], node));
    }
    iterations++;
    if (index === source.length) break;
  }
  assert.ok(iterations > 1000);
});
