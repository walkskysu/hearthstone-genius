// node --test tests/
import test from 'node:test'
import assert from 'node:assert/strict'
import { Director, appraise, tierOf } from '../ui/director.js'

const ME = 2, FOE = 1
const live = (active, turn = 3) => ({ phase: 'live', turn, me: ME, active, winner: null })
const hit = (owner, amount, by, more = {}) => ({ kind: 'hit', owner, amount, by, hero: true, left: 25, ...more })

/** 演一段：events = [[毫秒, 局面或信号]…]，每 20 ms 一帧，返回换表情的时间线 */
function play(events, end, d = new Director()) {
  const line = [], accents = [], q = [...events]
  for (let now = 0; now <= end; now += 20) {
    while (q.length && q[0][0] <= now) {
      const x = q.shift()[1]
      x.phase ? d.state(x, now) : d.signal(x, now)
    }
    const cue = d.tick(now)
    if (line.at(-1)?.pose !== cue.pose) line.push({ at: now, pose: cue.pose, level: cue.level, tiers: [] })
    if (line.at(-1).tiers.at(-1) !== cue.tier) line.at(-1).tiers.push(cue.tier)
    line.at(-1).peak = Math.max(line.at(-1).peak ?? 0, cue.level)
    if (cue.accent && cue.accent.id !== accents.at(-1)?.id) accents.push({ ...cue.accent })
  }
  return { line, poses: line.map(x => x.pose), accents, d }
}

test('我方回合没出牌就思考；出牌后停一下再想；对手回合不想', () => {
  const { line } = play([[0, live(FOE, 2)], [1000, live(ME)], [6000, { kind: 'play', by: ME }], [12000, live(FOE, 4)]], 14000)
  assert.deepEqual(line.map(x => x.pose), ['idle', 'think', 'idle', 'think', 'idle'])
  assert.equal(line[1].at, 1900)
  assert.equal(line[2].at, 6000)
  assert.equal(line[3].at, 8200)
})

test('对手出牌不打断我方状态，换牌阶段不思考', () => {
  assert.deepEqual(play([[0, live(null, 1)]], 5000).poses, ['idle'])
  assert.deepEqual(play([[0, live(FOE)], [500, { kind: 'play', by: FOE }]], 5000).poses, ['idle'])
})

test('受伤：先反射，再疼，然后恢复', () => {
  const { line, accents } = play([[0, live(FOE)], [1000, hit(ME, 5, FOE)]], 8000)
  assert.deepEqual(line.map(x => x.pose), ['idle', 'pain', 'idle'])
  assert.deepEqual(accents.map(a => [a.name, a.at]), [['flinch', 1000]])
  assert.ok(line[1].at > 1200 && line[1].at < 1300)
})

test('打伤对手：得意；对手自残：不得意', () => {
  assert.deepEqual(play([[0, live(FOE)], [100, hit(FOE, 6, ME)]], 6000).poses, ['idle', 'smug', 'idle'])
  assert.deepEqual(play([[0, live(FOE)], [100, hit(FOE, 2, FOE)]], 6000).poses, ['idle'])
})

test('用英雄打随从、自己掉点血：还是得意', () => {
  const trade = [hit(FOE, 2, ME, { hero: false, left: 2 }), hit(ME, 3, ME)]
  assert.deepEqual(play([[0, live(FOE)], ...trade.map(h => [100, h])], 6000).poses, ['idle', 'smug', 'idle'])
})

test('破甲加掉血、群伤都算一拍，只演一次', () => {
  const burst = [0, 60, 200, 380].map(dt => [500 + dt, hit(FOE, 2, ME, { hero: false, left: 1 })])
  const { poses, accents, line } = play([[0, live(FOE)], ...burst], 7000)
  assert.deepEqual(poses, ['idle', 'smug', 'idle'])
  assert.equal(accents.length, 1)
  assert.ok(line[1].level > appraise(burst[0][1], ME).score, '多个目标更得意')
})

test('伤得越重演得越重、越久；残血更疼', () => {
  const run = h => { const l = play([[0, live(FOE)], [0, h]], 9000).line; return { level: l[1].level, time: l[2].at - l[1].at } }
  const light = run(hit(ME, 2, FOE)), heavy = run(hit(ME, 9, FOE)), dying = run(hit(ME, 2, FOE, { left: 3 }))
  assert.ok(heavy.level > light.level && heavy.time > light.time)
  assert.ok(dying.level > light.level)
})

test('主动进攻时随从吃点反击，只抖一下，不换表情', () => {
  const { poses, accents } = play([[0, live(FOE)], [100, hit(ME, 7, ME, { hero: false, left: 4 })]], 4000)
  assert.deepEqual(poses, ['idle'])
  assert.deepEqual(accents.map(a => a.name), ['flinch'])
})

test('互相重创：先疼，后得意', () => {
  const { poses } = play([[0, live(FOE)], [100, hit(ME, 5, FOE)], [100, hit(FOE, 5, ME)]], 9000)
  assert.deepEqual(poses, ['idle', 'pain', 'smug', 'idle'])
})

test('连续挨打：加戏，不重播、不闪回', () => {
  const { line } = play([[0, live(FOE)], ...[500, 1600, 2700].map(t => [t, hit(ME, 3, FOE)])], 9000)
  assert.deepEqual(line.map(x => x.pose), ['idle', 'pain', 'idle'])
  assert.ok(line[1].peak > line[1].level)
})

