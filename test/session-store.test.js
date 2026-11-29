import assert from "node:assert/strict";
import test from "node:test";
import { SessionStore } from "../extension/shared/session-store.js";

test("不同页面与上下文频道使用独立会话", () => {
  const store = new SessionStore();
  store.create("page-a", "none", "conversation-a-none");
  store.create("page-a", "page", "conversation-a-page");
  store.create("page-b", "page", "conversation-b-page");

  assert.equal(store.get("page-a", "none").conversationId, "conversation-a-none");
  assert.equal(store.get("page-a", "page").conversationId, "conversation-a-page");
  assert.equal(store.get("page-b", "page").conversationId, "conversation-b-page");
});

test("读取结果是副本，调用方不能串改其他会话", () => {
  const store = new SessionStore();
  store.set("page-a", "page", {
    sourceId: "page-a",
    channel: "page",
    conversationId: "conversation-a",
    messages: [{ role: "user", content: "A" }]
  });
  const session = store.get("page-a", "page");
  session.messages.push({ role: "user", content: "mutated" });
  assert.equal(store.get("page-a", "page").messages.length, 1);
});
