import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Node's type stripping does not handle TSX. Compile this leaf component in
// memory so we can test its actual rendered markup without a browser or server.
const componentUrl = new URL("../src/components/MarkdownContent.tsx", import.meta.url);
const source = readFileSync(componentUrl, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replace(/from "([^"]+)"/g, (_, name) => {
  const resolved = name.startsWith(".")
    ? new URL(name, componentUrl).href
    : import.meta.resolve(name);
  return `from ${JSON.stringify(resolved)}`;
});
const { default: MarkdownContent } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const render = (content, props = {}) => renderToStaticMarkup(React.createElement(MarkdownContent, { content, ...props }));

test("agent Markdown renders structure, code, tables, and evidence references", () => {
  const html = render("## Study plan\n\nA **focused** review [EV-ABC-V1-1].\n\n1. Read the passage\n2. Explain it\n\n```ts\nconst total = 2 < 3;\n```\n\n| Topic | Next step |\n| --- | --- |\n| IAM | Review |\n\n- [ ] Recall the concept");
  assert.match(html, /<h2>Study plan<\/h2>/);
  assert.match(html, /<strong>focused<\/strong>/);
  assert.match(html, /<ol>/);
  assert.match(html, /\[EV-ABC-V1-1\]/);
  assert.match(html, /<pre><code class="language-ts">const total = 2 &lt; 3;/);
  assert.match(html, /class="response-table-scroll"><table>/);
  assert.match(html, /<th>Topic<\/th>/);
  assert.match(html, /type="checkbox"/);
});

test("agent content cannot execute HTML, unsafe links, or load remote images", () => {
  const html = render('<script>alert(1)</script>\n\n[bad](javascript:alert%281%29)\n\n![Tracking image](https://example.com/tracker.png)\n\n[Reference](https://example.com/reference)');
  assert.doesNotMatch(html, /<script|javascript:|<img|src=/);
  assert.match(html, /Tracking image/);
  assert.match(html, /href="https:\/\/example.com\/reference" target="_blank" rel="noopener noreferrer"/);
});

test("plain text and literal code remain readable", () => {
  const html = render('A plain answer.\n\n`<script>` stays literal.');
  assert.match(html, /<p>A plain answer\.<\/p>/);
  assert.match(html, /<code>&lt;script&gt;<\/code>/);
});

test("mathematical Markdown renders KaTeX for $$, $, \\[...\\], and \\(...\\) while preserving currency", () => {
  const md = [
    "Inductive reactance is given by:",
    "",
    "$$X_L = 2\\pi f L$$",
    "",
    "Also consider \\(a^2 + b^2 = c^2\\) and display form:",
    "\\[f = \\frac{1}{T}\\]",
    "",
    "Budget ranges from $50 to $100 for lab parts.",
  ].join("\n");
  const html = render(md);
  assert.match(html, /class="katex"/);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /\$50 to \$100/);
});

test("safe local Studio images render as <img> while external and data URI images stay blocked", () => {
  const md = [
    "![Circuit Schematic](/api/images/file?id=img_abc12345)",
    "",
    "![Remote tracker](https://evil.example/pixel.png)",
    "",
    "![Inline data](data:image/png;base64,AAAA)",
  ].join("\n");
  const html = render(md);
  assert.match(html, /<img[^>]+src="\/api\/images\/file\?id=img_abc12345"/);
  assert.doesNotMatch(html, /evil\.example/);
  assert.doesNotMatch(html, /data:image\/png/);
  assert.match(html, /Remote tracker/);
  assert.match(html, /Inline data/);
});
