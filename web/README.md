# Castlefall — multi-device version

One game at a time. Everyone opens the same URL on their own phone, taps their
initials, and sees the public word pool plus their own private words. The host
deals from the same page.

## Why there is a server at all

A browser cannot keep a secret — anything the page downloads, the person
holding the phone can read in devtools. So the deal happens inside the
Durable Object in `src/index.js`, and a device can only ever fetch the hand for
a name it has claimed. The `/api/state` endpoint that every device polls
contains the pool and the roster, and deliberately contains no hands, no team
words and no private words until the host presses Reveal.

## Layout

```
web/
  wrangler.jsonc     config: one Durable Object, static assets from public/
  src/index.js       the Worker + the Game durable object (all game logic)
  src/wordbank.js    generated from ../wordbank1.txt — do not edit by hand
  public/index.html  the page every player loads
  test/              deal invariants + end-to-end API tests
```

The page and the API are served from the same Worker, so there is one URL and
no CORS to configure.

## Run it locally

```sh
cd web
npm install
cp .dev.vars.example .dev.vars     # sets HOST_KEY=local-host-key
npm run dev                        # http://localhost:8788
```

Open `http://localhost:8788/#host=local-host-key` to be the host, and
`http://localhost:8788/` in another window or on your phone to be a player.

Tests:

```sh
npm test                           # pure logic, no server needed
node test/api.test.mjs             # end-to-end, needs `npm run dev` running
```

## Deploy

You need a free Cloudflare account. No credit card: the Workers Free plan
covers 100,000 requests a day, and Durable Objects run on it with the SQLite
backend.

```sh
npx wrangler login                 # opens a browser, one time
npx wrangler deploy                # prints https://castlefall.<you>.workers.dev
npx wrangler secret put HOST_KEY   # paste a long random string
```

Generate a host key with `openssl rand -hex 16`.

**Host controls do nothing until `HOST_KEY` is set** — the server refuses them
with a 503 rather than defaulting to "anyone can deal".

Optional passphrase so a stray visitor cannot wander in:

```sh
npx wrangler secret put JOIN_CODE
```

With it set, every device is asked for the passphrase once.

## Running a game

1. Host opens `https://castlefall.<you>.workers.dev/#host=YOUR_KEY` once. The
   key is saved in that browser and stripped from the URL; afterwards the plain
   URL is enough.
2. Host types the roster, picks a mode, presses **New game**.
3. Everyone else opens the plain URL and taps their initials. First device to
   take a name owns it.
4. **New game** re-deals. Name claims persist, so nobody re-picks — every phone
   just flips to its new words.
5. **Reveal teams** shows both rosters, both team words, the universal word and
   every private word to everyone.

**Reset name claims** frees every name, for when someone grabs the wrong one or
a new person joins.

## Changing the wordbank

Edit `../wordbank1.txt`, then:

```sh
npm run wordbank && npx wrangler deploy
```

The wordbank lives on the server, so the page never ships it.

## Modes

| Mode | Words per player | Minimum public words |
|---|---|---|
| Simple | 1 — team word | 2 |
| Medium | 2 — team + private | players + 2 |
| Hard | 3 — team + private + universal | players + 3 |

Words are shown unlabelled and in random order, so you do not know which of
yours is the team word. The server enforces the minimums.

## Hosting the page on GitHub Pages

Optional — the Worker already serves the page, and that needs no CORS. Use
Pages if you prefer the `<user>.github.io/Castlefall` URL.

**Pages cannot replace the Worker.** Pages is static: it cannot deal, cannot
hold the game state, and cannot keep hands secret. The Worker stays; Pages just
serves the HTML.

1. Deploy the Worker first and note its URL.
2. Repo → Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Repo → Settings → Secrets and variables → Actions → **Variables** tab → new
   repository variable `WORKER_URL`, e.g.
   `https://castlefall.your-subdomain.workers.dev`.
4. Set `ALLOWED_ORIGIN` in `wrangler.jsonc` to your Pages origin
   (`https://<user>.github.io`), then `npx wrangler deploy` again.
5. Push to `main`. The Pages workflow publishes `public/`, writing `config.js`
   from `WORKER_URL`.

`ALLOWED_ORIGIN` restricts which site may call the API from a browser, over
both fetch and the websocket. Leave it empty to allow any origin.

[GitHub Pages on a free account requires a public
repo](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages),
and the published site is public either way, so keep `JOIN_CODE` in mind.

## Pass-and-play

`../index.html` is the original single-device version. It needs no server and
no network — useful when the wifi is bad.
