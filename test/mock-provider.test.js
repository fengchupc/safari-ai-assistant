import assert from "node:assert/strict";
import test from "node:test";
import { mockProvider } from "../extension/background/mock-provider.js";

function request(message, suffix) {
  return {
    requestId: `request-${suffix}`,
    conversationId: `conversation-${suffix}`,
    task: "chat",
    userMessage: message,
    messages: []
  };
}

test("模拟提供方按片段输出", async () => {
  const chunks = [];
  await mockProvider.generate(request("hello", "stream"), {
    signal: new AbortController().signal,
    onDelta: (chunk) => chunks.push(chunk)
  });
  assert.ok(chunks.length > 1);
  assert.match(chunks.join(""), /无网页上下文/);
});

test("模拟失败可用同一对话的新请求重试", async () => {
  const first = request("请回答 [模拟失败一次]", "retry");
  await assert.rejects(
    mockProvider.generate(first, {
      signal: new AbortController().signal,
      onDelta: () => {}
    }),
    /一次错误/
  );

  const chunks = [];
  await mockProvider.generate({ ...first, requestId: "request-retry-2" }, {
    signal: new AbortController().signal,
    onDelta: (chunk) => chunks.push(chunk)
  });
  assert.ok(chunks.join("").length > 0);
});

test("AbortSignal 停止后续输出", async () => {
  const controller = new AbortController();
  const chunks = [];
  const pending = mockProvider.generate(request("long response", "abort"), {
    signal: controller.signal,
    onDelta: (chunk) => chunks.push(chunk)
  });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(chunks.length, 0);
});
