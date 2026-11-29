import assert from "node:assert/strict";
import test from "node:test";
import { buildModelRequest, ContextType, TaskType } from "../extension/shared/protocol.js";

const base = {
  requestId: "request-1",
  conversationId: "conversation-1",
  task: TaskType.CHAT,
  userMessage: "Hello",
  messages: [{ role: "user", content: "Hello", ignored: "internal" }]
};

test("普通聊天请求不包含 URL、标题或网页正文", () => {
  const request = buildModelRequest({
    ...base,
    context: {
      type: ContextType.NONE,
      title: "Sensitive title",
      url: "https://private.example/path",
      text: "Sensitive page text"
    }
  });

  assert.equal("context" in request, false);
  assert.doesNotMatch(JSON.stringify(request), /Sensitive|private\.example/);
  assert.deepEqual(request.messages, [{ role: "user", content: "Hello" }]);
});

test("翻译请求只包含选中文字，不包含页面来源", () => {
  const request = buildModelRequest({
    ...base,
    task: TaskType.TRANSLATE,
    context: {
      type: ContextType.SELECTION,
      title: "Private page",
      url: "https://private.example",
      text: "Run `npm test` with Orion SDK.",
      truncated: false
    }
  });

  assert.deepEqual(request.context, {
    type: ContextType.SELECTION,
    text: "Run `npm test` with Orion SDK.",
    truncated: false
  });
});

test("网页请求包含来源和截断标记", () => {
  const request = buildModelRequest({
    ...base,
    context: {
      type: ContextType.PAGE,
      title: "Docs",
      url: "https://example.com/docs",
      text: "Version 4.2",
      truncated: true
    }
  });
  assert.equal(request.context.title, "Docs");
  assert.equal(request.context.truncated, true);
});
