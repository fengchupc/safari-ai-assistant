export const ContextType = Object.freeze({
  NONE: "none",
  PAGE: "page",
  SELECTION: "selection"
});

export const TaskType = Object.freeze({
  CHAT: "chat",
  SUMMARIZE: "summarize",
  TRANSLATE: "translate"
});

export const GenerationStatus = Object.freeze({
  IDLE: "idle",
  READING: "reading",
  GENERATING: "generating",
  COMPLETE: "complete",
  CANCELLED: "cancelled",
  ERROR: "error"
});

export function makeId(prefix = "id") {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function buildModelRequest({
  requestId,
  conversationId,
  task,
  userMessage,
  messages,
  context
}) {
  const request = {
    requestId,
    conversationId,
    task,
    userMessage,
    messages: messages.map(({ role, content }) => ({ role, content }))
  };

  if (context?.type === ContextType.PAGE) {
    request.context = {
      type: ContextType.PAGE,
      title: context.title,
      url: context.url,
      text: context.text,
      truncated: Boolean(context.truncated)
    };
  } else if (context?.type === ContextType.SELECTION) {
    request.context = {
      type: ContextType.SELECTION,
      text: context.text,
      truncated: Boolean(context.truncated)
    };
  }

  return request;
}
