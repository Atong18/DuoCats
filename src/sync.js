// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
// The same picture on both screens. Every cat belongs to whoever leads it: its owner says where it is, the other side only
// shows that. Such a word is one trip old. Far apart nobody minds, there the other cat is carried on a little by its speed
// and one's own has no delay. Near each other both sides show both cats as they were one small, agreed delay ago: the same
// moment of the same two paths. All times in ms, speeds in px/s. No DOM in here.
(function () {
  'use strict';
  const { min, max, exp, hypot, abs, ceil } = Math;
  const MOST = 160; // so late at most
  const clamp = (v, a, b) => max(a, min(b, v)), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), num = (v, a, b) => clamp(+v || 0, a, b);
  const between = (a, b, u) => ({ ...(u < 0.5 ? a : b), x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, yaw: a.yaw + wrap(b.yaw - a.yaw) * u });

  // One path of the other side, by their clock: { t, x, y, vx, vy, ... }. on: how it goes on after the last word.
  function track(on) {
    let list = [], asked = 0;
    const off = { x: 0, y: 0 }; // what a new word would make it jump, wearing off
    function raw(t) {
      const n = list.length, z = list[n - 1];
      if (t >= z.t) { const [x, y] = on(z, min(t - z.t, 500)); return { ...z, x: z.x + x, y: z.y + y }; }
      let i = n - 1;
      while (i > 0 && list[i - 1].t > t) i--;
      if (!i) return { ...list[0] };
      const a = list[i - 1], b = list[i], from = a.vx || a.vy ? a.t : max(a.t, b.t - 34); // it stood still, and nothing was said until it moved
      return between(a, b, clamp((t - from) / (b.t - from), 0, 1));
    }
    return {
      get last() { return list[list.length - 1]; },
      reset() { list = []; off.x = off.y = 0; },
      add(q) {
        const was = list.length && raw(asked);
        let i = list.length;
        while (i > 0 && list[i - 1].t > q.t) i--;
        if (i && list[i - 1].t === q.t) return; // twice the same moment
        list.splice(i, 0, q);
        while (list.length > 3 && list[1].t < asked - 100) list.shift();
        if (was) { const now = raw(asked); off.x += was.x - now.x; off.y += was.y - now.y; }
      },
      at(t) { const q = raw(t); q.x += off.x; q.y += off.y; return q; },
      step(t, dt) {
        asked = t;
        const l = hypot(off.x, off.y), f = l < 0.05 ? 0 : max(exp(-dt / 45), 1 - 2.2 * dt / l);
        off.x *= f; off.y *= f;
      },
    };
  }

  function create() {
    // The mouse runs out; a cat follows its mouse as if on a spring of 70 ms, so it is still under way when that has stopped.
    const out = (t, most) => most * (1 - exp(-t / most)) / 1000;
    const mouse = track((q, t) => [q.vx * out(t, 110), q.vy * out(t, 110)]);
    const body = track((q, t) => { const g = out(t, 110), f = out(t, 70); return [q.mx * g + (q.vx - q.mx) * f, q.my * g + (q.vy - q.my) * f]; });
    let trips, off, sure, late, told, theirs, delay, lag, own, past, now = 0, toldAt = 0, movedAt = 0;
    function reset() { trips = []; off = null; sure = false; late = []; told = toldAt = 0; theirs = 0; delay = 40; lag = own = 0; movedAt = 0; past = []; mouse.reset(); body.reset(); }
    reset();

    // --- Their clock less mine. A message there and one back give both that and the round trip; the quickest ones are the
    // least wrong. The best few of each second are kept for half a minute, as clocks drift.
    function tick(n, e, h, at) {
      if (!e) { if (!sure) off = off === null ? n - at : max(off, n - at); return; } // nothing better yet: as if it had taken no time
      const r = at - e - h, z = trips[trips.length - 1];
      if (!(r >= 0 && r < 4000)) return;
      const q = { r, o: n - (h + e + at) / 2 };
      if (!z || at - z.at > 1000) trips.push({ at, best: [q] }); else { z.best.push(q); z.best.sort((a, b) => a.r - b.r); z.best.length = min(z.best.length, 4); }
      while (trips.length > 30) trips.shift();
      const all = trips.flatMap((s) => s.best).sort((a, b) => a.r - b.r).slice(0, 7).map((s) => s.o).sort((a, b) => a - b), fit = all[all.length >> 1];
      off = !sure || abs(fit - off) > 30 ? fit : off + (fit - off) * 0.1;
      sure = true;
    }
    // --- A word from the other side: { n, e, h } on any message; the mouse, the cat and the delay it needs on a 'p'.
    function heard(m, at) {
      if (!m || typeof m !== 'object' || (m.t !== 'p' && m.t !== 'w')) return;
      const n = Number(m.n);
      if (!Number.isFinite(n) || n <= 0) return;
      const e = Number.isFinite(Number(m.e)) ? Number(m.e) : 0;
      const h = Number.isFinite(Number(m.h)) ? Number(m.h) : 0;
      tick(n, e, h, at);
      if (m.t !== 'p') return;
      const vx = num(m.vx, -3500, 3500), vy = num(m.vy, -3500, 3500), z = mouse.last, q = { t: n, x: num(m.x, -1e4, 1e4), y: num(m.y, -1e4, 1e4), vx, vy, yaw: 0 };
      if (!z || n > z.t && (z.x !== q.x || z.y !== q.y)) movedAt = n;
      mouse.add(q);
      theirs = num(m.d, 0, MOST);
      const b = m.b;
      if (!Array.isArray(b)) return;
      const g = b.length > 7, t = n - num(b[5], 0, 1000), y = body.last;
      if (sure && trips.length > 0 && y && t > y.t && t - y.t < 60 && (y.vx || y.vy) && (Number(b[2]) || Number(b[3]))) {
        late.push(at + off - y.t);
        if (late.length > 200) late.shift();
        if (at - toldAt > 400) {
          toldAt = at;
          const lastTrip = trips.at(-1);
          const need = min(MOST, ceil(late.length < 20 && lastTrip && lastTrip.best.length ? lastTrip.best[0].r / 2 + 25 : [...late].sort((a, c) => a - c)[Math.floor(late.length * 0.8)]) + 1);
          if (abs(need - told) > 4) told = need;
        }
      }
      body.add({ t, x: num(b[0], -1e4, 1e4), y: num(b[1], -1e4, 1e4), vx: num(b[2], -5000, 5000), vy: num(b[3], -5000, 5000), yaw: num(b[4], -7, 7), gx: g ? num(b[6], -1e4, 1e4) : q.x, gy: g ? num(b[7], -1e4, 1e4) : q.y, mx: g ? 0 : vx, my: g ? 0 : vy });
    }

    // --- Once a frame. close: show both of us late, as agreed; laid: my cat plays something both sides know, which is shown as it is.
    // Getting late or in time again never makes a cat stop: it only walks at another speed for a moment.
    function step(at, close, laid) {
      const dt = clamp(at - now, 0, 60), want = clamp(max(told, theirs), 12, MOST);
      now = at;
      delay = lag ? delay + clamp(want - delay, -0.03 * dt, 0.03 * dt) : want;
      const to = close ? delay : 0;
      lag += clamp((to - lag) * (1 - exp(-dt / 40)), -0.7 * dt, 0.5 * dt);
      if (abs(to - lag) < 0.3) lag = to;
      own += clamp((laid ? 0 : lag) - own, -0.8 * dt, 0.5 * dt);
      if (!body.last) return;
      const t = now + off - lag;
      mouse.step(t, dt); body.step(t, dt);
    }
    // --- My own cat: remembered as it is now, given back as it is to be shown. yaw: without what an act adds to it.
    function mine(s, yaw) {
      past.push({ t: now, x: s.x, y: s.y, air: s.air, yaw: s.yaw, s, turn: yaw });
      while (past.length > 2 && past[1].t < now - MOST - 60) past.shift();
      const t = now - own;
      if (own <= 0) return s;
      let i = past.length - 1;
      while (i > 0 && past[i - 1].t > t) i--;
      if (!i) return past[0].s;
      const a = past[i - 1], b = past[i], u = clamp((t - a.t) / (b.t - a.t || 1), 0, 1), q = between(a, b, u);
      return { ...q.s, x: q.x, y: q.y, yaw: q.yaw, air: a.air + (b.air - a.air) * u };
    }
    // What the other side has to know about it: [x, y, vx, vy, yaw, how old that is], see tell() in main.js.
    function word(at) {
      const z = past[past.length - 1];
      if (!z) return null;
      let i = past.length - 1;
      while (i > 0 && z.t - past[i].t < 24) i--;
      const s = max(1, z.t - past[i].t) / 1000, r = (v, n) => Math.round(v * n) / n;
      return [r(z.x, 100), r(z.y, 100), Math.round((z.x - past[i].x) / s), Math.round((z.y - past[i].y) / s), r(z.turn, 1000), r(max(0, at - z.t), 10)];
    }
    return {
      reset, heard, step, mine, word, create,
      get on() { return !!body.last; }, get sure() { return sure; }, get offset() { return off; }, get lag() { return lag; }, get delay() { return delay; }, get need() { return told; },
      get mouse() { return mouse.at(now + off - lag); }, get cat() { return body.at(now + off - lag); }, // as they are to be shown
      get ahead() { return body.at(now + off); }, // where the cat most likely is by now
      get movedAt() { return movedAt - off; }, // when their mouse last moved, by my clock
    };
  }
  window.CatSync = { create };
})();
