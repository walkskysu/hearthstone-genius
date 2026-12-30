'use strict'
const $ = id => document.getElementById(id)
const { invoke } = window.__TAURI__.core
const win = window.__TAURI__.window.getCurrentWindow()
const escapeText = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const turn = n => n ? `第 ${n} 回合` : '起手'
const number = n => n ?? '–'
const seatName = (n, me) => me ? (n === me ? '我方' : '对手') : `玩家 ${n}`
let latest, preview, selected, revision = null
let tab = 'hand'

$('close').onclick = () => win.close()
$('min').onclick = () => win.minimize()
$('settings').onclick = () => {
  $('prefs').hidden = !$('prefs').hidden
  $('main').hidden = !$('prefs').hidden
}
$('done').onclick = $('settings').onclick
$('alpha').value = localStorage.opacity || '96'
$('alpha').oninput = () => {
  localStorage.opacity = $('alpha').value
  document.body.style.setProperty('--opacity', Number($('alpha').value) / 100)
}
$('alpha').oninput()
$('seat').onchange = () => { revision = null }

function waiting() {
  return `<section class="waiting">
    <svg width="210" height="155" viewBox="0 0 210 155" fill="none">
      <circle cx="105" cy="76" r="69" stroke="#42595b" stroke-dasharray="2 6"/>
      <circle cx="105" cy="76" r="60" stroke="#30454c"/>
      <g stroke-width="1.6">
        <rect x="45" y="37" width="65" height="92" rx="7" transform="rotate(-19 77 83)" fill="#19363b" stroke="#67afa9"/>
        <rect x="100" y="37" width="65" height="92" rx="7" transform="rotate(19 133 83)" fill="#19363b" stroke="#67afa9"/>
        <rect x="70" y="24" width="70" height="104" rx="8" fill="#202c37" stroke="#e8c185"/>
        <path d="M86 32h38q0 8 8 8v72q-8 0-8 8H86q0-8-8-8V40q8 0 8-8Z" stroke="#896e4d"/>
        <path d="m105 48 21 28-21 28-21-28Z" fill="#153f41" stroke="#e8c185"/>
        <path d="m105 58 12 18-12 18-12-18Z" fill="#6bd9c9"/>
        <path d="m105 58 12 18-12 18Z" fill="#39948f"/>
      </g>
      <path fill="#e8c185" d="m46 23 2 7 7 2-7 2-2 7-2-7-7-2 7-2Zm133 65 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"/>
    </svg>
    <h1>等待对局开始</h1>
    <p>${latest.connected ? '已连接 Power.log，开局后自动更新。' : '尚未找到 Power.log。<br>启用日志后，请重启炉石并开始对局。'}</p>
    <button class="primary" data-action="demo">预览模拟对局</button>
    <button class="link" data-action="prefs">查看日志路径</button>
  </section>`
}

function side(data, n, me) {
  const h = data.hero
  const pct = h?.max ? Math.min(100, 100 * h.hp / h.max) : 0
  const units = data.minions.map(c => {
    const extra = (c.taunt ? ' 嘲讽' : '') + (c.shield ? ' 圣盾' : '')
    return `<div class="unit" title="${escapeText(c.name)}${extra} · 攻击 ${number(c.attack)} · 生命 ${number(c.hp)}/${number(c.max)}">
      <span class="clip">${escapeText(c.name)}</span><small>${c.taunt ? '嘲' : ''}${c.shield ? '盾' : ''}</small>
      <b class="attack">${number(c.attack)}</b><i>/</i><b class="${c.hp < c.max ? 'red' : ''}">${number(c.hp)}</b></div>`
  }).join('')
  return `<section class="side ${n === me ? 'ally' : me ? 'enemy' : ''}">
    <div class="hero"><strong>${seatName(n, me)}</strong>
      <span class="clip" title="${escapeText(h?.name ?? '')}">${escapeText(h?.name ?? '等待英雄')}</span>
      <span class="armor" title="护甲"><svg viewBox="0 0 16 18"><path d="M8 1 15 4v5q0 4-7 8-7-4-7-8V4Z"/></svg>${number(h?.armor)}</span>
      <b title="当前生命 / 生命上限">${number(h?.hp)}<small> / ${number(h?.max)}</small></b>
    </div>
    <div class="bar"><div style="width:${pct}%"></div></div>
    <div class="units">${units || '<div class="empty">暂无随从</div>'}</div>
  </section>`
}

