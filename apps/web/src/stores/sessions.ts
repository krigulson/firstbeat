import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { SessionResponse } from '@firstbeat/shared'
import { isRecord, readJson, writeJson } from '@/lib/storage'

export const SESSIONS_STORAGE_KEY = 'firstbeat:sessions:v1'
/** Sessions older than this are dropped (rooms close long before). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export type SessionRole = SessionResponse['role']

export interface StoredSession {
  code: string
  roomId: string
  role: SessionRole
  participantId: string
  /** Opaque bearer token. Never log it. */
  token: string
  savedAt: number
}

function isStoredSession(value: unknown): value is StoredSession {
  return (
    isRecord(value) &&
    typeof value.code === 'string' &&
    typeof value.roomId === 'string' &&
    (value.role === 'player' || value.role === 'spectator') &&
    typeof value.participantId === 'string' &&
    typeof value.token === 'string' &&
    typeof value.savedAt === 'number'
  )
}

function isSessionMap(value: unknown): value is Record<string, StoredSession> {
  return isRecord(value) && Object.values(value).every(isStoredSession)
}

export function sessionKey(code: string, role: SessionRole): string {
  return `${role}:${code.toUpperCase()}`
}

/** Session tokens per room code (players and TV spectators kept apart), used to resume. */
export const useSessionsStore = defineStore('sessions', () => {
  const now = Date.now()
  const loaded = readJson(SESSIONS_STORAGE_KEY, isSessionMap) ?? {}
  const sessions = ref<Record<string, StoredSession>>(
    Object.fromEntries(Object.entries(loaded).filter(([, s]) => now - s.savedAt < MAX_AGE_MS)),
  )

  function persist(): void {
    writeJson(SESSIONS_STORAGE_KEY, sessions.value)
  }

  function get(code: string, role: SessionRole = 'player'): StoredSession | null {
    return sessions.value[sessionKey(code, role)] ?? null
  }

  function save(res: SessionResponse): StoredSession {
    const entry: StoredSession = {
      code: res.code.toUpperCase(),
      roomId: res.roomId,
      role: res.role,
      participantId: res.participantId,
      token: res.token,
      savedAt: Date.now(),
    }
    sessions.value = { ...sessions.value, [sessionKey(entry.code, entry.role)]: entry }
    persist()
    return entry
  }

  function remove(code: string, role: SessionRole = 'player'): void {
    const key = sessionKey(code, role)
    if (!(key in sessions.value)) return
    const next = { ...sessions.value }
    delete next[key]
    sessions.value = next
    persist()
  }

  return { sessions, get, save, remove }
})
