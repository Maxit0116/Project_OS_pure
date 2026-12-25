'use strict'

const { parentPort, workerData } = require('node:worker_threads')
const { spawn } = require('node:child_process')

const lock = new Int32Array(workerData.sab)
let port = null
let child = null
let buffer = ''
let nextId = 1
let startError = null
const pending = new Map()

function notify() {
  Atomics.store(lock, 0, 1)
  Atomics.notify(lock, 0)
}

function reply(message) {
  if (port) port.postMessage(message)
  else parentPort.postMessage(message)
  notify()
}

function startChild() {
  child = spawn(workerData.command, workerData.args, {
    cwd: workerData.cwd,
    env: workerData.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      if (!line.trim()) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.event === 'ready') {
        reply({ type: 'ready', ok: message.ok !== false, error: message.error || null })
        continue
      }
      const waiter = pending.get(message.id)
      if (!waiter) continue
      pending.delete(message.id)
      waiter(message)
    }
  })
  child.stderr.on('data', () => {
    /* sidecar logs stay off the protocol channel */
  })
  child.on('exit', (code, signal) => {
    startError = `sidecar exited (${code ?? signal ?? 'unknown'})`
    for (const waiter of pending.values()) {
      waiter({ ok: false, error: startError })
    }
    pending.clear()
    reply({ type: 'exit', error: startError })
  })
  child.on('error', (error) => {
    startError = error.message
    reply({ type: 'ready', ok: false, error: startError })
  })
}

function handle(message) {
  if (!message || typeof message !== 'object') return
  if (message.type === 'start') {
    startChild()
    return
  }
  if (message.type === 'call') {
    const id = nextId++
    pending.set(id, (response) => {
      reply({ type: 'result', seq: message.seq, response })
    })
    if (!child || child.killed || !child.stdin.writable) {
      const waiter = pending.get(id)
      pending.delete(id)
      waiter({ ok: false, error: startError || 'sidecar is not running' })
      return
    }
    child.stdin.write(`${JSON.stringify({ id, method: message.method, params: message.params || {} })}\n`)
    return
  }
  if (message.type === 'stop') {
    if (child && child.stdin.writable) {
      try {
        child.stdin.write(`${JSON.stringify({ id: nextId++, method: 'shutdown', params: {} })}\n`)
      } catch {
        /* ignore */
      }
    }
    setTimeout(() => {
      if (child && !child.killed) {
        try { child.kill() } catch { /* ignore */ }
      }
      reply({ type: 'stopped' })
    }, 400)
  }
}

parentPort.on('message', (message) => {
  if (message && message.type === 'port' && message.port) {
    port = message.port
    port.on('message', handle)
    return
  }
  handle(message)
})
