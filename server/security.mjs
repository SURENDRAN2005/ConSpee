import crypto from 'node:crypto'
import argon2 from 'argon2'

/**
 * Hash a plaintext password using Argon2id (OWASP recommended low-memory profile).
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(password) {
  return argon2.hash(String(password), {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  })
}

/**
 * Verify a plaintext password against a stored Argon2id hash (or legacy scrypt salt:hash).
 * @param {string} password
 * @param {string} stored
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored) return false
  if (stored.startsWith('$argon2')) {
    try {
      return await argon2.verify(stored, String(password))
    } catch {
      return false
    }
  }
  if (!stored.includes(':')) return false
  const [salt, expectedHex] = stored.split(':')
  if (!salt || !expectedHex) return false
  const expected = Buffer.from(expectedHex, 'hex')
  const actual = crypto.scryptSync(String(password), salt, expected.length)
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
}

/**
 * Return true if the stored password hash should be upgraded to Argon2id.
 * @param {string} stored
 * @returns {boolean}
 */
export function needsPasswordRehash(stored) {
  return typeof stored !== 'string' || !stored.startsWith('$argon2id$')
}

/**
 * Generate a cryptographically random session token.
 * @returns {string}
 */
export function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url')
}

/**
 * Hash a session token with SHA-256 before storing in MongoDB.
 * @param {string} token
 * @returns {string}
 */
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

/**
 * Normalize and validate an email address.
 * @param {unknown} email
 * @returns {string|null}
 */
export function normalizeEmail(email) {
  if (typeof email !== 'string') return null
  const clean = email.trim().toLowerCase()
  if (clean.length < 5 || clean.length > 254) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return null
  return clean
}

/**
 * Return a fresh ConSpee user data object.
 */
export function freshUserData() {
  return {
    log: [],
    auto: false,
    large: false,
    goal: null,
    role: null,
    focus: null,
    check: null,
    age: null,
    note: '',
    recommendations: [],
    updatedAt: 0,
  }
}

/**
 * Sanitize user progress/preference payload before saving to MongoDB Atlas.
 * @param {unknown} raw
 */
export function sanitizeUserData(raw) {
  const base = freshUserData()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  return {
    log: Array.isArray(raw.log) ? raw.log.slice(0, 200) : [],
    auto: Boolean(raw.auto),
    large: Boolean(raw.large),
    goal: typeof raw.goal === 'number' ? raw.goal : null,
    role: typeof raw.role === 'number' ? raw.role : null,
    focus: typeof raw.focus === 'number' ? raw.focus : null,
    check: raw.check && typeof raw.check === 'object' && !Array.isArray(raw.check) ? raw.check : null,
    age: typeof raw.age === 'number' ? raw.age : null,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 1000) : '',
    recommendations: Array.isArray(raw.recommendations) ? raw.recommendations.slice(0, 50) : [],
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  }
}
