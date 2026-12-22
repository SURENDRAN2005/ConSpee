const DB_NAME = 'conspee.idb.v1'
const DB_VERSION = 1

function openIdb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache')
        if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function idbSaveState(data) {
  const db = await openIdb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('cache', 'readwrite')
      tx.objectStore('cache').put(data, 'user_data')
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export async function idbLoadState() {
  const db = await openIdb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('cache', 'readonly')
      const req = tx.objectStore('cache').get('user_data')
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function enqueuePendingSync(data) {
  const db = await openIdb()
  if (!db) return 0
  const id = `sync-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  await new Promise((resolve) => {
    try {
      const tx = db.transaction('queue', 'readwrite')
      tx.objectStore('queue').put({ id, at: Date.now(), data })
      tx.oncomplete = resolve
      tx.onerror = resolve
    } catch {
      resolve()
    }
  })
  return countPendingSync()
}

export async function countPendingSync() {
  const db = await openIdb()
  if (!db) return 0
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('queue', 'readonly')
      const req = tx.objectStore('queue').count()
      req.onsuccess = () => resolve(req.result || 0)
      req.onerror = () => resolve(0)
    } catch {
      resolve(0)
    }
  })
}

export async function listPendingSync() {
  const db = await openIdb()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('queue', 'readonly')
      const req = tx.objectStore('queue').getAll()
      req.onsuccess = () => resolve(req.result || [])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function clearPendingSync() {
  const db = await openIdb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('queue', 'readwrite')
      tx.objectStore('queue').clear()
      tx.oncomplete = resolve
      tx.onerror = resolve
    } catch {
      resolve()
    }
  })
}

export async function clearAllIdb() {
  const db = await openIdb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(['cache', 'queue'], 'readwrite')
      tx.objectStore('cache').clear()
      tx.objectStore('queue').clear()
      tx.oncomplete = resolve
      tx.onerror = resolve
    } catch {
      resolve()
    }
  })
}

export function newClientId(prefix = 'turn') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}
