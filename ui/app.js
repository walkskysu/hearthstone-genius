// 舞台：把日志交给导演，把导演的提示交给骨骼播放器。
import { Director, TUNING } from './director.js'
import { Rig } from './rig.js'
import { Fx } from './fx.js'

const $ = id => document.getElementById(id)
const { invoke } = window.__TAURI__.core
const win = window.__TAURI__.window.getCurrentWindow()
const saved = JSON.parse(localStorage.companion || '{}')
const save = () => { localStorage.companion = JSON.stringify(saved) }

// 角色本体占窗口的范围，其余地方的点击穿透给游戏
const BODY = [[0.21, 0.04, 0.79, 0.6], [0.2, 0.6, 0.8, 0.96]]
const now = () => performance.now()
const CAST = ['kongming', 'diaochan', 'didi']      // ui/ 下的文件夹名，第一个是默认角色
const who = () => CAST.includes(saved.who) ? saved.who : CAST[0]

const director = new Director()
let rehearsal = null          // { director, until }：试演时临时换一位导演
let report = null
let since = 0

function place(at = saved.at) {
  return invoke('place', { scale: saved.scale || 1, at: at || null })
}
function hotspots() {
  return invoke('hotspots', { areas: $('menu').hidden ? BODY : [[0, 0, 1, 1]] })
}

// ---- 表演 ----
const fx = Object.fromEntries(['pain', 'smug'].map(k => [k, document.querySelector('#fx .' + k)]))
function burst(el) {
  el.classList.remove('burst')
  void el.getBoundingClientRect()
  el.classList.add('burst')
}

/** 导演说了演什么、第几档；这个角色没有分档的招式就演普通的 */
function moveOf(cue, rig) {
  const { anims } = rig.data
  if (cue.pose === 'idle' && cue.glum) return 'glum'
  if (cue.pose === 'think') {
    if (cue.watching && !anims.think2) return 'idle'   // 只有一种思考的角色，对手回合里歇着
    return anims['think' + cue.variant] ? 'think' + cue.variant : 'think'
  }
  if (!anims[cue.pose]) return 'idle'
  const tiered = cue.pose + cue.tier
  return cue.tier && anims[tiered] ? tiered : cue.pose
}

function perform(rig, magic) {
  let cue, accent = 0, move, last = now(), drawn = 0
  const frame = () => {
    requestAnimationFrame(frame)
    const t = now()
    if (rehearsal && t > rehearsal.until) rehearsal = null
    const lead = rehearsal?.director || director
    if (rehearsal) director.tick(t)
    cue = lead.tick(t)
    const next = moveOf(cue, rig)
    const busy = rig.shots.length || magic.busy || next !== move || t - drawn > 30
    if (!busy) return         // 平静时 30 帧就够，把显卡留给游戏
    rig.play(next, 0.55 + 0.45 * cue.level)
    if (cue.accent && cue.accent !== accent) {
      accent = cue.accent
      if (t - accent.at < 500) rig.shot(accent.name, accent.level)
    }
    if (next !== move) {
      move = next
      if (move === 'pain') burst(fx.pain)
      if (move === 'smug' || move === 'win') burst(fx.smug)
    }
    magic.play(rig.cast, move)
    const dt = Math.min((t - last) / 1000, 0.1)
    rig.update(dt)
    rig.draw()
    magic.update(dt)
    magic.draw(rig)
    last = drawn = t
  }
  frame()
}

/** what：draw、'think 2' 这样的“思考 第几种”，或者 'pain 6' 这样的“反应 点数” */
function rehearse(what) {
  const [kind, points = 6] = what.split(' ')
  const d = new Director(undefined, () => (points - 1) / TUNING.ideas)
  const t = now()
  const game = { phase: 'live', turn: 1, me: 1, active: kind === 'think' ? 1 : 2, winner: null }
  d.state(game, t)
  if (kind === 'pain') d.signal({ kind: 'hit', owner: 1, by: 2, hero: true, amount: Number(points), left: 16 }, t)
  if (kind === 'smug') d.signal({ kind: 'hit', owner: 2, by: 1, hero: true, amount: Number(points), left: 16 }, t)
  if (kind === 'draw') d.signal({ kind: 'legendary', by: 1 }, t)
  rehearsal = { director: d, until: t + 6000 }
}

