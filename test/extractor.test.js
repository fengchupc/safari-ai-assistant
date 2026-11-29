import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

const extractorSource = await readFile(new URL("../extension/content/extractor.js", import.meta.url), "utf8");

function createDocument(html, url = "https://example.com/docs") {
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  dom.window.eval(extractorSource);
  return dom;
}

test("正文提取保留版本、数字和代码并排除导航与页脚", () => {
  const dom = createDocument(`
    <title>SDK guide</title>
    <nav>Documentation Pricing Secret navigation text</nav>
    <main>
      <h1>Orion SDK 4.2</h1>
      <p>Requires macOS 26 or later and 8 GB memory.</p>
      <p style="display: none">Hidden draft version 99</p>
      <pre><code>npm install @orion/sdk@4.2</code></pre>
    </main>
    <footer>Copyright and unrelated footer links</footer>
  `);

  const result = dom.window.SafariAIExtractor.extractPage(dom.window.document);
  assert.match(result.text, /Orion SDK 4\.2/);
  assert.match(result.text, /macOS 26/);
  assert.match(result.text, /npm install @orion\/sdk@4\.2/);
  assert.doesNotMatch(result.text, /Secret navigation/);
  assert.doesNotMatch(result.text, /Copyright/);
  assert.doesNotMatch(result.text, /Hidden draft/);
  assert.equal(result.title, "SDK guide");
  assert.equal(result.url, "https://example.com/docs");
});

test("长正文按上限截断并报告状态", () => {
  const dom = createDocument(`<main><p>${"Important 2026 condition. ".repeat(100)}</p></main>`);
  const result = dom.window.SafariAIExtractor.extractPage(dom.window.document, 240);
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 240);
  assert.match(result.text, /Important 2026 condition/);
});

test("空选区返回空文本", () => {
  const dom = createDocument("<main><p>No selection</p></main>");
  const result = dom.window.SafariAIExtractor.extractSelection({ toString: () => "" });
  assert.equal(result.text, "");
  assert.equal(result.truncated, false);
});
