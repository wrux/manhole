#!/usr/bin/env node
/**
 * Local development entry point (`npm run dev`).
 *
 * Serves the site at http://manhole.localhost on port 80 through Caddy, then
 * runs `astro dev` on port 4321 behind it.
 *
 * - No Caddy running: starts one from ./Caddyfile.
 * - A Caddy already running (another project holding port 80): adds this
 *   site's route to it through the admin API instead of replacing its config,
 *   and re-adds it every few seconds if that project reloads its own config.
 *   The route is removed again when the dev server stops; a Caddy this
 *   script started keeps running (stop it with `caddy stop`).
 */
import { execFileSync, spawn } from 'node:child_process';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const ROUTE_ID = 'manhole-dev';
const SITE_URL = 'http://manhole.localhost';
const caddyfile = fileURLToPath(new URL('../Caddyfile', import.meta.url));

/**
 * Calls Caddy's admin API. Uses node:http rather than fetch: fetch adds
 * `Sec-Fetch-Mode: cors`, which Caddy's admin origin check rejects.
 */
function admin(method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        host: 'localhost',
        port: 2019,
        method,
        path,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

const caddyIsRunning = () => admin('GET', '/config/').then(({ status }) => status === 200, () => false);

const portIsFree = (port) =>
  new Promise((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)))
      .listen(port);
  });

/** The route for manhole.localhost, from Caddy's own reading of ./Caddyfile. */
function manholeRoute() {
  const config = JSON.parse(execFileSync('caddy', ['adapt', '--config', caddyfile], { encoding: 'utf8' }));
  const [server] = Object.values(config.apps.http.servers);
  return { '@id': ROUTE_ID, ...server.routes[0] };
}

/** Adds the route to the running Caddy's port 80 server, unless it is already there. */
async function ensureRoute(route) {
  if ((await admin('GET', `/id/${ROUTE_ID}`)).status === 200) return false;

  const { text } = await admin('GET', '/config/apps/http/servers');
  const servers = JSON.parse(text || 'null') ?? {};
  const name = Object.entries(servers).find(([, s]) => s.listen?.some((l) => /:80$/.test(l)))?.[0];

  const res = name
    ? // Put it first, so a catch-all route on that server cannot swallow it.
      await admin('PUT', `/config/apps/http/servers/${name}/routes/0`, route)
    : await admin('PUT', '/config/apps/http/servers/manhole', { listen: [':80'], routes: [route] });
  if (res.status !== 200) throw new Error(`Could not add ${SITE_URL} to Caddy: ${res.status} ${res.text}`);
  return true;
}

const route = manholeRoute();
const sharedCaddy = await caddyIsRunning();

if (!sharedCaddy) {
  if (!(await portIsFree(80))) {
    console.error(`Port 80 is in use by something other than a Caddy with its admin API on :2019; not starting Caddy.`);
    process.exit(1);
  }
  execFileSync('caddy', ['start', '--config', caddyfile], { stdio: 'inherit' });
  // Swap in the same route tagged with its @id, so the watchdog recognises it.
  await admin('POST', '/load', { apps: { http: { servers: { manhole: { listen: [':80'], routes: [route] } } } } });
}
await ensureRoute(route);

// Another project's `caddy reload` replaces the whole config; put the route back.
const watchdog = setInterval(() => {
  ensureRoute(route)
    .then((added) => added && console.log(`[caddy] Re-added ${SITE_URL} after a Caddy reload.`))
    .catch(() => {});
}, 5000);

console.log(`\n  Manhole Gallery → ${SITE_URL}\n`);

const astro = spawn('astro', ['dev', '--port', '4321'], { stdio: 'inherit' });

async function stop(code = 0) {
  clearInterval(watchdog);
  if (sharedCaddy) await admin('DELETE', `/id/${ROUTE_ID}`).catch(() => {});
  process.exit(code);
}

astro.on('exit', (code) => stop(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => astro.kill(signal));
