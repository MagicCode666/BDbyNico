import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setItemStatus } from '../series/api'
import { addAlbum, updateEntry } from './api'
import type { Status } from './types'

type Row = {
  id: string
  user_id: string
  isbn: string
  status: string
  created_at?: string
  notes?: string | null
}

// Petite table en mémoire, avec la contrainte unique (user_id, isbn) de la vraie base
const db = vi.hoisted(() => ({ rows: [] as Row[] }))

vi.mock('../../lib/supabase', () => {
  function query(changes?: Partial<Row>) {
    const filters: [string, unknown][] = []
    const run = () => {
      const found = db.rows.filter((row) =>
        filters.every(([column, value]) => row[column as keyof Row] === value),
      )
      if (changes) found.forEach((row) => Object.assign(row, changes))
      return found
    }
    const builder = {
      eq: (column: string, value: unknown) => {
        filters.push([column, value])
        return builder
      },
      match: (values: Record<string, unknown>) => {
        filters.push(...Object.entries(values))
        return builder
      },
      // Mise à jour attendue directement, sans select()
      then: (resolve: (result: unknown) => unknown) => resolve({ data: run(), error: null }),
      select: () => (changes ? Promise.resolve({ data: run(), error: null }) : builder),
      maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
    }
    return builder
  }
  return {
    supabase: {
      rpc: () => Promise.resolve({ error: null }),
      from: () => ({
        insert: (row: Omit<Row, 'id'>) => {
          if (db.rows.some((r) => r.user_id === row.user_id && r.isbn === row.isbn))
            return Promise.resolve({ error: { code: '23505' } })
          db.rows.push({ id: 'nouveau', ...row })
          return Promise.resolve({ error: null })
        },
        update: (changes: Partial<Row>) => query(changes),
        select: () => query(),
      }),
    },
  }
})

const isbn = '9782070612758'
const add = (status: Status) => addAlbum('u1', { isbn, title: 'Un album', authors: [], status })
const BEFORE = '2026-01-01T00:00:00.000Z'
const NOW = '2026-12-27T10:00:00.000Z'
const existing = (status: Status): Row => ({
  id: 'i1',
  user_id: 'u1',
  isbn,
  status,
  notes: 'à garder',
  created_at: BEFORE,
})

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('addAlbum', () => {
  beforeEach(() => {
    db.rows = []
  })

  it('ajoute un album absent', async () => {
    await add('owned')
    expect(db.rows).toMatchObject([{ isbn, status: 'owned' }])
  })

  it('fait passer une envie en possédé, datée de maintenant, sans perdre ses notes', async () => {
    db.rows = [existing('wanted')]
    await add('owned')
    expect(db.rows).toEqual([{ ...existing('owned'), created_at: NOW }])
  })

  it.each([
    ['owned', 'owned', 'Vous possédez déjà cet album.'],
    ['owned', 'wanted', 'Vous possédez déjà cet album.'],
    ['wanted', 'wanted', 'Cet album est déjà dans vos envies.'],
  ] as const)(
    'déjà %s, ajouté en %s : refusé sans rien modifier',
    async (before, asked, message) => {
      db.rows = [existing(before)]
      await expect(add(asked)).rejects.toThrow(message)
      expect(db.rows).toEqual([existing(before)])
    },
  )
})

describe('date d’ajout au changement de statut', () => {
  const changes = {
    price: 12,
    condition: null,
    notes: 'nouvelle note',
    acquiredOn: null,
    dedication: null,
    dedicationBy: null,
    firstEdition: false,
  }
  const cases = [
    ['wanted', 'owned', NOW],
    ['owned', 'owned', BEFORE],
    ['owned', 'wanted', BEFORE],
    ['wanted', 'wanted', BEFORE],
  ] as const

  it.each(cases)('fiche de l’album : %s vers %s', async (before, after, date) => {
    db.rows = [existing(before)]
    await updateEntry('i1', { ...changes, status: after })
    expect(db.rows).toMatchObject([
      { status: after, created_at: date, notes: 'nouvelle note', price: 12 },
    ])
  })

  it.each(cases)('bouton d’état : %s vers %s', async (before, after, date) => {
    db.rows = [existing(before)]
    await setItemStatus('i1', after)
    expect(db.rows).toEqual([{ ...existing(after), created_at: date }])
  })
})
