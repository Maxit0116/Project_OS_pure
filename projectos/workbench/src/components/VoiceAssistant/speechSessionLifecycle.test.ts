/**
 * Tests for SpeechRecognition session lifecycle fixes:
 *   - Fatal errors (not-allowed) stop the restart loop
 *   - Transcript resets on internal session reset
 *   - onError callback is invoked for non-retryable errors
 *   - onEnd callback fires when the session truly ends
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ── Minimal SpeechRecognition stub ────────────────────────────────────────────

type SpeechRecognitionEventHandler = ((event: {
  resultIndex: number
  results: Array<{ isFinal: boolean; 0: { transcript: string } }>
}) => void) | null

type SpeechRecognitionErrorHandler = ((event: { error: string }) => void) | null

interface StubRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: SpeechRecognitionEventHandler
  onerror: SpeechRecognitionErrorHandler
  onend: (() => void) | null
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  _fireError(error: string): void
  _fireEnd(): void
  _fireFinalResult(transcript: string): void
}

function makeStubRecognition(): StubRecognition {
  const stub: StubRecognition = {
    continuous: false,
    interimResults: false,
    lang: '',
    onresult: null,
    onerror: null,
    onend: null,
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
    _fireError(error: string) {
      stub.onerror?.({ error })
    },
    _fireEnd() {
      stub.onend?.()
    },
    _fireFinalResult(transcript: string) {
      stub.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript } }],
      })
    },
  }
  return stub
}

// ── Import under test ─────────────────────────────────────────────────────────

// We import after stubbing window to avoid the module caching the undefined ctor
let createSpeechSession: typeof import('../ChatPanel/voice/speechRecognition').createSpeechSession
let isSpeechRecognitionSupported: typeof import('../ChatPanel/voice/speechRecognition').isSpeechRecognitionSupported

let stubInstance: StubRecognition

beforeEach(async () => {
  stubInstance = makeStubRecognition()
  const ctor = vi.fn(() => stubInstance) as unknown as new () => StubRecognition
  vi.stubGlobal('window', {
    ...globalThis,
    SpeechRecognition: ctor,
    webkitSpeechRecognition: undefined,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  })
  // Re-import to pick up new global
  vi.resetModules()
  const mod = await import('../ChatPanel/voice/speechRecognition')
  createSpeechSession = mod.createSpeechSession
  isSpeechRecognitionSupported = mod.isSpeechRecognitionSupported
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('isSpeechRecognitionSupported', () => {
  it('returns true when SpeechRecognition is present on window', () => {
    expect(isSpeechRecognitionSupported()).toBe(true)
  })
})

describe('fatal error stops restart loop', () => {
  it('calls onError and onEnd (not start again) for not-allowed', () => {
    const onError = vi.fn()
    const onEnd = vi.fn()

    createSpeechSession('en-US', {
      onPartial: vi.fn(),
      onFinalSegment: vi.fn(),
      onError,
      onEnd,
    }).start()

    expect(stubInstance.start).toHaveBeenCalledTimes(1)

    // Fire fatal permission error
    stubInstance._fireError('not-allowed')

    // onError is called
    expect(onError).toHaveBeenCalledWith('not-allowed')

    // Session ends after the error
    stubInstance._fireEnd()

    // start() must NOT be called again — no restart loop
    expect(stubInstance.start).toHaveBeenCalledTimes(1)
    // onEnd is called (session truly done)
    expect(onEnd).toHaveBeenCalledTimes(1)
  })

  it('calls onError and onEnd for audio-capture after 3 retries are exhausted', () => {
    vi.useFakeTimers()
    const onError = vi.fn()
    const onEnd = vi.fn()

    createSpeechSession('en-US', {
      onPartial: vi.fn(),
      onFinalSegment: vi.fn(),
      onError,
      onEnd,
    }).start()

    // audio-capture is retryable — first 3 get scheduled retries
    stubInstance._fireError('audio-capture') // retry 1 scheduled
    stubInstance._fireError('audio-capture') // retry 2 scheduled
    stubInstance._fireError('audio-capture') // retry 3 scheduled
    // 4th is fatal (networkRetries === 3)
    stubInstance._fireError('audio-capture')

    expect(onError).toHaveBeenCalledWith('audio-capture')

    stubInstance._fireEnd()
    // After fatal, no more start() calls
    const startCallsBefore = stubInstance.start.mock.calls.length
    vi.runAllTimers()
    expect(stubInstance.start).toHaveBeenCalledTimes(startCallsBefore)
    expect(onEnd).toHaveBeenCalledTimes(1)

    vi.useRealTimers()
  })
})

describe('transcript resets on internal session restart', () => {
  it('does not accumulate finalTranscript across internal session resets', () => {
    const onFinalSegment = vi.fn()

    const session = createSpeechSession('en-US', {
      onPartial: vi.fn(),
      onFinalSegment,
      onError: vi.fn(),
      onEnd: vi.fn(),
    })
    session.start()

    // Fire a final segment
    stubInstance._fireFinalResult('open settings')
    expect(onFinalSegment).toHaveBeenCalledWith('open settings')
    expect(session.getFinalTranscript()).toBe('open settings')

    // Session internally resets (onend fires, shouldRestart = true → start() again)
    stubInstance._fireEnd()
    expect(stubInstance.start).toHaveBeenCalledTimes(2)

    // After reset, transcript should be empty
    expect(session.getFinalTranscript()).toBe('')
  })
})

describe('normal restart path', () => {
  it('calls onEnd when session is explicitly stopped', () => {
    const onEnd = vi.fn()
    const session = createSpeechSession('en-US', {
      onPartial: vi.fn(),
      onFinalSegment: vi.fn(),
      onError: vi.fn(),
      onEnd,
    })
    session.start()
    session.stop()
    // stop() sets shouldRestart = false; onend should call callbacks.onEnd
    stubInstance._fireEnd()
    expect(onEnd).toHaveBeenCalledTimes(1)
    // start() not called again after explicit stop
    expect(stubInstance.start).toHaveBeenCalledTimes(1)
  })
})
