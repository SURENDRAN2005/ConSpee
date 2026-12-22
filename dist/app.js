import paths from './symbols.js'
import { activityPhotos } from './photos.js'
import { topicOf } from './questions.js'
import { reportHtml, sessionCsv } from './report.js'
import { Take, warm, dispose, play, silence } from './audio.js'
import { conversationManager } from './ai/index.js'
import {
  rooms,
  roles,
  levels,
  types,
  recommend,
  rankRooms,
  selectPrompt,
  initial,
  loadPersonal,
  fuseUserState,
  loadQuestions,
  question,
  decideAdaptation,
  dualLoopDecide,
  guidance,
} from './coach.js'
import { S, compute, domains } from './checkin.js'

const $ = (s) => document.querySelector(s),
  root = $('#page'),
  key = 'conspee.local.v1'
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const ico = (k) =>
  k ? `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">${paths[k] || ''}</svg>` : ''
const art = (n) => `<img class="art" src="${activityPhotos[n]}" alt="" width="896" height="448">`
const button = (label, icon, run, kind = '', detail = '') => ({ label, icon, run, kind, detail })
const fresh = () => ({
  log: [],
  auto: false,
  large: false,
  goal: null,
  role: null,
  focus: null,
  check: null,
  age: null,
  note: '',
})
let d = fresh(),
  persist = true
try {
  d = { ...d, ...JSON.parse(localStorage.getItem(key) || '{}') }
  if (!Array.isArray(d.log)) d = fresh()
} catch {
  persist = false
}
let page = 'home',
  lastPage,
  view,
  actions = [],
  state = {},
  take = null,
  pcm = null,
  room = null,
  level = 0,
  people = 0,
  turn = 0,
  prompt = '',
  promptSource = '',
  result = null,
  world,
  pendingWorld
let mode = 'speech',
  recording = false,
  busy = false,
  attempt = 0,
  alertTimer,
  readId = 0,
  installEvent,
  voice = null,
  xrSupported = false,
  practiceActive = false,
  user = null,
  authMode = 'login',
  authError = '',
  authBusy = false,
  googleEnabled = false,
  syncTimer = null,
  syncNote = ''
const date = (t) =>
  new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const home = () => go('home'),
  to = (p) => () => go(p)
const face = ['Frown', 'Meh', 'Smile'],
  comfortWords = ['Uncomfortable', 'Okay', 'Comfortable'],
  confidenceWords = ['Unsure', 'Some confidence', 'Confident']
