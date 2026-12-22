// Seat alerts for the FCCU planner. The site proxies /api/* here (middleware.ts), so the app stays same-origin.
//
// No accounts: a device is a random id plus a secret the app keeps in localStorage. Push is optional; a device
// without it still sees its watches update in the app.

import { deptOf, getList, openSession } from './empower';
import { ANY, armedFor, FRESH, MIN, type TermCounts } from './logic';
import { run, sendBatch, vapid, type Env, type PushBatch } from './poll';
import { send } from './webpush';

const WATCHES_MAX = 15;
const WATCH_DAYS = 45;
const SIGNUPS_PER_DAY = 1000; // per address: a campus network shares one, so this only stops scripts
const DEVICES_MAX = 20_000;
const SEEN_EVERY = 60 * MIN; // a device's last-seen time is written at most this often

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const fail = (status: number, error: string) => json({ error }, status);

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const randomId = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/* ---------- What can be watched: the planner's own published section lists ---------- */

type Index = { terms: string[]; sections: Record<string, Record<string, string[]>> };
let index: { at: number; data: Index } | null = null;

/** Terms from the site's sync.json and their sections from /sections/<term>.json, cached for 30 minutes. */
async function sectionsIndex(env: Env): Promise<Index> {
  if (index && Date.now() - index.at < 30 * MIN) return index.data;
  const sync = await (await fetch(`${env.SITE}/sync.json`, { cf: { cacheTtl: 300 } })).json<{ terms: string[] }>();
  const sections: Index['sections'] = {};
  for (const t of sync.terms) {
    const r = await fetch(`${env.SITE}/sections/${t}.json`, { cf: { cacheTtl: 300 } });
    if (r.ok) sections[t] = (await r.json<{ s: Record<string, string[]> }>()).s;
  }
  index = { at: Date.now(), data: { terms: Object.keys(sections), sections } };
  return index.data;
}

/* ---------- Devices ---------- */

interface Device { id: string; endpoint: string | null; push_dead: number | null; admin: number }

