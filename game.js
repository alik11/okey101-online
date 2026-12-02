'use strict';
/*
 * Okey 101 - Sunucu tarafli (authoritative) oyun mantigi.
 * Bu modul hem sunucu hem de test tarafindan kullanilir.
 */

const COLORS = ['kirmizi', 'siyah', 'mavi', 'sari'];
const COLOR_TR = { kirmizi: 'Kırmızı', siyah: 'Siyah', mavi: 'Mavi', sari: 'Sarı', yildiz: 'Yıldız' };
const PASS_OPEN = 101;

const ok = () => ({ ok: true });
const err = (m) => ({ ok: false, error: m });

function nextNum(n) { return n === 13 ? 1 : n + 1; }
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}
// Gerçek okey (göstergenin bir üstü) wild/joker'dir.
// Sahte okey (yıldız) ise sadece gerçek okeyin yerine geçer (wild değildir).
function isWild(t, okey) { return t.color === okey.color && t.num === okey.num; }
function tileName(t) { return t.color === 'yildiz' ? '★ Yıldız' : `[${COLOR_TR[t.color]} ${t.num}]`; }
function removeFrom(hand, tile) {
  const i = hand.findIndex((t) => t.id === tile.id);
  if (i >= 0) return hand.splice(i, 1)[0];
  return tile;
}

/* ---------------- Melo degerlendirme ---------------- */
function evalGrup(real, jokers, size) {
  if (size > 4) return null;
  if (new Set(real.map((t) => t.num)).size !== 1) return null;
  const colors = new Set(real.map((t) => t.color));
  if (colors.size !== real.length) return null;
  if (colors.size + jokers > 4) return null;
  return real[0].num * size;
}
function evalSeri(real, jokers, size) {
  if (new Set(real.map((t) => t.color)).size !== 1) return null;
  const nums = real.map((t) => t.num).sort((a, b) => a - b);
  const k = nums.length;
  if (new Set(nums).size !== k) return null;
  if (size > 13) return null;
  // Sayılar 13'ten sonra 1'in geldiği bir çember üzerindedir (12-13-1 geçerlidir).
  // En büyük döngüsel boşluğu bul; tüm taşları içeren yay ondan sonra başlar.
  let maxGap = -1, gi = 0;
  for (let i = 0; i < k; i++) {
    let gap = nums[(i + 1) % k] - nums[i];
    if (gap <= 0) gap += 13;
    if (gap > maxGap) { maxGap = gap; gi = i; }
  }
  const minimalArc = 13 - maxGap + 1;   // tüm taşları kapsayan en küçük ardışık blok
  if (minimalArc > size) return null;   // jokerler yetmez
  const arcStart = nums[(gi + 1) % k];
  let v = 0;
  for (let i = 0; i < size; i++) v += ((arcStart - 1 + i) % 13) + 1;
  return v;
}
function evalMeld(tiles, okey) {
  if (tiles.length < 3) return null;
  // Gerçek okey = wild/joker. Sahte okey (yıldız) = sadece gerçek okeyin yerine geçer (wild değil).
  const jokers = tiles.filter((t) => isWild(t, okey)).length;
  const real = tiles
    .filter((t) => !isWild(t, okey))
    .map((t) => (t.color === 'yildiz' ? { color: okey.color, num: okey.num } : t));
  if (real.length < 1) return null;
  const g = evalGrup(real, jokers, tiles.length);
  if (g) return { type: 'grup', value: g };
  const s = evalSeri(real, jokers, tiles.length);
  if (s) return { type: 'seri', value: s };
  return null;
}
function totalValue(melds, okey) {
  let s = 0;
  for (const m of melds) { const e = evalMeld(m, okey); if (e) s += e.value; }
  return s;
}
function meldInfo(meld, okey) {
  const e = evalMeld(meld, okey);
  return {
    type: e ? e.type : null,
    value: e ? e.value : 0,
    tiles: meld.map((t) => ({ id: t.id, color: t.color, num: t.num })),
  };
}