const tiles = [
  ['Check in', 'How do you feel?', 'check', 'Heart'],
  ['Speech check', 'Record your voice', 'speech', 'Mic'],
  ['Practice rooms', 'Try a 3D conversation', 'rooms', 'Glasses'],
  ['My progress', 'See your journey', 'progress', 'ChartNoAxesColumn'],
]
function notify(message) {
  clearTimeout(alertTimer)
  $('#notice').textContent = message
  $('#notice').classList.add('up')
  world?.notice(message)
  alertTimer = setTimeout(() => $('#notice').classList.remove('up'), 4400)
}
function save() {
  try {
    localStorage.setItem(key, JSON.stringify(d))
    persist = true
  } catch {
    persist = false
    notify('Storage is unavailable. Your changes will last only until you close this page.')
  }
  if (user) syncCloud(true)
}
function mergeData(localData, remoteData) {
  const local = { ...fresh(), ...(localData || {}) }
  const remote = { ...fresh(), ...(remoteData || {}) }
  const seen = new Set()
  const mergedLog = [...(remote.log || []), ...(local.log || [])]
    .filter((entry) => {
      if (!entry || typeof entry !== 'object') return false
      const k = entry.at ?? JSON.stringify(entry)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 200)
  const localCheckDate = local.check?.date || 0
  const remoteCheckDate = remote.check?.date || 0
  return {
    log: mergedLog,
    auto: remote.auto || local.auto,
    large: remote.large || local.large,
    goal: remote.goal ?? local.goal,
    role: remote.role ?? local.role,
    focus: remote.focus ?? local.focus,
    check: remoteCheckDate >= localCheckDate ? remote.check : local.check,
    age: remote.age ?? local.age,
    note: remote.note || local.note || '',
  }
}
async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Request failed.')
  return data
}
function scheduleSync() {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => syncCloud(true), 400)
}
async function syncCloud(quietMode = false) {
  if (!user) return
  try {
    await api('/api/data', 'PUT', { data: d })
    syncNote = 'Synced to MongoDB Atlas'
    if (!quietMode) {
      notify('Progress and preferences synced to MongoDB Atlas.')
      if (page === 'auth') render()
    }
  } catch (err) {
    syncNote = err.message
    if (!quietMode) notify(err.message)
  }
}
async function hydrateAuth() {
  const params = new URLSearchParams(location.search)
  const errCode = params.get('authError')
  if (errCode) {
    history.replaceState({}, '', location.pathname)
    authError =
      errCode === 'google_not_configured'
        ? 'Google sign-in is not configured on this server yet (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).'
        : 'Google sign-in could not be completed. Please try again.'
    page = 'auth'
    render(true)
  }
  try {
    const res = await api('/api/auth/me')
    googleEnabled = Boolean(res.googleEnabled)
    if (res.user) {
      user = res.user
      if (res.data) {
        d = { ...fresh(), ...res.data }
        try {
          localStorage.setItem(key, JSON.stringify(d))
        } catch {}
      }
      syncNote = 'Synced to MongoDB Atlas'
      render()
    } else if (page === 'auth') {
      render()
    }
  } catch {}
}
async function submitAuth(form) {
  if (authBusy) return
  const fd = new FormData(form)
  const email = String(fd.get('email') || '').trim()
  const password = String(fd.get('password') || '')
  const name = String(fd.get('name') || '').trim()
  authError = ''
  authBusy = true
  render()
  try {
    const isReg = authMode === 'register'
    const endpoint = isReg ? '/api/auth/register' : '/api/auth/login'
    const payload = isReg ? { email, password, name, data: d } : { email, password }
    const res = await api(endpoint, 'POST', payload)
    user = res.user
    const hadLocal = (d.log?.length || 0) > 0 || !!d.check
    d = isReg ? { ...fresh(), ...(res.data || d) } : mergeData(d, res.data)
    try {
      localStorage.setItem(key, JSON.stringify(d))
    } catch {}
    if (!isReg && hadLocal) syncCloud(true)
    syncNote = 'Synced to MongoDB Atlas'
    authBusy = false
    home()
    notify('Signed in as ' + (user.name || user.email) + '.')
  } catch (err) {
    authBusy = false
    authError = err.message
    render()
  }
}
async function signOut() {
  try {
    await api('/api/auth/logout', 'POST')
  } catch {}
  clearTimeout(syncTimer)
  user = null
  syncNote = ''
  authError = ''
  authMode = 'login'
  d = fresh()
  state = {}
  try {
    localStorage.removeItem(key)
  } catch {}
  home()
  notify('Signed out. You can continue practising as a guest.')
}
conversationManager.setAvatarHook((mouthLevel, avatarState) => {
  world?.setAvatarState?.(avatarState, mouthLevel)
})
conversationManager.subscribe(() => {
  if (page === 'buddy' || page === 'xrBuddy') render()
})
function quiet() {
  readId++
  conversationManager.stopSpeaking()
  if (voice) {
    speechSynthesis.cancel()
    voice = null
  }
  silence()
  document.querySelectorAll('.speaking').forEach((b) => b.classList.remove('speaking'))
}
function read(text, el, automatic = false) {
  if (recording || busy) return
  const was = voice
  quiet()
  if (was && !automatic && was.text === text) return
  if (!window.speechSynthesis) {
    if (!automatic) notify('Read aloud is unavailable in this browser. Try a browser with an English voice.')
    return
  }
  const list = speechSynthesis.getVoices(),
    local =
      list.find((x) => x.localService && /^en-IN/i.test(x.lang)) ||
      list.find((x) => x.localService && /^en/i.test(x.lang)) ||
      list.find((x) => /^en/i.test(x.lang))
  if (list.length && !local) {
    if (!automatic) notify('Install an English voice on your device to hear the instructions.')
    return
  }
  const u = new SpeechSynthesisUtterance(text),
    id = readId
  u.lang = local?.lang || 'en-IN'
  if (local) u.voice = local
  u.rate = 0.88
  voice = u
  el?.classList.add('speaking')
  u.onend = u.onerror = (e) => {
    if (readId !== id) return
    voice = null
    el?.classList.remove('speaking')
    if (e.error && !automatic && e.error !== 'interrupted' && e.error !== 'canceled') {
      notify('No voice was available. Check speech settings on this device.')
    }
  }
  speechSynthesis.speak(u)
}
function say(automatic = false) {
  read(
    view.speech || [view.title, view.desc, ...view.options.map((a) => a.label)].join('. '),
    $('.listen'),
    automatic,
  )
}
function tap(a, i) {
  if (!a) return
  if (!a.kind.includes('listen')) quiet()
  a.run(i)
}
function btn(a, extra = '') {
  const n = actions.push(a) - 1
  return `<button class="${a.kind} ${extra}" data-a="${n}" ${a.kind.includes('solo') ? 'aria-label="' + esc(a.label) + '" title="' + esc(a.label) + '"' : ''} ${a.kind.includes('sel ') ? 'aria-pressed="true"' : ''}>${ico(a.icon)}<span>${esc(a.label)}${a.detail ? `<small>${esc(a.detail)}</small>` : ''}</span></button>`
}
const hear = () => button('Listen', 'Volume2', say, 'listen')
function nav() {
  const navLinks = [
    ['Home', 'House', 'home'],
    ['Practice', 'Glasses', 'rooms'],
    ['Progress', 'ChartNoAxesColumn', 'progress'],
  ]
  return `<button data-home class="brand"><img src="./brand.svg" alt="">ConSpee</button>
 <nav>${navLinks.map(([label, icon, p]) => btn(button(label, icon, to(p), p === page || (p === 'rooms' && practiceActive) ? 'current' : ''))).join('')}</nav>
 <div class="headtools">${btn(button('Enter VR', 'Glasses', to('vr'), 'vr'))}${btn(button(user ? user.name || user.email.split('@')[0] : 'Sign in', 'UserRound', to('auth'), 'glass authpill'))}${btn(button('Settings', 'Settings', to('settings'), 'solo glass'))}</div>`
}
function getWorld() {
  if (!pendingWorld)
    pendingWorld = import('./world.js')
      .then((m) => (world = m.init(notify)))
      .catch(() => {
        pendingWorld = null
        throw Error('This browser could not load 3D. You can still practise here.')
      })
  return pendingWorld
}
function stopAudio() {
  take?.stop()
  take = null
  attempt++
  recording = false
  busy = false
  quiet()
}
function go(p) {
  if (page !== p) lastPage = page
  stopAudio()
  $('#notice').classList.remove('up')
  page = p
  if (p === 'home' || ['rooms', 'check', 'speech', 'progress', 'settings', 'profile'].includes(p)) {
    pcm = null
    result = null
    room = null
    practiceActive = false
  }
  if (p === 'check') {
    state = { step: 0, answers: {}, items: {} }
  }
  if (p === 'speech') {
    mode = 'speech'
    turn = 0
    state.seen = []
    const rIdx = recommend(d),
      lv = initial(d, rIdx)
    const q = question(d, rIdx, lv, 0, state.seen)
    prompt = q.text
    promptSource = q.source
    Promise.all([loadPersonal(), loadQuestions()]).then(() => {
      if (page === 'speech' && turn === 0 && !recording && !busy && promptSource !== 'Guided question') {
        const nextQ = question(d, rIdx, lv, 0, state.seen)
        if (nextQ.source === 'Guided question') {
          prompt = nextQ.text
          promptSource = nextQ.source
          render(true)
        }
      }
    })
    warm()
  }
  if (p === 'rooms') getWorld().catch(() => {})
  if (p === 'rooms' || p === 'simulator') loadQuestions().then(() => {
    if (page === 'simulator' && $('#simOut')) $('#simOut').innerHTML = simResultHtml(state.sim)
  })
  if (p === 'profile') state = { step: 0 }
  if (p === 'progress' && lastPage !== 'entry') state.start = 0
  if (p === 'vr') {
    state.return = lastPage || 'home'
    getWorld()
      .then(() => {
        if (page === 'vr') render()
      })
      .catch((e) => notify(e.message))
  }
  if (p === 'home') {
    dispose()
    state = {}
  }
  render(true)
}
function layout() {
  const { title, desc, options, over, html = '', style = '', back, artwork } = view
  const top = back && !busy && !recording ? btn(button('Back', 'ChevronLeft', back, 'back')) : ''
  return `<section class="panel ${style}">
 <div class="panelnav">${top}<span>${esc(over)}</span>${!busy && !recording ? btn(hear()) : ''}</div>
 ${artwork != null ? art(artwork) : ''}
 <h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}${html}
 <div class="choices">${options.map((a) => btn(a)).join('')}</div></section>`
}
function dashboard() {
  const options = tiles.map(([t, p, k, icon]) => button(t, icon, to(k), '', p))
  view = {
    title: 'Speak at your own pace.',
    desc: 'Choose an activity to get started.',
    speech:
      'Welcome to ConSpee. Choose Start practice to speak with a listener. The heart opens your check-in. The microphone opens your speech check. The headset opens practice rooms. The chart shows your progress.',
    options: [
      button('Start practice', 'Play', quick),
      ...options,
      button('ConSpee AI Buddy', 'Sparkles', to('buddy')),
      button(user ? 'Account · ' + (user.name || user.email.split('@')[0]) : 'Sign in', 'UserRound', to('auth')),
      button('Settings', 'Settings', to('settings')),
    ],
  }
  return `<div class="dashboard"><section class="hero">
 <img class="heroPhoto" src="./images/studio.webp" alt="" width="1774" height="887" fetchpriority="high">
 <svg class="heroWaves" viewBox="0 0 880 200" preserveAspectRatio="none" aria-hidden="true">
   <defs>
     <linearGradient id="waveBlue" x2="0" y2="1">
       <stop stop-color="#79c6ff" stop-opacity=".57"/>
       <stop offset="1" stop-color="#97a7ff" stop-opacity=".09"/>
     </linearGradient>
     <linearGradient id="waveViolet" x2="0" y2="1">
       <stop stop-color="#747bff" stop-opacity=".42"/>
       <stop offset="1" stop-color="#9aa4ff" stop-opacity=".15"/>
     </linearGradient>
   </defs>
   <path fill="url(#waveBlue)" d="M0 36C131 57 131 187 289 200H0ZM880 3C730 24 727 178 585 200H880Z"/>
   <path fill="url(#waveViolet)" d="M0 66C154 66 118 186 290 200H0ZM880 123C793 111 756 175 670 200H880Z"/>
 </svg>
 <div class="heroCopy"><h1>Speak at your <em>own pace.</em></h1>
 <p>Build speaking confidence with gentle, guided practice.</p>
 <div class="cta">${btn(button('Start practice', 'Play', quick, 'primary'))}${btn(button('AI Buddy', 'Sparkles', to('buddy')), 'glass')}${btn(hear(), 'glass')}</div></div>
 </section>
 <section class="explore"><h2>Explore ConSpee</h2>
 <div class="tiles">${options.map((a, i) => `<article class="tile t${i}"><button class="tilelink" data-a="${actions.push(a) - 1}">${art(i)}<strong>${a.label}</strong><span>${a.detail}</span></button>${btn(button('Hear ' + a.label, 'Volume2', () => read(a.label + '. ' + a.detail + '.', document.querySelector('.t' + i + ' .listen')), 'solo listen'))}</article>`).join('')}</div></section></div>`
}
function render(focus = false) {
  if (page === 'session' && mode !== 'room') {
    page = 'home'
  }
  actions = []
  document.documentElement.classList.toggle('large', d.large)
  document.body.classList.toggle('immersive', !!world?.active())
  $('header').innerHTML = nav()
  if (page === 'home') root.innerHTML = dashboard()
  else {
    view = screen()
    root.innerHTML = layout()
  }
  document.title = page === 'home' ? 'ConSpee · Speech practice' : view.title + ' · ConSpee'
  $('#footer').innerHTML =
    page === 'home'
      ? `<span>${ico('ShieldCheck')} ${user ? 'Signed in · ' + esc(user.email) : 'Your voice stays on this device'}</span>${btn(button('Install app', 'Download', to('install'), 'link'))}`
      : ''
  if (focus) {
    root.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
  if (world) {
    world.room(['session', 'solo'].includes(page) ? room : null, people)
    world.show(view, tap, say, home, recording, busy)
  }
  if (focus && !busy && !recording && !['vr'].includes(page)) {
    if (d.auto) {
      say(true)
    } else if (
      ['check', 'reflect', 'profile', 'comfort', 'confidence', 'feedback'].includes(page)
    ) {
      read(view.title, $('.listen'), true)
    } else if (['session', 'solo', 'speech'].includes(page)) {
      read(prompt, $('.listen'), true)
    } else if (page === 'saved') {
      read(view.speech || `${view.title}. ${view.desc}`, $('.listen'), true)
    }
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.hasAttribute('data-home')) home()
  else if (b.dataset.a != null) tap(actions[+b.dataset.a], b)
})
document.addEventListener('input', (e) => {
  if (e.target?.closest?.('#simForm')) {
    const form = e.target.closest('#simForm')
    const fd = new FormData(form)
    state.sim = {
      room: Number(fd.get('room') ?? 2),
      level: Number(fd.get('level') ?? 1),
      speech: Number(fd.get('speech') ?? 70),
      anxiety: Number(fd.get('anxiety') ?? 4),
      confidence: Number(fd.get('confidence') ?? 6),
      participation: Number(fd.get('participation') ?? 7),
      preference: fd.get('preference') || 'same',
    }
    const out = $('#simOut')
    if (out) out.innerHTML = simResultHtml(state.sim)
    const vals = form.querySelectorAll('[data-sim-val]')
    vals.forEach((el) => {
      const k = el.dataset.simVal
      el.textContent = k === 'speech' ? state.sim[k] + '%' : state.sim[k] + '/10'
    })
  }
})
document.addEventListener('focusin', (e) => {
  if (recording || busy) return
  if (!d.auto && page !== 'feedback') return
  const field = e.target?.closest?.('.field')
  const label = field?.querySelector('span')?.textContent?.trim()
  if (label) read(label, null, true)
})
document.addEventListener('submit', (e) => {
  if (e.target?.id === 'feedback' || e.target?.id === 'simForm') {
    e.preventDefault()
    return
  }
  if (e.target?.id === 'authForm') {
    e.preventDefault()
    submitAuth(e.target)
  } else if (e.target?.id === 'buddyForm') {
    e.preventDefault()
    const input = e.target.querySelector('[name=buddyInput]')
    const text = String(input?.value || '').trim()
    if (!text) return
    input.value = ''
    conversationManager.answerQuestion(text, d)
  } else if (e.target?.id === 'noteForm') {
    e.preventDefault()
    const val = String(new FormData(e.target).get('note') || '').trim().slice(0, 1000)
    d.note = val
    $('.printNote').textContent = val
    save()
    notify('Saved clinician & practice note.')
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && page !== 'home') {
    if (recording || busy) cancelTake()
    else (view.back || home)()
  }
})
window.addEventListener('pagehide', () => {
  stopAudio()
  dispose()
  pcm = null
})
window.addEventListener('pageshow', (e) => {
  if (e.persisted) home()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (recording || busy) && !world?.active()) {
    cancelTake()
    notify('Recording stopped when you left the app.')
  }
})
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  installEvent = e
  if (page === 'install') render()
})
window.addEventListener('appinstalled', () => {
  installEvent = null
  home()
  notify('ConSpee is installed.')
})
navigator.xr
  ?.isSessionSupported('immersive-vr')
  .then((ok) => {
    xrSupported = ok
    if (page === 'vr') render()
  })
  .catch(() => {})
