import { buildModelRequest, ContextType, makeId, TaskType } from "../shared/protocol.js";
import { acceptGenerationEvent, beginGeneration, cancelGeneration, createGenerationState } from "../shared/generation-state.js";

const api = globalThis.browser ?? globalThis.chrome;
const elements = Object.fromEntries([
  "login-chatgpt", "login-dialog", "close-login", "start-login", "logout-chatgpt", "login-status", "provider-status", "new-chat", "close-panel", "page-title", "page-url", "summarize", "translate",
  "messages", "empty-state", "notice", "context-mode", "context-status", "prompt",
  "stop", "send"
].map((id) => [id, document.getElementById(id)]));

let page = { sourceId: null, title: "正在读取页面信息…", url: "", selection: "" };
let conversationId = makeId("conversation");
let messages = [];
let generation = createGenerationState();
let lastAttempt = null;
const pendingContext = new Map();
let authStatus = { configured: false, authenticated: false };

function renderAuthStatus(status = authStatus) {
  authStatus = status;
  const configured = status.configured === true;
  const authenticated = status.authenticated === true;
  elements["login-chatgpt"].textContent = authenticated ? "已登录" : "登录 ChatGPT";
  elements["start-login"].hidden = authenticated || !configured;
  elements["logout-chatgpt"].hidden = !authenticated;
  elements["provider-status"].innerHTML = `<span class="status-dot"></span>${authenticated ? "已登录 · 模型模拟" : "模型模拟模式"}`;
  if (!status.ok) {
    elements["login-status"].textContent = "无法连接 macOS 登录组件。请确认安装的是最新构建，并已启用 Safari 扩展。";
  } else if (!configured) {
    elements["login-status"].textContent = "此构建尚未配置 OpenAI 登录客户端。请由开发者设置仓库中的 Sign in with ChatGPT 构建变量后重新构建。";
  } else if (authenticated) {
    elements["login-status"].textContent = status.expiresAt
      ? `ChatGPT 身份已登录，授权有效期至 ${new Date(status.expiresAt).toLocaleString()}。`
      : "ChatGPT 身份已登录。";
  } else {
    elements["login-status"].textContent = "登录配置已就绪。点击继续后将在 macOS 系统认证窗口中登录。";
  }
}

async function refreshAuthStatus() {
  try {
    renderAuthStatus(await api.runtime.sendMessage({ type: "AUTH_STATUS" }));
  } catch {
    renderAuthStatus({ ok: false, configured: false, authenticated: false });
  }
}

function postToContent(message) {
  parent.postMessage({ channel: "safari-ai-panel", ...message }, "*");
}

function requestContext(type) {
  const correlationId = makeId("context");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingContext.delete(correlationId);
      reject(new Error("读取页面超时。请检查当前站点权限后重试。"));
    }, 4000);
    pendingContext.set(correlationId, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
    postToContent({
      type: type === ContextType.PAGE ? "GET_PAGE_CONTEXT" : "GET_SELECTION_CONTEXT",
      correlationId
    });
  });
}

function setNotice(message = "") {
  elements.notice.textContent = message;
}

function contextLabel(type) {
  return { none: "无网页上下文", page: "当前网页", selection: "选中文字" }[type];
}

