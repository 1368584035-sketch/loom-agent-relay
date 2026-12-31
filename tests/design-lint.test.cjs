const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const source = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const css = source("ui/style.css").replace(/\/\*[\s\S]*?\*\//g, "");
const palette = new Map([...source("DESIGN.md").matchAll(/^\| ([a-z-]+) \| (#[a-f\d]{6}) \| (#[a-f\d]{6}) \|$/gim)]
  .map(([, name, light, dark]) => ["--" + name, [light, dark].map(value => value.toLowerCase())]));
function readRules(text, scopes = []) {
  const rules = [];
  let depth = 0;
  let start = 0;
  let selector;
  let openAt;
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}]/g)) {
    if (match[0] === "{" && depth++ === 0) {
      selector = text.slice(start, match.index).trim();
      openAt = match.index + 1;
    } else if (match[0] === "}" && --depth === 0) {
      const body = text.slice(openAt, match.index);
      if (/^@(?:media|starting-style|keyframes)\b/.test(selector)) rules.push(...readRules(body, [...scopes, selector]));
      else rules.push({ selector, body, scopes });
      start = match.index + 1;
    }
  }
  return rules;
}
const declarations = readRules(css).flatMap(({ selector, body, scopes }) => body.split(";").flatMap(line => {
  const declaration = line.trim().match(/^([\w-]+):\s*(.+)$/s);
  return declaration ? [{ selector, scopes, property: declaration[1], value: declaration[2].trim() }] : [];
}));
const variables = Map.groupBy(declarations.filter(({ property }) => property.startsWith("--")), item => item.property);
const dimensions = /^(?:--(?:space|reading|size|radius|aside|side|rail-width)|(?:(?:min|max)-)?(?:width|height|inline-size|block-size)|(?:margin|padding|gap|row-gap|column-gap|inset|top|right|bottom|left|border-radius|grid-template-(?:rows|columns)|flex-basis)(?:-|$))/;
const length = /-?(?:\d*\.)?\d+px\b/g;
const color = /#[\da-f]{3,8}\b/gi;

function expand(value, seen = new Set()) {
  return value.replace(/var\((--[\w-]+)\)/g, (expression, name) => {
    if (seen.has(name) || !variables.has(name)) return expression;
    return variables.get(name).map(entry => expand(entry.value, new Set([...seen, name]))).join(" ");
  });
}

