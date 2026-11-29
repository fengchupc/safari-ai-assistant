import { mockProvider } from "./mock-provider.js";

const api = globalThis.browser ?? globalThis.chrome;
const running = new Map();

async function ensureContentScript(tabId) {
  try {
    await api.tabs.sendMessage(tabId, { type: "PING" });
  } catch {
    await api.scripting.executeScript({
      target: { tabId },
      files: ["content/extractor.js", "content/content-script.js"]
    });
  }
}

api.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await ensureContentScript(tab.id);
    await api.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
    await api.action.setBadgeText({ tabId: tab.id, text: "" });
  } catch (error) {
    await api.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#b42318" });
    await api.action.setBadgeText({ tabId: tab.id, text: "!" });
    await api.action.setTitle({
      tabId: tab.id,
      title: `无法在此页面打开：${error.message || "页面不允许扩展注入"}`
    });
  }
});

async function broadcast(event) {
  try {
    await api.runtime.sendMessage({ type: "GENERATION_EVENT", event });
  } catch {
    // The panel may have closed or navigated. The request remains isolated by sourceId.
  }
}

async function runGeneration(message) {
  const { request, sourceId } = message;
  const controller = new AbortController();
  running.set(request.requestId, controller);

  try {
    await mockProvider.generate(request, {
      signal: controller.signal,
      onDelta: (delta) => broadcast({
        type: "delta",
        sourceId,
        requestId: request.requestId,
        conversationId: request.conversationId,
        delta
      })
    });
    await broadcast({
      type: "complete",
      sourceId,
      requestId: request.requestId,
      conversationId: request.conversationId
    });
  } catch (error) {
    await broadcast({
      type: error.name === "AbortError" ? "cancelled" : "error",
      sourceId,
      requestId: request.requestId,
      conversationId: request.conversationId,
      message: error.message
    });
  } finally {
    running.delete(request.requestId);
  }
}

api.runtime.onMessage.addListener((message) => {
  if (message?.type === "GENERATE") {
    void runGeneration(message);
    return Promise.resolve({ accepted: true });
  }
  if (message?.type === "STOP_GENERATION") {
    running.get(message.requestId)?.abort();
    return Promise.resolve({ stopped: true });
  }
  return undefined;
});
