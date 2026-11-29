import { mockProvider } from "./mock-provider.js";

const api = globalThis.browser ?? globalThis.chrome;
const running = new Map();

async function ensureContentScript(tabId) {
  try {
    const response = await api.tabs.sendMessage(tabId, { type: "PING" });
    if (response?.ready) return;
  } catch {
    // The declarative content script is unavailable, so try the activeTab fallback.
  }

  if (!api.scripting?.executeScript) {
    throw new Error("Safari 未提供脚本注入接口，请检查当前网站权限");
  }

  try {
    await api.scripting.executeScript({
      target: { tabId },
      files: ["content/extractor.js", "content/content-script.js"]
    });
    const response = await api.tabs.sendMessage(tabId, { type: "PING" });
    if (!response?.ready) throw new Error("内容脚本未响应");
  } catch (error) {
    throw new Error(`无法连接当前页面：${error.message || "请检查网站访问权限"}`);
  }
}

api.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await ensureContentScript(tab.id);
    const response = await api.tabs.sendMessage(tab.id, { type: "TOGGLE_PANEL" });
    if (!response?.handled) throw new Error("页面未确认侧栏操作");
    await api.action.setBadgeText({ tabId: tab.id, text: "" });
    await api.action.setTitle({ tabId: tab.id, title: "打开 Safari AI 浏览助手" });
  } catch (error) {
    console.error("Safari AI panel failed to open", error);
    try {
      await api.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#b42318" });
      await api.action.setBadgeText({ tabId: tab.id, text: "!" });
      await api.action.setTitle({
        tabId: tab.id,
        title: `无法在此页面打开：${error.message || "页面不允许扩展注入"}`
      });
    } catch {
      // Safari may reject action updates on internal or otherwise restricted pages.
    }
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
  if (["AUTH_STATUS", "AUTH_LOGIN", "AUTH_LOGOUT"].includes(message?.type)) {
    if (!api.runtime.sendNativeMessage) {
      return Promise.resolve({ ok: false, error: "native_messaging_unavailable" });
    }
    return api.runtime.sendNativeMessage("com.fengchupc.Safari-AI-Assistant", message)
      .catch(() => ({ ok: false, error: "native_host_unavailable" }));
  }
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
