/**
 * Castlefall — single-game server.
 *
 * One Durable Object instance ("the-game") holds the whole game. The deal
 * happens here, on the server, which is the entire reason this exists: a
 * browser cannot keep a secret, so if a player's device dealt the words it
 * would also know everyone else's. Hands never leave this file except to the
 * one device that has claimed that player's name.
 */

import { WORDBANK } from './wordbank.js';

export const MODES = {
  simple: { perPlayer: 1, floor: 2 },
  medium: { perPlayer: 2, floor: 4 },
  hard:   { perPlayer: 3, floor: 4 },
};

/** Words that must be drawn from the public pool for a mode + headcount. */
export function wordsNeeded(mode, playerCount) {
  if (mode === 'simple') return 2;                // 2 team words
  if (mode === 'medium') return playerCount + 2;  // 2 team + 1 private each
  return playerCount + 3;                         // + 1 universal
}
export function minWords(mode, playerCount) {
  return Math.max(MODES[mode].floor, wordsNeeded(mode, playerCount));
}

/** Uniform random integer in [0, n), rejection-sampled so it is unbiased. */
function rnd(n) {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % n;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function parseRoster(input) {
  const tokens = String(input || '').split(/[\s,;]+/).map(t => t.trim().toUpperCase()).filter(Boolean);
  const bad = [], names = [], seen = new Set(), dupes = new Set();
  for (const t of tokens) {
    if (!/^[A-Z0-9]{1,6}$/.test(t)) { bad.push(t); continue; }
    if (seen.has(t)) dupes.add(t); else { seen.add(t); names.push(t); }
  }
  return { names, bad, dupes: [...dupes] };
}

function blank() {
  return {
    round: 0, mode: 'simple', wordsPerRound: 10,
    roster: [], pool: [],
    teams: [[], []], teamWords: ['', ''], universalWord: null,
    assign: {}, privateWords: {}, hands: {},
    claims: {},          // name -> device id (secret-ish; server-side only)
    revealed: false,
    wordbankSize: WORDBANK.length,
  };
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export class Game {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async load() {
    // May be re-read after hibernation; `this.g` is only a cache.
    if (!this.g) this.g = (await this.ctx.storage.get('g')) || blank();
    return this.g;
  }
  async persist() {
    await this.ctx.storage.put('g', this.g);
  }

  broadcast() {
    const msg = JSON.stringify({ type: 'update', round: this.g.round });
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(msg); } catch { /* client vanished */ }
    }
  }

  isHost(req) {
    const want = this.env.HOST_KEY;
    if (!want) return 'unset';
    return req.headers.get('x-host-key') === want;
  }

  /** Everything safe to hand to any device. Never includes hands. */
  publicState(g) {
    const out = {
      round: g.round,
      mode: g.mode,
      perPlayer: MODES[g.mode].perPlayer,
      wordsPerRound: g.wordsPerRound,
      roster: g.roster,
      pool: g.pool,
      claimed: Object.keys(g.claims),
      revealed: g.revealed,
      wordbankSize: g.wordbankSize ?? WORDBANK.length,
      hostConfigured: Boolean(this.env.HOST_KEY),
    };
    if (g.revealed && g.round > 0) {
      out.reveal = {
        teams: g.teams,
        teamWords: g.teamWords,
        universalWord: g.universalWord,
        privateWords: g.privateWords,
        decoys: g.pool.filter(w => {
          const used = new Set([...g.teamWords, g.universalWord, ...Object.values(g.privateWords)].filter(Boolean));
          return !used.has(w);
        }),
      };
    }
    return out;
  }

  deal(g) {
    const players = g.roster;
    const shuffled = shuffle(players);
    const half = Math.ceil(shuffled.length / 2);
    g.teams = [shuffled.slice(0, half), shuffled.slice(half)];
    g.assign = {};
    g.teams.forEach((team, i) => team.forEach(n => { g.assign[n] = i; }));

    const picked = shuffle(WORDBANK).slice(0, g.wordsPerRound);
    g.pool = picked.slice().sort();

    const bag = shuffle(picked);
    let i = 0;
    g.teamWords = [bag[i++], bag[i++]];
    g.universalWord = g.mode === 'hard' ? bag[i++] : null;
    g.privateWords = {};
    if (MODES[g.mode].perPlayer > 1) for (const n of players) g.privateWords[n] = bag[i++];

    g.hands = {};
    for (const n of players) {
      const hand = [g.teamWords[g.assign[n]]];
      if (g.privateWords[n]) hand.push(g.privateWords[n]);
      if (g.universalWord) hand.push(g.universalWord);
      g.hands[n] = shuffle(hand);
    }

    g.revealed = false;
    g.round += 1;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api/, '');
    const g = await this.load();

    // ---- websocket: push "something changed", clients re-fetch ----
    if (path === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return json({ error: 'expected websocket' }, 426);
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);   // hibernatable: no duration billing while idle
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (path === '/state' && req.method === 'GET') {
      return json(this.publicState(g));
    }

    // ---- claim a name: first device to take it wins, idempotent per device ----
    if (path === '/claim' && req.method === 'POST') {
      const { name, device } = await req.json().catch(() => ({}));
      const who = String(name || '').toUpperCase();
      if (!device) return json({ error: 'missing device id' }, 400);
      if (!g.roster.includes(who)) return json({ error: 'That name is not in the roster.' }, 400);

      const held = g.claims[who];
      if (held && held !== device) return json({ error: `${who} is already taken on another device.` }, 409);

      if (!held) { g.claims[who] = device; await this.persist(); this.broadcast(); }
      return json({ ok: true, name: who, words: g.hands[who] || [] });
    }

    // ---- your own hand, and only yours ----
    if (path === '/hand' && req.method === 'GET') {
      const who = String(url.searchParams.get('name') || '').toUpperCase();
      const device = req.headers.get('x-device') || '';
      if (g.claims[who] !== device || !device) return json({ error: 'not your name' }, 403);
      return json({ name: who, words: g.hands[who] || [], round: g.round });
    }

    // ---- give a name back ----
    if (path === '/release' && req.method === 'POST') {
      const { name, device } = await req.json().catch(() => ({}));
      const who = String(name || '').toUpperCase();
      const host = this.isHost(req) === true;
      if (!host && (!device || g.claims[who] !== device)) return json({ error: 'not your name' }, 403);
      delete g.claims[who];
      await this.persist();
      this.broadcast();
      return json({ ok: true });
    }

    // ================= host-only beyond this point =================
    const host = this.isHost(req);
    if (host === 'unset') {
      return json({ error: 'HOST_KEY is not set on the server. Run: npx wrangler secret put HOST_KEY' }, 503);
    }
    if (host !== true) return json({ error: 'host key required' }, 403);

    if (path === '/newgame' && req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const mode = MODES[body.mode] ? body.mode : g.mode;
      const { names, bad, dupes } = parseRoster(
        Array.isArray(body.roster) ? body.roster.join(' ') : (body.roster ?? g.roster.join(' '))
      );
      if (bad.length) return json({ error: 'Not valid initials: ' + bad.join(', ') }, 400);
      if (dupes.length) return json({ error: 'Duplicate initials: ' + dupes.join(', ') }, 400);
      if (names.length < 2) return json({ error: 'Need at least 2 players.' }, 400);

      const wpr = Number.isFinite(body.wordsPerRound) ? Math.floor(body.wordsPerRound) : g.wordsPerRound;
      const need = minWords(mode, names.length);
      if (wpr < need) {
        return json({ error: `${mode} mode with ${names.length} players needs at least ${need} public words.` }, 400);
      }
      if (wpr > WORDBANK.length) {
        return json({ error: `Wordbank only has ${WORDBANK.length} words.` }, 400);
      }

      g.mode = mode;
      g.roster = names;
      g.wordsPerRound = wpr;
      // Claims survive a new deal, so phones keep their player without re-picking.
      for (const n of Object.keys(g.claims)) if (!names.includes(n)) delete g.claims[n];

      this.deal(g);
      await this.persist();
      this.broadcast();
      return json(this.publicState(g));
    }

    if (path === '/reveal' && req.method === 'POST') {
      if (g.round === 0) return json({ error: 'no game yet' }, 400);
      g.revealed = true;
      await this.persist();
      this.broadcast();
      return json(this.publicState(g));
    }

    if (path === '/resetclaims' && req.method === 'POST') {
      g.claims = {};
      await this.persist();
      this.broadcast();
      return json(this.publicState(g));
    }

    return json({ error: 'not found' }, 404);
  }

  // Hibernation handlers — required when using acceptWebSocket().
  async webSocketMessage(ws) { try { ws.send('{"type":"pong"}'); } catch {} }
  async webSocketClose(ws) { try { ws.close(); } catch {} }
  async webSocketError() {}
}

