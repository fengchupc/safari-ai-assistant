import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";

const panelUrl = new URL("../extension/panel/index.html", import.meta.url);
const panelHtml = await readFile(panelUrl, "utf8");
const panelCss = await readFile(new URL("../extension/panel/panel.css", import.meta.url), "utf8");

test("面板提供明确的 ChatGPT 登录状态入口", () => {
  const dom = new JSDOM(panelHtml);
  assert.equal(dom.window.document.querySelector("#login-chatgpt")?.textContent, "登录 ChatGPT");
  assert.ok(dom.window.document.querySelector("#start-login"));
  assert.ok(dom.window.document.querySelector("#logout-chatgpt"));
  assert.match(dom.window.document.querySelector("#login-dialog")?.textContent ?? "", /Keychain/);
  assert.match(dom.window.document.querySelector("#login-dialog")?.textContent ?? "", /模型调用权限/);
});

test("面板样式禁止横向滚动并允许长回答断行", () => {
  assert.match(panelCss, /overflow-x:\s*hidden/);
  assert.match(panelCss, /overflow-wrap:\s*anywhere/);
});