// ---- 菜单 ----
function status() {
  if (!report) return '正在连接…'
  if (!report.found) return '没找到炉石日志文件夹'
  if (report.error) return '日志读取失败'
  if (!report.connected) return '还没有对局日志，开一局就好'
  if (report.phase !== 'live') return '等待对局开始'
  return report.me ? `对局中 · 我方是玩家 ${report.me}` : '对局中 · 正在识别我方'
}
function toggleMenu(open) {
  $('menu').hidden = !open
  if (open) $('hint').hidden = true
  $('status').textContent = status()
  $('status').title = [report?.error, report?.path].filter(Boolean).join('\n')
  for (const x of document.querySelectorAll('#menu [data-who]')) x.hidden = !x.dataset.who.split(' ').includes(who())
  for (const b of document.querySelectorAll('#menu button')) {
    const key = b.parentElement.dataset.key
    b.classList.toggle('on', b.value === { who: who(), scale: String(saved.scale || 1), seat: String(seat || ''), logs: saved.logs ? 'pick' : '' }[key])
  }
  hotspots()
}
let seat = null               // 只对当前这一局有效
$('menu').onclick = async ({ target }) => {
  const key = target.parentElement?.dataset.key
  if (target.tagName !== 'BUTTON' || !key) return
  if (key === 'who') changeTo(target.value)
  else if (key === 'scale') {
    saved.scale = Number(target.value)
    save()
    await remember()
    await place()
  } else if (key === 'seat') seat = Number(target.value) || null
  else if (key === 'logs') chooseLogs(target.value === 'pick')
  else if (key === 'rehearse') rehearse(target.value)
  else if (target.value === 'min') win.minimize()
  else win.close()
  toggleMenu(false)
}
document.oncontextmenu = event => {
  event.preventDefault()
  toggleMenu($('menu').hidden)
}
$('stage').onmousedown = event => {
  if (event.button) return
  if (!$('menu').hidden) toggleMenu(false)
  else win.startDragging()
}

/** 记住拖到的位置（最小化时坐标在屏幕外，不记） */
async function remember() {
  const { x, y } = await win.outerPosition()
  if (x < -30000 || (saved.at?.[0] === x && saved.at?.[1] === y)) return
  saved.at = [x, y]
  save()
}

// ---- 日志 ----
let quiet
function say(text) {
  $('hint').textContent = text
  $('hint').hidden = false
  clearTimeout(quiet)
  quiet = setTimeout(() => { $('hint').hidden = true }, 8000)
}

let choosing = false
/** 换日志文件夹：让用户选，或者交给程序自动找 */
async function chooseLogs(pick) {
  if (choosing) return
  choosing = true
  try {
    const path = pick ? await invoke('pick_logs') : null
    if (pick && !path) return     // 取消了
    saved.logs = path
    save()
    const root = await invoke('use_logs', { path })
    say(root ? `好，我看这里：${root}` : '没找到炉石，右键点我选一下文件夹')
  } catch (error) {
    say(String(error))
  } finally {
    choosing = false
  }
}

let lostSince = null, hinted = false
function hint() {
  lostSince = report.error || !report.found ? lostSince ?? now() : null
  if (hinted || lostSince == null || now() - lostSince < 3000) return
  hinted = true
  say('没找到炉石日志，右键点我选一下文件夹')
}

async function poll() {
  try {
    const next = await invoke('snapshot', { since, seat })
    const { phase, turn, me, active, winner } = next
    if (seat && report?.phase === 'ended' && phase === 'live') seat = null
    report = next
    const t = now()
    director.state({ phase, turn, me, active, winner }, t)
    for (const s of next.signals) {
      since = s.seq
      director.signal(s, t)
    }
    hint()
  } catch (error) {
    console.error(error)
  } finally {
    setTimeout(poll, 100)
  }
}

const rig = new Rig($('stage'))
async function changeTo(name) {
  if (name === who()) return
  try {
    await rig.load(name)
    saved.who = name
    save()
  } catch (error) {
    say(`换不了角色：${error}`)
  }
}
await rig.load(who())
perform(rig, new Fx($('behind'), $('before')))
await hotspots()
if (saved.logs) await invoke('use_logs', { path: saved.logs })
await place()
await remember()
setInterval(remember, 2000)
poll()
