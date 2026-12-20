// Headless smoke test: new game + N days. Usage: node tests/smoke.mjs [days]
import fs from 'node:fs';
import { newGame } from '../src/core/state.js';
import { advanceDay } from '../src/core/game.js';
const data = { players: JSON.parse(fs.readFileSync('data/players.json')), world: JSON.parse(fs.readFileSync('data/world.json')) };
const t0 = Date.now();
const G = newGame(data, { userClubId: null, seed: 42 });
console.log('newGame', Date.now() - t0, 'ms', Object.keys(G.players).length, 'players', Object.keys(G.fixtures).length, 'fixtures');
const days = +(process.argv[2] || 30); const t1 = Date.now();
for (let i = 0; i < days; i++) advanceDay(G);
console.log('simulated', days, 'days in', Date.now() - t1, 'ms; date', G.date, 'played', Object.values(G.fixtures).filter(f => f.result).length);
