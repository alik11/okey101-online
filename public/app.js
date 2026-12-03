'use strict';
/* Okey 101 Online - istemci (tarayici) tarafi */

const $ = (id) => document.getElementById(id);
let ws = null;
let myId = null;
let roomCode = null;
let state = null;
let selected = new Set();
let targetMeld = -1;
let handOrder = [];        // kendi elimizin görsel sırası (taş id listesi)
let dragId = null;         // sürüklenen taşın id'si
let justDragged = false;   // sürükleme sonrası tıklamayı yut
let lastTurnId = null;
let statusNotice = '';

/* ---------------- WebSocket ---------------- */
function connect() {
  const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  ws = new WebSocket(proto + location.host);
  ws.onopen = () => { $('lobbyErr').textContent = ''; };
  ws.onclose = () => {
    showScreen('lobby');
    $('lobbyErr').textContent = 'Sunucu bağlantısı kesildi. Sayfayı yenile.';
  };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'joined') { myId = m.youId; roomCode = m.code; selected.clear(); targetMeld = -1; handOrder = []; }
    else if (m.t === 'lobby') { renderLobby(m); }
    else if (m.t === 'state') { state = m.s; onState(); }
    else if (m.t === 'err') { showError(m.msg); }
  };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function showError(msg) {
  if (!$('board').classList.contains('hidden')) {
    statusNotice = '⚠️ ' + msg;
    setStatus(statusNotice);
  }
  else if (!$('wait').classList.contains('hidden')) $('waitErr').textContent = msg;
  else $('lobbyErr').textContent = msg;
}

/* ---------------- Ekranlar ---------------- */
function showScreen(name) {
  $('lobby').classList.toggle('hidden', name !== 'lobby');
  $('wait').classList.toggle('hidden', name !== 'wait');
  $('board').classList.toggle('hidden', name !== 'board');
  $('legend').classList.toggle('hidden', name === 'lobby');
}

/* ---------------- Lobi / bekleme ---------------- */
function renderLobby(m) {
  showScreen('wait');
  $('roomCode').textContent = m.code;
  const link = location.origin + '/?room=' + m.code;
  $('shareLink').value = link;
  const wrap = $('roomPlayers');
  wrap.innerHTML = '';
  m.players.forEach((p) => {
    const d = document.createElement('div');
    d.className = 'rpl' + (p.id === m.hostId ? ' hostd' : '');
    d.innerHTML = `<span>${escapeHtml(p.name)}${p.id === myId ? ' (sen)' : ''}</span><span>${p.id === m.hostId ? '👑 oda sahibi' : ''}</span>`;
    wrap.appendChild(d);
  });
  for (let i = m.players.length; i < 4; i++) {
    const d = document.createElement('div');
    d.className = 'rpl';
    d.innerHTML = '<span style="opacity:.5">boş koltuk (bot ile doldurulur)</span>';
    wrap.appendChild(d);
  }
  const isHost = m.hostId === myId;
  $('startBtn').disabled = !isHost;
  $('waitHint').textContent = isHost
    ? 'Hazır olduğunda "Oyunu Başlat"a bas. Eksik koltuklar botlarla dolar.'
    : 'Oda sahibinin başlatması bekleniyor…';
}

/* ---------------- Oyun durumu ---------------- */
function onState() {
  showScreen('board');
  renderBoard();
}

function tileIsWild(t) {
  return t.color === 'yildiz' || (t.color === state.okey.color && t.num === state.okey.num);
}
function tileEl(t, opts = {}) {
  const el = document.createElement('div');
  el.className = 'tile';
  if (t.color === 'yildiz') { el.classList.add('joker'); el.innerHTML = '<span class="num">★</span>'; }
  else {
    el.classList.add('c-' + t.color);
    el.innerHTML = `<span class="num">${t.num}</span>`;
    if (tileIsWild(t)) el.classList.add('okey');
  }
  if (opts.selected) el.classList.add('selected');
  if (opts.onClick) el.addEventListener('click', opts.onClick);
  return el;
}

// Elle sıralama: mevcut sırayı koru, yeni taşları sona ekle, gidenleri çıkar.
// id'ler her zaman metin tutulur (dataset.id metin döndürür; sunucu id'leri sayı).
function reconcileOrder(ids) {
  const idsS = ids.map(String);
  const present = new Set(idsS);
  handOrder = handOrder.filter((id) => present.has(id));
  for (const id of idsS) if (!handOrder.includes(id)) handOrder.push(id);
}

// Eldeki taş: tıklayınca seçer, mouse ile sürükleyince yer değiştirir
function makeHandTile(t) {
  const el = tileEl(t, {
    selected: selected.has(t.id),
    onClick: () => { if (justDragged) return; toggleSelect(t.id); },
  });
  el.dataset.id = t.id;
  el.draggable = true;
  el.classList.add('handtile');
  el.addEventListener('dragstart', (e) => {
    dragId = t.id;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', String(t.id)); } catch (err) {}
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => {
    el.classList.remove('dragging');
    dragId = null;
    handOrder = [...$('hand').children].map((c) => c.dataset.id).filter(Boolean);
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 60);
  });
  return el;
}

