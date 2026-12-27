import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '../../theme/ThemeProvider'
import AddAlbumPage from './AddAlbumPage'
import { AlreadyInCollectionError } from './api'

vi.mock('../friends/useIncomingRequests', () => ({ useIncomingRequests: () => 0 }))
vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../components/shell/useAccountSummary', () => ({
  useAccountSummary: () => ({ pseudo: 'Nico', role: 'user' }),
  ROLE_LABELS: { user: '', moderator: '', admin: '' },
}))
vi.mock('../governance/api', () => ({ setEditionKind: vi.fn() }))
vi.mock('./lookup', () => ({ findAlbumInfo: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: {} }))
vi.mock('./scan/BarcodeScanner', () => ({
  default: ({ onDetect }: { onDetect: (isbn: string) => void }) => (
    <button onClick={() => onDetect('9782070612758')}>Simuler le scan</button>
  ),
}))

const addAlbum = vi.fn()
const getMyStatus = vi.fn()
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  addAlbum: (...args: unknown[]) => addAlbum(...args),
  getMyStatus: (...args: unknown[]) => getMyStatus(...args),
}))

function renderAt(path: string) {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/collection/ajouter" element={<AddAlbumPage />} />
          <Route path="/collection/:isbn" element={<p>Fiche de l’album</p>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
}

// Accolades : Vitest appellerait un mock renvoyé ici comme fonction de nettoyage
beforeEach(() => {
  getMyStatus.mockReset().mockResolvedValue(null)
})

describe('AddAlbumPage : référencer sans collectionner', () => {
  beforeEach(() => addAlbum.mockReset().mockResolvedValue(undefined))
  afterEach(cleanup)

  it('propose « catalogue seulement » et ne l’ajoute à aucune liste', async () => {
    renderAt('/collection/ajouter?serie=Naheulbeuk&tome=7&statut=catalogue')
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Statut' }).value).toBe(
      'catalogue',
    )
    fireEvent.change(screen.getByLabelText(/^ISBN/), { target: { value: '9782070612758' } })
    fireEvent.change(screen.getByLabelText(/^Titre/), { target: { value: 'Troisième Saison' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer dans le catalogue' }))
    await waitFor(() => expect(addAlbum).toHaveBeenCalled())
    expect(addAlbum.mock.calls[0][1]).toMatchObject({
      isbn: '9782070612758',
      seriesName: 'Naheulbeuk',
      volume: 7,
      status: null,
    })
    expect(await screen.findByText('Fiche de l’album')).toBeTruthy()
  })

  it('ajoute à la collection par défaut', async () => {
    renderAt('/collection/ajouter')
    fireEvent.change(screen.getByLabelText(/^ISBN/), { target: { value: '9782070612758' } })
    fireEvent.change(screen.getByLabelText(/^Titre/), { target: { value: 'Un album' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
    await waitFor(() => expect(addAlbum).toHaveBeenCalled())
    expect(addAlbum.mock.calls[0][1]).toMatchObject({ status: 'owned' })
  })
})

describe('AddAlbumPage : album déjà présent', () => {
  beforeEach(() => {
    addAlbum.mockReset()
  })
  afterEach(cleanup)

  function scan() {
    renderAt('/collection/ajouter')
    fireEvent.click(screen.getByRole('button', { name: 'Scanner un code-barres' }))
    fireEvent.click(screen.getByRole('button', { name: 'Simuler le scan' }))
  }

  it.each([
    ['wanted', /est dans vos envies/],
    ['owned', /Vous possédez déjà cet album/],
  ])('le signale dès le scan (%s), avec un lien vers la fiche', async (status, message) => {
    getMyStatus.mockResolvedValue(status)
    scan()
    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Voir sa fiche' }).getAttribute('href')).toBe(
      '/collection/9782070612758',
    )
    expect(addAlbum).not.toHaveBeenCalled()
  })

  it('ne le signale plus quand l’ISBN change', async () => {
    getMyStatus.mockResolvedValue('owned')
    scan()
    await screen.findByText(/Vous possédez déjà/)
    fireEvent.change(screen.getByLabelText(/^ISBN/), { target: { value: '978' } })
    expect(screen.queryByText(/Vous possédez déjà/)).toBeNull()
  })

  it('mène à la fiche quand l’ajout est refusé, même si l’indication a échoué', async () => {
    getMyStatus.mockRejectedValue(new Error('réseau'))
    addAlbum.mockRejectedValue(new AlreadyInCollectionError('owned'))
    scan()
    fireEvent.change(screen.getByLabelText(/^Titre/), { target: { value: 'Un album' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }))
    expect((await screen.findByText(/Vous possédez déjà cet album/)).getAttribute('role')).toBe(
      'alert',
    )
    fireEvent.click(screen.getByRole('link', { name: 'Voir sa fiche' }))
    expect(await screen.findByText('Fiche de l’album')).toBeTruthy()
  })
})
