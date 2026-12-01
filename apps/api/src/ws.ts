import type { WebSocket } from '@fastify/websocket';
import type { WsServerEvent } from '@safereturn/shared';

export class GuardianWsHub {
  private readonly connections = new Map<string, Set<WebSocket>>();

  register(guardianId: string, socket: WebSocket): void {
    let set = this.connections.get(guardianId);
    if (!set) {
      set = new Set();
      this.connections.set(guardianId, set);
    }
    set.add(socket);

    const welcome: WsServerEvent = {
      type: 'CONNECTED',
      userId: guardianId,
      timestamp: new Date().toISOString(),
    };
    this.safeSend(socket, welcome);

    socket.on('close', () => {
      set?.delete(socket);
      if (set && set.size === 0) {
        this.connections.delete(guardianId);
      }
    });
  }

  broadcastToGuardian(guardianId: string, event: WsServerEvent): void {
    const set = this.connections.get(guardianId);
    if (!set) return;
    for (const socket of set) {
      this.safeSend(socket, event);
    }
  }

  private safeSend(socket: WebSocket, event: WsServerEvent): void {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify(event));
    }
  }
}