function renderBoard() {
  if (!state) return;
  const you = state.you;
  if (!you) return;

  // gösterge / okey
  const gs = $('gosterge'); gs.innerHTML = '';
  gs.appendChild(tileEl(state.gosterge));
  $('okeyInfo').textContent = `Okey: ${trColor(state.okey.color)} ${state.okey.num}`;

  // sıra değişince seçim/target sıfırla
  const curTurnId = state.players[state.turn] ? state.players[state.turn].id : null;
  if (curTurnId !== lastTurnId) { selected.clear(); targetMeld = -1; lastTurnId = curTurnId; }

  // rakipler
  const opp = $('opponents'); opp.innerHTML = '';
  state.players.forEach((p, i) => {
    if (p.id === myId) return;
    const d = document.createElement('div');
    d.className = 'opp' + (i === state.turn && !state.over ? ' active' : '');
    d.innerHTML = `<div class="oppname">${escapeHtml(p.name)}${p.opened ? ' <span class="opened">açtı</span>' : ''}${p.isBot ? ' <span style="opacity:.6;font-size:11px;">bot</span>' : ''}${p.connected === false ? ' <span class="offline">bağlantı kesildi</span>' : ''}</div>
                   <div class="oppcount">${p.handCount} taş</div>`;
    opp.appendChild(d);
  });

  // deste & atık
  $('deckCount').textContent = state.deckCount;
  const ds = $('discardSlot'); ds.innerHTML = '';
  if (state.discardTop) {
    ds.appendChild(tileEl(state.discardTop, { onClick: () => act({ k: 'draw', from: 'discard' }) }));
  } else {
    const e = document.createElement('div'); e.className = 'empty'; ds.appendChild(e);
  }
  $('deck').style.opacity = you.isTurn && !you.drawn ? 1 : .6;

  // masa
  if (targetMeld >= state.table.length) targetMeld = -1;
  const tb = $('table'); tb.innerHTML = '';
  if (state.table.length === 0) tb.innerHTML = '<div style="opacity:.6;font-size:12px;">Henüz masa boş.</div>';
  state.table.forEach((meld, i) => {
    const row = document.createElement('div');
    row.className = 'meld ' + (meld.type || '') + (targetMeld === i ? ' target' : '') + (you.opened ? ' clickable' : '');
    if (you.opened) row.addEventListener('click', () => { targetMeld = (targetMeld === i ? -1 : i); renderBoard(); });
    meld.tiles.forEach((t) => row.appendChild(tileEl(t)));
    const badge = document.createElement('div');
    badge.style.cssText = 'align-self:center;font-size:11px;color:#cfe3d8;margin-left:6px;';
    badge.textContent = `${meld.type === 'seri' ? 'seri' : 'grup'} · ${meld.value}`;
    row.appendChild(badge);
    tb.appendChild(row);
  });

  // hazırlık
  const st = $('staging'); st.innerHTML = '';
  (you.staging || []).forEach((meld, i) => {
    const row = document.createElement('div');
    row.className = 'meld ' + (meld.type || '') + ' clickable';
    row.title = 'Geri almak için tıkla';
    row.addEventListener('click', () => act({ k: 'unstage', index: i }));
    meld.tiles.forEach((t) => row.appendChild(tileEl(t)));
    st.appendChild(row);
  });
  $('stagingTitle').style.display = you.opened ? 'none' : '';
  const total = you.stagingTotal || 0;
  $('stagingTotal').textContent = (you.staging && you.staging.length) ? `— toplam: ${total} / 101` : '';
  $('stagingTotal').style.color = total >= 101 ? '#7fe0a8' : '#ffd166';

  // bilgi satırı
  const meP = state.players.find((p) => p.id === myId) || {};
  $('youInfo').innerHTML = `<b>Sen</b> ${you.opened ? '<span class="opened">açtı</span>' : ''} · ${you.hand.length} taş` +
    (you.isTurn && !state.over ? ' <span class="yourturn">▶ sıra sende</span>' : '');

  // Elden çıkmış taşların (seri/grup yapılmış, açılmış, masaya eklenmiş) seçimini temizle.
  // Aksi halde 'selected' içinde eski id'ler kalır ve taş atarken "tam 1 taş seç" hatası alınır.
  const handIds = new Set(you.hand.map((t) => t.id));
  for (const id of [...selected]) if (!handIds.has(id)) selected.delete(id);

  // el — taşları mouse ile sürükleyip istediğin sıraya koyabilirsin
  const hand = $('hand');
  if (!dragId) {                       // sürükleme sırasında DOM'u yeniden kurma
    hand.innerHTML = '';
    const byId = {};
    you.hand.forEach((t) => { byId[String(t.id)] = t; });
    reconcileOrder(you.hand.map((t) => t.id));
    handOrder.forEach((id) => {
      const t = byId[id];
      if (t) hand.appendChild(makeHandTile(t));
    });
  }

  // durum metni
  if (!state.over) {
    if (statusNotice) {
      setStatus(statusNotice);
    } else if (!you.isTurn) {
      const cur = state.players.find((p) => p.id === curTurnId);
      setStatus(`Bekleniyor… sıra: ${cur ? escapeHtml(cur.name) : '-'}`);
    } else if (!you.drawn) {
      setStatus('Sıra sende: taş çek (kapalı desteden veya yerdeki taştan).');
    } else {
      setStatus('Taş çekildi: melo kur, aç ya da 1 taş at.');
    }
  }

  // butonlar
  const canAct = you.isTurn && you.drawn && !state.over;
  $('seriBtn').disabled = !canAct;
  $('grupBtn').disabled = !canAct;
  $('openBtn').disabled = !canAct || you.opened;
  $('addBtn').disabled = !canAct || !you.opened;
  $('discardBtn').disabled = !canAct || (you.staging && you.staging.length > 0);

  // sonuç
  const banner = $('banner');
  if (state.over) {
    const w = state.players.find((p) => p.id === state.winnerId);
    const youWon = state.winnerId === myId;
    banner.classList.remove('hidden');
    banner.textContent = `🏆 ${w ? w.name : '?'} kazandı!` + (youWon ? ' (Sen kazandın! 🎉)' : '');
  } else {
    banner.classList.add('hidden');
  }

  // günlük
  $('log').innerHTML = state.logs.map((m) => `<div>${escapeHtml(m)}</div>`).join('');
}

