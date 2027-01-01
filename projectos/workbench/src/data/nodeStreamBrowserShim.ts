/**
 * Minimal browser stub for `node:stream` imports pulled transitively by the
 * MCP SDK into the Vite production graph. Real streaming is unavailable here.
 */

type Listener = (...args: unknown[]) => void

class MiniEmitter {
  private listeners = new Map<string, Set<Listener>>()

  on(event: string, listener: Listener): this {
    const set = this.listeners.get(event) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(event, set)
    return this
  }

  once(event: string, listener: Listener): this {
    const wrapped: Listener = (...args) => {
      this.off(event, wrapped)
      listener(...args)
    }
    return this.on(event, wrapped)
  }

  off(event: string, listener: Listener): this {
    this.listeners.get(event)?.delete(listener)
    return this
  }

  emit(event: string, ...args: unknown[]): boolean {
    const set = this.listeners.get(event)
    if (!set || set.size === 0) return false
    for (const listener of [...set]) listener(...args)
    return true
  }

  removeListener(event: string, listener: Listener): this {
    return this.off(event, listener)
  }

  removeAllListeners(event?: string): this {
    if (event) this.listeners.delete(event)
    else this.listeners.clear()
    return this
  }
}

export class PassThrough extends MiniEmitter {
  readable = true
  writable = true
  destroyed = false

  write(_chunk?: unknown, encodingOrCb?: unknown, cb?: unknown): boolean {
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
    if (typeof callback === 'function') queueMicrotask(() => (callback as Listener)())
    return true
  }

  end(chunk?: unknown, encodingOrCb?: unknown, cb?: unknown): this {
    if (chunk !== undefined && chunk !== null) this.write(chunk, encodingOrCb, cb)
    else {
      const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
      if (typeof callback === 'function') queueMicrotask(() => (callback as Listener)())
    }
    this.emit('finish')
    this.emit('end')
    return this
  }

  pipe<T extends { write: (chunk: unknown) => unknown }>(dest: T): T {
    return dest
  }

  destroy(error?: Error): this {
    this.destroyed = true
    if (error) this.emit('error', error)
    this.emit('close')
    return this
  }

  read(): null {
    return null
  }
}

export default {
  PassThrough,
}