function options(labels, run, icons = [], selected = -1) {
  return labels.map((l, i) => button(l, icons[i], () => run(i), selected === i ? 'sel ' : ''))
}
const next = (name, cb, icon = 'Check') => button(name, icon, cb, 'primary')
function quick() {
  const i = recommend(d)
  choose(i, initial(d, i))
  begin()
}
function choose(i, lv = initial(d, i)) {
  room = rooms[i]
  level = lv
  turn = 0
  mode = 'room'
  loadQuestions()
  practiceActive = true
  people = Math.min(room.max, [1, Math.max(2, Math.ceil(room.max / 2)), room.max][lv])
  getWorld().catch(() => {})
  warm()
}
function begin(preview) {
  const old = d.log.filter((x) => x.room === room.i && x.level === level).length
  if (turn === 0) state.seen = []
  else state.seen.push(prompt)
  const current = preview?.source ? preview : question(d, room.i, level, old + turn, state.seen)
  prompt = current.text
  promptSource = current.source
  pcm = null
  result = null
  go('session')
  if (!preview?.source && promptSource !== 'Guided question') {
    Promise.all([loadPersonal(), loadQuestions()]).then(() => {
      if (page === 'session' && turn === 0 && !recording && !busy && promptSource !== 'Guided question') {
        const nextQ = question(d, room.i, level, old, state.seen)
        if (nextQ.source === 'Guided question') {
          prompt = nextQ.text
          promptSource = nextQ.source
          render(true)
        }
      }
    })
  }
  if (!world)
    getWorld()
      .then(() => {
        if (page === 'session' || page === 'solo') render()
      })
      .catch((e) => {
        const el = $('#sceneStatus')
        if (el) el.textContent = e.message
        notify(e.message)
      })
}