/**
 * CORS. Only needed when the page is hosted somewhere other than this Worker
 * (e.g. GitHub Pages). Returns null to mean "this origin is not allowed".
 */
function corsHeaders(req, env) {
  const origin = req.headers.get('origin');
  if (!origin) return {};                       // curl, or a same-origin GET
  // Browsers attach Origin to same-origin POSTs too, so compare against our
  // own origin first: the page this Worker serves must never be shut out by
  // an ALLOWED_ORIGIN that names some other host.
  if (origin === new URL(req.url).origin) return {};
  const allowed = (env.ALLOWED_ORIGIN || '').trim();
  if (allowed && allowed !== '*' && origin !== allowed) return null;
  return {
    'access-control-allow-origin': allowed && allowed !== '*' ? allowed : origin,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type,x-device,x-host-key,x-join-code',
    'access-control-max-age': '86400',
    'vary': 'Origin',
  };
}

function withCors(res, cors) {
  if (!cors || Object.keys(cors).length === 0) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(req) : new Response('not found', { status: 404 });
    }

    const cors = corsHeaders(req, env);
    if (cors === null) return new Response('origin not allowed', { status: 403 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    // Optional shared passphrase so a stray visitor cannot wander into the game.
    if (env.JOIN_CODE) {
      const given = req.headers.get('x-join-code') || url.searchParams.get('code');
      if (given !== env.JOIN_CODE) {
        return withCors(json({ error: 'join code required', needCode: true }, 401), cors);
      }
    }

    const id = env.GAME.idFromName('the-game');   // exactly one game, always
    const res = await env.GAME.get(id).fetch(req);
    if (res.status === 101) return res;           // websocket upgrade: pass through untouched
    return withCors(res, cors);
  },
};
