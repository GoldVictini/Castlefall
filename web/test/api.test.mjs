/**
 * End-to-end test against a running `wrangler dev`.
 *   npm run dev          (in one terminal)
 *   node test/api.test.mjs
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8788';
const HOST_KEY = process.env.HOST_KEY || 'local-host-key';

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

async function call(path, { method = 'GET', body, device, host } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (device) headers['x-device'] = device;
  if (host) headers['x-host-key'] = HOST_KEY;
  const res = await fetch(BASE + '/api' + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data, text };
}

const ROSTER = ['ABC','DEF','GHI','JKL','MNO','PQR'];

console.log('\n=== host authorisation ===');
{
  const r = await call('/newgame', { method:'POST', body:{ roster: ROSTER, mode:'simple', wordsPerRound:10 } });
  ok(r.status === 403, 'newgame without host key is refused (got ' + r.status + ')');
  const v = await call('/reveal', { method:'POST' });
  ok(v.status === 403, 'reveal without host key is refused (got ' + v.status + ')');
}

console.log('\n=== dealing ===');
{
  await call('/resetclaims', { method:'POST', host:true });
  const r = await call('/newgame', { method:'POST', host:true,
    body:{ roster: ROSTER, mode:'hard', wordsPerRound:12 } });
  ok(r.status === 200, 'host can deal (got ' + r.status + ')');
  ok(r.data.round >= 1, 'round advanced');
  ok(r.data.pool.length === 12, 'pool has 12 words');
  ok(r.data.mode === 'hard', 'mode is hard');
  ok(r.data.perPlayer === 3, 'hard deals 3 words each');
}

console.log('\n=== validation is enforced server-side ===');
{
  const tooFew = await call('/newgame', { method:'POST', host:true,
    body:{ roster: ROSTER, mode:'hard', wordsPerRound:8 } });   // hard/6p needs 9
  ok(tooFew.status === 400, 'hard with too few words rejected (got ' + tooFew.status + ')');
  const bad = await call('/newgame', { method:'POST', host:true,
    body:{ roster:['ABC','TOOLONGNAME'], mode:'simple', wordsPerRound:10 } });
  ok(bad.status === 400, 'invalid initials rejected');
  const one = await call('/newgame', { method:'POST', host:true,
    body:{ roster:['ABC'], mode:'simple', wordsPerRound:10 } });
  ok(one.status === 400, 'single player rejected');
  const huge = await call('/newgame', { method:'POST', host:true,
    body:{ roster: ROSTER, mode:'simple', wordsPerRound:9999 } });
  ok(huge.status === 400, 'pool larger than wordbank rejected');
  // restore a good hard game
  await call('/newgame', { method:'POST', host:true, body:{ roster: ROSTER, mode:'hard', wordsPerRound:12 } });
}

console.log('\n=== PRIVACY: public state leaks nothing ===');
{
  const r = await call('/state');
  const keys = Object.keys(r.data);
  ok(!keys.includes('hands'), 'state has no hands');
  ok(!keys.includes('teamWords'), 'state has no teamWords');
  ok(!keys.includes('privateWords'), 'state has no privateWords');
  ok(!keys.includes('assign'), 'state has no assign map');
  ok(!keys.includes('teams'), 'state has no teams');
  ok(r.data.reveal === undefined, 'no reveal block before reveal');
  ok(Array.isArray(r.data.pool) && Array.isArray(r.data.roster), 'pool and roster are public');
}

console.log('\n=== claiming a name ===');
const devA = 'device-aaa', devB = 'device-bbb';
let handA, handB;
{
  const a = await call('/claim', { method:'POST', device:devA, body:{ name:'ABC', device:devA } });
  ok(a.status === 200, 'device A claims ABC');
  ok(Array.isArray(a.data.words) && a.data.words.length === 3, 'A receives 3 words in hard mode');
  handA = a.data.words;

  const steal = await call('/claim', { method:'POST', device:devB, body:{ name:'ABC', device:devB } });
  ok(steal.status === 409, 'device B cannot steal ABC (got ' + steal.status + ')');

  const again = await call('/claim', { method:'POST', device:devA, body:{ name:'ABC', device:devA } });
  ok(again.status === 200, 'device A re-claiming its own name is idempotent');

  const b = await call('/claim', { method:'POST', device:devB, body:{ name:'DEF', device:devB } });
  ok(b.status === 200, 'device B claims DEF');
  handB = b.data.words;

  const ghost = await call('/claim', { method:'POST', device:devA, body:{ name:'ZZZ', device:devA } });
  ok(ghost.status === 400, 'cannot claim a name outside the roster');
}

console.log('\n=== PRIVACY: you can only read your own hand ===');
{
  const mine = await call('/hand?name=ABC', { device:devA });
  ok(mine.status === 200, 'A reads its own hand');
  ok(JSON.stringify(mine.data.words) === JSON.stringify(handA), 'hand is stable across reads');

  const theirs = await call('/hand?name=ABC', { device:devB });
  ok(theirs.status === 403, "B cannot read A's hand (got " + theirs.status + ')');

  const anon = await call('/hand?name=ABC');
  ok(anon.status === 403, 'an unidentified device cannot read a hand');

  const unclaimed = await call('/hand?name=GHI', { device:devA });
  ok(unclaimed.status === 403, 'A cannot read an unclaimed name');
}

console.log('\n=== hard-mode hand structure ===');
{
  const st = await call('/state');
  const pool = new Set(st.data.pool);
  ok(handA.every(w => pool.has(w)), "A's words all come from the public pool");
  ok(handB.every(w => pool.has(w)), "B's words all come from the public pool");
  const shared = handA.filter(w => handB.includes(w));
  // hard: always share the universal; share the team word too only if same team
  ok(shared.length === 1 || shared.length === 2,
     'A and B share the universal word, plus the team word iff same team (shared=' + shared.length + ')');
  ok(new Set(handA).size === 3, 'no repeats within a hand');
}

console.log('\n=== claims survive a new deal, hands change ===');
{
  const before = (await call('/state')).data.claimed.slice().sort();
  await call('/newgame', { method:'POST', host:true, body:{ roster: ROSTER, mode:'medium', wordsPerRound:10 } });
  const after = (await call('/state')).data.claimed.slice().sort();
  ok(JSON.stringify(before) === JSON.stringify(after), 'name claims persist across New game');

  const a2 = await call('/hand?name=ABC', { device:devA });
  ok(a2.status === 200, 'A still owns ABC after the re-deal');
  ok(a2.data.words.length === 2, 'medium mode now deals 2 words');
  ok(JSON.stringify(a2.data.words) !== JSON.stringify(handA), 'the hand actually changed');
}

console.log('\n=== releasing a name ===');
{
  const rel = await call('/release', { method:'POST', device:devB, body:{ name:'DEF', device:devB } });
  ok(rel.status === 200, 'B releases DEF');
  const st = await call('/state');
  ok(!st.data.claimed.includes('DEF'), 'DEF is free again');
  const grab = await call('/claim', { method:'POST', device:devA, body:{ name:'DEF', device:devA } });
  ok(grab.status === 200, 'another device can now take DEF');
  await call('/release', { method:'POST', device:devA, body:{ name:'DEF', device:devA } });

  const notMine = await call('/release', { method:'POST', device:devB, body:{ name:'ABC', device:devB } });
  ok(notMine.status === 403, "B cannot release A's name");
}

console.log('\n=== reveal ===');
{
  const before = await call('/state');
  ok(before.data.revealed === false, 'not revealed yet');
  const rv = await call('/reveal', { method:'POST', host:true });
  ok(rv.status === 200, 'host reveals');
  const st = await call('/state');
  ok(st.data.revealed === true, 'state says revealed');
  ok(st.data.reveal && st.data.reveal.teams.length === 2, 'reveal carries both teams');
  ok(st.data.reveal.teamWords.length === 2, 'reveal carries both team words');
  ok(Object.keys(st.data.reveal.privateWords).length === ROSTER.length, 'reveal carries every private word');
  const flat = st.data.reveal.teams.flat().sort();
  ok(JSON.stringify(flat) === JSON.stringify(ROSTER.slice().sort()), 'every player appears in exactly one team');
}

console.log('\n=== websocket push ===');
{
  const got = await new Promise(resolve => {
    const ws = new WebSocket(BASE.replace('http', 'ws') + '/api/ws');
    const timer = setTimeout(() => { try { ws.close(); } catch {} resolve(false); }, 6000);
    ws.onopen = () => {
      call('/newgame', { method:'POST', host:true,
        body:{ roster: ROSTER, mode:'simple', wordsPerRound:10 } });
    };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.type === 'update') { clearTimeout(timer); try { ws.close(); } catch {} resolve(true); }
    };
    ws.onerror = () => { clearTimeout(timer); resolve(false); };
  });
  ok(got, 'a connected device is pushed an update when the host deals');
}

console.log('\n=== static asset served from the same origin ===');
{
  const res = await fetch(BASE + '/');
  const html = await res.text();
  ok(res.status === 200, 'GET / serves the page');
  ok(html.includes('<title>Castlefall</title>'), 'it is the Castlefall page');
  ok(!html.includes('WORDBANK'), 'the page does NOT ship the wordbank (it lives on the server)');
}

console.log('\n=== CORS (needed only when the page is on GitHub Pages) ===');
{
  const PAGES = 'https://goldvictini.github.io';

  const pre = await fetch(BASE + '/api/state', {
    method: 'OPTIONS',
    headers: {
      origin: PAGES,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,x-device',
    },
  });
  ok(pre.status === 204, 'preflight returns 204 (got ' + pre.status + ')');
  const allowHdrs = (pre.headers.get('access-control-allow-headers') || '').toLowerCase();
  ok(allowHdrs.includes('x-device'), 'preflight allows x-device');
  ok(allowHdrs.includes('x-host-key'), 'preflight allows x-host-key');
  ok(allowHdrs.includes('x-join-code'), 'preflight allows x-join-code');

  const res = await fetch(BASE + '/api/state', { headers: { origin: PAGES } });
  const allowOrigin = res.headers.get('access-control-allow-origin');
  ok(res.status === 200, 'cross-origin GET succeeds');
  ok(allowOrigin === PAGES || allowOrigin === '*',
     'response carries access-control-allow-origin (got ' + allowOrigin + ')');
  ok((res.headers.get('vary') || '').includes('Origin'), 'response varies on Origin');

  const plain = await fetch(BASE + '/api/state');
  ok(!plain.headers.get('access-control-allow-origin'),
     'same-origin request gets no CORS header (nothing to allow)');

  // Regression: a browser sends Origin on same-origin POSTs. The page this
  // Worker serves must keep working even when ALLOWED_ORIGIN names another host.
  const selfOrigin = new URL(BASE).origin;
  const selfPost = await fetch(BASE + '/api/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: selfOrigin, 'x-device': 'same-origin-probe' },
    body: JSON.stringify({ name: 'NOPE', device: 'same-origin-probe' }),
  });
  ok(selfPost.status !== 403,
     'same-origin POST is not blocked by ALLOWED_ORIGIN (got ' + selfPost.status + ', 400 expected for a bogus name)');

  if (process.env.EXPECT_ORIGIN_LOCKED) {
    const bad = await fetch(BASE + '/api/state', { headers: { origin: 'https://evil.example' } });
    ok(bad.status === 403, 'a non-allowlisted origin is refused (got ' + bad.status + ')');
    const good = await fetch(BASE + '/api/state', { headers: { origin: process.env.EXPECT_ORIGIN_LOCKED } });
    ok(good.status === 200, 'the allowlisted origin still works');
    ok(good.headers.get('access-control-allow-origin') === process.env.EXPECT_ORIGIN_LOCKED,
       'allow-origin echoes exactly the allowlisted origin');
  }
}

console.log(fails === 0 ? '\nALL API TESTS PASSED' : '\n' + fails + ' FAILURES');
process.exit(fails ? 1 : 0);
