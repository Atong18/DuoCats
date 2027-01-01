// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
(function () {
  'use strict';
  const { SIN_E, COS_E, clamp } = window.CatPose;
  const { WALL } = window.CatMotion;
  const { sin, cos, PI, abs, exp, max } = Math;
  const YAW = { l: 1.35, r: -1.35, t: 0.12, b: PI - 0.12 };

  function create() {
    let q = null;
    return {
      get side() { return q ? q.side : ''; },
      see(w) {
        const resized = q && abs(w.r - w.l - q.r + q.l) + abs(w.b - w.t - q.b + q.t) > 3;
        if (!q || resized) q = { ...w, side: '', vx: 0, vy: 0, x: w.l, y: w.t, turn: 0 };
        else Object.assign(q, w);
      },
      drop() { q = null; },
      step(dt) {
        if (!q) return;
        const e = 1 - exp(-dt / 0.07);
        q.vx += ((q.l - q.x) / dt - q.vx) * e;
        q.vy += ((q.t - q.y) / dt - q.vy) * e;
        q.x = q.l;
        q.y = q.t;
        const h = abs(q.vx);
        const v = abs(q.vy);
        if (max(h, v) < 60) { q.turn = 0; return; }
        const flat = q.side === 'l' || q.side === 'r' ? h * 1.7 > v : h > v * (q.side ? 1.3 : 0.8);
        const side = flat ? (q.vx > 0 ? 'l' : 'r') : q.vy > 0 ? 't' : 'b';
        if (side === q.side) { q.turn = 0; return; }
        q.turn += dt;
        if (!q.side || q.turn > 0.1) { q.side = side; q.turn = 0; }
      },
      place(S, m, room) {
        if (!q || !q.side) return null;
        const { side } = q;
        const yaw = YAW[side];
        const half = 24 * S;
        const px = side === 'l' ? q.l : side === 'r' ? q.r : clamp(m.x, q.l + half, max(q.l + half, q.r - half));
        const py = side === 't' ? q.t : side === 'b' ? q.b : clamp(m.y, q.t + 8 * S, max(q.t + 8 * S, q.b - 8 * S));
        const x = px - sin(yaw) * WALL.far * S;
        const y = py - cos(yaw) * WALL.far * SIN_E * S + WALL.high * COS_E * S;
        if (x < room.l + half || x > room.r - half || y < room.top + 70 * S) return null;
        if (y <= room.low) return { x, y, yaw };
        return (side === 'l' || side === 'r') && py - q.t > 30 * S ? { x, y: room.low, yaw } : null;
      },
    };
  }
  window.CatPush = { create };
})();
