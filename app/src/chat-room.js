// One live room per deal. It only says "something new": messages are stored in the database,
// and each browser fetches them through the usual access checks.
export class ChatRoom {
  constructor(state) { this.state = state; }

  async fetch(request) {
    if (request.headers.get('upgrade') === 'websocket') {
      const [browser, server] = Object.values(new WebSocketPair());
      this.state.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: browser });
    }
    for (const socket of this.state.getWebSockets()) {
      try { socket.send('new'); } catch { /* the browser has gone */ }
    }
    return new Response('ok');
  }

  webSocketMessage() { /* browsers send nothing over this connection */ }
  webSocketClose(socket) { try { socket.close(); } catch { /* already closed */ } }
}
