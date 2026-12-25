import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { AnswerText } = await server.ssrLoadModule("/src/features/workbench/AnswerText.tsx");
const render = (text) => renderToStaticMarkup(createElement(AnswerText, { text }));

test("Chinese emphasis closes after punctuation without a separating space", () => {
  const html = render("你可以通过**本次参考（References）**选择片段，再**「确认」**提交。");
  assert.match(html, /通过<strong>本次参考（References）<\/strong>选择/);
  assert.match(html, /再<strong>「确认」<\/strong>提交/);
  assert.doesNotMatch(html, /\*\*/);
});

test("emphasis works in lists, links and GFM tables alongside other markup", () => {
  const html = render("- 请*“核对”*后看[**说明 (Guide)**文档](https://example.org)\n\n| 结果 |\n| --- |\n| 从~~旧版~~到**新版（试用）**可用 |");
  assert.match(html, /<li>请<em>“核对”<\/em>/);
  assert.match(html, /<strong>说明 \(Guide\)<\/strong>文档<\/a>/);
  assert.match(html, /<td>从<del>旧版<\/del>到<strong>新版（试用）<\/strong>可用<\/td>/);
});

test("code, escaped stars and an unfinished reply keep their literal markers", () => {
  const html = render("`看**说明（A）**再试`\n\n~~~\n读**说明（B）**再试\n~~~\n\n\\*\\*原文\\*\\* 和**未完成");
  assert.ok(html.includes("<code>看**说明（A）**再试</code>"));
  assert.ok(html.includes("<pre><code>读**说明（B）**再试"));
  assert.ok(html.includes("**原文** 和**未完成"));
  assert.doesNotMatch(html, /<strong>|<em>/);
});

test("Markdown tables retain headers, alignment and formatted values", () => {
  const html = render("| 指标 | Result |\n| --- | ---: |\n| 准确率 | **92%** |\n| Latency | 30 ms |");
  assert.match(html, /class="answer-table"/);
  assert.match(html, /<thead>/);
  assert.match(html, /text-align:right/);
  assert.match(html, /<strong>92%<\/strong>/);
  assert.match(html, /lucide-target/);
  assert.match(html, /lucide-clock/);
  assert.equal(html.match(/<td\b/g).length, 4);
});

test("table content cannot embed images, HTML or executable links", () => {
  const html = render("| A | B |\n| --- | --- |\n| ![alt](https://example.org/a.png) | [bad](javascript:alert) |\n| <img src=x> | [Docs](https://example.org) |");
  assert.doesNotMatch(html, /<img|javascript:|a\.png|<svg/);
  assert.match(html, />alt</);
  assert.match(html, /href="https:\/\/example.org" rel="noreferrer noopener"/);
});

test("prose and code remain separate from tables", () => {
  const html = render("A | B\n\n~~~\n| A | B |\n| --- | --- |\n| accuracy | 3 |\n~~~");
  assert.match(html, /<pre><code>/);
  assert.doesNotMatch(html, /<table|<svg/);
});