test('刚换的表情不会被小事立刻顶掉，但重击可以', () => {
  const soft = play([[0, live(FOE)], [0, hit(FOE, 6, ME)], [400, hit(ME, 1, FOE, { hero: false, left: 0 })]], 1000)
  assert.deepEqual(soft.poses, ['idle', 'smug'])
  const hard = play([[0, live(FOE)], [0, hit(FOE, 1, ME)], [400, hit(ME, 12, FOE, { left: 4 })]], 1000)
  assert.deepEqual(hard.poses, ['idle', 'smug', 'pain'])
})

test('反复小赚会习惯，重击不会', () => {
  const small = Array.from({ length: 5 }, (_, i) => [i * 4000, hit(FOE, 3, ME, { hero: false, left: 2 })])
  const levels = play([[0, live(FOE)], ...small], 20000).line.filter(x => x.pose === 'smug').map(x => x.level)
  assert.ok(levels.length < 5 || levels.at(-1) < levels[0])
  const big = [0, 5000].map(t => [t, hit(FOE, 12, ME)])
  const l = play([[0, live(FOE)], ...big], 12000).line.filter(x => x.pose === 'smug').map(x => x.level)
  assert.equal(l[0], l[1])
})

test('疼完接着想，中间喘口气', () => {
  const { line } = play([[0, live(ME)], [3000, hit(ME, 8, ME)]], 9000)
  assert.deepEqual(line.map(x => x.pose), ['idle', 'think', 'pain', 'idle', 'think'])
  assert.equal(line[4].at - line[3].at, 460)
})

test('想着想着出牌打中对手：直接转得意，不闪回平常脸', () => {
  const { poses } = play([[0, live(ME)], [3000, { kind: 'play', by: ME }], [3000, hit(FOE, 6, ME)]], 4000)
  assert.deepEqual(poses, ['idle', 'think', 'smug'])
})

test('胜负盖过最后一击，下一局清空', () => {
  const end = { ...live(null, 9), phase: 'ended', winner: ME }
  const { poses, d } = play([[0, live(ME, 9)], [100, hit(FOE, 9, ME, { left: 0 })], [120, end], [12000, live(FOE, 1)]], 13000)
  assert.deepEqual(poses, ['idle', 'win', 'idle'])
  assert.equal(d.mood, 0)
  assert.equal(play([[0, live(ME, 9)], [120, { ...end, winner: FOE }]], 1000).poses.at(-1), 'lose')
})

test('一直挨打后，平时也闷闷不乐', () => {
  const d = new Director()
  play([[0, live(FOE)], ...[0, 1500, 3000].map(t => [t, hit(ME, 8, FOE)])], 9000, d)
  assert.equal(d.tick(9020).glum, true)
  assert.equal(d.tick(120000).glum, false)
})

test('认不出我方或对局未开始时不反应', () => {
  assert.deepEqual(play([[0, { ...live(FOE), me: null }], [100, hit(1, 9, 2)]], 3000).poses, ['idle'])
  assert.deepEqual(play([[100, hit(ME, 9, FOE)]], 3000).poses, ['idle'])
})

test('点数分三档：1–3、4–7、8 以上', () => {
  assert.deepEqual([0, 1, 3, 4, 7, 8, 30].map(n => tierOf(n)), [0, 1, 1, 2, 2, 3, 3])
  for (const [n, tier] of [[1, 1], [3, 1], [4, 2], [7, 2], [8, 3], [20, 3]]) {
    for (const hero of [true, false]) {
      const more = { hero, left: 5 }
      const [smug, pain] = [hit(FOE, n, ME, more), hit(ME, n, FOE, more)].map(h => play([[0, live(FOE)], [100, h]], 1000).line.at(-1))
      assert.deepEqual([smug.pose, smug.tiers], ['smug', [tier]], `打对手 ${n} 点`)
      assert.deepEqual([pain.pose, pain.tiers], ['pain', [tier]], `被打 ${n} 点`)
    }
  }
})

test('同一拍的伤害加起来算档：破甲加掉血、群伤', () => {
  const armor = [[100, hit(ME, 3, FOE)], [150, hit(ME, 5, FOE)]]
  assert.deepEqual(play([[0, live(FOE)], ...armor], 1000).line.at(-1).tiers, [3])
  const sweep = [0, 60, 120].map(dt => [100 + dt, hit(FOE, 2, ME, { hero: false, left: 1 })])
  assert.deepEqual(play([[0, live(FOE)], ...sweep], 1000).line.at(-1).tiers, [2])
})

test('接着打得更重就升档，更轻不降档', () => {
  const up = play([[0, live(FOE)], [0, hit(FOE, 2, ME)], [900, hit(FOE, 9, ME)]], 9000)
  assert.deepEqual(up.poses, ['idle', 'smug', 'idle'])
  assert.deepEqual(up.line[1].tiers, [1, 3])
  assert.deepEqual(play([[0, live(FOE)], [0, hit(FOE, 9, ME)], [900, hit(FOE, 2, ME)]], 9000).line[1].tiers, [3])
})

test('不是对手打的伤不进档，还是普通的疼', () => {
  const { pose, tiers } = play([[0, live(ME)], [100, hit(ME, 8, ME)]], 1000).line.at(-1)
  assert.deepEqual([pose, tiers], ['pain', [0]])
})

test('打惯了也照样按档出招', () => {
  const jabs = Array.from({ length: 6 }, (_, i) => [i * 4500, hit(FOE, 1, ME, { hero: false, left: 2 })])
  const shown = play([[0, live(FOE)], ...jabs], 28000).line.filter(x => x.pose === 'smug')
  assert.equal(shown.length, 6)
})