function levelScreen() {
  const change = (l) => {
    level = l
    people = Math.min(room.max, [1, Math.max(2, Math.ceil(room.max / 2)), room.max][l])
    render()
  }
  return {
    title: room.name,
    desc: 'Choose your pace and how many people will listen. You can practise alone.',
    over: 'Practice room',
    back: to('rooms'),
    style: 'setup',
    options: [
      ...options(levels, change, ['Flower2', 'Waves', 'Sparkles'], level),
      button('Fewer', 'Minus', () => {
        people = Math.max(0, people - 1)
        render()
      }),
      button(
        people + ' listening',
        'Users',
        () => {
          people = people ? 0 : 1
          render()
        },
        'count',
      ),
      button('More', 'Plus', () => {
        people = Math.min(room.max, people + 1)
        render()
      }),
      next('Enter room', begin, 'Play'),
    ],
  }
}
function check() {
  const q = [
    [
      'stress',
      'Do you feel nervous about speaking?',
      ['Yes', 'No', 'Skip'],
      ['Frown', 'Smile', 'ChevronRight'],
    ],
    [
      'avoid',
      'Have you held back from speaking lately?',
      ['Yes', 'No', 'Skip'],
      ['Frown', 'Smile', 'ChevronRight'],
    ],
    ['confidence', 'How confident do you feel about sharing an idea?', confidenceWords, face],
    ['goal', 'Where would you like to speak?', rooms.map((r) => r.name), rooms.map((r) => r.icon)],
  ]
  const [k, title, labels, icons] = q[state.step]
  return {
    title,
    over: 'Check in · ' + (state.step + 1) + ' of 4',
    desc: state.step === 0 ? 'You can skip any question. Saved answers sync when signed in.' : '',
    back: () => {
      if (state.step) {
        state.step--
        render(true)
      } else home()
    },
    artwork: 0,
    style: state.step === 3 ? 'grid' : '',
    options: [
      ...options(
        labels,
        (i) => {
          state.answers[k] = state.step < 2 ? (i === 2 ? null : !i) : i
          if (state.step < 3) {
            state.step++
            render(true)
          } else finishCheck()
        },
        icons,
      ),
      ...(state.step >= 2
        ? [
            button('Skip', null, () => {
              state.answers[k] = null
              if (state.step === 3) finishCheck()
              else {
                state.step++
                render(true)
              }
            }),
          ]
        : []),
    ],
  }
}
function finishCheck() {
  const a = state.answers || {}
  const ex = state.extra || {}
  if (a.goal != null) d.goal = a.goal
  const scenarioKey = S[d.goal ?? 0]
  const anxietyMap = ex.scenarioAnxiety != null ? { [scenarioKey]: ex.scenarioAnxiety } : {}
  const x = compute({
    stress: a.stress,
    avoidance: a.avoid,
    confidence: a.confidence == null ? null : a.confidence * 5,
    participation: ex.participation ?? null,
    impact: ex.impact ?? null,
    items: state.items || {},
    scenario: scenarioKey,
    anxiety: anxietyMap,
  })
  d.check = {
    ...a,
    domains: x.domains,
    ratings: x.ratings,
    scenario_anxiety: x.scenario_anxiety,
    available: x.fusion.available,
    profile64: x.fusion.available ? x.fusion.profile64 : null,
    gentle:
      !!x.suggestion.level ||
      Object.values(x.domains).some((v) => v.mean >= 3) ||
      (ex.scenarioAnxiety ?? 0) >= 7,
    date: Date.now(),
  }
  save()
  go('checked')
}
function reflect() {
  state.items = state.items || {}
  state.extra = state.extra || {}
  state.answers = state.answers || {}
  const domList = Object.values(domains).flat()
  const extraSteps = [
    [
      'participation',
      'How willing are you to take part in speaking?',
      ['Not willing', 'A little willing', 'Willing', 'Very willing'],
      [0, 3, 7, 10],
    ],
    [
      'scenarioAnxiety',
      'How anxious do you feel about ' + rooms[d.goal ?? 0].name.toLowerCase() + '?',
      ['Calm', 'A little nervous', 'Moderately anxious', 'Very anxious'],
      [1, 4, 7, 9],
    ],
    [
      'impact',
      'How much has speaking affected your daily communication?',
      ['Not at all', 'A little', 'Moderately', 'A great deal'],
      [0, 3, 6, 10],
    ],
  ]
  const totalSteps = domList.length + extraSteps.length
  const step = state.item || 0
  const advance = (val, isExtraKey) => {
    if (isExtraKey) state.extra[isExtraKey] = val
    else state.items[domList[step][0]] = val
    state.item = step + 1
    if (state.item >= totalSteps) {
      state.extended = true
      finishCheck()
    } else render(true)
  }
  if (step < domList.length) {
    const [k, title] = domList[step]
    const tag = step < 3 ? 'Affective' : step < 6 ? 'Behavioral' : 'Cognitive'
    return {
      title,
      over: `Psychological profile (${tag}) · ${step + 1} of ${totalSteps}`,
      desc: 'How often did this happen in the past week?',
      back: () => {
        if (step) {
          state.item--
          render(true)
        } else go('checked')
      },
      options: [
        ...options(['Never', 'Rarely', 'Sometimes', 'Often', 'Always'], (i) => advance(i, null)),
        button('Skip', null, () => advance(null, null)),
      ],
    }
  }
  const [ek, title, labels, vals] = extraSteps[step - domList.length]
  return {
    title,
    over: `Psychological profile · ${step + 1} of ${totalSteps}`,
    desc: 'Helps personalise scenario anxiety, participation and support.',
    back: () => {
      state.item--
      render(true)
    },
    options: [
      ...options(labels, (i) => advance(vals[i], ek)),
      button('Skip', null, () => advance(null, ek)),
    ],
  }
}
function profile() {
  const list = [
    ['role', 'What do you do?', roles],
    ['goal', 'What would you like to practise?', rooms.map((r) => r.name)],
    ['focus', 'What do you notice when speaking?', [...types, 'Nothing in particular']],
    ['age', 'What is your age group?', ['Under 18', '18–29', '30–49', '50 or older']],
  ]
  const [k, title, choices] = list[state.step]
  const pick = (i) => {
    d[k] = i
    save()
    if (++state.step === list.length) {
      go('rooms')
    } else render(true)
  }
  return {
    title,
    desc: 'Optional. Your choices sync to your account when signed in.',
    over: 'Your preferences · ' + (state.step + 1) + ' of 4',
    back: () => {
      if (state.step) {
        state.step--
        render(true)
      } else go('settings')
    },
    style: 'grid',
    options: [...options(choices, pick, [], d[k]), button('Skip', null, () => pick(d[k]))],
  }
}
function recorder() {
  const inRoom = page === 'session'
  const sub = inRoom
    ? room.name + ' · ' + levels[level] + ' · ' + promptSource
    : 'Speech check · ' + (promptSource || 'Guided question')
  const tip = inRoom
    ? 'Drag to look around. Speak when you’re ready.'
    : 'Answer the question or talk about anything you like for 3 to 60 seconds. Only you can hear your recording.'
  let controls
  if (recording) controls = [next('Finish', finish, 'Square'), button('Cancel', 'X', cancelTake)]
  else if (busy) controls = [button('Cancel', 'X', cancelTake)]
  else
    controls = [
      next('Start recording', record, 'Mic'),
      button('New question', 'RefreshCw', () => {
        turn++
        if (inRoom) begin()
        else {
          state.seen = state.seen || []
          state.seen.push(prompt)
          const rIdx = recommend(d),
            lv = initial(d, rIdx)
          const nextQ = question(d, rIdx, lv, turn, state.seen)
          prompt = nextQ.text
          promptSource = nextQ.source
          render(true)
        }
      }),
      ...(inRoom
        ? [
            button('AI Buddy', 'Sparkles', () => {
              if (world?.active()) {
                if (!conversationManager.getState().active) {
                  conversationManager.startConversation(d, room.i, level)
                }
                go('xrBuddy')
              } else {
                conversationManager.state.scenario = room.i
                conversationManager.state.level = level
                go('buddy')
              }
            }),
            button('Practise without mic', 'MicOff', to('solo')),
            button('Change room settings', 'SlidersHorizontal', to('level')),
          ]
        : [button('Speaking tips', 'HeartHandshake', to('tips'))]),
    ]
  return {
    title: prompt,
    back: inRoom ? to('rooms') : home,
    over: sub,
    artwork: inRoom ? null : 1,
    style: inRoom ? 'stage' : '',
    desc: recording ? 'Take your time. Choose Finish when you’re done.' : busy ? state.message : tip,
    html:
      (inRoom
        ? '<div id="viewport" aria-label="3D room. Drag to look around." tabindex="0"><div id="sceneStatus" role="status">Opening room…</div></div>'
        : '') +
      (recording
        ? '<div class="meter"><time>0:00</time><span><i></i></span><b>1:00</b></div>'
        : busy
          ? '<div class="loader"></div>'
          : '<small class="private">' +
            ico('ShieldCheck') +
            'Audio stays on this device. It is discarded when you leave the activity.</small>'),
    speech: prompt,
    options: controls,
  }
}
function cancelTake() {
  stopAudio()
  dispose()
  render()
  warm()
}
async function record() {
  if (recording || busy) return
  quiet()
  state.message = 'Allow microphone access to record your voice. You can cancel at any time.'
  busy = true
  render()
  const my = ++attempt
  const t = (take = new Take())
  try {
    await t.start((sec, volume) => {
      if (my !== attempt) return
      if (sec < 0) {
        cancelTake()
        notify('The microphone disconnected. Please try again.')
        return
      }
      const clock = Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0')
      const time = $('time')
      if (time) time.textContent = clock
      const bar = $('.meter i')
      if (bar) bar.style.transform = 'scaleX(' + volume + ')'
      world?.time(clock)
      if (sec >= 60) finish()
    })
    if (my !== attempt) return
    busy = false
    recording = true
    render()
  } catch (e) {
    if (my !== attempt) return
    cancelTake()
    const msg =
      e.name === 'NotAllowedError'
        ? 'Microphone permission is off. Allow it in your browser’s site settings, or practise without a mic.'
        : e.name === 'NotFoundError'
          ? 'No microphone found. Connect one or practise without a mic.'
          : 'We could not start your microphone. Check your browser and microphone settings.'
    state.problem = msg
    go('error')
  }
}
async function finish() {
  if (!recording || !take) return
  const t = take,
    my = attempt
  recording = false
  busy = true
  state.message = 'Checking your recording on this device…'
  render()
  try {
    const r = await t.finish()
    if (my !== attempt) return
    result = r
    pcm = t.samples
    go('result')
  } catch (e) {
    if (my === attempt) {
      state.problem = e.message
      go('error')
    }
  }
}
function flagsText(r) {
  if (r.failed)
    return 'The speech model could not finish. Only the sound and pause estimates are available.'
  if (!r.windows) return 'No complete 3-second clip was loud enough for the speech model.'
  return `${r.flagged} of ${r.windows} clips (${Math.round((r.flagged * 100) / r.windows)}%) had a possible repetition, long sound or block.`
}
function metrics(r) {
  const items = [
    [r.seconds.toFixed(1) + 's', 'Recorded'],
    [r.quiet.toFixed(1) + 's', 'Pause time'],
    [r.windows ? (r.flagged * 3) + 's' : '—', 'Flagged clips'],
    [r.rate ? r.rate + '/min' : '—', 'Speaking rate'],
  ]
  if (r.syllables) items.push([r.estSS + '%', 'Est. %SS'])
  return `<div class="metrics">${items
    .map(([n, t]) => `<div><strong>${n}</strong>${t}</div>`)
    .join('')}</div>`
}
function replay(data = pcm) {
  if (!data) return
  try {
    play(data, () => notify('Playback finished.'))
  } catch {
    notify('Playback is unavailable on this device.')
  }
}
function speechOutputsHtml(r) {
  const pct = r.windows ? Math.round((r.flagged * 100) / r.windows) + '%' : '—'
  const c = r.counts || [0, 0, 0, 0, 0]
  const rows = [
    ['Sound repetition', c[2] + (c[2] === 1 ? ' clip' : ' clips')],
    ['Word repetition', c[3] + (c[3] === 1 ? ' clip' : ' clips')],
    ['Prolongation (Long sounds)', c[0] + (c[0] === 1 ? ' clip' : ' clips')],
    ['Block', c[1] + (c[1] === 1 ? ' clip' : ' clips')],
    ['Interjection', c[4] + (c[4] === 1 ? ' clip' : ' clips')],
    ['Affected clip %', pct],
    ['Event duration', 'Unavailable with clip-level scoring'],
    ['Pause duration (VAD)', r.quiet.toFixed(1) + 's (' + r.gaps + ' gaps)'],
    ['Speaking rate', r.rate ? r.rate + ' syl/min (' + r.syllables + ' est. syl)' : '—'],
    ['Est. %SS (rough)', r.syllables ? r.estSS + '% (' + (r.estStuttered ?? 0) + '/' + r.syllables + ')' : '—'],
    ['Speech transcription', 'Not in offline M1 checkpoint'],
  ]
  return `<div class="reportCard"><h3>Speech analysis outputs</h3><ul class="reportList">${rows
    .map(([k, v]) => `<li><strong>${esc(k)}</strong><span>${esc(v)}</span></li>`)
    .join('')}</ul></div>`
}
function review() {
  const r = result,
    desc =
      flagsText(r) +
      ' Each clip is 3 seconds. Pause-preserving VAD keeps internal pauses for block detection. Rough practice estimate, not a clinical diagnosis.'
  const summaryText = `Sound rep: ${r.counts?.[2] || 0}, Word rep: ${r.counts?.[3] || 0}, Prolongation: ${r.counts?.[0] || 0}, Block: ${r.counts?.[1] || 0}, Interjection: ${r.counts?.[4] || 0}. Pause ${r.quiet.toFixed(1)}s, Rate ${r.rate || 0} syl/min, Est %SS ${r.estSS || 0}%.`
  return {
    title: 'Your speech check',
    over: mode === 'room' ? room.name : 'Recording complete',
    desc,
    xrText: desc + ' ' + summaryText + ' ' + guidance(r, d.focus),
    html: metrics(r) + speechOutputsHtml(r) + '<p class="tip">' + guidance(r, d.focus) + '</p>',
    back: toActivity,
    options: [
      next('How did it feel?', to('comfort'), 'Heart'),
      button('Play back', 'Play', () => replay()),
      button('View patterns', 'AudioLines', to('patterns')),
      button('Try again', 'RotateCcw', toActivity),
      button('Discard', 'Trash2', home),
    ],
    speech:
      desc +
      ' You recorded ' +
      r.seconds.toFixed(1) +
      ' seconds. ' +
      r.gaps +
      ' quiet gaps. ' +
      guidance(r, d.focus) +
      ' Choose how it felt, play back your voice or try again.',
  }
}
function patterns() {
  const r = result,
    rows = r.timeline.map((z, i) =>
      button(
        `${i * 3}–${(i + 1) * 3}s`,
        'Play',
        () => replay(pcm.slice(i * 48000, (i + 1) * 48000)),
        'clip',
        z
          ? z.some(Boolean)
            ? types.filter((_, j) => z[j]).join(', ')
            : 'No pattern flagged'
          : 'Not scored',
      ),
    )
  const desc =
    'Tap a clip to hear it. The model can miss sounds or flag them by mistake. Extra words alone do not count toward the flagged share.'
  const details = types.map((t, i) => t + ' · ' + r.counts[i]).join('  /  ')
  const tail =
    'Only full clips count. ' +
    r.tail.toFixed(1) +
    ' seconds left over. Estimated quiet time between sounds was ' +
    r.quiet.toFixed(1) +
    ' seconds.'
  return {
    title: 'Possible patterns',
    over: 'Review your recording',
    desc,
    back: to('result'),
    html: '<p class="tip">' + details + '</p><p>' + tail + '</p>',
    xrText: desc + ' ' + details + ' ' + tail,
    style: 'grid',
    options: [...rows, next('Done', to('result'))],
  }
}
function toActivity() {
  result = pcm = null
  go(mode === 'room' ? 'session' : 'speech')
}
function ratings() {
  const scale = (name, label, low, high) =>
    `<label class="field"><span>${label}</span><select name="${name}">
    <option value="">Skip this rating</option>${Array.from({ length: 11 }, (_, n) =>
      `<option value="${n}">${n}${n === 0 ? ' · ' + low : n === 10 ? ' · ' + high : ''}</option>`).join('')}
    </select></label>`
  const yesNo = (name, label) =>
    `<label class="field"><span>${label}</span><select name="${name}">
    <option value="">Skip this question</option><option value="yes">Yes</option><option value="no">No</option></select></label>`
  return {
    title: 'How did this turn go?',
    over: 'Your experience · 3 of 3',
    desc: 'These details are optional. Choose what feels right for your next turn.',
    back: to('confidence'),
    html: `<form id="feedback" class="reportCard feedback">
      ${scale('anxiety', 'How anxious did you feel?', 'Calm', 'Very anxious')}
      ${scale('confidence10', 'Confidence in sharing your idea', 'Unsure', 'Very confident')}
      ${scale('participation', 'How much did you take part?', 'Very little', 'As much as I wanted')}
      ${yesNo('completed', 'Did you finish what you wanted to say?')}
      ${yesNo('avoidance', 'Did you hold back something you wanted to say?')}
      ${mode === 'room' ? `<label class="field"><span>What did you talk about?</span>
        <input id="answerHint" maxlength="160" autocomplete="off" placeholder="A few words, such as my project" />
        <small>Optional. Only a matching topic is kept for a follow-up. Your words stay out of the summary.</small>
      </label>` : ''}
    </form><p class="tip">${user ? 'Your summary syncs to your account.' : 'Your summary stays in this browser.'}
    ${result ? ' Your recording will be discarded.' : ''} Choose an option below to save.</p>`,
    options: [
      next('Keep this pace', () => saveSession('same')),
      button('Go easier', 'Flower2', () => saveSession('easier')),
      ...(mode === 'room' && level < 2 ? [button('I’m open to a challenge', 'Sparkles', () => saveSession('more'))] : []),
      button('Save and pause', 'Pause', () => saveSession('pause')),
      button('Finish without saving', 'X', home),
    ],
  }
}

