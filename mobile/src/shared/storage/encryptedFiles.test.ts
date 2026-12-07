import {
  cleanupStaleDecryptedTemporaryFiles,
  decryptToTemporaryFile,
  encryptAndQueueFile,
  syncFileQueue,
} from './encryptedFiles'
import { api } from '../api/client'
import { withLocalDataClear } from './localEntityCoordination'
import * as Crypto from 'expo-crypto'
const mockFiles = new Map<string, Uint8Array>(), mockRows = new Map<string, any>()
let mockEpoch = 1
const mockDatabase = {
  getFirstAsync: jest.fn(async (_sql: string, id: string) => mockRows.get(id) || null),
  getAllAsync: jest.fn(async (): Promise<Record<string, unknown>[]> => []),
  runAsync: jest.fn(async (_sql: string, id: string, _operation: string, uri: string, _name: string, _mime: string, _size: number, kind: string, owner: string, attachment: string) => {
    mockRows.set(id, { entity_type: kind, entity_id: owner, attachment_kind: attachment, local_uri: uri, status: 'pending' })
  }),
}
jest.mock('./database', () => ({ getDatabase: async () => mockDatabase }))
jest.mock('../auth/tokenStore', () => ({ getAuthSessionEpoch: () => mockEpoch }))
jest.mock('../api/client', () => ({ api: { upload: jest.fn() } }))
jest.mock('./cache', () => ({ upsertEntities: jest.fn() }))
jest.mock('../sync/syncState', () => ({ markSyncPending: jest.fn(), refreshSyncStateFromQueue: jest.fn() }))
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 'test-key', setItemAsync: jest.fn() }))
jest.mock('expo-crypto', () => ({ AESEncryptionKey: { import: async () => ({}) }, AESSealedData: { fromCombined: jest.fn() }, aesEncryptAsync: jest.fn(), aesDecryptAsync: jest.fn(), randomUUID: () => '44444444-4444-4444-8444-444444444444' }))
jest.mock('expo-file-system', () => {
  class File {
    uri: string
    constructor(...parts: any[]) { this.uri = parts.map(p => p.uri || p).join('/') }
    get name() { return this.uri.slice(this.uri.lastIndexOf('/') + 1) }
    get exists() { return mockFiles.has(this.uri) }
    get size() { return mockFiles.get(this.uri)?.length || 0 }
    bytes = async () => mockFiles.get(this.uri)!
    create() { mockFiles.set(this.uri, new Uint8Array()) }
    write(value: Uint8Array) { mockFiles.set(this.uri, value) }
    delete() { mockFiles.delete(this.uri) }
  }
  return {
    Paths: { document: 'file:///documents', cache: 'file:///cache' },
    Directory: class {
      uri: string
      constructor(...parts: any[]) { this.uri = parts.map(p => p.uri || p).join('/') }
      get exists() { return this.uri === 'file:///cache' }
      create() {}
      list() {
        return [...mockFiles.keys()]
          .filter(uri => uri.startsWith(this.uri + '/'))
          .map(uri => new File(uri))
      }
    },
    File,
  }
})
const body = { uri: 'file:///source', name: 'test.pdf', size: 10, mimeType: 'application/pdf', entityType: 'events', entityId: 'a'.repeat(24), attachmentKind: 'entityDocument', requestId: '11111111-1111-4111-8111-111111111111' }
beforeEach(() => {
  jest.clearAllMocks(); mockFiles.clear(); mockRows.clear(); mockEpoch = 1
  mockFiles.set(body.uri, new Uint8Array(10))
  ;(Crypto.aesEncryptAsync as jest.Mock).mockImplementation(async () => ({ combined: async () => new Uint8Array(30) }))
})
it('parallel/replayed share enqueue uses one encrypted file and one row; changed target is rejected', async () => {
  const [a, b] = await Promise.all([encryptAndQueueFile(body), encryptAndQueueFile(body)])
  expect(a.id).toBe(b.id); expect(mockDatabase.runAsync).toHaveBeenCalledTimes(1)
  expect(mockFiles.size).toBe(2)
  await expect(encryptAndQueueFile({ ...body, entityId: 'b'.repeat(24) })).rejects.toThrow('другой записи')
})
it('a late encryption result after account change or data clear never writes into the new account', async () => {
  let finish: (value: unknown) => void = () => undefined
  ;(Crypto.aesEncryptAsync as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const pending = encryptAndQueueFile(body)
  while (!(Crypto.aesEncryptAsync as jest.Mock).mock.calls.length) await Promise.resolve()
  mockEpoch++
  const cleared = withLocalDataClear(async () => { mockRows.clear() })
  finish({ combined: async () => new Uint8Array(30) })
  await expect(pending).rejects.toThrow('SESSION_CHANGED'); await cleared
  expect(mockDatabase.runAsync).not.toHaveBeenCalled(); expect(mockFiles.size).toBe(1)
})
it('actual bytes, not claimed metadata, enforce the file limit', async () => {
  mockFiles.set(body.uri, new Uint8Array(5 * 1024 * 1024 + 1))
  await expect(encryptAndQueueFile(body)).rejects.toThrow()
  expect(Crypto.aesEncryptAsync).not.toHaveBeenCalled(); expect(mockDatabase.runAsync).not.toHaveBeenCalled()
})

it('shares a temporary file with the current brand and cleans up old and new copies', async () => {
  const file = await encryptAndQueueFile(body)
  const decrypted = new Uint8Array([1, 2, 3])
  jest.mocked(Crypto.aesDecryptAsync).mockResolvedValueOnce(decrypted)

  const sharedUri = await decryptToTemporaryFile(file)
  expect(sharedUri).toBe(`file:///cache/vedelo-share-${file.id}-test.pdf`)
  expect(mockFiles.get(sharedUri)).toBe(decrypted)

  const oldSharedUri = `file:///cache/artistcrm-share-${file.id}-test.pdf`
  const uploadUri = `file:///cache/artistcrm-upload-${file.id}-test.pdf`
  const otherUri = 'file:///cache/test.pdf'
  for (const uri of [oldSharedUri, uploadUri, otherUri]) mockFiles.set(uri, decrypted)

  await cleanupStaleDecryptedTemporaryFiles()

  expect([...mockFiles.keys()].filter(uri => uri.startsWith('file:///cache/'))).toEqual([otherUri])
  expect(mockFiles.has(file.localUri)).toBe(true)
})

it('does not send a decrypted file after the account changes and removes the temporary file', async () => {
  const file = await encryptAndQueueFile(body)
  mockDatabase.getAllAsync.mockResolvedValueOnce([{
    id: file.id, local_uri: file.localUri, display_name: file.name,
    entity_type: file.entityType, entity_id: file.entityId, attachment_kind: file.attachmentKind,
  }])
  let release!: () => void
  const decrypting = new Promise<void>(entered => {
    jest.mocked(Crypto.aesDecryptAsync).mockImplementationOnce(() => new Promise(resolve => {
      release = () => resolve(new Uint8Array(10))
      entered()
    }))
  })
  const pending = syncFileQueue()
  const rejected = expect(pending).rejects.toThrow('SESSION_CHANGED')
  await decrypting
  mockEpoch++
  await withLocalDataClear(async () => { mockRows.clear() })
  release()
  await rejected

  expect(api.upload).not.toHaveBeenCalled()
  expect([...mockFiles.keys()].filter(uri => uri.startsWith('file:///cache/'))).toEqual([])
  expect(mockDatabase.runAsync).toHaveBeenCalledTimes(2)
})
