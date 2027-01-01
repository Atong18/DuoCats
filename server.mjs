// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const ARGS = process.argv.slice(2);
const LAN = ARGS.includes('--lan') || process.env.HOST === '0.0.0.0';
const HOST = LAN ? '0.0.0.0' : '127.0.0.1';
const PORT_ARG = Number(ARGS.find((a) => /^\d+$/.test(a)));
const PORT = PORT_ARG >= 1 && PORT_ARG <= 65535 ? PORT_ARG : 5270;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const MAX_FRAME = 16 * 1024;
const MAX_BUF = MAX_FRAME * 2;
const MAX_MAIL = 8;
const MAX_ROOMS = 50;
const MAIL_TTL = 24 * 60 * 60 * 1000;
const MAIL_KINDS = new Set(['paper', 'cloth', 'blanket']);

const rooms = new Map();

const rank = (ip) => (ip.startsWith('192.168.') ? 0 : /^172\./.test(ip) ? 1 : ip.startsWith('10.') ? 2 : 3);
const privateIp = (ip) => /^(192\.168|10\.\d+|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(ip);
const loopback = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const addresses = () => Object.entries(networkInterfaces())
  .flatMap(([name, list]) => (list || []).map((a) => ({ ...a, name })))
  .filter((a) => a.family === 'IPv4' && !a.internal && !/vEthernet|WSL|Docker|Hyper-V|VMware|VirtualBox/i.test(a.name) && privateIp(a.address))
  .map((a) => ({ ip: a.address, name: a.name.replace(/\s*\[.*\]$/, '') }))
  .sort((a, b) => rank(a.ip) - rank(b.ip));

function friendly(origin, host) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    if (u.host === host) return true;
    return LAN && privateIp(u.hostname);
  } catch {
    return false;
  }
}

function sameHostOrLoopback(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  const host = req.headers.host || '';
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.host !== host) return false;
    } catch {
      return false;
    }
  }
  return loopback(req.socket.remoteAddress || '') || (LAN && !!host && !origin);
}

const misses = new Map();
function guessed(ip, wrong) {
  const now = Date.now();
  const list = (misses.get(ip) || []).filter((t) => now - t < 60000);
  if (wrong) list.push(now);
  if (misses.size > 500) {
    for (const [k, v] of misses) {
      const kept = v.filter((t) => now - t < 60000);
      if (kept.length) misses.set(k, kept);
      else misses.delete(k);
    }
  }
  misses.set(ip, list);
  return list.length > 8;
}

function pruneRooms() {
  const now = Date.now();
  for (const [code, q] of rooms) {
    if (q.socks[0] || q.socks[1]) continue;
    q.mail[0] = q.mail[0].filter((m) => now - m.at < MAIL_TTL);
    q.mail[1] = q.mail[1].filter((m) => now - m.at < MAIL_TTL);
    if (!q.mail[0].length && !q.mail[1].length) rooms.delete(code);
  }
}

const server = createServer(async (req, res) => {
  const send = (code, type, body) => res.writeHead(code, {
    'content-type': /^(font|audio)/.test(type) ? type : type + '; charset=utf-8',
    'cache-control': type.startsWith('font') ? 'max-age=604800' : 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'vary': 'origin',
  }).end(body);
  let pathname;
  try {
    pathname = new URL(req.url || '/', 'http://x').pathname;
  } catch {
    return send(400, 'text/plain', 'bad request');
  }
  if (pathname === '/info') {
    if (!sameHostOrLoopback(req)) return send(403, 'application/json', '{"error":"forbidden"}');
    const nets = LAN ? addresses() : [{ ip: '127.0.0.1', name: 'loopback' }];
    return send(200, 'application/json', JSON.stringify({ port: PORT, nets }));
  }
  try {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
    if (rel.includes('\0')) throw 0;
    const file = normalize(join(ROOT, rel));
    if (!file.startsWith(ROOT) || !(file === join(ROOT, 'index.html') || file.startsWith(join(ROOT, 'src') + sep)) || !TYPES[extname(file)]) throw 0;
    send(200, TYPES[extname(file)], await readFile(file));
  } catch {
    send(404, 'text/plain', 'not found');
  }
});

