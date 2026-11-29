const sleep = (milliseconds, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, milliseconds);
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    reject(new DOMException("Aborted", "AbortError"));
  }, { once: true });
});

const failedOnce = new Set();

function responseFor(request) {
  if (request.userMessage.includes("[模拟失败一次]")) {
    const failureKey = `${request.conversationId}:${request.userMessage}`;
    if (!failedOnce.has(failureKey)) {
      failedOnce.add(failureKey);
      throw new Error("模拟提供方按要求返回一次错误。点击重试后将成功。");
    }
  }

  if (request.task === "summarize") {
    const excerpt = request.context?.text?.slice(0, 180) || "没有读取到正文";
    return `模拟摘要\n\n已读取当前网页正文。关键内容片段：${excerpt}${request.context?.truncated ? "\n\n正文已截断。" : ""}`;
  }

  if (request.task === "translate") {
    return `模拟翻译（简体中文）\n\n${request.context?.text || "没有选中文字"}\n\n代码、命令和产品名将在真实模型接入后按原样保留。`;
  }

  const basis = request.context?.text
    ? `我根据提供的${request.context.type === "page" ? "网页正文" : "选中文字"}回答。依据片段：“${request.context.text.slice(0, 140)}”`
    : "这是无网页上下文的模拟回复。请求中没有附带页面标题、URL 或正文。";
  return `${basis}\n\n你发送了：${request.userMessage}`;
}

export const mockProvider = {
  async generate(request, { signal, onDelta }) {
    const response = responseFor(request);
    const chunks = response.match(/.{1,14}/gs) ?? [response];
    for (const chunk of chunks) {
      await sleep(45, signal);
      onDelta(chunk);
    }
  }
};
