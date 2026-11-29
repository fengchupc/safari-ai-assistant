(() => {
  if (globalThis.__safariAIContentLoaded) return;
  globalThis.__safariAIContentLoaded = true;

  const api = globalThis.browser ?? globalThis.chrome;
  let sourceId = crypto.randomUUID();
  let currentUrl = location.href;
  let panelHost = null;
  let lastSelection = "";

  function captureSelection() {
    const selected = globalThis.SafariAIExtractor.extractSelection();
    if (selected.text) lastSelection = selected.text;
  }

  document.addEventListener("selectionchange", captureSelection, { passive: true });
  document.addEventListener("mouseup", captureSelection, { passive: true });
  document.addEventListener("keyup", captureSelection, { passive: true });

  function refreshNavigation() {
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      sourceId = crypto.randomUUID();
      lastSelection = "";
    }
    sendToPanel({ type: "PAGE_STATE", payload: pageState() });
  }

  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      queueMicrotask(refreshNavigation);
      return result;
    };
  }
  addEventListener("popstate", refreshNavigation);
  addEventListener("hashchange", refreshNavigation);
  new MutationObserver(() => sendToPanel({ type: "PAGE_STATE", payload: pageState() }))
    .observe(document.querySelector("title") || document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true
    });

  function pageState() {
    return {
      sourceId,
      title: document.title || "未命名页面",
      url: location.href,
      selection: lastSelection
    };
  }

  function sendToPanel(message) {
    panelHost?.querySelector("iframe")?.contentWindow?.postMessage(
      { channel: "safari-ai-content", ...message },
      api.runtime.getURL("").replace(/\/$/, "")
    );
  }

  function createPanel() {
    panelHost = document.createElement("div");
    panelHost.id = "safari-ai-assistant-host";
    panelHost.style.cssText = [
      "position:fixed", "top:0", "right:0", "width:min(420px,100vw)",
      "height:100vh", "z-index:2147483647", "border:0", "background:transparent",
      "box-shadow:-12px 0 32px rgba(15,23,42,.16)"
    ].join(";");
    const iframe = document.createElement("iframe");
    iframe.src = api.runtime.getURL("panel/index.html");
    iframe.title = "Safari AI 浏览助手";
    iframe.allow = "clipboard-write";
    iframe.style.cssText = "width:100%;height:100%;border:0;display:block;background:#f7f6f2";
    panelHost.append(iframe);
    document.documentElement.append(panelHost);
  }

  function togglePanel() {
    if (panelHost?.isConnected) {
      panelHost.remove();
      panelHost = null;
      return;
    }
    createPanel();
  }

  addEventListener("message", (event) => {
    const extensionOrigin = new URL(api.runtime.getURL("")).origin;
    if (event.origin !== extensionOrigin || event.data?.channel !== "safari-ai-panel") return;
    if (event.data.type === "PANEL_READY") {
      sendToPanel({ type: "PAGE_STATE", payload: pageState() });
    }
    if (event.data.type === "GET_PAGE_CONTEXT") {
      const payload = globalThis.SafariAIExtractor.extractPage();
      sendToPanel({ type: "PAGE_CONTEXT", correlationId: event.data.correlationId, payload });
    }
    if (event.data.type === "GET_SELECTION_CONTEXT") {
      const current = globalThis.SafariAIExtractor.extractSelection();
      const text = current.text || lastSelection;
      sendToPanel({
        type: "SELECTION_CONTEXT",
        correlationId: event.data.correlationId,
        payload: { text, truncated: current.truncated }
      });
    }
    if (event.data.type === "CLOSE_PANEL") {
      panelHost?.remove();
      panelHost = null;
    }
  });

  api.runtime.onMessage.addListener((message) => {
    if (message?.type === "PING") {
      return Promise.resolve({ ready: true });
    }
    if (message?.type === "TOGGLE_PANEL") {
      togglePanel();
      return Promise.resolve({ handled: true, open: Boolean(panelHost?.isConnected) });
    }
    return undefined;
  });
})();