function toggleSelect(id) {
  statusNotice = '';
  if (selected.has(id)) selected.delete(id); else selected.add(id);
  renderBoard();
}
function act(a) {
  statusNotice = '';
  send({ t: 'action', a });
}

/* ---------------- Yardımcılar ---------------- */
function trColor(c) { return { kirmizi: 'Kırmızı', siyah: 'Siyah', mavi: 'Mavi', sari: 'Sarı', yildiz: 'Yıldız' }[c] || c; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function setStatus(m) { $('status').textContent = m; }

/* ---------------- Olaylar ---------------- */
$('createBtn').addEventListener('click', () => send({ t: 'create', name: $('nameInput').value }));
$('joinBtn').addEventListener('click', () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (!code) { $('lobbyErr').textContent = 'Oda kodu gir.'; return; }
  send({ t: 'join', code, name: $('nameInput').value });
});
$('copyBtn').addEventListener('click', () => { $('shareLink').select(); document.execCommand('copy'); $('copyBtn').textContent = 'Kopyalandı ✓'; setTimeout(() => $('copyBtn').textContent = 'Kopyala', 1500); });
$('startBtn').addEventListener('click', () => send({ t: 'start' }));
$('deck').addEventListener('click', () => act({ k: 'draw', from: 'stack' }));
$('seriBtn').addEventListener('click', () => sendMeld('seri'));
$('grupBtn').addEventListener('click', () => sendMeld('grup'));
$('openBtn').addEventListener('click', () => act({ k: 'open' }));
$('addBtn').addEventListener('click', () => {
  if (targetMeld < 0) { setStatus('Önce masadan taş ekleyeceğin seriyi veya grubu seç.'); return; }
  if (selected.size < 1) { setStatus('Eklenecek taşı elinden seç.'); return; }
  act({ k: 'add', meldIndex: targetMeld, ids: [...selected] });
});
$('discardBtn').addEventListener('click', () => {
  if (selected.size !== 1) { setStatus('Atmak için elinden tam 1 taş seç.'); return; }
  act({ k: 'discard', id: [...selected][0] });
});
$('sortBtn').addEventListener('click', () => {
  const you = state && state.you;
  if (!you) return;
  const ord = { kirmizi: 0, siyah: 1, mavi: 2, sari: 3, yildiz: 4 };
  handOrder = you.hand.slice()
    .sort((a, b) => (ord[a.color] - ord[b.color]) || (a.num - b.num))
    .map((t) => String(t.id));
  renderBoard();
});

// El tahtasında sürükle-bırak sıralama
const handEl = $('hand');
handEl.addEventListener('dragover', (e) => {
  if (!dragId) return;
  e.preventDefault();
  const dragged = handEl.querySelector('.dragging');
  if (!dragged) return;
  const target = e.target.closest ? e.target.closest('.handtile') : null;
  if (!target || target === dragged) {
    if (!target) handEl.appendChild(dragged);   // boşluğa bırakınca sona
    return;
  }
  const rect = target.getBoundingClientRect();
  const after = (e.clientX - rect.left) > rect.width / 2;
  handEl.insertBefore(dragged, after ? target.nextSibling : target);
});
handEl.addEventListener('drop', (e) => e.preventDefault());
$('leaveBtn').addEventListener('click', () => location.reload());

function sendMeld(type) {
  if (selected.size < 3) { setStatus('En az 3 taş seç.'); return; }
  act({ k: 'meld', type, ids: [...selected] });
}

/* ---------------- Başlat ---------------- */
const params = new URLSearchParams(location.search);
if (params.get('room')) $('codeInput').value = params.get('room').toUpperCase();
connect();
