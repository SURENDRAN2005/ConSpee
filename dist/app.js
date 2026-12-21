import paths from './symbols.js'
import { Take, warm, dispose, play, silence } from './audio.js'
import {
  rooms,
  roles,
  levels,
  types,
  recommend,
  rankRooms,
  selectPrompt,
  initial,
  adapt,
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
const art = (n) => `<span aria-hidden="true" class="art art${n}"></span>`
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
  try {
    const res = await api('/api/auth/me')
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
  d = fresh()
  state = {}
  try {
    localStorage.removeItem(key)
  } catch {}
  home()
  notify('Signed out. You can continue practising as a guest.')
}
function quiet() {
  readId++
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
    notify('Read aloud is unavailable in this browser. Try a browser with an English voice.')
    return
  }
  const list = speechSynthesis.getVoices(),
    local =
      list.find((x) => x.localService && /^en-IN/i.test(x.lang)) ||
      list.find((x) => x.localService && /^en/i.test(x.lang))
  if (list.length && !local) {
    notify('Install an English voice on your device to hear the instructions.')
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
    if (e.error) notify('No voice was available. Check speech settings on this device.')
  }
  speechSynthesis.speak(u)
}
function say() {
  read(
    view.speech || [view.title, view.desc, ...view.options.map((a) => a.label)].join('. '),
    $('.listen'),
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
    prompt = 'Tell me about a place you like.'
    warm()
  }
  if (p === 'rooms') getWorld().catch(() => {})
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
      'Welcome to ConSpee. Choose Start practice to speak with a listener. The pink heart is a check-in. The blue microphone checks your speech. The purple headset opens practice rooms. The green chart shows your progress.',
    options: [
      button('Start practice', 'Play', quick),
      ...options,
      button('Settings', 'Settings', to('settings')),
    ],
  }
  return `<section class="hero">
 <div class="heroCopy"><h1>Speak at your<br><em>own pace.</em></h1>
 <p>Build speaking confidence with gentle, guided practice.</p>
 <div class="cta">${btn(button('Start practice', 'Play', quick, 'primary'))}${btn(hear(), 'glass')}</div></div>
 </section>
 <section class="explore"><h2>Explore ConSpee</h2>
 <div class="tiles">${options.map((a, i) => `<article class="tile t${i}"><button class="tilelink" data-a="${actions.push(a) - 1}">${art(i)}<strong>${a.label}</strong><span>${a.detail}</span></button>${btn(button('Hear ' + a.label, 'Volume2', () => read(a.label + '. ' + a.detail + '.', document.querySelector('.t' + i + ' .listen')), 'solo listen'))}</article>`).join('')}</div></section>`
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
  if (focus && d.auto && !busy && !recording && !['vr'].includes(page)) say()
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
document.addEventListener('submit', (e) => {
  if (e.target?.id === 'authForm') {
    e.preventDefault()
    submitAuth(e.target)
  } else if (e.target?.id === 'noteForm') {
    e.preventDefault()
    const val = String(new FormData(e.target).get('note') || '').trim().slice(0, 1000)
    d.note = val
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
  practiceActive = true
  people = Math.min(room.max, [1, Math.max(2, Math.ceil(room.max / 2)), room.max][lv])
  getWorld().catch(() => {})
  warm()
}
function begin() {
  const old = d.log.filter((x) => x.room === room.i && x.level === level).length
  prompt = selectPrompt(d, room.i, level, old + turn)
  pcm = null
  result = null
  go('session')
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
    desc: state.step === 0 ? 'Your answers stay in this browser. Skip any question you prefer.' : '',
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
  const aff = x.domains.affective?.mean
  const beh = x.domains.behavioral?.mean
  const cog = x.domains.cognitive?.mean
  const bab =
    aff != null || beh != null || cog != null
      ? {
          'SSC-ER': aff != null ? Math.round(aff * 25) : null,
          'SSC-SD': ex.scenarioAnxiety != null ? Math.round(ex.scenarioAnxiety * 10) : null,
          BCL: beh != null ? Math.round(beh * 25) : null,
          BigCAT: cog != null ? Math.round(cog * 25) : null,
        }
      : null
  d.check = {
    ...a,
    domains: x.domains,
    ratings: x.ratings,
    scenario_anxiety: x.scenario_anxiety,
    bab,
    profile64: x.fusion.profile64,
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
    desc: 'Optional. Your choices stay in this browser.',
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
  const sub = inRoom ? room.name + ' · ' + levels[level] : 'Speech check'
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
          prompt = [
            'Tell me about a place you like.',
            'What made you smile today?',
            'Tell me about someone who helps you.',
          ][turn % 3]
          render(true)
        }
      }),
      ...(inRoom
        ? [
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
    [(r.eventSeconds ?? 0).toFixed(1) + 's', 'Event time'],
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
    ['Event duration', (r.eventSeconds ?? 0).toFixed(1) + 's'],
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
  const summaryText = `Sound rep: ${r.counts?.[2] || 0}, Word rep: ${r.counts?.[3] || 0}, Prolongation: ${r.counts?.[0] || 0}, Block: ${r.counts?.[1] || 0}, Interjection: ${r.counts?.[4] || 0}. Pause ${r.quiet.toFixed(1)}s, Event ${(r.eventSeconds ?? 0).toFixed(1)}s, Rate ${r.rate || 0} syl/min, Est %SS ${r.estSS || 0}%.`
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
function saveSession() {
  const prior = d.log.find((x) => x.room === (mode === 'room' ? room.i : null) && x.stats)?.stats
  const current = mode === 'room' ? level : 0
  const decision = decideAdaptation(current, state.comfort, state.confidence, result, prior, {
    prevState: d.userState,
  })
  state.next = decision.next
  state.decision = decision
  if (decision.userState) d.userState = decision.userState
  const stats = result ? { ...result, timeline: undefined } : null
  d.log.unshift({
    at: Date.now(),
    room: mode === 'room' ? room.i : null,
    level: current,
    comfort: state.comfort,
    confidence: state.confidence,
    next: state.next,
    stats,
    stress: d.check?.stress ?? null,
  })
  d.log = d.log.slice(0, 200)
  save()
  pcm = null
  result = null
  turn = 0
  go('saved')
}
function saved() {
  const { next: lv, stats } = d.log[0]
  const desc =
    state.comfort === 0
      ? 'You can take a break now. A shorter question is always an option.'
      : guidance(stats, d.focus)
  const dec = state.decision
  return {
    title: persist ? 'Practice saved' : 'Practice complete',
    desc: dec ? dec.action + '. ' + dec.reason + ' ' + desc : desc,
    over: 'Your progress',
    artwork: 3,
    html:
      '<p class="tip">Only your summary is kept.' +
      (stats ? ' Your recording has been discarded.' : '') +
      '</p>',
    options: [
      ...(mode === 'room'
        ? [
            next(
              'Next · ' + levels[lv],
              () => {
                if (lv !== level) {
                  level = lv
                  people = Math.min(people, [1, Math.ceil(room.max / 2), room.max][level])
                }
                begin()
              },
              'Play',
            ),
            button('Choose a level', 'SlidersHorizontal', to('level')),
          ]
        : [next('Try a practice room', to('rooms'), 'Glasses')]),
      button('My progress', 'ChartNoAxesColumn', to('progress')),
      button('Take a break', 'Pause', home),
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
      ...(n ? [button('Download CSV', 'Download', download)] : []),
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
    html: (s ? metrics(s) : '') + '<p>' + guidance(s, d.focus) + '</p>',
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
  const rows = d.log.map((r) => {
    const x = r.stats
    return [
      new Date(r.at).toISOString(),
      r.room == null ? 'Speech check' : rooms[r.room].name,
      levels[r.level],
      comfortWords[r.comfort],
      confidenceWords[r.confidence],
      r.stress,
      x?.seconds.toFixed(2),
      x?.gaps,
      x?.quiet,
      x?.windows,
      x?.flagged,
      ...(x?.counts || Array(5).fill('')),
      levels[r.next],
    ].join(',')
  })
  const blob = new Blob(
    [
      [
        'Time UTC,Activity,Pace,Comfort,Confidence,Reported nervousness,Seconds,Quiet gaps,Quiet seconds,Scored clips,Possibly flagged clips,' +
          types.join(',') +
          ',Next pace',
        ...rows,
      ].join('\r\n'),
    ],
    { type: 'text/csv;charset=utf-8' },
  )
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
      const babBits = a.bab
        ? Object.entries(a.bab)
            .filter(([, v]) => v != null)
            .map(([k, v]) => k + ': ' + v + '/100')
        : []
      const profileHtml = state.extended
        ? '<p class="tip">Psychological profile (personalization only)<br>' +
          vals +
          (extraBits.length ? '<br>' + extraBits.join(' · ') : '') +
          (babBits.length ? '<br>BAB profile · ' + babBits.join(' · ') : '') +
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
        desc: 'Ranked for your goals and comfort. You can use any room without a headset.',
        over: '3D practice',
        back: home,
        style: 'grid rooms',
        options: [
          ...ranked.map(({ i, pct }) => {
            const r = rooms[i]
            return button(
              r.name,
              r.icon,
              () => {
                choose(r.i)
                go('level')
              },
              r.i === top ? 'sel ' : '',
              (r.i === top ? 'Best match · ' : '') +
                pct +
                '% match · up to ' +
                r.max +
                (r.max === 1 ? ' listener' : ' listeners'),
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
        over: 'Your experience · 1 of 2',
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
        over: 'Your experience · 2 of 2',
        desc:
          'Choose a face to save a summary on this device.' +
          (result ? ' Your recording will be deleted.' : ''),
        back: to('comfort'),
        options: [
          ...options(
            confidenceWords,
            (i) => {
              state.confidence = i
              saveSession()
            },
            face,
          ),
          button('Finish without saving', 'X', home),
        ],
      }
    case 'saved':
      return saved()
    case 'progress':
      return progress()
    case 'entry':
      return entry()
    case 'delete':
      return {
        title: 'Delete this summary?',
        desc: 'This removes one saved session from this browser.',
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
          button('Adaptive difficulty simulator', 'Gauge', to('simulator')),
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
        desc: 'The app processes your voice here. It keeps preferences, check-ins and saved summaries in this browser. Anyone using this browser profile can see them. Clear your data on a shared device.',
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
        back: to('privacy'),
        options: [button('Back to settings', 'Settings', to('settings'))],
      }
    case 'clear':
      return {
        title: 'Clear all your data?',
        desc: 'Your preferences, check-in and all saved summaries will be erased from this browser. This cannot be undone.',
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
    case 'simulator':
      return simulatorScreen()
  }
}
function simResultHtml(sim) {
  const out = dualLoopDecide({
    level: sim.level,
    speechPerf: sim.speech / 100,
    anxiety: sim.anxiety,
    confidence: sim.confidence,
    prevState: d.userState,
  })
  const nextPrompt = selectPrompt(d, sim.room, out.next, 0)
  return `<div class="reportCard">
    <h3>Controller decision: ${esc(out.action)}</h3>
    <p>${esc(out.reason)}</p>
    <p><strong>Next level:</strong> ${esc(levels[out.next])} · <strong>Next activity:</strong> ${esc(nextPrompt)}</p>
    <p><small>Softmax weights · Reduce ${out.probs.reduce}% · Maintain ${out.probs.maintain}% · Increase ${out.probs.increase}% · Pause ${out.probs.pause}%</small></p>
  </div>`
}
function simulatorScreen() {
  const sim = (state.sim = state.sim || {
    room: 2,
    level: 1,
    speech: 70,
    anxiety: 4,
    confidence: 6,
  })
  const html = `<form id="simForm" class="reportGrid">
    <label class="field"><span>Scenario</span>
      <select name="room">${rooms
        .map((r) => `<option value="${r.i}" ${r.i === sim.room ? 'selected' : ''}>${esc(r.name)}</option>`)
        .join('')}</select>
    </label>
    <label class="field"><span>Current level</span>
      <select name="level">${levels
        .map((l, idx) => `<option value="${idx}" ${idx === sim.level ? 'selected' : ''}>${esc(l)}</option>`)
        .join('')}</select>
    </label>
    <label class="field"><span>Speech task performance: <strong data-sim-val="speech">${sim.speech}%</strong></span>
      <input name="speech" type="range" min="0" max="100" step="5" value="${sim.speech}" />
    </label>
    <label class="field"><span>Self-reported anxiety: <strong data-sim-val="anxiety">${sim.anxiety}/10</strong></span>
      <input name="anxiety" type="range" min="0" max="10" step="1" value="${sim.anxiety}" />
    </label>
    <label class="field"><span>Self-reported confidence: <strong data-sim-val="confidence">${sim.confidence}/10</strong></span>
      <input name="confidence" type="range" min="0" max="10" step="1" value="${sim.confidence}" />
    </label>
  </form>
  <div id="simOut">${simResultHtml(sim)}</div>
  <p class="tip">Illustrative prototype. The controller never increases difficulty solely because stuttering frequency decreases—comfort and willingness matter equally.</p>`
  return {
    title: 'Adaptive difficulty simulator',
    over: 'Module 6 · Dual-Loop Controller',
    desc: 'Adjust speech performance and psychological ratings to see how the Dual-Loop GRU + Softmax controller adapts difficulty.',
    html,
    back: to('settings'),
    options: [
      next(
        'Try this activity',
        () => {
          const out = dualLoopDecide({
            level: sim.level,
            speechPerf: sim.speech / 100,
            anxiety: sim.anxiety,
            confidence: sim.confidence,
          })
          choose(sim.room, out.next)
          begin()
        },
        'Play',
      ),
      button('Back to settings', 'Settings', to('settings')),
    ],
  }
}
function reportScreen() {
  const n = d.log.length
  const totalSec = Math.round(d.log.reduce((a, b) => a + (b.stats?.seconds || 0), 0))
  const recent = d.log.slice(0, 8).reverse()
  const speechLogs = recent.filter((s) => s.stats?.windows)
  const clipPcts = speechLogs.map((s) => Math.round((s.stats.flagged * 100) / s.stats.windows))
  const clipDelta = clipPcts.length >= 2 ? clipPcts.at(-1) - clipPcts[0] : null
  const avgFlagged = clipPcts.length
    ? Math.round(clipPcts.reduce((a, b) => a + b, 0) / clipPcts.length)
    : null
  const paced = d.log.filter((s) => s.stats?.rate)
  const avgPace = paced.length
    ? Math.round(paced.reduce((a, b) => a + b.stats.rate, 0) / paced.length)
    : null
  const confPts = recent.map((s) => Math.round((s.confidence ?? 1) * 4 + 1))
  const confDelta = confPts.length >= 2 ? confPts.at(-1) - confPts[0] : null
  const anxPts = recent.map((s) => (s.comfort === 0 ? 8 : s.comfort === 1 ? 5 : 2))
  const anxDelta = anxPts.length >= 2 ? anxPts.at(-1) - anxPts[0] : null

  const speechChart = clipPcts.length
    ? `<div class="chart">${clipPcts
        .map((p, i) => `<i style="height:${Math.max(12, Math.min(100, p))}%" title="S${i + 1}: ${p}%"></i>`)
        .join('')}</div><small>Affected clip % · S1–S${clipPcts.length}</small>`
    : '<p>Complete a speech check to see affected clip % trends.</p>'

  const psychChart = recent.length
    ? `<div class="chart dualChart">${recent
        .map((s, i) => {
          const c = Math.round(((s.confidence ?? 1) * 4 + 1) * 10)
          const a = (s.comfort === 0 ? 8 : s.comfort === 1 ? 5 : 2) * 10
          return `<span class="barPair" title="S${i + 1}: Confidence ${c / 10}/10, Strain ${a / 10}/10"><i class="barConf" style="height:${c}%"></i><i class="barAnx" style="height:${a}%"></i></span>`
        })
        .join('')}</div><small>Confidence (purple) &amp; Strain/Anxiety (coral) · S1–S${recent.length}</small>`
    : '<p>Complete a session to see psychological progress.</p>'

  const topRoom = rankRooms(d)[0]
  const recName = rooms[topRoom.i].name + ' (' + topRoom.pct + '% match)'
  const recTip = guidance(d.log.find((s) => s.stats)?.stats, d.focus)
  const scenarios = rooms
    .map((r) => {
      const items = d.log.filter((s) => s.room === r.i)
      if (!items.length) return null
      const status = items.length >= 2 || (items[0].comfort ?? 0) >= 2 ? 'Completed' : 'In progress'
      const conf = Math.round(
        (items.reduce((a, b) => a + (b.confidence ?? 1), 0) / (items.length * 2)) * 100,
      )
      return `<li><strong>${esc(r.name)}</strong><span>${status} · ${items.length} ${items.length === 1 ? 'session' : 'sessions'} · ${conf}% confidence</span></li>`
    })
    .filter(Boolean)
    .join('')
  const domText = d.check?.domains
    ? ['affective', 'behavioral', 'cognitive']
        .map((k, idx) => {
          const m = d.check.domains[k]?.mean
          return m != null ? ['Affective', 'Behavioral', 'Cognitive'][idx] + ': ' + m + '/4' : null
        })
        .filter(Boolean)
        .join(' · ')
    : ''
  const scenKey = S[d.goal ?? 0]
  const scenAnx = d.check?.scenario_anxiety?.[scenKey]
  const babText = d.check?.bab
    ? Object.entries(d.check.bab)
        .filter(([, v]) => v != null)
        .map(([k, v]) => k + ': ' + v + '/100')
        .join(' · ')
    : ''
  const psychParts = d.check
    ? [
        d.check.stress ? 'Felt nervous' : 'Felt steady',
        d.check.avoid ? 'Some avoidance' : 'Low avoidance',
        'Confidence: ' + confidenceWords[d.check.confidence ?? 1],
        d.check.ratings?.participation != null
          ? 'Participation: ' + d.check.ratings.participation + '/10'
          : null,
        scenAnx != null ? 'Scenario anxiety: ' + scenAnx + '/10' : null,
        d.check.ratings?.impact != null ? 'Impact: ' + d.check.ratings.impact + '/10' : null,
        domText || null,
        babText ? 'BAB (' + babText + ')' : null,
      ].filter(Boolean)
    : []
  const psychSummary = psychParts.length ? psychParts.join(' · ') : 'No check-in recorded yet.'
  const html = `<div class="metrics kpiRow">
    <div><strong>${clipDelta != null ? (clipDelta > 0 ? '+' : '') + clipDelta + ' pp' : avgFlagged != null ? avgFlagged + '%' : '—'}</strong>Affected clips</div>
    <div><strong>${confDelta != null ? (confDelta > 0 ? '+' : '') + confDelta + ' pts' : confPts.length ? confPts.at(-1) + '/10' : '—'}</strong>Confidence</div>
    <div><strong>${anxDelta != null ? (anxDelta > 0 ? '+' : '') + anxDelta + ' pts' : anxPts.length ? anxPts.at(-1) + '/10' : '—'}</strong>Anxiety / strain</div>
    <div><strong>${n}</strong>Sessions</div>
  </div>
  <div class="reportGrid">
    <div class="reportCard"><h3>Speech progress – Affected clip percentage</h3>${speechChart}<p>${totalSec}s recorded${avgPace ? ` · ~${avgPace} syllables/min` : ''}</p></div>
    <div class="reportCard"><h3>Psychological progress</h3>${psychChart}<p>${esc(psychSummary)}</p></div>
    <div class="reportCard"><h3>Scenario-wise performance</h3>${scenarios ? `<ul class="reportList">${scenarios}</ul>` : '<p>No practice rooms completed yet.</p>'}</div>
    <div class="reportCard"><h3>Recommendations</h3><p>Suggested next: <strong>${esc(recName)}</strong>. ${esc(recTip)}</p></div>
    <form id="noteForm" class="reportCard"><h3>Clinician / personal feedback</h3>
      <textarea name="note" rows="3" maxlength="1000" placeholder="Add clinician review notes or personal reflections (saved with your account)...">${esc(d.note || '')}</textarea>
      <button type="submit" class="primary">${ico('Save')}<span>Save note</span></button>
    </form>
    <label class="reportCard consentRow"><input type="checkbox" id="shareConsent" ${state.consent ? 'checked' : ''} onchange="window._conspeeConsent=this.checked" /><span>I consent to export or share this summary for clinician review. (Practice support only, not clinical diagnosis.)</span></label>
  </div>`
  return {
    title: 'Progress & clinician review',
    over: user ? 'Synced · ' + (user.name || user.email) : 'Local report',
    desc: 'Session history, scenario-specific progress, speech metrics, recommendations and clinician feedback.',
    html,
    back: to('progress'),
    options: [
      button('Print / Save PDF', 'Save', () => {
        if (!window._conspeeConsent) return notify('Please tick the consent box before exporting or sharing.')
        window.print()
      }),
      button('Download CSV', 'Download', () => {
        if (!window._conspeeConsent) return notify('Please tick the consent box before exporting or sharing.')
        download()
      }),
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
  const tabs = `<div class="authTabs">
    <button type="button" class="${!isReg ? 'sel' : ''}" data-a="${actions.push(button('Sign in', null, () => { authMode = 'login'; authError = ''; render(true) })) - 1}">Sign in</button>
    <button type="button" class="${isReg ? 'sel' : ''}" data-a="${actions.push(button('Create account', null, () => { authMode = 'register'; authError = ''; render(true) })) - 1}">Create account</button>
  </div>`
  const form = `<form id="authForm" class="authBox">
    ${tabs}
    ${isReg ? '<label class="field"><span>Name (optional)</span><input name="name" type="text" autocomplete="name" maxlength="60" placeholder="Your name" /></label>' : ''}
    <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email" placeholder="you@example.com" /></label>
    <label class="field"><span>Password</span><input name="password" type="password" required minlength="8" autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="At least 8 characters" /></label>
    ${authError ? `<p class="authError" role="alert">${esc(authError)}</p>` : ''}
    <button type="submit" class="primary" ${authBusy ? 'disabled' : ''}>${ico(isReg ? 'UserRound' : 'Lock')}<span>${authBusy ? 'Please wait…' : isReg ? 'Create account' : 'Sign in'}</span></button>
  </form>`
  return {
    title: isReg ? 'Create an account' : 'Sign in to ConSpee',
    over: 'Optional cloud sync',
    desc: 'Save your preferences, check-ins and practice summaries to MongoDB Atlas, or continue as a guest.',
    html: form,
    back: home,
    options: [button('Continue as guest', 'ArrowLeft', home)],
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
      esc(offlineStatus || 'Save the speech model and all six rooms for offline practice. About 8 MB.') +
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
render()
hydrateAuth()