function frame(text) {
  const body = Buffer.from(text);
  const n = body.length;
  if (n > MAX_FRAME) return null;
  const head = n < 126 ? Buffer.from([0x81, n]) : Buffer.from([0x81, 126, n >> 8, n & 255]);
  return Buffer.concat([head, body]);
}
const tell = (sock, msg) => {
  if (!sock || sock.destroyed) return;
  const out = frame(JSON.stringify(msg));
  if (out) sock.write(out);
};

function seat(room, id, sock) {
  let slot = room.ids.indexOf(id);
  if (slot < 0) slot = room.ids.indexOf(null);
  if (slot < 0) return -1;
  if (room.socks[slot]) return -2;
  room.ids[slot] = id;
  room.socks[slot] = sock;
  const other = room.socks[1 - slot];
  room.host = other ? 1 - slot : slot;
  tell(sock, { t: 'hello', slot, host: room.host, peer: !!other, met: !!room.ids[1 - slot], mail: room.mail[slot].splice(0) });
  tell(other, { t: 'join', host: room.host });
  return slot;
}

server.on('upgrade', (req, sock) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://x');
  } catch {
    return sock.destroy();
  }
  const code = url.searchParams.get('room') || '';
  const id = url.searchParams.get('id') || '';
  const key = req.headers['sec-websocket-key'];
  const pairing = url.searchParams.get('pair') === '1';
  const from = req.socket.remoteAddress || '';
  if (url.pathname !== '/ws' || typeof key !== 'string' || !/^[A-Za-z0-9+/=]{16,64}$/.test(key) || !friendly(req.headers.origin, req.headers.host) || !/^[a-z0-9]{4,16}$/.test(code) || !/^[a-z0-9]{8,40}$/.test(id)) return sock.destroy();
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
    + createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  sock.setNoDelay(true);
  if (pairing && (guessed(from) || !rooms.has(code))) {
    const slow = guessed(from, true);
    tell(sock, { t: slow ? 'slow' : 'nocode' });
    return sock.end();
  }
  if (!rooms.has(code)) {
    pruneRooms();
    if (rooms.size >= MAX_ROOMS) return sock.destroy();
    rooms.set(code, { ids: [null, null], socks: [null, null], mail: [[], []], host: 0 });
  }
  const room = rooms.get(code);
  const slot = seat(room, id, sock);
  if (slot < 0) {
    tell(sock, { t: slot === -2 ? 'twice' : 'full' });
    return sock.end();
  }

  let buf = Buffer.alloc(0);
  let alive = true;
  const beat = setInterval(() => {
    if (!alive) return sock.destroy();
    alive = false;
    sock.write(Buffer.from([0x89, 0]));
  }, 10000);
  sock.on('data', (chunk) => {
    if (buf.length + chunk.length > MAX_BUF) return sock.destroy();
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      if ((buf[0] & 0x80) === 0 || (buf[0] & 0x70) !== 0) return sock.destroy();
      const op = buf[0] & 15;
      let n = buf[1] & 127;
      let at = 2;
      if (n === 127 || !(buf[1] & 128)) return sock.destroy();
      if (n === 126) {
        if (buf.length < 4) return;
        n = buf.readUInt16BE(2);
        at = 4;
      }
      if (n > MAX_FRAME) return sock.destroy();
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4);
      const body = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      alive = true;
      if (op === 8) return sock.end();
      if (op === 9) { sock.write(Buffer.from([0x8a, 0])); continue; }
      if (op === 10) continue;
      if (op !== 1) return sock.destroy();
      let msg;
      try {
        msg = JSON.parse(body.toString('utf8'));
      } catch {
        continue;
      }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') continue;
      if (msg.t === 'mail') {
        if (!MAIL_KINDS.has(msg.kind)) continue;
        const box = room.mail[1 - slot];
        const text = msg.kind === 'paper' ? String(msg.text || '').trim().slice(0, 80) : '';
        box.push({ kind: msg.kind, text, at: Date.now() });
        if (box.length > MAX_MAIL) box.shift();
      } else {
        tell(room.socks[1 - slot], msg);
      }
    }
  });
  const gone = () => {
    clearInterval(beat);
    if (room.socks[slot] !== sock) return;
    room.socks[slot] = null;
    room.host = 1 - slot;
    tell(room.socks[1 - slot], { t: 'leave' });
    pruneRooms();
  };
  sock.on('close', gone);
  sock.on('error', () => sock.destroy());
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use; try: node server.mjs ${PORT + 1}` : e);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`DuoCats Core sandbox listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}${LAN ? ' (LAN enabled)' : ''}`);
});