function gameView(g) {
  const hit = g.hits.find(item => item.seq === selected)
  const board = hit?.board || g.board
  const mine = g.me || 1
  const foe = 3 - mine
  const hand = g.hand.map(c => `<div class="card" title="${escapeText(c.name)}"><b>${number(c.cost)}</b><span class="clip">${escapeText(c.name)}</span></div>`).join('')
  const gains = g.gains.map(c => `<div class="gain"><small>${turn(c.turn)}</small>${escapeText(c.name)}</div>`).join('')
  const rows = g.hits.map(item => `<button class="hit ${item.seq === selected ? 'chosen' : ''}" data-hit="${item.seq}" title="查看此刻的场面">
    <small>${turn(item.turn)}</small><span class="${item.owner === g.me ? 'green' : g.me ? 'red' : ''}">${seatName(item.owner, g.me)}</span>
    <span class="clip">${escapeText(item.name)}</span><b class="${item.armor ? 'blue' : 'red'}">−${item.amount} ${item.armor ? '甲' : '血'}</b><i>›</i>
  </button>`).join('')
  return `<div class="round">
      <b>${hit ? '场面回看 · ' : ''}${turn(hit?.turn ?? g.turn)}</b>
      ${hit ? '<button class="link" data-action="now">返回当前场面</button>' : preview ? '<button class="link" data-action="exit">退出模拟</button>' : '<span>随从　攻击 / 生命</span>'}
    </div>
    ${side(board[foe - 1], foe, g.me)}
    ${side(board[mine - 1], mine, g.me)}
    ${hit ? `<div class="detail">${seatName(hit.owner,g.me)} · ${escapeText(hit.name)} · 失去 ${hit.amount} 点${hit.armor ? '护甲' : '生命'}</div>` :
    `<div class="tabs">
      <button data-action="hand" class="${tab === 'hand' ? 'active' : ''}">当前手牌 <b>${g.hand.length}</b></button>
      <button data-action="gains" class="${tab === 'gains' ? 'active' : ''}">本局入手 <b>${g.gains.length}</b></button>
    </div>
    ${!g.me ? '<button class="link" data-action="prefs">识别我方中 · 点此手动选择</button>' :
      tab === 'hand' ? `<div class="hand">${hand || '<div class="empty">暂无手牌</div>'}</div>` :
      `<div id="gains">${gains || '<div class="empty">暂无记录</div>'}</div>`}`}
    <div class="history"><b>受伤记录</b><small>点击查看当时场面</small></div>
    <div id="hits">${rows || '<div class="empty">本局暂无血甲损失</div>'}</div>`
}

function render() {
  if (!latest) return
  const g = preview || latest.game
  const offsets = ['main', 'hits', 'gains'].map(id => [id, $(id)?.scrollTop])
  $('main').innerHTML = g.phase === 'waiting' ? waiting() : gameView(g)
  for (const [id, top] of offsets) if ($(id) && top) $(id).scrollTop = top
  $('path').textContent = latest.path
  $('status').textContent = preview ? '模拟对局' : latest.error ? '日志异常' :
    g.phase === 'live' ? '对局中' : g.phase === 'ended' ? '上局结束' :
      latest.connected ? '已连接日志' : '等待日志'
  $('status').className = preview ? 'gold' : latest.error ? 'red' :
    g.phase === 'live' || latest.connected ? 'green' : ''
  $('info').textContent = preview ? '示例数据' : g.me ? `我方 · 玩家 ${g.me}` : 'Power.log'
  showError(latest.error)
}

function showError(message) {
  $('connection').hidden = !message
  $('connection').textContent = message ? '读取失败 · ' + message : ''
}

$('main').onclick = async event => {
  const button = event.target.closest('button')
  if (!button) return
  const { action, hit } = button.dataset
  if (hit) {
    selected = Number(hit)
    $('main').scrollTop = 0
  } else if (action === 'prefs') return $('settings').click()
  else if (action === 'now') selected = null
  else if (action === 'demo') {
    const result = await invoke('demo')
    if (latest.game.phase === 'waiting') preview = result
  } else if (action === 'exit') {
    preview = selected = null
    tab = 'hand'
  } else tab = action
  render()
}

async function poll() {
  try {
    const seat = Number($('seat').value) || null
    const report = await invoke('snapshot', { revision, seat })
    if (!report || seat !== (Number($('seat').value) || null)) return
    const newGame = latest && (report.matchId !== latest.matchId || report.path !== latest.path)
    if (newGame) {
      selected = null
      tab = 'hand'
      $('main').scrollTop = 0
      if (report.game.phase === 'live') {
        $('prefs').hidden = true
        $('main').hidden = false
      }
      if (seat && latest.game.phase !== 'waiting') {
        $('seat').value = ''
        revision = null
        latest = report
        preview = null
        return
      }
    }
    if (report.game.phase !== 'waiting') preview = null
    latest = report
    revision = report.revision
    render()
  } catch (error) {
    revision = null
    showError(String(error))
  } finally {
    setTimeout(poll, 200)
  }
}
poll()