/* ---------------- Yapay zeka ---------------- */
function forEachCombo(n, k, cb) {
  const idx = new Array(k);
  (function rec(start, depth) {
    if (depth === k) { cb(idx.slice()); return; }
    for (let i = start; i <= n - (k - depth); i++) { idx[depth] = i; rec(i + 1, depth + 1); }
  })(0, 0);
}
function genMelds(hand, okey) {
  const res = [];
  const seen = new Set();
  const n = hand.length;
  for (let size = 3; size <= Math.min(6, n); size++) {
    forEachCombo(n, size, (ix) => {
      const tiles = ix.map((i) => hand[i]);
      const m = evalMeld(tiles, okey);
      if (!m) return;
      const key = tiles.map((t) => t.id).sort((a, b) => a - b).join(',');
      if (seen.has(key)) return;
      seen.add(key);
      res.push({ meld: tiles, value: m.value, type: m.type });
    });
  }
  return res;
}
function aiFindOpening(hand, okey) {
  const cands = genMelds(hand, okey);
  cands.sort((a, b) => b.value - a.value);
  const chosen = [];
  const used = new Set();
  for (const c of cands) {
    if (c.meld.some((t) => used.has(t.id))) continue;
    chosen.push(c.meld);
    c.meld.forEach((t) => used.add(t.id));
    if (totalValue(chosen, okey) >= PASS_OPEN) return chosen;
  }
  return totalValue(chosen, okey) >= PASS_OPEN ? chosen : null;
}
function aiChooseDiscard(hand, okey) {
  let best = null, bestScore = Infinity;
  for (const t of hand) {
    if (isWild(t, okey) || t.color === 'yildiz') continue;
    let usefulness = 0;
    for (const o of hand) {
      if (o.id === t.id) continue;
      if (o.num === t.num) usefulness += 2;
      if (o.color === t.color && Math.abs(o.num - t.num) === 1) usefulness += 2;
      if (o.color === t.color && Math.abs(o.num - t.num) === 2) usefulness += 1;
    }
    const score = usefulness + t.num * 0.6;
    if (score < bestScore) { bestScore = score; best = t; }
  }
  return best || hand[0];
}
function aiExtendMeld(meld, hand, okey) {
  const om = evalMeld(meld, okey);
  if (!om) return null;
  for (const t of hand) {
    const cm = evalMeld(meld.concat([t]), okey);
    if (cm && cm.type === om.type) return { meld: meld.concat([t]), tile: t };
  }
  return null;
}

/* ---------------- Oyun ---------------- */
class Game {
  constructor(players) {
    let uid = 0;
    const deck = [];
    for (const c of COLORS) for (let n = 1; n <= 13; n++) for (let k = 0; k < 2; k++) deck.push({ id: uid++, color: c, num: n });
    for (let k = 0; k < 2; k++) deck.push({ id: uid++, color: 'yildiz', num: 0 });
    shuffle(deck);
    const gi = deck.findIndex((t) => t.color !== 'yildiz');
    this.gosterge = deck.splice(gi, 1)[0];
    this.okey = { color: this.gosterge.color, num: nextNum(this.gosterge.num) };
    this.deck = deck;
    this.discard = [];
    this.table = [];
    this.players = players.map((p) => ({
      id: p.id, name: p.name, isBot: !!p.isBot, connected: p.connected !== false,
      hand: [], opened: false, staging: [], drawn: false,
    }));
    this.turn = 0;
    this.over = false;
    this.winner = null;
    this.log = [];
    for (let r = 0; r < 21; r++) for (const p of this.players) p.hand.push(this.deck.pop());
    // İlk başlayana 22. taş; direkt oynayabilsin diye drawn=true
    this.players[0].hand.push(this.deck.pop());
    this.players[0].drawn = true;
    this.addLog(`Gösterge: ${tileName(this.gosterge)} → Okey: ${COLOR_TR[this.okey.color]} ${this.okey.num}`);
  }
  addLog(m) { this.log.unshift(m); if (this.log.length > 60) this.log.pop(); }
  player(id) { return this.players.find((p) => p.id === id); }
  currentPlayer() { return this.players[this.turn]; }
  reshuffle() {
    if (this.discard.length <= 1) return;
    const top = this.discard.pop();
    this.deck = this.discard.slice();
    shuffle(this.deck);
    this.discard = [top];
    this.addLog('Kapalı deste bitti, atıklar karıştırıldı.');
  }

  /* --- sıra kontrolleri --- */
  _guard(id) {
    if (this.over) return err('Oyun bitti.');
    const p = this.currentPlayer();
    if (!p || p.id !== id) return err('Sıra sende değil.');
    if (!p.connected) return err('Bağlantı bekleniyor.');
    return { ok: true, p };
  }

