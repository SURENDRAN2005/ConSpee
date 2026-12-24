import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeDb, getDb, getDbStatus, loadEnvFile } from './db.mjs'
import {
  clearUserCollections,
  deleteUserAccount,
  listPracticeSessions,
  syncUserCollections,
} from './store.mjs'
import {
  freshUserData,
  hashPassword,
  hashToken,
  needsPasswordRehash,
  newSessionToken,
  normalizeEmail,
  sanitizeUserData,
  verifyPassword,
} from './security.mjs'

const SESSION_COOKIE = 'conspee_session'
const OAUTH_STATE_COOKIE = 'conspee_oauth_state'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_BODY_BYTES = 1024 * 1024

const TTS_CACHE = new Map()
const TTS_MAX_CACHE = 64

function splitTtsText(text, maxLen = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600)
  if (!clean) return []
  if (clean.length <= maxLen) return [clean]
  const chunks = []
  let rest = clean
  while (rest.length > 0) {
    if (rest.length <= maxLen) {
      chunks.push(rest)
      break
    }
    let cut = rest.lastIndexOf('. ', maxLen)
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('? ', maxLen)
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(', ', maxLen)
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen)
    if (cut <= 0) cut = maxLen
    else cut += 1
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return chunks.filter(Boolean).slice(0, 4)
}

async function fetchTtsMp3(text, lang = 'en') {
  const safeLang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(lang) ? lang : 'en'
  const chunks = splitTtsText(text)
  if (!chunks.length) return null
  const key = `${safeLang}:${chunks.join(' ')}`
  const cached = TTS_CACHE.get(key)
  if (cached) return cached
  const parts = []
  for (const chunk of chunks) {
    const ttsUrl =
      'https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob' +
      `&tl=${encodeURIComponent(safeLang)}&q=${encodeURIComponent(chunk)}`
    const resp = await fetch(ttsUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!resp.ok) throw new Error(`TTS upstream HTTP ${resp.status}`)
    parts.push(Buffer.from(await resp.arrayBuffer()))
  }
  const combined = Buffer.concat(parts)
  if (TTS_CACHE.size >= TTS_MAX_CACHE) {
    const oldest = TTS_CACHE.keys().next().value
    if (oldest !== undefined) TTS_CACHE.delete(oldest)
  }
  TTS_CACHE.set(key, combined)
  return combined
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.f16': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
}

function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  res.end(body)
}

function parseCookies(req) {
  const header = req.headers.cookie || ''
  const out = {}
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    try {
      out[k] = decodeURIComponent(v)
    } catch {
      out[k] = v
    }
  }
  return out
}

function oauthStateCookieHeader(value, maxAgeSeconds) {
  const parts = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (process.env.NODE_ENV === 'production') parts.push('Secure')
  return parts.join('; ')
}
function googleRedirectUri(req) {
  if (process.env.GOOGLE_REDIRECT_URI?.trim()) return process.env.GOOGLE_REDIRECT_URI.trim()
  const proto =
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() ||
    (process.env.NODE_ENV === 'production' ? 'https' : 'http')
  return `${proto}://${req.headers.host || '127.0.0.1:8181'}/api/auth/google/callback`
}
function sendRedirect(res, location, cookies = []) {
  const headers = { Location: location, 'Cache-Control': 'no-store' }
  if (cookies.length) headers['Set-Cookie'] = cookies
  res.writeHead(302, headers)
  res.end()
}
function sessionCookieHeader(token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ]
  if (process.env.NODE_ENV === 'production') parts.push('Secure')
  return parts.join('; ')
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      throw Object.assign(new Error('Request body too large.'), { status: 413 })
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('Invalid JSON request body.'), { status: 400 })
  }
}

async function getAuthenticatedSession(req, db) {
  const token = parseCookies(req)[SESSION_COOKIE]
  if (!token) return null
  const tokenHash = hashToken(token)
  const session = await db.collection('sessions').findOne({
    _id: tokenHash,
    expiresAt: { $gt: new Date() },
  })
  if (!session) return null
  const user = await db.collection('users').findOne({ _id: session.userId })
  if (!user) return null
  return { tokenHash, user }
}

async function createSession(db, userId) {
  const token = newSessionToken()
  await db.collection('sessions').insertOne({
    _id: hashToken(token),
    userId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  })
  return token
}

function publicUser(user) {
  return {
    email: user.email,
    name: user.display_name || user.name || '',
    account_status: user.account_status || 'active',
  }
}

/**
 * Create the ConSpee HTTP server handling auth/data API routes and static dist files.
 * @param {{ resolveDb?: () => Promise<any>, dbStatus?: () => any, distDir?: string }} [opts]
 */
