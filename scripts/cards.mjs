import { readFileSync, writeFileSync } from 'node:fs'

// Input: https://api.hearthstonejson.com/v1/latest/zhCN/cards.json
const cards = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const types = new Set(['MINION', 'HERO', 'WEAPON', 'SPELL', 'LOCATION', 'HERO_POWER'])
const rows = cards.filter(c => c.id && c.name && types.has(c.type))
  .map(c => [c.id, c.name.replace(/\s+/g, ' ').trim(), c.type, c.attack, c.health, c.cost].join('\t').trimEnd())
  .sort()
if (!rows.some(row => row.startsWith('CS2_029\t火球术\t'))) throw Error('请使用简体中文的 cards.json')
writeFileSync(new URL('../src-tauri/cards.tsv', import.meta.url), rows.join('\n') + '\n')
console.log(rows.length + ' cards')
