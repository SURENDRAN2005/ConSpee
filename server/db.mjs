import fs from 'node:fs'
import path from 'node:path'
import { MongoClient } from 'mongodb'

/**
 * Load key=value pairs from a local .env file without overriding existing env vars.
 * @param {string} envPath
 */
export function loadEnvFile(envPath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) return
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = val
  }
}

export const COLLECTIONS = [
  'users',
  'user_profiles',
  'psychological_assessments',
  'speech_assessments',
  'practice_sessions',
  'conversation_sessions',
  'user_progress',
  'user_preferences',
  'personalized_recommendations',
]

export async function ensureIndexes(database) {
  await Promise.all([
    database.collection('users').createIndex({ email: 1 }, { unique: true }),
    database.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database.collection('user_profiles').createIndex({ user_id: 1 }, { unique: true }),
    database.collection('user_preferences').createIndex({ user_id: 1 }, { unique: true }),
    database.collection('user_progress').createIndex({ user_id: 1 }, { unique: true }),
    database.collection('psychological_assessments').createIndex({ user_id: 1, completed_at: -1 }),
    database
      .collection('psychological_assessments')
      .createIndex({ user_id: 1, client_id: 1 }, { unique: true, sparse: true }),
    database.collection('speech_assessments').createIndex({ user_id: 1, created_at: -1 }),
    database
      .collection('speech_assessments')
      .createIndex({ user_id: 1, client_id: 1 }, { unique: true, sparse: true }),
    database.collection('practice_sessions').createIndex({ user_id: 1, completed_at: -1 }),
    database.collection('practice_sessions').createIndex({ user_id: 1, scenario: 1, completed_at: -1 }),
    database
      .collection('practice_sessions')
      .createIndex({ user_id: 1, client_id: 1 }, { unique: true, sparse: true }),
    database.collection('conversation_sessions').createIndex({ user_id: 1, updated_at: -1 }),
    database
      .collection('conversation_sessions')
      .createIndex({ user_id: 1, client_id: 1 }, { unique: true, sparse: true }),
    database.collection('personalized_recommendations').createIndex({ user_id: 1, created_at: -1 }),
    database
      .collection('personalized_recommendations')
      .createIndex({ user_id: 1, recommendation_id: 1 }, { unique: true, sparse: true }),
  ])
}

let client = null
let db = null
let connectPromise = null
let lastError = null

/**
 * Connect to MongoDB Atlas using MONGODB_URI and ensure required indexes exist.
 * Returns null if MONGODB_URI is not configured.
 */
export async function getDb() {
  if (db) return db
  const uri = process.env.MONGODB_URI?.trim()
  if (!uri) {
    lastError = 'MONGODB_URI is not set.'
    return null
  }
  if (!connectPromise) {
    connectPromise = (async () => {
      try {
        client = new MongoClient(uri, {
          serverSelectionTimeoutMS: 5000,
          maxPoolSize: 10,
        })
        await client.connect()
        let dbFromUri = ''
        try {
          dbFromUri = new URL(uri).pathname.replace(/^\/+/, '').trim()
        } catch {}
        const database = client.db(process.env.MONGODB_DB?.trim() || dbFromUri || 'conspee_db')
        await ensureIndexes(database)
        db = database
        lastError = null
        return db
      } catch (err) {
        lastError = err?.message || 'Failed to connect to MongoDB Atlas.'
        connectPromise = null
        if (client) {
          await client.close().catch(() => {})
          client = null
        }
        return null
      }
    })()
  }
  return connectPromise
}

/**
 * Return current MongoDB Atlas connection status for diagnostics.
 */
export function getDbStatus() {
  return {
    configured: Boolean(process.env.MONGODB_URI?.trim()),
    connected: Boolean(db),
    error: db ? null : lastError,
  }
}

/**
 * Close the MongoDB client cleanly on shutdown.
 */
export async function closeDb() {
  if (client) {
    await client.close().catch(() => {})
    client = null
    db = null
    connectPromise = null
  }
}
