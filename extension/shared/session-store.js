export class SessionStore {
  #sessions = new Map();

  key(sourceId, channel) {
    return `${sourceId}::${channel}`;
  }

  get(sourceId, channel) {
    const session = this.#sessions.get(this.key(sourceId, channel));
    return session ? structuredClone(session) : null;
  }

  set(sourceId, channel, session) {
    this.#sessions.set(this.key(sourceId, channel), structuredClone(session));
  }

  create(sourceId, channel, conversationId) {
    const session = { sourceId, channel, conversationId, messages: [] };
    this.set(sourceId, channel, session);
    return structuredClone(session);
  }
}
