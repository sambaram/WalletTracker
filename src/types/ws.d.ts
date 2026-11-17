declare module "ws" {
  import { EventEmitter } from "node:events";

  export namespace WebSocket {
    export type Data = string | Buffer | ArrayBuffer | Buffer[];
  }

  export class WebSocket extends EventEmitter {
    static readonly CONNECTING: 0;
    static readonly OPEN: 1;
    static readonly CLOSING: 2;
    static readonly CLOSED: 3;

    readonly readyState: number;

    constructor(address: string | URL);

    send(data: WebSocket.Data, cb?: (err?: Error) => void): void;
    close(code?: number, data?: string): void;

    on(event: "open", listener: () => void): this;
    on(event: "message", listener: (data: WebSocket.Data) => void): this;
    on(event: "error", listener: (err: Error) => void): this;
    on(event: "close", listener: (code: number, reason: Buffer) => void): this;
    on(event: "ping" | "pong", listener: (data: Buffer) => void): this;
    on(event: string | symbol, listener: (...args: unknown[]) => void): this;
  }

  export default WebSocket;
}
