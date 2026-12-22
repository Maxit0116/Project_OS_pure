/**
 * DEV-ONLY in-memory registry of sample chat sessions.
 * Delete with the Diagram Graph sample before shipping.
 *
 * Sample sessions exist only here: `chatSessionStore` reads them from this registry and never
 * writes them to the API client, so loading a sample can't leave test conversations in the
 * person's real project (desktop) or in the mock store.
 */
import type { ChatSessionHead, ChatSessionRecord } from '@contracts/index'

const records = new Map<string, ChatSessionRecord>()

export function registerSampleSessions(next: ChatSessionRecord[]): void {
  for (const record of next) records.set(record.head.id, record)
}

export function clearSampleSessions(): void {
  records.clear()
}

export function hasSampleSessions(): boolean {
  return records.size > 0
}

export function isSampleSession(id: string | null | undefined): boolean {
  return Boolean(id && records.has(id))
}

export function getSampleSession(id: string): ChatSessionRecord | null {
  return records.get(id) ?? null
}

export function sampleSessionHeads(): ChatSessionHead[] {
  return [...records.values()].map((record) => record.head)
}
