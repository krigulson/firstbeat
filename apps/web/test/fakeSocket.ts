import type { RoomSocket } from '../src/stores/room'

type Handler = (...args: unknown[]) => void
export type AckResponder = (event: string, args: unknown[]) => unknown | undefined

/** Minimal in-memory stand-in for a socket.io client socket. */
export class FakeSocket {
  connected = false
  active = true
  readonly handlers = new Map<string, Handler[]>()
  readonly emitted: Array<{ event: string; args: unknown[] }> = []
  readonly io = { removeAllListeners: () => undefined }

  constructor(private readonly respond: AckResponder) {}

  on(event: string, fn: Handler): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn])
    return this
  }
  removeAllListeners(): this {
    this.handlers.clear()
    return this
  }
  connect(): this {
    this.connected = true
    this.fire('connect')
    return this
  }
  disconnect(): this {
    this.connected = false
    return this
  }
  /** Last argument is the ack callback (contract: every client event has an ack). */
  emit(event: string, ...args: unknown[]): this {
    const ack = args[args.length - 1] as (res: unknown) => void
    const payload = args.slice(0, -1)
    this.emitted.push({ event, args: payload })
    const res = this.respond(event, payload)
    if (res !== undefined) queueMicrotask(() => ack(res))
    return this
  }
  fire(event: string, ...args: unknown[]): void {
    for (const fn of this.handlers.get(event) ?? []) fn(...args)
  }
  asSocket(): RoomSocket {
    return this as unknown as RoomSocket
  }
}