async function auth(req: Request, env: Env): Promise<Device | null> {
  const m = /^Bearer ([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) return null;
  const d = await env.DB.prepare('SELECT id, endpoint, push_dead, admin FROM devices WHERE id = ? AND secret = ?').bind(m[1], await sha256(m[2]!)).first<Device>();
  const now = Date.now();
  if (d) await env.DB.prepare('UPDATE devices SET seen = ? WHERE id = ? AND seen < ?').bind(now, d.id, now - SEEN_EVERY).run();
  return d;
}

interface SubBody { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
// The browsers' push services. Any other address is refused, so the Worker can't be pointed at someone else's site.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

/** A push subscription from the browser, or null. Only https endpoints at a known push service, with keys of the right shape. */
function parseSub(b: SubBody | null | undefined): { endpoint: string; p256dh: string; auth: string } | null {
  if (!b || typeof b.endpoint !== 'string' || typeof b.keys?.p256dh !== 'string' || typeof b.keys?.auth !== 'string') return null;
  if (!/^https:\/\/[^\s]{10,800}$/.test(b.endpoint) || !PUSH_HOSTS.test(new URL(b.endpoint).hostname)) return null;
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(b.keys.p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(b.keys.auth)) return null;
  return { endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth };
}

/**
 * The visitor's address. In production every request comes through the site's proxy (middleware.ts), which sends the
 * address Vercel saw; fetch() refuses requests without the proxy's key, so this header can't be made up. Locally there
 * is no proxy and no key.
 */
const clientIp = (req: Request, env: Env) => (env.PROXY_KEY ? req.headers.get('x-client-ip') : req.headers.get('cf-connecting-ip')) || 'unknown';

/** Whether the request came through the site's proxy. Always true when no key is set (local development). */
function fromProxy(req: Request, env: Env): boolean {
  if (!env.PROXY_KEY) return true;
  const a = new TextEncoder().encode(req.headers.get('x-proxy-key') ?? '');
  const b = new TextEncoder().encode(env.PROXY_KEY);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}

async function createDevice(req: Request, env: Env) {
  const body = await req.json<{ sub?: SubBody }>().catch(() => null);
  const sub = body?.sub ? parseSub(body.sub) : null;
  if (body?.sub && !sub) return fail(400, 'That push subscription looks wrong');
  const now = Date.now();
  const id = randomId(16);
  const secret = randomId(32);
  const day = new Date(now).toISOString().slice(0, 10);
  // Salted with a secret, so the stored hash can't be turned back into an address by trying them all.
  const who = await sha256(`${clientIp(req, env)}|${day}|${env.VAPID_JWK}`);
  const [count, mine] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM devices'),
    env.DB.prepare('SELECT n FROM signups WHERE who = ? AND day = ?').bind(who, day),
  ]);
  if (((count!.results[0] as { n: number }).n) >= DEVICES_MAX) return fail(503, 'Seat alerts are full. Try again in a few days.');
  if (((mine!.results[0] as { n: number } | undefined)?.n ?? 0) >= SIGNUPS_PER_DAY) return fail(429, 'Too many new devices from this network today. Try tomorrow.');
  await env.DB.batch([
    // The same browser subscribing again (cleared storage, new install) is a new device: its old row gives up the
    // address and keeps its watches. Knowing an address is not enough to take over the watches behind it.
    env.DB.prepare('UPDATE devices SET endpoint = NULL, p256dh = NULL, auth = NULL WHERE endpoint = ?').bind(sub?.endpoint ?? null),
    env.DB.prepare('INSERT INTO devices (id, secret, endpoint, p256dh, auth, created, seen) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, await sha256(secret), sub?.endpoint ?? null, sub?.p256dh ?? null, sub?.auth ?? null, now, now),
    env.DB.prepare('INSERT INTO signups (who, day, n) VALUES (?, ?, 1) ON CONFLICT (who, day) DO UPDATE SET n = n + 1').bind(who, day),
  ]);
  return json({ id, secret }, 201);
}

async function setPush(req: Request, env: Env, d: Device) {
  const body = await req.json<{ sub?: SubBody | null }>().catch(() => null);
  if (body?.sub === null) {
    await env.DB.prepare('UPDATE devices SET endpoint = NULL, p256dh = NULL, auth = NULL, push_dead = NULL WHERE id = ?').bind(d.id).run();
    return json({ push: 'off' });
  }
  const sub = parseSub(body?.sub);
  if (!sub) return fail(400, 'That push subscription looks wrong');
  // Another device row holding this endpoint is this same browser from before: it gives the address up.
  await env.DB.batch([
    env.DB.prepare('UPDATE devices SET endpoint = NULL, p256dh = NULL, auth = NULL WHERE endpoint = ? AND id != ?').bind(sub.endpoint, d.id),
    env.DB.prepare('UPDATE devices SET endpoint = ?, p256dh = ?, auth = ?, push_dead = NULL WHERE id = ?').bind(sub.endpoint, sub.p256dh, sub.auth, d.id),
  ]);
  return json({ push: 'on' });
}

async function testPush(env: Env, d: Device) {
  if (!d.endpoint || d.push_dead) return fail(409, 'Notifications are off on this device');
  const key = `test:${d.id}`;
  const last = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(key).first<{ v: string }>();
  if (last && Date.now() - Number(last.v) < 30_000) return fail(429, 'Wait a few seconds before another test');
  await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(key, String(Date.now())).run();
  const sub = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM devices WHERE id = ?').bind(d.id).first<{ endpoint: string; p256dh: string; auth: string }>();
  const status = await send(vapid(env), sub!, { title: 'Test alert', body: '', url: '/#/seats', tag: 'test' }, { ttl: 300, urgency: 'high', topic: 'test' }).catch(() => 0);
  if (status === 404 || status === 410) {
    await env.DB.prepare('UPDATE devices SET push_dead = ? WHERE id = ?').bind(Date.now(), d.id).run();
    return fail(410, 'Notifications stopped on this device');
  }
  return status >= 200 && status < 300 ? json({ sent: true }) : fail(502, `The push service answered ${status || 'nothing'}`);
}

/**
 * A real alert through the whole path: marks this device's newest watch, so its department's next check reads it and
 * queues a push through the outbox like a real alert. Only this device's watch changes.
 */
async function liveTest(env: Env, d: Device) {
  if (!d.endpoint || d.push_dead) return fail(409, 'Turn on notifications first');
  const now = Date.now();
  const key = `livetest:${d.id}`;
  const last = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(key).first<{ v: string }>();
  if (last && now - Number(last.v) < 5 * MIN) return fail(429, 'One test every 5 minutes');
  const w = await env.DB.prepare('SELECT term, course, sec FROM watches WHERE device = ? AND expires > ? ORDER BY created DESC LIMIT 1')
    .bind(d.id, now).first<{ term: string; course: string; sec: string }>();
  if (!w) return fail(409, 'Watch a section first');
  await env.DB.batch([
    env.DB.prepare('UPDATE watches SET test = 1 WHERE device = ? AND term = ? AND course = ? AND sec = ?').bind(d.id, w.term, w.course, w.sec),
    env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(key, String(now)),
  ]);
  const open = w;
  return json({ course: open.course, sec: open.sec });
}

/* ---------- Watches ---------- */

const pushState = (d: Device) => (!d.endpoint ? 'none' : d.push_dead ? 'dead' : 'on');

async function listWatches(env: Env, d: Device) {
  const now = Date.now();
  const [rows, st, live] = await env.DB.batch([
    env.DB.prepare('SELECT term, course, sec, dept, armed, last_alert, created, expires FROM watches WHERE device = ? AND expires > ? ORDER BY created').bind(d.id, now),
    env.DB.prepare("SELECT v FROM kv WHERE k = 'poller'"),
    env.DB.prepare("SELECT k, v FROM kv WHERE k IN (SELECT DISTINCT 'live:' || term FROM watches WHERE device = ?)").bind(d.id),
  ]);
  const counts = Object.fromEntries((live!.results as { k: string; v: string }[]).map((r) => [r.k.slice(5), JSON.parse(r.v) as TermCounts]));
  const watches = (rows!.results as { term: string; course: string; sec: string; dept: string }[]).map(({ dept, ...w }) => {
    const dc = counts[w.term]?.[dept];
    const c = dc?.s[`${w.course}|${w.sec}`];
    return { ...w, avail: c?.[0] ?? null, cap: c?.[1] ?? null, seen: c ? dc!.at : null, changed: c?.[2] ?? null };
  });
  const p = st!.results[0] ? JSON.parse((st!.results[0] as { v: string }).v) as { until: number; blocked: boolean; lastOk: number } : null;
  const poller = !p ? 'starting' : p.blocked ? 'blocked' : now < p.until ? 'backoff' : 'ok';
  return json({ push: pushState(d), poller, lastOk: p?.lastOk ?? null, now, watches });
}

const termCounts = async (env: Env, term: string) => {
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(`live:${term}`).first<{ v: string }>();
  return r ? JSON.parse(r.v) as TermCounts : {};
};

async function addWatch(req: Request, env: Env, d: Device) {
  const b = await req.json<{ term?: unknown; course?: unknown; sec?: unknown; avail?: unknown }>().catch(() => null);
  if (typeof b?.term !== 'string' || typeof b.course !== 'string' || typeof b.sec !== 'string') return fail(400, 'Send term, course and sec');
  const idx = await sectionsIndex(env);
  if (!idx.terms.includes(b.term)) return fail(400, `${b.term} isn't open for alerts`);
  const any = b.sec === ANY; // the whole course: alert on a new section
  if (any ? !idx.sections[b.term]?.[b.course] : !idx.sections[b.term]?.[b.course]?.includes(b.sec)) return fail(400, `${b.course}${any ? '' : ` ${b.sec}`} isn't in the ${b.term} list`);
  const now = Date.now();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM watches WHERE device = ? AND expires > ?').bind(d.id, now).first<{ n: number }>();
  if (count!.n >= WATCHES_MAX) return fail(409, `You can watch up to ${WATCHES_MAX} at once`);
  // Armed if the section is full: by the poller's count when it's fresh, else by what the app showed.
  const dc = (await termCounts(env, b.term))[deptOf(b.course)];
  const c = dc && now - dc.at < FRESH ? dc.s[`${b.course}|${b.sec}`] : undefined;
  const avail = c ? c[0] : Number.isInteger(b.avail) ? (b.avail as number) : null;
  if (!any && c && c[0] > 0) return fail(409, `${b.course} ${b.sec} has ${c[0]} open. Register on Empower.`);
  await env.DB.prepare(`INSERT INTO watches (device, term, course, sec, dept, armed, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (device, term, course, sec) DO UPDATE SET expires = excluded.expires`)
    .bind(d.id, b.term, b.course, b.sec, deptOf(b.course), any || armedFor(avail) ? 1 : 0, now, now + WATCH_DAYS * 24 * 60 * MIN).run();
  return listWatches(env, d);
}

async function removeWatch(req: Request, env: Env, d: Device) {
  const b = await req.json<{ term?: unknown; course?: unknown; sec?: unknown }>().catch(() => null);
  if (typeof b?.term !== 'string' || typeof b.course !== 'string' || typeof b.sec !== 'string') return fail(400, 'Send term, course and sec');
  await env.DB.prepare('DELETE FROM watches WHERE device = ? AND term = ? AND course = ? AND sec = ?').bind(d.id, b.term, b.course, b.sec).run();
  return listWatches(env, d);
}

// The last answer per term, kept for 20 seconds in this isolate, so a busy minute reads the database once.
const seatsCache = new Map<string, { at: number; body: unknown }>();

/** Fresh counts for every section the poller has checked lately, for the planner to show instead of hourly ones. */
async function liveSeats(env: Env, term: string | null) {
  if (!term || !/^\d{4}[A-Z]{2}$/.test(term)) return fail(400, 'Which term?');
  const hit = seatsCache.get(term);
  const headers = { 'Cache-Control': 'public, max-age=20, s-maxage=30' };
  if (hit && Date.now() - hit.at < 20_000) return json(hit.body, 200, headers);
  const since = Date.now() - FRESH;
  const out: [string, string, number, number, number][] = [];
  for (const d of Object.values(await termCounts(env, term))) {
    if (d.at <= since) continue;
    for (const [key, [avail, cap]] of Object.entries(d.s)) {
      const [course, sec] = key.split('|') as [string, string];
      out.push([course, sec, avail, cap, d.at]);
    }
  }
  const body = { term, seats: out };
  if (seatsCache.size > 8) seatsCache.clear();
  seatsCache.set(term, { at: Date.now(), body });
  return json(body, 200, headers);
}

/** Admin only: one whole-term GetList, to see in the logs whether it fits the CPU limit. */
async function probeTerm(d: Device, term: string | null) {
  if (!d.admin) return fail(403, 'Admins only');
  if (!term || !/^\d{4}[A-Z]{2}$/.test(term)) return fail(400, 'Which term?');
  const t = Date.now();
  const got = await getList(await openSession(), term, '', 60_000);
  return json({ term, sections: got.seats.length, ms: got.ms, wallMs: Date.now() - t });
}

/* ---------- Feedback: a message from the site, posted to a Discord channel ---------- */

const FEEDBACK_PER_HOUR = 5; // per address
const FEEDBACK_PER_DAY = 300; // everyone together, so a flood can't bury the channel or the free quota

async function feedback(req: Request, env: Env) {
  if (!env.DISCORD_WEBHOOK) return fail(503, 'Feedback is off right now');
  if (Number(req.headers.get('content-length') ?? 0) > 8_000) return fail(413, 'That message is too long');
  const b = await req.json<{ message?: unknown; contact?: unknown; page?: unknown }>().catch(() => null);
  const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[ --]/g, '').trim().slice(0, max) : '');
  const message = clean(b?.message, 1500);
  const contact = clean(b?.contact, 100);
  const page = clean(b?.page, 40);
  if (message.length < 3) return fail(400, 'Write a little more');

  const now = Date.now();
  const hour = Math.floor(now / (60 * MIN));
  const who = `fb:${hour}:${(await sha256(`${clientIp(req, env)}|${hour}|${env.VAPID_JWK}`)).slice(0, 24)}`;
  const day = `fbday:${new Date(now).toISOString().slice(0, 10)}`;
  const [mine, all] = await env.DB.batch([
    env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(who),
    env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(day),
  ]);
  const n = (r: D1Result | undefined) => Number((r?.results[0] as { v: string } | undefined)?.v ?? 0);
  if (n(mine) >= FEEDBACK_PER_HOUR) return fail(429, 'Thanks! That’s plenty for now. Try again in an hour.');
  if (n(all) >= FEEDBACK_PER_DAY) return fail(429, 'Too much feedback today. Try again tomorrow.');
  const bump = (k: string) => env.DB.prepare("INSERT INTO kv (k, v) VALUES (?, '1') ON CONFLICT (k) DO UPDATE SET v = CAST(v AS INTEGER) + 1").bind(k);
  await env.DB.batch([bump(who), bump(day), env.DB.prepare("DELETE FROM kv WHERE k LIKE 'fbday:%' AND k < ?").bind(`fbday:${new Date(now - 3 * 24 * 60 * MIN).toISOString().slice(0, 10)}`)]);

  // Mentions are switched off, so a message can't ping @everyone or anyone else. No address or device is sent.
  const fields = [contact && { name: 'Contact', value: contact, inline: true }, page && { name: 'Page', value: page, inline: true }].filter(Boolean);
  const res = await fetch(env.DISCORD_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'FCCU Audit feedback', allowed_mentions: { parse: [] }, embeds: [{ description: message, color: 0xff8484, fields, timestamp: new Date(now).toISOString() }] }),
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
  }).catch(() => null);
  await res?.body?.cancel();
  return res?.ok ? json({ sent: true }) : fail(502, 'Couldn’t send it. Try again in a minute.');
}

