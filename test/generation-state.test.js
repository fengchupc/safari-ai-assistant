import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptGenerationEvent,
  beginGeneration,
  cancelGeneration,
  createGenerationState
} from "../extension/shared/generation-state.js";

test("切页后的迟到片段不会写入新请求", () => {
  const oldState = beginGeneration(createGenerationState(), {
    requestId: "old-request",
    conversationId: "old-conversation",
    assistantMessageId: "old-message"
  });
  const newState = beginGeneration(oldState, {
    requestId: "new-request",
    conversationId: "new-conversation",
    assistantMessageId: "new-message"
  });

  const result = acceptGenerationEvent(newState, {
    type: "delta",
    requestId: "old-request",
    conversationId: "old-conversation",
    delta: "late"
  });
  assert.equal(result.accepted, false);
  assert.strictEqual(result.state, newState);
});

test("取消后拒绝继续到达的片段", () => {
  const active = beginGeneration(createGenerationState(), {
    requestId: "request-1",
    conversationId: "conversation-1",
    assistantMessageId: "message-1"
  });
  const cancelled = cancelGeneration(active);
  const result = acceptGenerationEvent(cancelled, {
    type: "delta",
    requestId: "request-1",
    conversationId: "conversation-1",
    delta: "late"
  });
  assert.equal(result.accepted, false);
  assert.equal(result.state.status, "cancelled");
});

test("同一请求的完成事件结束生成", () => {
  const active = beginGeneration(createGenerationState(), {
    requestId: "request-1",
    conversationId: "conversation-1",
    assistantMessageId: "message-1"
  });
  const result = acceptGenerationEvent(active, {
    type: "complete",
    requestId: "request-1",
    conversationId: "conversation-1"
  });
  assert.equal(result.accepted, true);
  assert.equal(result.state.status, "complete");
});
