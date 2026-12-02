'use strict';
/*
 * Okey 101 Online - WebSocket sunucusu.
 * Calistirmak icin:  npm start      (varsayilan port 3000)
 * Ortam degiskeni:   PORT=8080 npm start
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { Game } = require('./game');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

/* ---------- Statik dosya sunucusu ---------- */
const server = http.createServer((req, res) => {
  let url = req.url.split('?')[0];
  if (url === '/') url = '/index.html';
  const fp = path.join(PUB, decodeURIComponent(url));
  if (!fp.startsWith(PUB)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(fp, (e, data) => {
    if (e) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    res.end(data);
  });
});

/* ---------- Oda / oyuncu yonetimi ---------- */
const wss = new WebSocketServer({ server });
let idCounter = 0;
const rooms = new Map(); // code -> room

function newCode() {
  let c;
  do { c = Math.random().toString(36).slice(2, 6).toUpperCase(); } while (rooms.has(c));
  return c;
}
function send(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room) {
  if (!room.game) {
    const lobby = { t: 'lobby', code: room.code, hostId: room.host, players: room.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot })) };
    for (const p of room.players) send(p.ws, lobby);
    return;
  }
  for (const p of room.players) {
    if (!p.ws) continue;
    send(p.ws, { t: 'state', s: room.game.serialize(p.id) });
  }
}

function addPlayer(room, ws, name) {
  const id = 'p' + (++idCounter);
  const p = { id, name: (name || '').trim().slice(0, 16) || ('Oyuncu ' + idCounter), ws, isBot: false, connected: true };
  room.players.push(p);
  ws.meta = { code: room.code, id };
  if (!room.host) room.host = id;
  send(ws, { t: 'joined', code: room.code, youId: id });
  return p;
}

function startGame(room) {
  // 4 koltuga tamamla (botlarla)
  const botNames = ['Ali (bot)', 'Ayşe (bot)', 'Mehmet (bot)', 'Zeynep (bot)'];
  while (room.players.length < 4) {
    const id = 'b' + (++idCounter);
    room.players.push({ id, name: botNames[room.players.length] || ('Bot ' + idCounter), ws: null, isBot: true, connected: true });
  }
  room.game = new Game(room.players.map((p) => ({ id: p.id, name: p.name, isBot: p.isBot, connected: p.connected })));
  pump(room);
}

/* Bot / baglantisi kesilmis oyuncular icin otomatik tur motoru */
function pump(room) {
  if (!room.game) { broadcast(room); return; }
  broadcast(room);
  const g = room.game;
  clearTimeout(room.timer);
  if (g.over) return;
  const cur = g.currentPlayer();
  if (cur && (cur.isBot || !cur.connected)) {
    room.timer = setTimeout(() => { g.runAutoTurn(); pump(room); }, 900);
  }
}

/* ---------- Mesaj isleme ---------- */
function handle(ws, msg) {
  if (msg.t === 'create') {
    const code = newCode();
    const room = { code, host: null, players: [], game: null, timer: null };
    rooms.set(code, room);
    addPlayer(room, ws, msg.name);
    broadcast(room);
    return;
  }
  if (msg.t === 'join') {
    const code = String(msg.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) { send(ws, { t: 'err', msg: 'Oda bulunamadı: ' + code }); return; }
    if (room.game) { send(ws, { t: 'err', msg: 'Bu odada oyun çoktan başladı.' }); return; }
    if (room.players.length >= 4) { send(ws, { t: 'err', msg: 'Oda dolu (4/4).' }); return; }
    addPlayer(room, ws, msg.name);
    broadcast(room);
    return;
  }
  const room = rooms.get((ws.meta || {}).code);
  if (!room) { send(ws, { t: 'err', msg: 'Bir odaya katıl.' }); return; }

  if (msg.t === 'start') {
    if (room.host !== ws.meta.id) { send(ws, { t: 'err', msg: 'Sadece oda sahibi başlatabilir.' }); return; }
    if (room.game) { send(ws, { t: 'err', msg: 'Oyun zaten başladı.' }); return; }
    startGame(room);
    return;
  }
  if (msg.t === 'action') {
    const g = room.game;
    if (!g) { send(ws, { t: 'err', msg: 'Oyun henüz başlamadı.' }); return; }
    const id = ws.meta.id;
    const a = msg.a || {};
    let r;
    switch (a.k) {
      case 'draw': r = a.from === 'discard' ? g.tryDrawDiscard(id) : g.tryDrawStack(id); break;
      case 'meld': r = g.tryMakeMeld(id, a.ids, a.type); break;
      case 'unstage': r = g.tryUnstage(id, a.index); break;
      case 'open': r = g.tryOpen(id); break;
      case 'add': r = g.tryAddToMeld(id, a.meldIndex, a.ids); break;
      case 'discard': r = g.tryDiscard(id, a.id); break;
      default: r = { ok: false, error: 'Bilinmeyen komut.' };
    }
    if (r && !r.ok) send(ws, { t: 'err', msg: r.error });
    pump(room);
    return;
  }
}

function onClose(ws) {
  const room = rooms.get((ws.meta || {}).code);
  if (!room) return;
  const p = room.players.find((x) => x.id === (ws.meta || {}).id);
  if (p) {
    p.connected = false;
    p.ws = null;
    if (room.game) { const gp = room.game.player(p.id); if (gp) gp.connected = false; }
  }
  // Oyuna baslamadan once herkes ciktiysa odayi kapat
  if (!room.game && room.players.every((x) => !x.connected)) { rooms.delete(room.code); return; }
  pump(room);
}

wss.on('connection', (ws) => {
  ws.meta = {};
  ws.on('message', (buf) => {
    let msg;
    try { msg = JSON.parse(buf); } catch { return; }
    try { handle(ws, msg); } catch (e) { console.error('handle hata:', e); }
  });
  ws.on('close', () => onClose(ws));
});

server.listen(PORT, () => {
  console.log(`Okey 101 Online çalışıyor →  http://localhost:${PORT}`);
});
