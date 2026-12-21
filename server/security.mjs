import crypto from 'node:crypto'

/**
 * Hash a plaintext password with a random 16-byte salt using scrypt.
 * @param {string} password
 * @returns {string}
 */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

/**
 * Verify a plaintext password against a stored `salt:hash` string.
 * @param {string} password
 * @param {string} stored
 * @returns {boolean}
 */
export function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false
  const [salt, expectedHex] = stored.split(':')
  if (!salt || !expectedHex) return false
  const expected = Buffer.from(expectedHex, 'hex')
  const actual = crypto.scryptSync(password, salt, expected.length)
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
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
  }
}
