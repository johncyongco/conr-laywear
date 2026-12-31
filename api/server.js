// CONR notify list. Saves "tell me when it is ready" sign-ups to one file on the server.
const http = require('http'), fs = require('fs'), crypto = require('crypto');
const FILE = (process.env.DATA_DIR || '/data') + '/list.json', KEY = process.env.LIST_KEY || '';
if (KEY.length < 24) { console.error('LIST_KEY missing or too short'); process.exit(1); }
let list = [];
if (fs.existsSync(FILE)) list = JSON.parse(fs.readFileSync(FILE, 'utf8')); // a damaged file stops the server instead of being overwritten
const save = next => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(next), { mode: 0o600 }); fs.renameSync(FILE + '.tmp', FILE); list = next; };
const hash = s => crypto.createHash('sha256').update(s).digest();
const hits = new Map(); setInterval(() => hits.clear(), 3600e3).unref();
const over = (k, max) => { const n = (hits.get(k) || 0) + 1; hits.set(k, n); return n > max; };
// ---- Resend: every sign-up is copied into one Resend segment. The key is pasted by the owner on the private page and stays on this server.
const RF = (process.env.DATA_DIR || '/data') + '/resend.json', API = process.env.RESEND_API || 'https://api.resend.com', SEG = 'CONR: Laywear';
let rs = fs.existsSync(RF) ? JSON.parse(fs.readFileSync(RF, 'utf8')) : null, problem = '', busy = false;
const wait = ms => new Promise(f => setTimeout(f, ms));
const call = async (key, method, p, body) => {
  const x = await fetch(API + p, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'user-agent': 'conr-laywear/1.0' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  await wait(250); return { ok: x.ok, status: x.status, data: await x.json().catch(() => ({})) };
};
const connect = async key => {
  const all = await call(key, 'GET', '/segments');
  if (!all.ok) return [401, 403].includes(all.status) || all.status === 400 ? 'key' : 'down';
  let g = (all.data.data || []).find(x => x.name === SEG);
  if (!g) { const m = await call(key, 'POST', '/segments', { name: SEG }); if (!m.ok) return 'segment'; g = m.data; }
  rs = { key, segment: g.id }; fs.writeFileSync(RF + '.tmp', JSON.stringify(rs), { mode: 0o600 }); fs.renameSync(RF + '.tmp', RF); problem = '';
};
const left = () => list.filter(x => !x.sent);
const sync = async () => {
  if (busy || !rs) return; busy = true;
  try {
    for (let x; rs && (x = left()[0]);) {
      const { key, segment } = rs, e = x.email;
      let a = await call(key, 'POST', '/contacts', { email: e, segments: [{ id: segment }] });
      if (!a.ok && [400, 409, 422].includes(a.status)) a = await call(key, 'POST', `/contacts/${encodeURIComponent(e)}/segments/${segment}`); // already a contact
      if (!a.ok) { problem = 'Resend answered ' + a.status; break; }
      problem = ''; save(list.map(y => y.email === e ? { ...y, sent: true } : y));
    }
  } catch { problem = 'Resend could not be reached'; } finally { busy = false; }
};
setInterval(sync, 600e3).unref(); setTimeout(sync, 3000).unref();
const status = () => ({ ok: true, list, resend: { on: !!rs, left: left().length, problem } });
const EMAIL = /^[a-z0-9][a-z0-9._%+'-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
http.createServer((q, r) => {
  const send = (c, o) => { r.writeHead(c, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); r.end(JSON.stringify(o)); };
  const ip = String(q.headers['x-forwarded-for'] || q.socket.remoteAddress).split(',').pop().trim(), path = q.url.split('?')[0];
  let b = '', big = false;
  q.on('data', d => { if (b.length + d.length > 2000) big = true; else b += d; });
  q.on('error', () => {});
  q.on('end', async () => {
    try {
      if (big) return send(413, { ok: false });
      let j = {}; if (b) { try { j = JSON.parse(b) || {}; } catch { return send(400, { ok: false }); } }
      if (path === '/api/notify' && q.method === 'POST') {
        if (over('n' + ip, 30)) return send(429, { ok: false, why: 'slow' });
        if (j.website) return send(200, { ok: true }); // hidden box, only robots fill it
        const email = String(j.email || '').trim().toLowerCase(), item = String(j.item || 'All new pieces').replace(/[^\p{L}\p{N} .,:*'’&()/-]/gu, '').trim().slice(0, 120) || 'All new pieces';
        if (email.length > 254 || !EMAIL.test(email)) return send(400, { ok: false, why: 'email' });
        if (!list.some(x => x.email === email && x.item === item)) {
          if (list.length >= 50000) return send(503, { ok: false });
          save([...list, { email, item, at: new Date().toISOString() }]); sync();
        }
        return send(200, { ok: true });
      }
      if (path === '/api/list' || path === '/api/resend' || path === '/api/sample') {
        const ok = crypto.timingSafeEqual(hash(String(q.headers.authorization || '').replace(/^Bearer /, '')), hash(KEY));
        if (!ok) return send(over('a' + ip, 20) ? 429 : 401, { ok: false });
        if (path === '/api/resend' && q.method === 'POST') {
          const key = String(j.key || '').trim(); if (!/^re_[\w-]{10,200}$/.test(key)) return send(400, { ok: false, why: 'key' });
          const why = await connect(key).catch(() => 'down'); if (why) return send(400, { ok: false, why });
          sync(); return send(200, status());
        }
        if (path === '/api/sample' && q.method === 'POST') { // one sample to one address, wording fixed
          const to = String(j.to || '').trim().toLowerCase();
          if (!rs) return send(400, { ok: false, why: 'Connect Resend first.' });
          if (to.length > 254 || !EMAIL.test(to)) return send(400, { ok: false, why: 'Please check the email address.' });
          if (over('sample', 10)) return send(429, { ok: false, why: 'That is ten samples this hour. Please wait a little.' });
          const html = fs.readFileSync(__dirname + '/email.html', 'utf8').replaceAll('{{{RESEND_UNSUBSCRIBE_URL}}}', 'https://conr.brownbox.shop');
          const m = await call(rs.key, 'POST', '/emails', { from: 'CONR <hello@brownbox.shop>', to: [to], reply_to: to, subject: 'Sample: Hail, Full of Grace is ready', html, text: 'Peace be with you!\n\nYou asked us to tell you when this shirt was ready, and it is.\n\nhttps://conr.brownbox.shop/#seals\n\nThis is a sample.\nCONR: Christ Our New Reality' }).catch(() => null);
          if (!m) return send(502, { ok: false, why: 'Resend could not be reached.' });
          return m.ok ? send(200, { ok: true }) : send(502, { ok: false, why: 'Resend said: ' + String(m.data.message || m.status).slice(0, 200) });
        }
        if (path === '/api/resend' && q.method === 'DELETE') { rs = null; fs.rmSync(RF, { force: true }); problem = ''; return send(200, status()); }
        if (q.method === 'GET') return send(200, status());
        if (q.method === 'DELETE' && j.email) {
          if (rs && list.some(x => x.email === j.email && x.sent)) { const d = await call(rs.key, 'DELETE', '/contacts/' + encodeURIComponent(j.email)).catch(() => ({})); if (!d.ok && d.status !== 404) return send(502, { ok: false }); }
          save(list.filter(x => x.email !== j.email)); return send(200, status());
        }
      }
      send(404, { ok: false });
    } catch (e) { console.error(e.message); send(500, { ok: false }); }
  });
}).listen(process.env.PORT || 3000, () => console.log('notify list ready'));
