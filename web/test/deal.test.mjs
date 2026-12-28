import { Game, MODES, minWords, wordsNeeded, parseRoster } from '../src/index.js';
import { WORDBANK } from '../src/wordbank.js';

let fails = 0;
const ok = (c, m) => { if (!c) { console.log('  FAIL: ' + m); fails++; } };

// deal() never touches `this`, so it can be exercised directly.
const deal = Game.prototype.deal;

function blankGame(mode, roster, wpr) {
  return { round:0, mode, wordsPerRound:wpr, roster, pool:[], teams:[[],[]],
           teamWords:['',''], universalWord:null, assign:{}, privateWords:{},
           hands:{}, claims:{}, revealed:false };
}

console.log('--- server-side deal invariants (200 trials per config) ---');
for (const mode of ['simple','medium','hard']) {
  for (const n of [2,4,5,8,11]) {
    const roster = Array.from({length:n}, (_,i) => 'P' + String(i).padStart(2,'0'));
    const wpr = Math.max(10, minWords(mode, n));
    for (let t = 0; t < 200; t++) {
      const g = blankGame(mode, roster, wpr);
      deal.call(null, g);
      const tag = `${mode}/${n}p#${t}`;
      const perPlayer = MODES[mode].perPlayer;

      ok(g.round === 1, tag + ': round advanced');
      ok(g.revealed === false, tag + ': new deal is not revealed');
      ok(g.teams.flat().length === n, tag + ': everyone on a team');
      ok(new Set(g.teams.flat()).size === n, tag + ': nobody on both teams');
      ok(Math.abs(g.teams[0].length - g.teams[1].length) <= 1, tag + ': teams balanced');

      ok(g.pool.length === wpr, tag + ': pool size');
      ok(new Set(g.pool).size === wpr, tag + ': pool distinct');
      ok(JSON.stringify(g.pool) === JSON.stringify(g.pool.slice().sort()), tag + ': pool sorted');
      const pool = new Set(g.pool);

      const roles = [g.teamWords[0], g.teamWords[1]];
      if (g.universalWord) roles.push(g.universalWord);
      for (const p of roster) if (g.privateWords[p]) roles.push(g.privateWords[p]);
      ok(new Set(roles).size === roles.length, tag + ': dealt words all distinct');
      ok(roles.every(w => pool.has(w)), tag + ': dealt words come from the public pool');
      ok(roles.length === wordsNeeded(mode, n), tag + ': exact number of words consumed');
      ok(g.teamWords[0] !== g.teamWords[1], tag + ': teams differ');
      ok((mode === 'hard') === (g.universalWord !== null), tag + ': universal only in hard');

      for (const p of roster) {
        const hand = g.hands[p];
        ok(hand.length === perPlayer, tag + ': ' + p + ' hand size');
        ok(new Set(hand).size === perPlayer, tag + ': ' + p + ' hand distinct');
        ok(hand.includes(g.teamWords[g.assign[p]]), tag + ': ' + p + ' has own team word');
        ok(!hand.includes(g.teamWords[1 - g.assign[p]]), tag + ': ' + p + ' lacks rival team word');
        if (perPlayer > 1) ok(hand.includes(g.privateWords[p]), tag + ': ' + p + ' has private word');
        if (mode === 'hard') ok(hand.includes(g.universalWord), tag + ': ' + p + ' has universal');
      }
      if (perPlayer > 1) {
        for (const p of roster) for (const q of roster) if (p !== q) {
          ok(!g.hands[q].includes(g.privateWords[p]), tag + ': ' + p + " private word absent from " + q + "'s hand");
        }
      }
    }
  }
}

console.log('--- minimum word counts (notes.txt) ---');
ok(minWords('simple',2) === 2,  'simple floor 2');
ok(minWords('medium',2) === 4,  'medium floor 4');
ok(minWords('medium',8) === 10, 'medium 8p needs 10');
ok(minWords('hard',8)   === 11, 'hard 8p needs players+2+1');
ok(minWords('hard',2)   === 5,  'hard 2p needs 5');

console.log('--- roster parsing ---');
ok(JSON.stringify(parseRoster('abc, DEF\nghi;jkl mno').names) === JSON.stringify(['ABC','DEF','GHI','JKL','MNO']),
   'splits, uppercases');
ok(parseRoster('ABC, abc').dupes.length === 1, 'duplicate caught case-insensitively');
ok(parseRoster('ABC, WAYTOOLONG').bad.length === 1, 'over-long token rejected');

console.log('--- wordbank ---');
ok(WORDBANK.length === 400, 'wordbank has 400 words');
ok(new Set(WORDBANK).size === 400, 'wordbank has no duplicates');

console.log('--- team balance over 4000 deals ---');
{
  const roster = ['AAA','BBB','CCC','DDD'];
  let same = 0;
  for (let t = 0; t < 4000; t++) {
    const g = blankGame('simple', roster, 10);
    deal.call(null, g);
    if (g.assign.AAA === g.assign.BBB) same++;
  }
  const r = same / 4000;
  ok(r > 0.28 && r < 0.39, 'AAA & BBB share a team ~1/3 of the time (got ' + r.toFixed(3) + ')');
}

console.log('--- word uniformity over 20000 deals ---');
{
  const roster = ['AAA','BBB'];
  const counts = new Map();
  for (let t = 0; t < 20000; t++) {
    const g = blankGame('simple', roster, 10);
    deal.call(null, g);
    for (const w of g.pool) counts.set(w, (counts.get(w) || 0) + 1);
  }
  const vals = [...counts.values()];
  const exp = 20000 * 10 / WORDBANK.length;       // 500
  const lo = Math.min(...vals), hi = Math.max(...vals);
  ok(counts.size === WORDBANK.length, 'every word appeared at least once');
  ok(lo > exp * 0.80 && hi < exp * 1.20, `word frequencies within 20% of ${exp} (got ${lo}..${hi})`);
}

console.log(fails === 0 ? '\nALL TESTS PASSED' : '\n' + fails + ' FAILURES');
process.exit(fails ? 1 : 0);