export function createAppServer(opts = {}) {
  const resolveDb = opts.resolveDb || getDb
  const dbStatus = opts.dbStatus || getDbStatus
  const distDir = path.resolve(opts.distDir || path.resolve(process.cwd(), 'dist'))
  const fetchImpl = opts.fetchImpl || fetch
  const getGoogleCreds =
    opts.getGoogleCreds ||
    (() => ({
      clientId: process.env.GOOGLE_CLIENT_ID?.trim() || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || '',
    }))

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const pathname = url.pathname

    if (pathname.startsWith('/api/')) {
      try {
        if (pathname === '/api/tts' && req.method === 'GET') {
          const text = url.searchParams.get('text') || ''
          const lang = url.searchParams.get('lang') || 'en'
          if (!text.trim()) {
            return sendJson(res, 400, { error: 'Missing text parameter.' })
          }
          try {
            const mp3 = await fetchTtsMp3(text, lang)
            if (!mp3?.length) return sendJson(res, 400, { error: 'No text to synthesize.' })
            res.writeHead(200, {
              'Content-Type': 'audio/mpeg',
              'Content-Length': mp3.length,
              'Cache-Control': 'public, max-age=86400',
            })
            res.end(mp3)
            return
          } catch (err) {
            return sendJson(res, 502, { error: err?.message || 'Speech synthesis unavailable.' })
          }
        }

        if (pathname === '/api/health' && req.method === 'GET') {
          await resolveDb()
          const { configured, connected } = dbStatus()
          const { clientId, clientSecret } = getGoogleCreds()
          return sendJson(res, 200, {
            ok: true,
            configured,
            connected,
            googleEnabled: Boolean(clientId && clientSecret),
            revision: process.env.RENDER_GIT_COMMIT ?? null,
          })
        }

        const db = await resolveDb()
        if (!db) {
          const status = dbStatus()
          return sendJson(res, 503, {
            error: status.configured
              ? 'Could not reach MongoDB Atlas. Check your connection string and network access.'
              : 'MongoDB Atlas is not configured on the server (missing MONGODB_URI in .env).',
          })
        }

        if (pathname === '/api/auth/me' && req.method === 'GET') {
          const { clientId, clientSecret } = getGoogleCreds()
          const googleEnabled = Boolean(clientId && clientSecret)
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 200, { user: null, googleEnabled })
          return sendJson(res, 200, {
            user: publicUser(auth.user),
            data: sanitizeUserData(auth.user.data),
            googleEnabled,
          })
        }

        if (pathname === '/api/auth/google' && req.method === 'GET') {
          const { clientId, clientSecret } = getGoogleCreds()
          if (!clientId || !clientSecret) {
            return sendRedirect(res, '/?authError=google_not_configured')
          }
          const oauthState = newSessionToken()
          const params = new URLSearchParams({
            client_id: clientId,
            redirect_uri: googleRedirectUri(req),
            response_type: 'code',
            scope: 'openid email profile',
            state: oauthState,
            prompt: 'select_account',
          })
          return sendRedirect(
            res,
            'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString(),
            [oauthStateCookieHeader(oauthState, 600)],
          )
        }

        if (pathname === '/api/auth/google/callback' && req.method === 'GET') {
          const { clientId, clientSecret } = getGoogleCreds()
          if (!clientId || !clientSecret) {
            return sendRedirect(res, '/?authError=google_not_configured')
          }
          const code = url.searchParams.get('code') || ''
          const returnedState = url.searchParams.get('state') || ''
          const expectedState = parseCookies(req)[OAUTH_STATE_COOKIE] || ''
          const clearState = oauthStateCookieHeader('', 0)
          if (!code || !returnedState || !expectedState || returnedState !== expectedState) {
            return sendRedirect(res, '/?authError=google_failed', [clearState])
          }
          const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: googleRedirectUri(req),
              grant_type: 'authorization_code',
            }),
          })
          const tokenJson = await tokenRes.json().catch(() => ({}))
          if (!tokenRes.ok || !tokenJson.access_token) {
            return sendRedirect(res, '/?authError=google_failed', [clearState])
          }
          const userRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
            headers: { Authorization: 'Bearer ' + tokenJson.access_token },
          })
          const profile = await userRes.json().catch(() => ({}))
          const email = normalizeEmail(profile.email)
          if (!userRes.ok || !email || profile.email_verified === false) {
            return sendRedirect(res, '/?authError=google_failed', [clearState])
          }
          const name = typeof profile.name === 'string' ? profile.name.trim().slice(0, 60) : ''
          const now = new Date()
          let user = await db.collection('users').findOne({ email })
          if (!user) {
            const doc = {
              email,
              name,
              googleId: String(profile.sub || ''),
              authProvider: 'google',
              data: freshUserData(),
              createdAt: now,
              updatedAt: now,
            }
            const inserted = await db.collection('users').insertOne(doc)
            user = { _id: inserted.insertedId, ...doc }
          } else {
            await db.collection('users').updateOne(
              { _id: user._id },
              {
                $set: {
                  googleId: String(profile.sub || user.googleId || ''),
                  name: user.name || name,
                  updatedAt: now,
                },
              },
            )
          }
          const sessionToken = await createSession(db, user._id)
          return sendRedirect(res, '/', [
            clearState,
            sessionCookieHeader(sessionToken, Math.floor(SESSION_TTL_MS / 1000)),
          ])
        }

        if (pathname === '/api/auth/register' && req.method === 'POST') {
          const body = await readJsonBody(req)
          const email = normalizeEmail(body.email)
          const password = typeof body.password === 'string' ? body.password : ''
          const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
          if (!email) return sendJson(res, 400, { error: 'Please enter a valid email address.' })
          if (password.length < 8) {
            return sendJson(res, 400, { error: 'Password must be at least 8 characters.' })
          }

          const existing = await db.collection('users').findOne({ email })
          if (existing) {
            return sendJson(res, 409, { error: 'An account with this email already exists.' })
          }

          const now = new Date()
          const userData = sanitizeUserData(body.data)
          const doc = {
            display_name: name,
            email,
            password_hash: await hashPassword(password),
            account_status: 'active',
            data: userData,
            created_at: now,
            updated_at: now,
            last_login_at: now,
          }
          const result = await db.collection('users').insertOne(doc)
          await syncUserCollections(db, result.insertedId, userData, { force: true })
          const token = await createSession(db, result.insertedId)
          return sendJson(
            res,
            201,
            { user: publicUser(doc), data: userData },
            { 'Set-Cookie': sessionCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)) },
          )
        }

        if (pathname === '/api/auth/login' && req.method === 'POST') {
          const body = await readJsonBody(req)
          const email = normalizeEmail(body.email)
          const password = typeof body.password === 'string' ? body.password : ''
          if (!email || !password) {
            return sendJson(res, 400, { error: 'Please enter your email and password.' })
          }

          const user = await db.collection('users').findOne({ email })
          const storedHash = user?.password_hash || user?.passwordHash
          if (!user || user.account_status === 'deleted' || !(await verifyPassword(password, storedHash))) {
            return sendJson(res, 401, { error: 'Incorrect email or password.' })
          }

          const now = new Date()
          const loginSet = { last_login_at: now, updated_at: now }
          if (needsPasswordRehash(storedHash)) {
            loginSet.password_hash = await hashPassword(password)
          }
          await db.collection('users').updateOne({ _id: user._id }, { $set: loginSet })

          const token = await createSession(db, user._id)
          return sendJson(
            res,
            200,
            { user: publicUser(user), data: sanitizeUserData(user.data) },
            { 'Set-Cookie': sessionCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)) },
          )
        }

        if (pathname === '/api/auth/account' && req.method === 'DELETE') {
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 401, { error: 'Please sign in first.' })
          await deleteUserAccount(db, auth.user._id)
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': sessionCookieHeader('', 0) })
        }

        if (pathname === '/api/auth/logout' && req.method === 'POST') {
          const token = parseCookies(req)[SESSION_COOKIE]
          if (token) {
            await db.collection('sessions').deleteOne({ _id: hashToken(token) })
          }
          return sendJson(
            res,
            200,
            { ok: true },
            { 'Set-Cookie': sessionCookieHeader('', 0) },
          )
        }

        if (pathname === '/api/data' && req.method === 'PUT') {
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 401, { error: 'Please sign in to save to the cloud.' })
          const body = await readJsonBody(req)
          const result = await syncUserCollections(db, auth.user._id, body.data)
          return sendJson(res, 200, result)
        }

        if (pathname === '/api/sync' && req.method === 'POST') {
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 401, { error: 'Please sign in to sync queued updates.' })
          const body = await readJsonBody(req)
          const result = await syncUserCollections(db, auth.user._id, body.data)
          return sendJson(res, 200, result)
        }

        if (pathname === '/api/sessions' && req.method === 'GET') {
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 401, { error: 'Please sign in first.' })
          const limit = url.searchParams.get('limit') || '20'
          const skip = url.searchParams.get('skip') || '0'
          const sessions = await listPracticeSessions(db, auth.user._id, { limit, skip })
          return sendJson(res, 200, { sessions })
        }

        if (pathname === '/api/data' && req.method === 'DELETE') {
          const auth = await getAuthenticatedSession(req, db)
          if (!auth) return sendJson(res, 401, { error: 'Please sign in first.' })
          const cleanData = await clearUserCollections(db, auth.user._id)
          return sendJson(res, 200, { ok: true, data: cleanData })
        }

        return sendJson(res, 404, { error: 'API route not found.' })
      } catch (err) {
        const status = err?.status || 500
        return sendJson(res, status, { error: err?.message || 'Unexpected server error.' })
      }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Method Not Allowed')
    }

    const relPath = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
    const filePath = path.resolve(distDir, '.' + relPath)
    if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Forbidden')
    }

    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        return res.end('Not Found')
      }
      const ext = path.extname(filePath).toLowerCase()
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
      })
      if (req.method === 'HEAD') return res.end()
      fs.createReadStream(filePath).pipe(res)
    })
  })
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  loadEnvFile()
  const port = Number(process.env.PORT || 8181)
  const host = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1')
  const server = createAppServer()

  getDb().then((database) => {
    if (database) console.log('Connected to MongoDB Atlas.')
    else console.warn('MongoDB Atlas not connected:', getDbStatus().error)
  })

  server.listen(port, host, () => {
    console.log(`ConSpee server listening on http://${host}:${port}/`)
  })

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      await closeDb()
      server.close(() => process.exit(0))
    })
  }
}