function saveSession(preference) {
  const form = new FormData($('#feedback'))
  const rating = k => form.get(k) ? Number(form.get(k)) : null
  const answer = k => form.get(k) ? form.get(k) === 'yes' : null
  const details = {
    anxiety: rating('anxiety'), confidence10: rating('confidence10'),
    participation: rating('participation'), completed: answer('completed'),
    avoidance: answer('avoidance'), preference,
  }
  const topic = topicOf($('#answerHint')?.value || '')
  const currentRoom = mode === 'room' ? room.i : null
  const prior = d.log.find(x => x.room === currentRoom && x.stats?.windows && !x.stats.failed)?.stats
  const current = mode === 'room' ? level : 0
  const decision = decideAdaptation(current, state.comfort, state.confidence, result, prior, {
    ...details, prevState: d.log[0]?.memory,
  })
  state.decision = decision
  const stats = result ? { ...result, timeline: undefined } : null
  d.log.unshift({
    at: Date.now(), room: currentRoom, level: current, prompt, topic, ...details,
    comfort: state.comfort, confidence: state.confidence, next: decision.next,
    action: decision.action, memory: decision.userState, stats, stress: d.check?.stress ?? null,
  })
  d.log = d.log.slice(0, 200)
  delete d.userState
  save()
  pcm = result = null
  turn = 0
  state.preview = mode === 'room' && !decision.paused ? question(d, room.i, decision.next) : null
  go('saved')
}
function saved() {
  const { next: lv, stats } = d.log[0]
  const dec = state.decision
  const top = rankRooms(d)[0]
  const tip = guidance(stats, d.focus)
  const recText =
    dec.action +
    '. ' +
    dec.reason +
    ' ' +
    tip +
    (mode === 'room'
      ? ''
      : ' Recommended next scenario: ' + rooms[top.i].name + ' (' + top.pct + '% match).')
  return {
    title: persist ? 'Practice saved' : 'Practice complete',
    desc: recText,
    over: 'Your progress',
    artwork: 3,
    speech: recText + (state.preview ? ' Next question: ' + state.preview.text : ''),
    html:
      (state.preview
        ? `<div class="reportCard followup"><small>Next question · ${levels[lv]}</small>
      <strong>${esc(state.preview.text)}</strong></div>`
        : '') + (stats ? '<p class="tip">Your recording has been discarded.</p>' : ''),
    options: [
      ...(dec.paused ? [next('Take a break', home, 'Pause')] :
        mode === 'room' ? [
          next('Next · ' + levels[lv], () => {
            level = lv
            people = Math.min(people, [1, Math.ceil(room.max / 2), room.max][level])
            begin(state.preview)
          }, 'Play'),
          button('Choose a level', 'SlidersHorizontal', to('level')),
        ] : [next('Try a practice room', to('rooms'), 'Glasses')]),
      button('My progress', 'ChartNoAxesColumn', to('progress')),
      ...(!dec.paused ? [button('Take a break', 'Pause', home)] : []),
    ],
  }
}
function progress() {
  const n = d.log.length,
    total = d.log.reduce((a, b) => a + (b.stats?.seconds || 0), 0),
    last = d.log[0]
  const list = d.log.slice(state.start || 0, (state.start || 0) + 5)
  const t = last
    ? `${n} saved ${n === 1 ? 'session' : 'sessions'} · ${Math.round(total)} seconds recorded`
    : 'After an activity, save your summary to see it here. Your voice recordings are never saved.'
  const choice = list.map((r, i) =>
    button(
      (r.room == null ? 'Speech check' : rooms[r.room].name) + ' · ' + date(r.at),
      'History',
      () => {
        state.entry = r
        go('entry')
      },
      'clip',
      comfortWords[r.comfort] + ' · ' + confidenceWords[r.confidence],
    ),
  )
  const graph =
    n > 1
      ? `<div class="chart" aria-label="Self-rated confidence in the last 10 sessions, oldest to newest">${d.log
          .slice(0, 10)
          .reverse()
          .map(
            (r) =>
              `<i style="height:${25 + r.confidence * 35}%" title="${confidenceWords[r.confidence]}"></i>`,
          )
          .join('')}</div><small>Confidence · oldest to newest</small>`
      : ''
  const speechSessions = d.log.filter((s) => s.stats?.windows)
  const avgFlagged = speechSessions.length
    ? Math.round(
        speechSessions.reduce((a, b) => a + (b.stats.flagged * 100) / b.stats.windows, 0) /
          speechSessions.length,
      )
    : null
  const roomCounts = rooms
    .map((r) => ({ name: r.name, count: d.log.filter((s) => s.room === r.i).length }))
    .filter((x) => x.count > 0)
  const summaryTip =
    n > 0
      ? `<p class="tip">${
          avgFlagged != null ? 'Avg flagged clips: ' + avgFlagged + '% · ' : ''
        }${
          roomCounts.length
            ? 'Scenarios: ' + roomCounts.map((x) => x.name + ' (' + x.count + ')').join(', ')
            : 'Speech checks: ' + n
        }</p>`
      : ''
  return {
    title: 'My progress',
    desc: t,
    over: user ? 'Synced · ' + (user.name || user.email) : 'On this device',
    back: home,
    artwork: !n ? 3 : null,
    html: graph + summaryTip,
    options: [
      ...choice,
      ...(state.start
        ? [
            button('Newer', 'ChevronLeft', () => {
              state.start -= 5
              render(true)
            }),
          ]
        : []),
      ...(n > (state.start || 0) + 5
        ? [
            button('Older', 'ChevronRight', () => {
              state.start = (state.start || 0) + 5
              render(true)
            }),
          ]
        : []),
      ...(n ? [button('Progress report & clinician review', 'MessageSquareText', to('report'))] : []),
      next('Start practice', quick, 'Play'),
    ],
  }
}
function entry() {
  const r = state.entry,
    s = r.stats
  const desc =
    comfortWords[r.comfort] +
    '. ' +
    confidenceWords[r.confidence] +
    '. ' +
    (s ? flagsText(s) : 'Practised without recording.')
  return {
    title: r.room == null ? 'Speech check' : rooms[r.room].name,
    desc,
    over: date(r.at),
    back: to('progress'),
    html: (s ? metrics(s) : '') + (r.prompt ? '<p class="tip">' + esc(r.prompt) + '</p>' : '') +
      '<p>' + esc([r.action, r.anxiety != null ? 'Anxiety ' + r.anxiety + '/10' : '',
        r.confidence10 != null ? 'Confidence ' + r.confidence10 + '/10' : '',
        r.participation != null ? 'Participation ' + r.participation + '/10' : ''].filter(Boolean).join(' · ')) +
      '</p><p>' + guidance(s, d.focus) + '</p>',
    xrText:
      desc +
      ' ' +
      (s ? s.seconds.toFixed(1) + ' seconds. ' + s.gaps + ' quiet gaps. ' : '') +
      guidance(s, d.focus),
    options: [
      next(
        'Practise again',
        () => {
          if (r.room == null) go('speech')
          else {
            choose(r.room, r.next)
            go('level')
          }
        },
        'Play',
      ),
      button('Delete summary', 'Trash2', to('delete')),
    ],
  }
}
function download() {
  const blob = new Blob([sessionCsv(d.log, comfortWords, confidenceWords)], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'ConSpee-progress.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  notify('Your report contains private summaries. Share it only with someone you trust.')
}
function toggle(k) {
  d[k] = !d[k]
  save()
  render()
  if (k === 'auto' && d[k]) read('Voice guidance is on. I will read each new activity.')
}
const returnPractice = () => {
  if (mode !== 'room') {
    choose(recommend(d))
    begin()
  } else go('solo')
}
function screen() {
  switch (page) {
    case 'check':
      return check()
    case 'reflect':
      return reflect()
    case 'checked': {
      const i = recommend(d),
        l = initial(d, i),
        a = d.check
      const desc =
        'Try ' +
        rooms[i].name +
        ' at the ' +
        levels[l].toLowerCase() +
        ' pace. ' +
        (a.stress || a.avoid
          ? 'You can start alone or with one listener.'
          : 'You can choose a different room or take a break.')
      const vals = Object.values(a.domains)
        .map(
          (x, j) =>
            ['Affective', 'Behavioral', 'Cognitive'][j] +
            ': ' +
            (x.mean == null ? 'skipped' : x.mean + ' / 4'),
        )
        .join(' · ')
      const extraBits = []
      if (a.ratings?.participation != null) extraBits.push('Participation: ' + a.ratings.participation + '/10')
      const scenAnx = a.scenario_anxiety?.[S[d.goal ?? 0]]
      if (scenAnx != null) extraBits.push('Scenario anxiety: ' + scenAnx + '/10')
      if (a.ratings?.impact != null) extraBits.push('Impact: ' + a.ratings.impact + '/10')
      const profileHtml = state.extended
        ? '<p class="tip">Psychological profile (personalization only)<br>' +
          vals +
          (extraBits.length ? '<br>' + extraBits.join(' · ') : '') +
          '</p>'
        : ''
      return {
        title: 'Thanks for checking in',
        over: 'Your choice',
        desc,
        artwork: 0,
        back: home,
        html: profileHtml,
        xrText: desc + (state.extended ? ' ' + vals + ' ' + extraBits.join(' ') : ''),
        options: [
          next(
            'Try ' + rooms[i].name,
            () => {
              choose(i, l)
              go('level')
            },
            'Play',
          ),
          button('Check my speech', 'Mic', to('speech')),
          button(state.extended ? 'Review answers' : 'Reflect on this week', 'BookOpen', () => {
            state.item = 0
            go('reflect')
          }),
          button('Take a break', 'Pause', home),
        ],
      }
    }
    case 'profile':
      return profile()
    case 'rooms': {
      const ranked = rankRooms(d)
      const top = ranked[0].i
      return {
        title: 'Practice rooms',
        desc: 'Choose any room. Match scores reflect your goals, comfort and recent practice. They are suggestions, not probabilities.',
        over: '3D practice',
        back: home,
        style: 'grid rooms',
        options: [
          ...ranked.map(({ i, pct, reason }) => {
            const r = rooms[i]
            return button(
              r.name,
              r.icon,
              () => {
                choose(r.i)
                go('level')
              },
              r.i === top ? 'sel ' : '',
              pct + '% match · ' + reason,
            )
          }),
          button('Change preferences', 'SlidersHorizontal', to('profile')),
        ],
      }
    }
    case 'level':
      return levelScreen()
    case 'session':
    case 'speech':
      return recorder()
    case 'error':
      return {
        title: 'Let’s try another way',
        desc: state.problem,
        back: toActivity,
        options: [
          next('Try again', toActivity, 'RotateCcw'),
          button('Practise without mic', 'MicOff', returnPractice),
          button('Home', 'House', home),
        ],
      }
    case 'solo':
      return {
        title: prompt,
        style: 'stage',
        html: '<div id="viewport" aria-label="3D room"><div id="sceneStatus" role="status">Opening room…</div></div>',
        over: 'Microphone off',
        desc: 'Say your answer out loud or think it through. No recording or speech score is needed.',
        options: [
          next('I’ve finished', to('comfort'), 'Check'),
          button('Back to room', 'Glasses', toActivity),
          button('Take a break', 'Pause', home),
        ],
        back: toActivity,
      }
    case 'result':
      return review()
    case 'patterns':
      return patterns()
    case 'comfort':
      return {
        title: 'How did it feel?',
        over: 'Your experience · 1 of 3',
        desc: 'Choose the face that fits best.',
        back: to(result ? 'result' : 'solo'),
        options: [
          ...options(
            comfortWords,
            (i) => {
              state.comfort = i
              go('confidence')
            },
            face,
          ),
          button('Finish without saving', 'X', home),
        ],
      }
    case 'confidence':
      return {
        title: 'How confident did you feel?',
        over: 'Your experience · 2 of 3',
        desc: 'Choose a face. You can add a rating and an optional topic next.',
        back: to('comfort'),
        options: [
          ...options(
            confidenceWords,
            (i) => {
              state.confidence = i
              go('ratings')
            },
            face,
          ),
          button('Finish without saving', 'X', home),
        ],
      }
    case 'ratings':
      return ratings()
    case 'saved':
      return saved()
    case 'progress':
      return progress()
    case 'entry':
      return entry()
    case 'delete':
      return {
        title: 'Delete this summary?',
        desc: 'This removes the summary from this browser and syncs the change if signed in.',
        back: to('entry'),
        options: [
          button('Keep it', 'X', to('entry')),
          button(
            'Delete',
            'Trash2',
            () => {
              d.log = d.log.filter((r) => r !== state.entry)
              state.start = 0
              save()
              go('progress')
            },
            'danger',
          ),
        ],
      }
    case 'tips':
      return {
        title: 'Give yourself time',
        over: 'Speaking tips',
        desc:
          guidance(d.log.find((s) => s.stats)?.stats, d.focus) +
          ' Take a break at any point. You choose your own pace.',
        back: home,
        options: [
          next('Try a speech check', to('speech'), 'Mic'),
          button('Practise alone', 'User', () => {
            choose(0, 0)
            people = 0
            begin()
          }),
        ],
      }
    case 'settings':
      return {
        title: 'Settings',
        desc: 'Make practice feel right for you.',
        back: home,
        style: 'grid',
        options: [
          button(user ? 'Account · ' + (user.name || user.email) : 'Sign in & cloud sync', 'UserRound', to('auth')),
          button('Voice guide · ' + (d.auto ? 'On' : 'Off'), d.auto ? 'Volume2' : 'VolumeX', () =>
            toggle('auto'),
          ),
          button('Larger text · ' + (d.large ? 'On' : 'Off'), 'Maximize', () => toggle('large')),
          button('My preferences', 'SlidersHorizontal', to('profile')),
          button('How practice adapts', 'Info', to('personalization')),
          button('Adaptive difficulty simulator', 'Gauge', to('simulator')),
          button('ConSpee AI Buddy', 'Sparkles', to('buddy')),
          button('Psychological profile', 'Heart', () => {
            state = {
              step: 0,
              item: 0,
              answers: {
                goal: d.goal ?? null,
                stress: d.check?.stress ?? null,
                avoid: d.check?.avoid ?? null,
                confidence: d.check?.confidence ?? null,
              },
              items: {},
              extra: {},
            }
            go('reflect')
          }),
          button('Speaking tips', 'HeartHandshake', to('tips')),
          button('Install & offline', 'Download', to('install')),
          button('Privacy & speech model', 'ShieldCheck', to('privacy')),
          button('Clear my data', 'Trash2', to('clear')),
        ],
      }
    case 'privacy':
      return {
        title: 'Private by design',
        over: 'About ConSpee',
        desc: 'Audio and question generation stay on this device. Preferences, check-ins, notes and summaries stay in this browser and sync to your account when signed in. Sign out on shared devices.',
        html: '<p>The experimental model had 47.68% macro F1 on 4,635 test clips. It can make mistakes. Use it for practice only. This is not a diagnosis, a clinical test or a substitute for a speech professional.</p>',
        back: to('settings'),
        options: [
          button('How speech checks work', 'Info', to('about')),
          button('Clear my data', 'Trash2', to('clear')),
        ],
      }
    case 'about':
      return {
        title: 'How speech checks work',
        desc: 'The EAF and ReTrace models look at 3-second clips. They can make mistakes. The original model scored 47.68% macro F1 on 4,635 test clips. Quiet gaps are sound estimates. This is for practice only, not diagnosis.',
        html: `<div class="reportCard"><h3>Project objectives</h3><ul class="reportList">
          <li><strong>01</strong><span>To develop a custom deep learning model for stuttering detection, event classification and speech fluency assessment.</span></li>
          <li><strong>02</strong><span>To integrate speech patterns, psychological profiles and individual goals for personalized speaking scenario selection.</span></li>
          <li><strong>03</strong><span>To provide adaptive conversation training with personalized feedback and continuous progress evaluation.</span></li>
        </ul></div>
        <div class="reportCard"><h3>System architecture</h3><ul class="reportList">
          <li><strong>1. Multimodal Input</strong><span>Speech, questionnaire, age group, profession, goals &amp; history</span></li>
          <li><strong>2. Speech &amp; Psychological Intelligence</strong><span>Pause-preserving VAD, CNN–TCN–BiGRU fusion, BAB &amp; ABC profiles</span></li>
          <li><strong>3. Context-Aware Personalization</strong><span>Masked multimodal adaptive fusion &amp; dynamic user state</span></li>
          <li><strong>4. Personalized Scenario Selection</strong><span>Ranks 6 3D/VR scenarios &amp; sets starting difficulty</span></li>
          <li><strong>5. Adaptive Conversation Training</strong><span>Contextual question generation, speech evaluation &amp; feedback</span></li>
          <li><strong>6. Dual-Loop Evaluation &amp; Controller</strong><span>Speech + comfort/confidence loops (Increase, Maintain, Reduce, Pause)</span></li>
          <li><strong>7. Progress Report &amp; Clinician Review</strong><span>Trends, scenario results, recommendations &amp; clinician notes</span></li>
        </ul></div>`,
        back: to('privacy'),
        options: [button('Back to settings', 'Settings', to('settings'))],
      }
    case 'clear':
      return {
        title: 'Clear all your data?',
        desc: 'Your preferences, check-in, notes and saved summaries will be erased from this browser and your signed-in account. This cannot be undone.',
        back: to('settings'),
        options: [
          button('Keep my data', 'X', to('settings')),
          button(
            'Erase everything',
            'Trash2',
            async () => {
              d = fresh()
              state = {}
              try {
                localStorage.removeItem(key)
              } catch {}
              if (user) {
                try {
                  await api('/api/data', 'DELETE')
                } catch {}
              }
              home()
              notify(user ? 'Cleared your local and cloud progress.' : 'Cleared your local progress and preferences.')
            },
            'danger',
          ),
        ],
      }
    case 'vr':
      return vrScreen()
    case 'install':
      return installScreen()
    case 'auth':
      return authScreen()
    case 'report':
      return reportScreen()
    case 'personalization':
      return personalization()
    case 'simulator':
      return simulatorScreen()
    case 'buddy':
      return buddyScreen()
    case 'xrBuddy':
      return xrBuddyScreen()
  }
}
function buddyScreen() {
  const ai = conversationManager.getState()
  const mb = (ai.cachedBytes / (1024 * 1024)).toFixed(1)
  const diffNames = ['Beginner', 'Intermediate', 'Advanced']
  const voices = conversationManager.tts.getVoices()
  const srSupported = conversationManager.input.supportsSpeechRecognition()
  const historyHtml = ai.history.length
    ? `<div class="buddyChat">${ai.history
        .map(
          (m) =>
            `<div class="buddyMsg ${m.role === 'user' ? 'user' : 'ai'}"><strong>${
              m.role === 'user' ? 'You' : 'AI Buddy'
            }</strong><span>${esc(m.content)}</span></div>`,
        )
        .join('')}</div>`
    : '<p class="tip">Start a conversation or ask a question below. Works with SmolLM2-135M + KittenTTS Nano locally, or with the reviewed practice bank.</p>'

  const setupHtml = `<div class="reportCard">
    <h3>AI Buddy Models (Optional · &lt; 300 MB)</h3>
    <p>${esc(ai.progressText)}${ai.cachedBytes ? ` · ${mb} MB cached` : ''}${ai.ready ? ` · ${ai.device.toUpperCase()}` : ''}</p>
    ${ai.downloading ? `<progress max="100" value="${ai.progressPct}" style="width:100%"></progress>` : ''}
    ${ai.error ? `<p class="authError" role="alert">${esc(ai.error)}</p>` : ''}
    <div class="buddyRow">
      ${
        !ai.ready
          ? btn(button(ai.downloading ? 'Downloading…' : 'Enable AI Buddy', 'Sparkles', () => conversationManager.enable(), 'primary'))
          : ''
      }
      ${
        ai.cachedBytes || ai.ready
          ? btn(button('Delete AI cache', 'Trash2', () => conversationManager.clearCache()))
          : ''
      }
    </div>
  </div>`

  const controlsHtml = `<div class="reportCard buddyControls">
    <div class="buddyGrid">
      <label class="field"><span>Scenario</span>
        <select onchange="window._buddyScenario(this.value)">${rooms
          .map((r) => `<option value="${r.i}" ${r.i === ai.scenario ? 'selected' : ''}>${esc(r.name)}</option>`)
          .join('')}</select>
      </label>
      <label class="field"><span>Difficulty</span>
        <select onchange="window._buddyDiff(this.value)">${diffNames
          .map((name, idx) => `<option value="${idx}" ${idx === ai.level ? 'selected' : ''}>${esc(name)}</option>`)
          .join('')}</select>
      </label>
      <label class="field"><span>AI Voice</span>
        <select onchange="window._buddyVoice(this.value)">${voices
          .map((v) => `<option value="${v}" ${v === ai.voice ? 'selected' : ''}>${esc(v)}</option>`)
          .join('')}</select>
      </label>
      <label class="field"><span>Speed (${ai.speed.toFixed(1)}x)</span>
        <input type="range" min="0.7" max="1.3" step="0.1" value="${ai.speed}" onchange="window._buddySpeed(this.value)" />
      </label>
    </div>
    ${ai.currentQuestion ? `<p class="buddyPrompt"><strong>Current question:</strong> ${esc(ai.currentQuestion)}</p>` : ''}
    ${ai.caption ? `<p class="tip" aria-live="polite">Caption: ${esc(ai.caption)}</p>` : ''}
    <p class="tip">Status: ${ai.thinking ? 'AI thinking…' : ai.speaking ? 'Speaking…' : ai.listening ? 'Listening…' : ai.paused ? 'Paused' : 'Ready'}${ai.benchmarks.qaLatencyMs ? ` · QA ${ai.benchmarks.qaLatencyMs} ms` : ''}${ai.benchmarks.qgLatencyMs ? ` · QG ${ai.benchmarks.qgLatencyMs} ms` : ''}${ai.benchmarks.ttsLatencyMs ? ` · TTS ${ai.benchmarks.ttsLatencyMs} ms` : ''}</p>
    ${historyHtml}
    <form id="buddyForm" class="buddyForm">
      <input name="buddyInput" type="text" maxlength="400" autocomplete="off" placeholder="Ask a question or type your answer…" />
      <button type="submit" class="primary">${ico('MessageCircle')}<span>Send</span></button>
    </form>
    ${!srSupported ? '<small>Browser voice transcription is unavailable here; type your reply above or use microphone recording in Practice rooms.</small>' : ''}
  </div>`

  window._buddyScenario = (v) => {
    conversationManager.state.scenario = Number(v)
    render()
  }
  window._buddyDiff = (v) => conversationManager.setDifficulty(Number(v), d)
  window._buddyVoice = (v) => conversationManager.setVoice(v)
  window._buddySpeed = (v) => conversationManager.setSpeechSpeed(Number(v))

  return {
    title: 'ConSpee AI Buddy',
    over: ai.ready ? 'Local SmolLM2 + KittenTTS' : 'Reviewed question mode',
    desc: 'Ask speaking-practice questions, generate personalized prompts, and hear local AI voice responses.',
    html: setupHtml + controlsHtml,
    back: home,
    options: [
      next(ai.active ? 'Generate Question' : 'Start AI Conversation', () => {
        if (ai.active) conversationManager.generateNextQuestion(d)
        else conversationManager.startConversation(d, ai.scenario, ai.level)
      }, 'Sparkles'),
      ...(srSupported
        ? [
            button(ai.listening ? 'Stop Dictation' : 'Speak Response', 'Mic', () => {
              if (ai.listening) {
                conversationManager.input.stopDictation()
                conversationManager._patch({ listening: false, avatarState: 'idle' })
                return
              }
              conversationManager._patch({ listening: true, avatarState: 'listening' })
              conversationManager.input.startDictation({
                onFinal: (txt) => {
                  const inp = $('#buddyForm input[name=buddyInput]')
                  if (inp) inp.value = txt
                },
                onError: (msg) => notify(msg),
                onEnd: (txt) => {
                  conversationManager._patch({ listening: false, avatarState: 'idle' })
                  if (txt) conversationManager.answerQuestion(txt, d)
                },
              })
            }),
          ]
        : []),
      ...(ai.speaking
        ? [button('Stop Voice', 'Square', () => conversationManager.stopSpeaking())]
        : [button('Replay', 'RotateCcw', () => conversationManager.tts.replaySpeech())]),
      button('Enter 3D / VR Room', 'Glasses', () => {
        choose(ai.scenario, ai.level)
        begin()
      }),
    ],
  }
}

function xrBuddyScreen() {
  const ai = conversationManager.getState()
  const diffNames = ['Beginner', 'Intermediate', 'Advanced']
  const statusLine = ai.thinking
    ? 'AI thinking…'
    : ai.speaking
      ? 'Voice playing…'
      : ai.listening
        ? 'Listening…'
        : ai.paused
          ? 'Conversation paused'
          : 'Ready'
  const textSummary = [
    ai.currentQuestion ? 'Question: ' + ai.currentQuestion : 'Start AI Conversation to hear a question.',
    ai.caption ? 'Caption: ' + ai.caption : ai.lastAnswer ? 'Answer: ' + ai.lastAnswer : '',
    'Status: ' + statusLine,
  ]
    .filter(Boolean)
    .join(' ')

  return {
    title: ai.currentQuestion || 'ConSpee AI Buddy (WebXR)',
    over: `${rooms[ai.scenario]?.name || 'Room'} · ${diffNames[ai.level]}`,
    desc: statusLine + (ai.lastAnswer ? ' — ' + ai.lastAnswer : ''),
    xrText: textSummary,
    back: () => go('session'),
    options: [
      next(ai.active ? 'Generate Next Question' : 'Start AI Conversation', () => {
        if (ai.active) conversationManager.generateNextQuestion(d)
        else conversationManager.startConversation(d, ai.scenario, ai.level)
      }, 'Sparkles'),
      button('Ask Question', 'CircleHelp', () =>
        conversationManager.answerQuestion('What should I say first in this situation?', d),
      ),
      button('Answer Question', 'Mic', () => {
        if (conversationManager.input.supportsSpeechRecognition()) {
          conversationManager._patch({ listening: true, avatarState: 'listening' })
          conversationManager.input.startDictation({
            onError: (msg) => notify(msg),
            onEnd: (txt) => {
              conversationManager._patch({ listening: false, avatarState: 'idle' })
              if (txt) conversationManager.answerQuestion(txt, d)
            },
          })
        } else {
          go('session')
          notify('Voice dictation unavailable in this headset; use Start recording or type in PWA.')
        }
      }),
      button('Repeat Question', 'RotateCcw', () => conversationManager.repeatQuestion()),
      button('Stop Speaking', 'Square', () => conversationManager.stopSpeaking()),
      button('Change Difficulty', 'SlidersHorizontal', () => {
        const nextLv = (ai.level + 1) % 3
        level = nextLv
        conversationManager.setDifficulty(nextLv, d)
      }),
      button('Skip Question', 'ChevronRight', () => conversationManager.skipQuestion(d)),
      button('Pause Conversation', 'Pause', () => conversationManager.pauseConversation()),
      button('End Conversation', 'X', () => {
        conversationManager.endConversation()
        go('session')
      }),
    ],
  }
}
function personalization() {
  const fusion = fuseUserState(d)
  const labels = ['Speech', 'Check-in', 'Preferences', 'Practice history']
  const weights = Object.values(fusion.alpha)
  const top = rankRooms(d)[0]
  return {
    title: 'How practice adapts',
    over: 'ANSIT-Net · Research prototype',
    desc: 'Your preferences, check-in and saved turns help shape practice. You can skip questions, change pace or pause.',
    back: to('settings'),
    html: `<div class="reportGrid">
      <section class="reportCard">
        <h3>What shapes your next question</h3>
        <p>${fusion.trained ? 'The fusion model combines the inputs below into a 128-value profile.' :
          'Showing rule weights while the fusion model is unavailable.'} Missing sources are left out.</p>
        ${labels.map((label, i) => `<div class="weightRow"><span>${label}</span>
          <meter min="0" max="1" value="${weights[i]}" aria-label="${label} weight"></meter>
          <span>${weights[i] ? Math.round(100 * weights[i]) + '%' : 'Missing'}</span></div>`).join('')}
        <small>These are relative input weights. They do not measure speech severity, anxiety or progress.</small>
      </section>
      <section class="reportCard">
        <h3>Choosing a room</h3>
        <p>Current suggestion · <strong>${esc(rooms[top.i].name)}</strong> · ${esc(top.reason)}</p>
        <p>Practice rules rank six rooms for your goals and comfort. The experimental neural ranker is reserved for comparison.</p>
      </section>
      <section class="reportCard">
        <h3>Asking a follow-up</h3>
        <p>A small four-layer Transformer runs here. It chooses words within prompts for your role, room and pace. A hint about your last answer can guide the topic. The practice bank is available while the model loads.</p>
      </section>
      <section class="reportCard">
        <h3>Changing the pace</h3>
        <p>A recurrent model tracks your turns. Moving up requires your agreement, comfort and participation. Fewer flagged clips alone cannot move you up.</p>
        <small>Personalization uses simulated examples and project prompts. These tools and questions still need clinical review.</small>
      </section>
    </div>`,
    options: [
      next('Try the simulator', to('simulator'), 'Gauge'),
      button('Change preferences', 'SlidersHorizontal', to('profile')),
    ],
  }
}

function simulation(sim) {
  return dualLoopDecide({ ...sim, speechPerf: sim.speech / 100, comfort: 2,
    completed: true, avoidance: false, prevState: d.log[0]?.memory })
}
function simResultHtml(sim) {
  const out = simulation(sim)
  const activity = out.paused ? 'Take a break before trying another turn.' :
    levels[out.next] + ' · ' + selectPrompt(d, sim.room, out.next)
  return `<div class="reportCard"><h3>${esc(out.action)}</h3>
    <p>${esc(out.reason)}</p><strong>${esc(activity)}</strong>
    ${out.probs ? `<small>Experimental model weights · Reduce ${out.probs.reduce}% · Maintain ${out.probs.maintain}% · Increase ${out.probs.increase}% · Pause ${out.probs.pause}%</small>` : ''}
  </div>`
}
function simulatorScreen() {
  const sim = state.sim ??= { room: 2, level: 1, speech: 70, anxiety: 4,
    confidence: 6, participation: 7, preference: 'more' }
  const select = (name, label, choices) =>
    `<label class="field"><span>${label}</span><select name="${name}">${choices.map(
      ([v, text]) => `<option value="${v}" ${sim[name] === v ? 'selected' : ''}>${esc(text)}</option>`,
    ).join('')}</select></label>`
  const slider = (key, text, max) =>
    `<label class="field"><span>${text} · <strong data-sim-val="${key}">${sim[key]}${max === 100 ? '%' : '/10'}</strong></span>
      <input name="${key}" type="range" min="0" max="${max}" step="${max === 100 ? 5 : 1}" value="${sim[key]}" /></label>`
  return {
    title: 'Adaptive difficulty simulator',
    over: 'Practice settings',
    desc: 'Try different ratings for a completed, comfortable turn with no avoidance. These examples won’t change your history.',
    html: `<form id="simForm" class="reportCard feedback">
      ${select('room', 'Scenario', rooms.map(r => [r.i, r.name]))}
      ${select('level', 'Current level', levels.map((name, i) => [i, name]))}
      ${slider('speech', 'Speech task performance', 100)}
      ${slider('anxiety', 'Anxiety', 10)}
      ${slider('confidence', 'Confidence', 10)}
      ${slider('participation', 'Participation', 10)}
      ${select('preference', 'What would you like next?', [['same', 'Keep this pace'], ['more', 'Open to a challenge'], ['easier', 'Go easier'], ['pause', 'Pause']])}
    </form><div id="simOut" aria-live="polite">${simResultHtml(sim)}</div>
    <p class="tip">These thresholds are experimental and have no clinical validation. Moving up requires willingness, comfort and participation.</p>`,
    back: to('settings'),
    options: [
      next('Try this activity', () => {
        const current = state.sim
        const out = simulation(current)
        if (out.paused) return notify('Take a break. Change the settings when you feel ready.')
        choose(current.room, out.next)
        begin()
      }, 'Play'),
      button('Back to settings', 'Settings', to('settings')),
    ],
  }
}
function reportScreen() {
  function withConsent(action) {
    return () => {
      const consent = $('#shareConsent')
      if (!consent?.checked) {
        notify('Please tick the consent box before exporting.')
        consent?.focus()
        return
      }
      consent.checked = false
      action()
    }
  }
  return {
    title: 'Progress & clinician review',
    over: user ? 'Account report' : 'Local report',
    desc: 'Your saved practice and self-ratings. Speech results are estimates for practice only.',
    style: 'progressReport',
    html: reportHtml(d, esc, date),
    back: to('progress'),
    options: [
      button('Print / Save PDF', 'Save', withConsent(() => {
        const history = $('.reviewGrid details')
        const open = history.open
        history.open = true
        document.body.classList.add('printReview')
        try {
          window.print()
        } finally {
          document.body.classList.remove('printReview')
          history.open = open
        }
      })),
      button('Download CSV', 'Download', withConsent(download)),
      button('Back to progress', 'ArrowLeft', to('progress')),
    ],
  }
}
function authScreen() {
  if (user) {
    return {
      title: user.name ? 'Hello, ' + user.name : 'Your account',
      over: 'Cloud sync',
      desc: 'Signed in as ' + user.email + '. Your preferences, check-ins and saved summaries sync to MongoDB Atlas. Voice recordings still stay on this device.',
      html: `<p class="tip">${esc(syncNote || 'Synced to MongoDB Atlas')}</p>`,
      back: home,
      options: [
        next('Sync now', () => syncCloud(false), 'RefreshCw'),
        button('Sign out', 'LogOut', signOut),
        button('Back to home', 'House', home),
      ],
    }
  }
  const isReg = authMode === 'register'
  const googleSvg = '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.2c1.9-1.8 3.1-4.4 3.1-7.6z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.2-2.6c-.9.6-2.1 1-3.5 1-2.7 0-5-1.8-5.8-4.3H2.9v2.7A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.2 13.7a6 6 0 0 1 0-3.4V7.6H2.9a10 10 0 0 0 0 8.8l3.3-2.7z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9A10 10 0 0 0 2.9 7.6l3.3 2.7C7 7.8 9.3 6 12 6z"/></svg>'
  const tabs = `<div class="authTabs">
    <button type="button" class="${!isReg ? 'sel' : ''}" data-a="${actions.push(button('Sign in', null, () => { authMode = 'login'; authError = ''; render(true) })) - 1}">Sign in</button>
    <button type="button" class="${isReg ? 'sel' : ''}" data-a="${actions.push(button('Create account', null, () => { authMode = 'register'; authError = ''; render(true) })) - 1}">Create account</button>
  </div>`
  const googleBtn = `<button type="button" class="glass googleBtn" data-a="${actions.push(button('Continue with Google', null, () => {
    if (!googleEnabled) {
      authError = 'Google sign-in is not configured on this server yet (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).'
      render()
      return
    }
    location.href = '/api/auth/google'
  })) - 1}">${googleSvg}<span>Continue with Google</span></button>`
  const form = `<div class="authBox">
    ${googleBtn}
    <div class="authOr"><span>or</span></div>
    <form id="authForm" class="authForm">
      ${tabs}
      ${isReg ? '<label class="field"><span>Name (optional)</span><input name="name" type="text" autocomplete="name" maxlength="60" placeholder="Your name" /></label>' : ''}
      <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email" placeholder="you@example.com" /></label>
      <label class="field"><span>Password</span><input name="password" type="password" required minlength="8" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="At least 8 characters" /></label>
      ${authError ? `<p class="authError" role="alert">${esc(authError)}</p>` : ''}
      <button type="submit" class="primary" ${authBusy ? 'disabled' : ''}>${ico(isReg ? 'UserRound' : 'Lock')}<span>${authBusy ? 'Please wait…' : isReg ? 'Create account' : 'Sign in'}</span></button>
    </form>
  </div>`
  return {
    title: isReg ? 'Create an account' : 'Sign in to ConSpee',
    over: 'Optional cloud sync',
    desc: 'Save your preferences, check-ins and practice summaries to MongoDB Atlas, or continue as a guest.',
    xrText: 'Exit VR to sign in with email or Google, or continue as a guest.',
    html: form,
    back: home,
    options: [
      ...(world?.active()
        ? [next('Exit VR to sign in', () => navigator.xr && world?.active() && go('home'), 'Glasses')]
        : []),
      button('Continue as guest', 'ArrowLeft', home),
    ],
  }
}

function vrScreen() {
  const back = () => {
    const p = state.return || 'home'
    if (p === 'vr' || p === 'home') home()
    else {
      page = p
      render(true)
    }
  }
  return {
    title: xrSupported ? 'Enter virtual reality' : '3D without a headset',
    over: 'WebXR',
    artwork: 2,
    desc: xrSupported
      ? 'Point at a button and press the trigger. Squeeze the grip to bring the panel back in front of you. Allow microphone access before entering if you want to record.'
      : 'This browser does not currently offer immersive VR. Use the same link in a WebXR headset browser, or explore the 3D rooms on this screen.',
    back,
    options: xrSupported
      ? [
          button('Enable microphone', 'Mic', async () => {
            try {
              const s = await navigator.mediaDevices.getUserMedia({ audio: true })
              s.getTracks().forEach((t) => t.stop())
              notify('Microphone permission granted. Recording is off.')
            } catch {
              notify('Access unavailable. You can still practise without recording.')
            }
          }),
          next(
            world ? 'Enter VR' : 'Prepare VR',
            async () => {
              try {
                if (!world) {
                  await getWorld()
                  render()
                  return
                }
                await world.enter(() => {
                  if (recording || busy) cancelTake()
                  render()
                })
                back()
              } catch {
                notify('Could not open VR. Check the headset connection and try again.')
              }
            },
            'Glasses',
          ),
        ]
      : [next('Explore rooms', to('rooms'), 'Glasses'), button('Back', 'ChevronLeft', back)],
  }
}
let offlineStatus = '',
  downloading = false
function installScreen() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone
  return {
    title: installed ? 'ConSpee is installed' : 'Install ConSpee',
    over: 'App & offline use',
    back: to('settings'),
    xrText:
      offlineStatus ||
      'Choose Save for offline use to download the rooms and model. Installation is available from the browser menu outside VR.',
    desc: installed
      ? 'You can open ConSpee from your home screen.'
      : installEvent
        ? 'Install ConSpee for quick access from your home screen.'
        : 'Open the browser menu and choose Install app or Add to Home Screen. On iPhone, open in Safari and use Share, then Add to Home Screen.',
    html:
      '<p class="tip">' +
      esc(offlineStatus || 'Save the speech model and all six rooms for offline practice. About 15 MB.') +
      '</p>',
    options: [
      ...(installEvent && !installed
        ? [
            next(
              'Install app',
              async () => {
                const ev = installEvent
                installEvent = null
                await ev.prompt()
                render()
              },
              'Download',
            ),
          ]
        : []),
      button(downloading ? 'Saving…' : 'Save for offline use', 'CloudDownload', offline, 'primary'),
      button('Home', 'House', home),
    ],
  }
}
async function offline() {
  if (downloading) return
  downloading = true
  try {
    if (!('serviceWorker' in navigator)) throw Error()
    const r = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(reject, 6000)),
    ])
    const channel = new MessageChannel()
    await new Promise((resolve, reject) => {
      let timeout = setTimeout(reject, 90000)
      channel.port1.onmessage = ({ data }) => {
        if (data.done || data.error) {
          clearTimeout(timeout)
          data.error ? reject() : resolve()
          return
        }
        offlineStatus = 'Saving files · ' + data.n + ' of ' + data.total
        if (page === 'install') render()
      }
      r.active.postMessage('save-all', [channel.port2])
    })
    offlineStatus = 'Ready offline. All rooms and speech checks are saved on this device.'
  } catch {
    offlineStatus = 'Offline save failed. Check your connection, storage and browser permissions.'
  }
  downloading = false
  notify(offlineStatus)
  if (page === 'install') render()
}
if ('serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(() => {
    offlineStatus = 'Offline features need a browser that allows service workers.'
  })
loadPersonal()
render()
hydrateAuth()
