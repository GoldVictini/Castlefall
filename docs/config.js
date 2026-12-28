// Where the API lives.
//
// LEAVE BLANK when the Cloudflare Worker serves this page: it then talks to
// itself on the same origin and no CORS is involved.
//
// SET IT when the page is served by GitHub Pages, because Pages is static and
// has no /api of its own. Use your Worker URL, with no trailing slash:
//
//   window.CASTLEFALL_API = "https://castlefall.your-subdomain.workers.dev";
//
// Then set ALLOWED_ORIGIN in web/wrangler.jsonc to https://<user>.github.io
// and redeploy the Worker, or the browser will block the cross-origin calls.
window.CASTLEFALL_API = "https://castlefall.goldvictini.workers.dev";
