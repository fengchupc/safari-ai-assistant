import { GenerationStatus } from "./protocol.js";

export function createGenerationState() {
  return {
    status: GenerationStatus.IDLE,
    requestId: null,
    conversationId: null,
    assistantMessageId: null,
    error: null
  };
}

export function beginGeneration(state, { requestId, conversationId, assistantMessageId }) {
  return {
    ...state,
    status: GenerationStatus.GENERATING,
    requestId,
    conversationId,
    assistantMessageId,
    error: null
  };
}

export function acceptGenerationEvent(state, event) {
  if (
    state.requestId !== event.requestId ||
    state.conversationId !== event.conversationId
  ) {
    return { state, accepted: false };
  }

  if (state.status !== GenerationStatus.GENERATING && event.type === "delta") {
    return { state, accepted: false };
  }

  const statusByType = {
    complete: GenerationStatus.COMPLETE,
    cancelled: GenerationStatus.CANCELLED,
    error: GenerationStatus.ERROR
  };

  return {
    accepted: true,
    state: {
      ...state,
      status: statusByType[event.type] ?? state.status,
      error: event.type === "error" ? event.message : null
    }
  };
}

export function cancelGeneration(state) {
  if (state.status !== GenerationStatus.GENERATING) return state;
  return { ...state, status: GenerationStatus.CANCELLED };
}
