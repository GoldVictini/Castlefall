/**
 * Exercises the optional JOIN_CODE passphrase gate.
 *   npx wrangler dev --port 8789 --local --var JOIN_CODE:letmein
 *   JOIN_CODE=letmein BASE=http://127.0.0.1:8789 node test/joincode.test.mjs
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8789';
const CODE = process.env.JOIN_CODE || 'letmein';

let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };

async function get(path, headers = {}) {
  const res = await fetch(BASE + path, { headers });
  let body = null;
  try { body = await res.json(); } catch {}
  return { status: res.status, body };
}

console.log('\n=== the gate is closed without the passphrase ===');
{
  const r = await get('/api/state');
  ok(r.status === 401, 'no code -> 401 (got ' + r.status + ')');
  ok(r.body && r.body.needCode === true, 'response sets needCode, so the page can show the prompt');

  const wrong = await get('/api/state', { 'x-join-code': 'not-the-code' });
  ok(wrong.status === 401, 'wrong code -> 401');

  const wrongQ = await get('/api/state?code=nope');
  ok(wrongQ.status === 401, 'wrong code in the query string -> 401');
}

console.log('\n=== the gate opens with it ===');
{
  const hdr = await get('/api/state', { 'x-join-code': CODE });
  ok(hdr.status === 200, 'correct code via header -> 200');
  ok(hdr.body && Array.isArray(hdr.body.pool), 'and returns real state');

  const qry = await get('/api/state?code=' + encodeURIComponent(CODE));
  ok(qry.status === 200, 'correct code via ?code= -> 200 (the websocket path)');
}

console.log('\n=== the gate also covers writes ===');
{
  const res = await fetch(BASE + '/api/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device': 'probe' },
    body: JSON.stringify({ name: 'ABC', device: 'probe' }),
  });
  ok(res.status === 401, 'claim without the code -> 401 (got ' + res.status + ')');
}

console.log('\n=== websocket ===');
{
  const openWith = url => new Promise(resolve => {
    let ws;
    const t = setTimeout(() => { try { ws.close(); } catch {} resolve('timeout'); }, 6000);
    try { ws = new WebSocket(url); } catch { clearTimeout(t); return resolve('throw'); }
    ws.onopen  = () => { clearTimeout(t); try { ws.close(); } catch {} resolve('open'); };
    ws.onerror = () => { clearTimeout(t); resolve('refused'); };
  });
  const wsBase = BASE.replace('http', 'ws') + '/api/ws';
  ok(await openWith(wsBase + '?code=' + encodeURIComponent(CODE)) === 'open',
     'websocket connects with ?code=');
  ok(await openWith(wsBase) === 'refused',
     'websocket is refused without it');
}

console.log(fails === 0 ? '\nJOIN CODE TESTS PASSED' : '\n' + fails + ' FAILURES');
process.exit(fails ? 1 : 0);