test("layout and type use the documented grid and reading scale", () => {
  const bad = [];
  for (const { selector, property, value } of declarations) {
    const resolved = expand(value);
    const numbers = [...resolved.matchAll(length)].map(([unit]) => Number.parseFloat(unit));
    if (property === "font-size" || property === "line-height") {
      const allowed = property === "font-size" ? [12, 14, 16, 18, 24, 32, 36] : [16, 20, 24, 28, 32, 36, 40];
      if (numbers.some(n => !allowed.includes(n)) || /\d(?:r?em|%)/.test(resolved)) bad.push([selector, property, value]);
    }
    if (!dimensions.test(property) || property === "--reading-size" || selector === ".sr-only") continue;
    const svgBox = selector === ".icon use" && ["width", "height", "inline-size", "block-size"].includes(property);
    const windowControls = selector === ".toolbar" && property === "padding-inline-start" &&
      value === "max(var(--space-work), calc(88px - var(--panel-sidebar)))";
    const fractionalLayout = [...resolved.matchAll(/([\d.]+)%/g)].some(([, n]) => !["0", "100"].includes(n));
    if (numbers.some(n => n % 4 && !(svgBox && n === 18)) || fractionalLayout ||
        /\d(?:rem|em)\b/.test(resolved) || (!windowControls && /\bcalc\(/.test(resolved)))
      bad.push([selector, property, value]);
  }
  assert.deepEqual(bad, []);
});

test("palette, floating surfaces and motion follow the design tokens", () => {
  assert.equal(palette.size, 17);
  for (const [token, colors] of palette) {
    assert.deepEqual((variables.get(token) || []).map(({ value }) => value.toLowerCase()), colors, token);
  }
  const bad = [];
  const floating = ["dialog", ".mentions-surface", ".artifact-drawer", ".quote-popover", ".toast"];
  const bento = [".bento-card", ".role-card", ".compose-box", ".inspector-card", ".run", ".card", ".rail-pill", ".rail-foot"];
  const gradients = [];
  for (const { selector, scopes, property, value } of declarations) {
    const swatches = [...value.matchAll(color)].map(([hex]) => hex.toLowerCase());
    const inTheme = selector === ":root" && (scopes.length === 0 || scopes.join() === "@media (prefers-color-scheme: dark)");
    const neutralOverlay = inTheme && ["--scrim", "--shadow", "--card-shadow"].includes(property) &&
      /^rgb\((?:0 0 0|14 18 26|20 23 31) \/ (?:[1-9]|[1-5]\d)%\)$/.test(value);
    if (swatches.some(hex => !inTheme || !(palette.get(property) || []).includes(hex)) || (/\brgba?\(/i.test(value) && !neutralOverlay))
      bad.push([selector, property, value]);
    if (property === "box-shadow" && (value.includes(",") ||
      !(floating.includes(selector) && value.endsWith("var(--shadow)") ||
        bento.includes(selector) && value.endsWith("var(--card-shadow)")))) bad.push([selector, property, value]);
    if (/\b(?:linear|radial|conic)-gradient\(/.test(value)) gradients.push([selector, scopes, property, value]);
    if (/^(?:transition|animation)(?:-|$)/.test(property) &&
      /\b(?:linear|ease(?:-in|-out)?|steps|step-start|step-end)\b(?!-)/.test(value.replace(/ease-in-out/g, "")))
      bad.push([selector, property, value]);
    if (property === "background" && floating.includes(selector)) assert.equal(value, "var(--panel)");
    if (/^(?:transition|animation)(?:-|$)/.test(property) && /\b(?:dialog|mentions-surface|artifact-drawer|quote-popover)\b/.test(selector) &&
      !/::backdrop|\.settings-(?:body|header)/.test(selector) && /\b(?:opacity|all)\b/.test(value)) bad.push([selector, property, value]);
  }
  for (const selector of floating)
    assert.ok(declarations.some(entry => entry.selector === selector && entry.property === "background" && entry.value === "var(--panel)"), selector);
  const main = source("src/main.ts");
  assert.deepEqual(gradients, [[".workspace::before", [], "background",
    "radial-gradient(ellipse at 54% 0%, var(--mist), transparent 76%)"]]);
  for (const mode of ['[data-reduced-transparency="true"]', '[data-high-contrast="true"]', '(prefers-reduced-transparency: reduce)'])
    assert.ok(declarations.some(({ selector, scopes, property, value }) => selector.endsWith(".workspace::before") &&
      (selector.includes(mode) || scopes.some(scope => scope.includes(mode))) && property === "display" && value === "none"), mode);
  assert.doesNotMatch(css + main, /backdrop-filter|\bvibrancy\b/);
  assert.doesNotMatch(main, /(?:setBackgroundColor|backgroundColor)[^\n]*#[\da-f]{8}/i);
  assert.deepEqual(bad, []);
});

function luminance(hex) {
  return hex.slice(1).match(/../g).map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}

test("text, inputs and focus rings meet contrast in both themes", () => {
  const pairs = [
    ["ink", "panel", 4.5], ["muted", "panel", 4.5], ["muted", "surface", 4.5], ["muted", "sidebar", 4.5],
    ["muted", "mist", 4.5], ["on-accent", "accent", 4.5], ["on-signal", "signal", 4.5],
    ["signal", "panel", 4.5], ["success", "surface", 4.5],
    ["stroke", "panel", 3], ["stroke", "sidebar", 3], ["focus", "panel", 3],
    ["focus", "mist", 3], ["on-rail", "rail", 3],
  ];
  for (const [foreground, background, minimum] of pairs)
    for (const theme of [0, 1]) {
      const values = [foreground, background].map(name => luminance(palette.get("--" + name)[theme])).sort((a, b) => b - a);
      const ratio = (values[0] + 0.05) / (values[1] + 0.05);
      assert.ok(ratio >= minimum, foreground + " on " + background + " = " + ratio.toFixed(2) + " (theme " + theme + ")");
    }
});