/* ---------- Router ---------- */

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const route = `${req.method} ${url.pathname.replace(/\/+$/, '')}`;
    if (!fromProxy(req, env)) return fail(403, 'Use csaudit.vercel.app');
    try {
      if (route === 'GET /api/config') return json({ vapid: env.VAPID_PUBLIC }, 200, { 'Cache-Control': 'public, max-age=3600' });
      if (route === 'GET /api/seats') return await liveSeats(env, url.searchParams.get('term'));
      if (route === 'POST /api/devices') return await createDevice(req, env);
      if (route === 'POST /api/feedback') return await feedback(req, env);
      const d = await auth(req, env);
      if (!d) return fail(401, 'Unknown device');
      switch (route) {
        case 'GET /api/watches': return await listWatches(env, d);
        case 'POST /api/watches': return await addWatch(req, env, d);
        case 'DELETE /api/watches': return await removeWatch(req, env, d);
        case 'PUT /api/devices/me/push': return await setPush(req, env, d);
        case 'POST /api/devices/me/test': return await testPush(env, d);
        case 'POST /api/devices/me/livetest': return await liveTest(env, d);
        case 'POST /api/admin/probe': return await probeTerm(d, url.searchParams.get('term'));
        case 'DELETE /api/devices/me':
          await env.DB.batch([env.DB.prepare('DELETE FROM watches WHERE device = ?').bind(d.id), env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(d.id)]);
          return json({ deleted: true });
      }
      return fail(404, 'No such endpoint');
    } catch (e) {
      console.error(route, e);
      return fail(500, 'Something went wrong');
    }
  },

  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(run(env).then((r) => console.log(JSON.stringify(r)), (e) => console.error('run failed', e)));
  },

  // One message per run (wrangler.jsonc): 25 pushes, inside the free plan's per-run limits.
  async queue(batch: MessageBatch<PushBatch>, env: Env) {
    for (const m of batch.messages) {
      const n = await sendBatch(env, m.body).catch((e) => { console.error('batch failed', e); return 0; });
      console.log(JSON.stringify({ batch: m.body.ids.length, sent: n }));
      m.ack(); // never redelivered: anything unsent is still in the outbox and the cron sends it
    }
  },
} satisfies ExportedHandler<Env, PushBatch>;