  tryDrawStack(id) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (p.drawn) return err('Zaten taş çektin, şimdi taş at.');
    if (this.deck.length === 0) this.reshuffle();
    if (this.deck.length === 0) return err('Destede taş kalmadı.');
    p.hand.push(this.deck.pop());
    p.drawn = true;
    this.addLog(`${p.name} desteden taş çekti.`);
    return ok();
  }
  tryDrawDiscard(id) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (p.drawn) return err('Zaten taş çektin, şimdi taş at.');
    if (this.discard.length === 0) return err('Yerde taş yok.');
    const t = this.discard.pop();
    p.hand.push(t);
    p.drawn = true;
    this.addLog(`${p.name} ${tileName(t)} aldı.`);
    return ok();
  }
  tryMakeMeld(id, ids, type) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (!p.drawn) return err('Önce taş çekmelisin.');
    if (!Array.isArray(ids) || ids.length < 3) return err('En az 3 taş seç.');
    const tiles = ids.map((i) => p.hand.find((t) => t.id === i)).filter(Boolean);
    if (tiles.length !== ids.length) return err('Seçilen taşlar elinde değil.');
    const m = evalMeld(tiles, this.okey);
    if (!m || m.type !== type) return err(`Geçersiz ${type === 'seri' ? 'seri' : 'grup'}.`);
    if (!p.opened) {
      p.staging.push(tiles);
      tiles.forEach((t) => removeFrom(p.hand, t));
      this.addLog(`${p.name} ${type} hazırladı (${m.value}).`);
    } else {
      this.table.push(tiles);
      tiles.forEach((t) => removeFrom(p.hand, t));
      this.addLog(`${p.name} yeni ${type} koydu (${m.value}).`);
    }
    if (p.opened && p.hand.length === 0) this.win(p);
    return ok();
  }
  tryUnstage(id, index) {
    if (this.over) return err('Oyun bitti.');
    const p = this.player(id);
    if (!p || p.id !== id || this.currentPlayer().id !== id) return err('Sıra sende değil.');
    if (index < 0 || index >= p.staging.length) return err('Geçersiz melo.');
    const meld = p.staging.splice(index, 1)[0];
    meld.forEach((t) => p.hand.push(t));
    return ok();
  }
  tryOpen(id) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (!p.drawn) return err('Önce taş çekmelisin.');
    if (p.opened) return err('Zaten açtın.');
    const total = totalValue(p.staging, this.okey);
    if (total < PASS_OPEN) return err(`Açmak için en az ${PASS_OPEN} puan gerekli (şu an ${total}).`);
    for (const m of p.staging) this.table.push(m);
    p.opened = true;
    p.staging = [];
    this.addLog(`✅ ${p.name} elini açtı! (${total} puan)`);
    if (p.hand.length === 0) this.win(p);
    return ok();
  }
  tryAddToMeld(id, meldIndex, ids) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (!p.drawn) return err('Önce taş çekmelisin.');
    if (!p.opened) return err('Önce elini açmalısın.');
    const meld = this.table[meldIndex];
    if (!meld) return err('Geçersiz melo.');
    if (!Array.isArray(ids) || ids.length === 0) return err('Eklenecek taş seç.');
    const tiles = ids.map((i) => p.hand.find((t) => t.id === i)).filter(Boolean);
    if (tiles.length !== ids.length) return err('Seçilen taşlar elinde değil.');
    const om = evalMeld(meld, this.okey);
    const cm = evalMeld(meld.concat(tiles), this.okey);
    if (!cm || cm.type !== om.type) return err('Bu taş(lar) seçtiğin meloya uymuyor.');
    this.table[meldIndex] = meld.concat(tiles);
    tiles.forEach((t) => removeFrom(p.hand, t));
    this.addLog(`${p.name} masaya ekledi: ${tiles.map(tileName).join(' ')}`);
    if (p.hand.length === 0) this.win(p);
    return ok();
  }
  tryDiscard(id, tileId) {
    const g = this._guard(id); if (!g.ok) return g;
    const p = g.p;
    if (!p.drawn) return err('Önce taş çekmelisin.');
    if (p.staging.length > 0) return err('Önce hazırladığın melodları aç ya da geri al.');
    const t = removeFrom(p.hand, { id: tileId });
    this.discard.push(t);
    this.addLog(`${p.name} attı: ${tileName(t)}`);
    if (p.opened && p.hand.length === 0) { this.win(p); return ok(); }
    this.finishTurn();
    return ok();
  }
  finishTurn() {
    const p = this.currentPlayer();
    if (p) p.drawn = false;
    this.turn = (this.turn + 1) % this.players.length;
  }
  win(p) {
    this.over = true;
    this.winner = p.id;
    this.addLog(`🏆 ${p.name} elini bitirdi ve oyunu kazandı!`);
    for (const o of this.players) {
      if (o.id === p.id) continue;
      const v = o.hand.reduce((s, t) => s + (t.color === 'yildiz' ? 0 : t.num), 0);
      this.addLog(`   ${o.name}: ${o.hand.length} taş kaldı (~${v} puan)`);
    }
  }

  /* --- bot / baglantisi kesilen oyuncu icin otomatik hamle --- */
  runAutoTurn() {
    if (this.over) return;
    const p = this.currentPlayer();
    if (!p) return;
    if (!(p.isBot || !p.connected)) return;
    if (p.staging.length) { for (const m of p.staging) for (const t of m) p.hand.push(t); p.staging = []; }
    if (!p.drawn) {
      if (this.deck.length === 0) this.reshuffle();
      if (this.deck.length) { p.hand.push(this.deck.pop()); p.drawn = true; }
    }
    if (!p.opened) {
      const open = aiFindOpening(p.hand, this.okey);
      if (open) {
        for (const m of open) { this.table.push(m); m.forEach((t) => removeFrom(p.hand, t)); }
        p.opened = true;
        this.addLog(`🤖 ${p.name} elini açtı! (${totalValue(open, this.okey)} puan)`);
      }
    } else {
      let moved = true;
      while (moved) {
        moved = false;
        for (let i = 0; i < this.table.length; i++) {
          const e = aiExtendMeld(this.table[i], p.hand, this.okey);
          if (e) { this.table[i] = e.meld; removeFrom(p.hand, e.tile); moved = true; break; }
        }
      }
    }
    if (p.opened) {
      let prog = true;
      while (prog) {
        prog = false;
        const c = genMelds(p.hand, this.okey);
        if (c.length) {
          c.sort((a, b) => b.value - a.value);
          const b = c[0];
          this.table.push(b.meld);
          b.meld.forEach((t) => removeFrom(p.hand, t));
          this.addLog(`🤖 ${p.name} ${b.type} koydu (${b.value}).`);
          prog = true;
        }
      }
    }
    if (p.opened && p.hand.length === 0) { this.win(p); return; }
    const d = aiChooseDiscard(p.hand, this.okey);
    removeFrom(p.hand, d);
    this.discard.push(d);
    this.addLog(`🤖 ${p.name} attı: ${tileName(d)}`);
    if (p.opened && p.hand.length === 0) { this.win(p); return; }
    this.finishTurn();
  }

  /* --- istemciye ozel durum --- */
  serialize(viewerId) {
    const v = this.player(viewerId);
    return {
      okey: this.okey,
      gosterge: { id: this.gosterge.id, color: this.gosterge.color, num: this.gosterge.num },
      deckCount: this.deck.length,
      discardTop: this.discard.length ? { id: this.discard[this.discard.length - 1].id, color: this.discard[this.discard.length - 1].color, num: this.discard[this.discard.length - 1].num } : null,
      table: this.table.map((m) => meldInfo(m, this.okey)),
      turn: this.turn,
      over: this.over,
      winnerId: this.winner,
      players: this.players.map((p, i) => ({
        id: p.id, name: p.name, isBot: p.isBot, connected: p.connected,
        opened: p.opened, handCount: p.hand.length, isTurn: i === this.turn,
      })),
      you: v ? {
        id: v.id,
        hand: v.hand.map((t) => ({ id: t.id, color: t.color, num: t.num })),
        opened: v.opened,
        drawn: v.drawn,
        isTurn: this.currentPlayer() && this.currentPlayer().id === v.id,
        staging: v.staging.map((m) => meldInfo(m, this.okey)),
        stagingTotal: totalValue(v.staging, this.okey),
      } : null,
      logs: this.log.slice(0, 40),
    };
  }
}

module.exports = { Game, evalMeld, totalValue, isWild, tileName, nextNum, PASS_OPEN, COLOR_TR };
