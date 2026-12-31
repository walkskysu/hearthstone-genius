// 舞台：把日志交给导演，把导演的提示交给骨骼播放器。
import { Director } from './director.js'
import { Rig } from './rig.js'

const $ = id => document.getElementById(id)
const { invoke } = window.__TAURI__.core
const win = window.__TAURI__.window.getCurrentWindow()
const saved = JSON.parse(localStorage.companion || '{}')
const save = () => { localStorage.companion = JSON.stringify(saved) }

// 角色本体占窗口的范围，其余地方的点击穿透给游戏
const BODY = [[0.21, 0.04, 0.79, 0.6], [0.2, 0.6, 0.8, 0.96]]
const now = () => performance.now()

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
const fx = Object.fromEntries(['think', 'pain', 'smug'].map(k => [k, document.querySelector('#fx .' + k)]))
function burst(el) {
  el.classList.remove('burst')
  void el.getBoundingClientRect()
  el.classList.add('burst')
}

function perform(rig) {
  let cue, accent = 0, pose, last = now(), drawn = 0
  const frame = () => {
    requestAnimationFrame(frame)
    const t = now()
    if (rehearsal && t > rehearsal.until) rehearsal = null
    const lead = rehearsal?.director || director
    if (rehearsal) director.tick(t)
    cue = lead.tick(t)
    const busy = rig.shots.length || cue.pose !== pose || t - drawn > 30
    if (!busy) return         // 平静时 30 帧就够，把显卡留给游戏
    rig.play(cue.pose === 'idle' && cue.glum ? 'glum' : cue.pose, 0.55 + 0.45 * cue.level)
    if (cue.accent && cue.accent !== accent) {
      accent = cue.accent
      if (t - accent.at < 500) rig.shot(accent.name, accent.level)
    }
    if (cue.pose !== pose) {
      pose = cue.pose
      fx.think.classList.toggle('on', pose === 'think')
      if (pose === 'pain') burst(fx.pain)
      if (pose === 'smug' || pose === 'win') burst(fx.smug)
    }
    rig.update((t - last) / 1000)
    rig.draw()
    last = drawn = t
  }
  frame()
}

function rehearse(kind) {
  const d = new Director()
  const t = now()
  const game = { phase: 'live', turn: 1, me: 1, active: kind === 'think' ? 1 : 2, winner: null }
  d.state(game, t)
  if (kind === 'pain') d.signal({ kind: 'hit', owner: 1, by: 2, hero: true, amount: 6, left: 16 }, t)
  if (kind === 'smug') d.signal({ kind: 'hit', owner: 2, by: 1, hero: true, amount: 6, left: 16 }, t)
  rehearsal = { director: d, until: t + 5500 }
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
  for (const b of document.querySelectorAll('#menu button')) {
    const key = b.parentElement.dataset.key
    b.classList.toggle('on', b.value === { scale: String(saved.scale || 1), seat: String(seat || ''), logs: saved.logs ? 'pick' : '' }[key])
  }
  hotspots()
}
let seat = null               // 只对当前这一局有效
$('menu').onclick = async ({ target }) => {
  const key = target.parentElement?.dataset.key
  if (target.tagName !== 'BUTTON' || !key) return
  if (key === 'scale') {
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

const rig = await Rig.load($('stage'), 'didi/')
perform(rig)
await hotspots()
if (saved.logs) await invoke('use_logs', { path: saved.logs })
await place()
await remember()
setInterval(remember, 2000)
poll()