function renderMessages() {
  elements["empty-state"].hidden = messages.length > 0;
  elements.messages.querySelectorAll(".message").forEach((node) => node.remove());
  for (const message of messages) {
    const wrapper = document.createElement("article");
    wrapper.className = `message ${message.role}`;
    wrapper.dataset.id = message.id;

    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.textContent = message.role === "user"
      ? `你 · ${message.contextLabel}`
      : `助手 · ${message.status === "streaming" ? "生成中" : message.status === "error" ? "失败" : "模拟"}`;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = message.content || (message.status === "streaming" ? "…" : "");
    wrapper.append(meta, bubble);

    if (message.role === "assistant" && message.status !== "streaming") {
      const actions = document.createElement("div");
      actions.className = "message-actions";
      const copy = document.createElement("button");
      copy.textContent = "复制";
      copy.addEventListener("click", async () => {
        await navigator.clipboard.writeText(message.content);
        setNotice("回答已复制。", false);
      });
      actions.append(copy);
      if (message.status === "error") {
        const retry = document.createElement("button");
        retry.textContent = "重试";
        retry.addEventListener("click", () => retryLast());
        actions.append(retry);
      }
      wrapper.append(actions);
    }
    elements.messages.append(wrapper);
  }
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function setGenerating(active) {
  elements.send.disabled = active;
  elements.summarize.disabled = active;
  elements.translate.disabled = active;
  elements.stop.hidden = !active;
}

function resetConversation() {
  if (generation.requestId && generation.status === "generating") {
    void api.runtime.sendMessage({ type: "STOP_GENERATION", requestId: generation.requestId });
  }
  conversationId = makeId("conversation");
  messages = [];
  generation = createGenerationState();
  lastAttempt = null;
  setGenerating(false);
  setNotice();
  renderMessages();
  elements.prompt.focus();
}

function switchSource(nextPage) {
  page = nextPage;
  conversationId = makeId("conversation");
  messages = [];
  generation = createGenerationState();
  lastAttempt = null;
  setGenerating(false);
  setNotice();
  renderMessages();
}

async function contextFor(mode) {
  if (mode === ContextType.NONE) return undefined;
  const extracted = await requestContext(mode);
  if (!extracted.text) {
    throw new Error(mode === ContextType.SELECTION
      ? "没有检测到选中文字。请先在页面中选择一段文字。"
      : "当前页面没有可读取的正文，或站点不允许访问正文。");
  }
  if (mode === ContextType.SELECTION) {
    return { type: mode, text: extracted.text, truncated: extracted.truncated };
  }
  return {
    type: mode,
    title: page.title,
    url: page.url,
    text: extracted.text,
    truncated: extracted.truncated
  };
}

async function sendMessage({ text, task = TaskType.CHAT, mode = elements["context-mode"].value, retry = false }) {
  setNotice();
  if (!page.sourceId) {
    setNotice("页面信息尚未就绪，请稍后重试。");
    return;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    setNotice("请输入消息。");
    return;
  }

  try {
    elements["context-status"].textContent = mode === ContextType.NONE ? "不会发送页面数据" : "正在读取…";
    const context = await contextFor(mode);
    elements["context-status"].textContent = context?.truncated ? "内容已截断" : context ? page.title : "不会发送页面数据";

    const requestId = makeId("request");
    const assistantMessageId = makeId("message");
    if (!retry) {
      messages.push({ id: makeId("message"), role: "user", content: trimmed, contextLabel: contextLabel(mode) });
    } else {
      messages = messages.filter((message) => message.status !== "error");
    }
    messages.push({ id: assistantMessageId, role: "assistant", content: "", status: "streaming" });

    const request = buildModelRequest({
      requestId,
      conversationId,
      task,
      userMessage: trimmed,
      messages: messages.filter((message) => message.status !== "streaming"),
      context
    });
    generation = beginGeneration(generation, { requestId, conversationId, assistantMessageId });
    lastAttempt = { text: trimmed, task, mode };
    setGenerating(true);
    renderMessages();
    elements.prompt.value = "";
    await api.runtime.sendMessage({ type: "GENERATE", sourceId: page.sourceId, request });
  } catch (error) {
    setNotice(error.message);
    elements["context-status"].textContent = "";
  }
}

function retryLast() {
  if (lastAttempt) void sendMessage({ ...lastAttempt, retry: true });
}

addEventListener("message", (event) => {
  if (event.data?.channel !== "safari-ai-content") return;
  if (event.data.type === "PAGE_STATE") {
    if (page.sourceId && page.sourceId !== event.data.payload.sourceId) {
      switchSource(event.data.payload);
    } else {
      page = event.data.payload;
    }
    elements["page-title"].textContent = page.title;
    elements["page-url"].textContent = page.url;
    elements["context-status"].textContent = "不会发送页面数据";
  }
  if (["PAGE_CONTEXT", "SELECTION_CONTEXT"].includes(event.data.type)) {
    const resolve = pendingContext.get(event.data.correlationId);
    pendingContext.delete(event.data.correlationId);
    resolve?.(event.data.payload);
  }
});

api.runtime.onMessage.addListener((message) => {
  if (message?.type !== "GENERATION_EVENT") return;
  const event = message.event;
  if (event.sourceId !== page.sourceId) return;
  const result = acceptGenerationEvent(generation, event);
  if (!result.accepted) return;
  generation = result.state;
  const assistant = messages.find((item) => item.id === generation.assistantMessageId);
  if (!assistant) return;

  if (event.type === "delta") assistant.content += event.delta;
  if (event.type === "complete") assistant.status = "complete";
  if (event.type === "cancelled") assistant.status = "cancelled";
  if (event.type === "error") {
    assistant.status = "error";
    assistant.content = event.message || "生成失败，请重试。";
  }
  if (event.type !== "delta") setGenerating(false);
  renderMessages();
});

elements.send.addEventListener("click", () => sendMessage({ text: elements.prompt.value }));
elements.prompt.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void sendMessage({ text: elements.prompt.value });
  }
});
elements.stop.addEventListener("click", async () => {
  if (!generation.requestId) return;
  generation = cancelGeneration(generation);
  await api.runtime.sendMessage({ type: "STOP_GENERATION", requestId: generation.requestId });
  const assistant = messages.find((item) => item.id === generation.assistantMessageId);
  if (assistant) assistant.status = "cancelled";
  setGenerating(false);
  renderMessages();
});
elements.summarize.addEventListener("click", () => sendMessage({
  text: "请用简体中文总结当前页面，保留版本、数字、条件和关键英文术语。",
  task: TaskType.SUMMARIZE,
  mode: ContextType.PAGE
}));
elements.translate.addEventListener("click", () => sendMessage({
  text: "请将选中文字翻译成简体中文，保留代码、命令、产品名和必要格式。",
  task: TaskType.TRANSLATE,
  mode: ContextType.SELECTION
}));
elements["new-chat"].addEventListener("click", resetConversation);
elements["close-panel"].addEventListener("click", () => postToContent({ type: "CLOSE_PANEL" }));
elements["login-chatgpt"].addEventListener("click", () => {
  elements["login-dialog"].showModal();
  void refreshAuthStatus();
});
elements["start-login"].addEventListener("click", async () => {
  elements["start-login"].disabled = true;
  elements["login-status"].textContent = "等待系统登录窗口…";
  const status = await api.runtime.sendMessage({ type: "AUTH_LOGIN" });
  elements["start-login"].disabled = false;
  if (status?.error === "cancelled") {
    elements["login-status"].textContent = "登录已取消。";
    return;
  }
  renderAuthStatus(status ?? { ok: false });
});
elements["logout-chatgpt"].addEventListener("click", async () => {
  renderAuthStatus(await api.runtime.sendMessage({ type: "AUTH_LOGOUT" }));
});
elements["close-login"].addEventListener("click", () => elements["login-dialog"].close());
elements["context-mode"].addEventListener("change", () => {
  resetConversation();
  elements["context-status"].textContent = elements["context-mode"].value === ContextType.NONE
    ? "不会发送页面数据"
    : page.title;
});

postToContent({ type: "PANEL_READY" });
void refreshAuthStatus();
elements.prompt.focus();
