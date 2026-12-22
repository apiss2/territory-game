import { CLOSE_REPLACED, SOCKET_PROTOCOL } from "../../web/src/protocol.js";

export const PLAYER_HEADERS = { id: "x-player-id", division: "x-division", rating: "x-player-rating" } as const;

export function acceptSocket(ctx: DurableObjectState, tag: string, attachment: unknown) {
  for (const old of ctx.getWebSockets(tag)) old.close(CLOSE_REPLACED, "replaced");
  const { 0: webSocket, 1: socket } = new WebSocketPair();
  ctx.acceptWebSocket(socket, [tag]);
  socket.serializeAttachment(attachment);
  const headers = { "sec-websocket-protocol": SOCKET_PROTOCOL };
  return { socket, response: new Response(null, { status: 101, webSocket, headers }) };
}

export function isOpen(socket: WebSocket): boolean {
  return socket.readyState === WebSocket.OPEN;
}
