// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
// Coats that are painted, one by one, and laid around the animal. Four pictures of 512 x 512 each:
// 0 the head, unrolled from the tip of the nose: distance from the middle is the angle away from straight ahead (radians);
//   x to the animal's left, y up. An eye lies at about (0.47, -0.1), the edge seen from the front at 1.57, the back of the head at 3.1.
// 1 the body: x 0 the rump .. 1 the chest, y 0 the spine, +-3.14 the belly, + the animal's left.
// 2 the ears: [its right, its left] beside each other, the inside above, the back below; x -1 towards the head .. 1 outwards, y 0 root .. 1 tip.
// 3 tail, front legs, hind legs, one row each: x 0 where it begins .. 1 its end, y -1 .. 1 around it.
(function () {
  'use strict';
  const { sin, cos, PI, hypot, max, min } = Math, SIZE = 512;

  function painter(seed) {
    let n = seed; const rnd = () => { n = (n * 16807) % 2147483647; return n / 2147483647; }, within = (a, b) => a + (b - a) * rnd();
    // A smooth closed or open line through the points.
    function smooth(p, closed) {
      const o = [], m = p.length, at = (i) => (closed ? p[(i + m) % m] : p[max(0, min(m - 1, i))]);
      for (let i = 0; i < (closed ? m : m - 1); i++) for (let k = 0; k < 10; k++) {
        const t = k / 10, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        o.push([0, 1].map((j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3)));
      }
      if (!closed) o.push(p[m - 1]);
      return o;
    }
    return (g, sx, sy, unit) => { // sx, sy: pixels of one step each way; unit: pixels of a width or a tuft of 1; soft edges are given in pixels
      const poly = (o) => { g.beginPath(); o.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
      const soft = (px, f) => { g.save(); if (px) g.filter = `blur(${px}px)`; f(); g.restore(); };
      const api = {
        rnd, within,
        fill(c) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = c; g.fillRect(0, 0, SIZE, SIZE); g.restore(); },
        // An area with an edge of fur: tufts of this length, drawn along the edge.
        area(p, c, { tuft = 0, blur = 0, alpha = 1 } = {}) {
          let o = smooth(p, true);
          if (tuft) {
            const q = []; let k = 0;
            o.forEach(([x, y], i) => { const a = o[(i + 1) % o.length], dx = (a[0] - x) * sx, dy = (a[1] - y) * sy, l = hypot(dx, dy) || 1, out = k++ % 3 === 0 ? tuft * unit * within(-0.15, 1.2) : 0; q.push([x + dy / l * out / sx, y - dx / l * out / sy]); });
            o = q;
          }
          soft(blur, () => { g.globalAlpha = alpha; g.fillStyle = c; poly(o); g.fill(); });
        },
        spot(x, y, rx, ry, c, { blur = 0, alpha = 1, turn = 0 } = {}) { soft(blur, () => { g.globalAlpha = alpha; g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, turn, 0, 2 * PI); g.fill(); }); },
        // A brush stroke, thin at both ends (or blunt at the first one).
        stroke(p, w, c, { blur = 0, alpha = 1, blunt = false } = {}) {
          const o = smooth(p, false), l = [], r = [];
          o.forEach(([x, y], i) => { const a = o[max(0, i - 1)], b = o[min(o.length - 1, i + 1)], dx = (b[0] - a[0]) * sx, dy = (b[1] - a[1]) * sy, d = hypot(dx, dy) || 1, u = i / (o.length - 1), h = w * unit / 2 * (blunt ? min(1, (1 - u) * 1.6) : sin(PI * min(1, max(0, 0.08 + u * 0.92))) ** 0.7); const nx = -dy / d * h / sx, ny = dx / d * h / sy; l.push([x + nx, y + ny]); r.unshift([x - nx, y - ny]); });
          soft(blur, () => { g.globalAlpha = alpha; g.fillStyle = c; poly([...l, ...r]); g.fill(); });
        },
      };
      // The same on both sides of the face or the back.
      api.both = (f) => { f(1); f(-1); };
      return api;
    };
  }

  // make(head, body, ear(side, back), limb(row)): each is a painter in its own coordinates.
  function paint(seed, make) {
    const pages = [0, 1, 2, 3].map(() => { const c = document.createElement('canvas'); c.width = c.height = SIZE; return c.getContext('2d'); }), P = painter(seed), K = SIZE / 2 / PI;
    pages[0].setTransform(K, 0, 0, -K, SIZE / 2, SIZE / 2);
    pages[1].setTransform(SIZE, 0, 0, -K, 0, SIZE / 2);
    const clip = (g, x, y, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.restore(); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); };
    pages[2].save(); pages[3].save();
    make(P(pages[0], K, K, K), P(pages[1], SIZE, K, K),
      (side, back) => { const g = pages[2], x = side > 0 ? 256 : 0, y = back ? 256 : 0; clip(g, x, y, 256, 256); g.setTransform(128, 0, 0, -256, x + 128, y + 256); const p = P(g, 128, 256, 128); p.fill = (c) => { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = c; g.fillRect(x, y, 256, 256); g.restore(); }; return p; },
      (row) => { const g = pages[3], y = row * 128; clip(g, 0, y, 512, 128); g.setTransform(512, 0, 0, -64, 0, y + 64); const p = P(g, 512, 64, 64); p.fill = (c) => { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = c; g.fillRect(0, y, 512, 128); g.restore(); }; return p; });
    return pages.map((g) => g.canvas);
  }
  const mirror = (s, p) => p.map(([x, y]) => [x * s, y]);

  // All of them in the way of the black cat: one colour, and no more on it than it takes to know who it is.
  const bars = (p, list, c) => { for (const [x, w] of list) p.area([[x, -1.4], [x + w, -1.4], [x + w, 1.4], [x, 1.4]], c); };
  const ears = (ear, right, left) => { for (const [s, c] of [[-1, right], [1, left]]) for (const b of [false, true]) ear(s, b).fill(c); };
  const SKINS = {
    ha: () => paint(42, (head, body, ear, limb) => {
      const G = '#5d6779', W = '#f8f6f1';
      head.fill(G); for (const s of [1, -1]) head.area(mirror(s, [[0.06, 0.12], [0.16, 0.3], [0.42, 0.34], [0.72, 0.18], [0.98, -0.3], [1.1, -1], [0.6, -2.2], [-0.02, -2.4], [-0.02, 0]]), W);
      for (const s of [1, -1]) head.spot(s * 0.34, 0.56, 0.11, 0.075, W);
      body.fill(G); body.area([[0.86, -3.2], [1.1, -3.2], [1.1, 3.2], [0.86, 3.2], [0.8, 1.7], [0.9, 0], [0.8, -1.7]], W); for (const s of [1, -1]) body.area([[-0.1, s * 1.9], [0.82, s * 1.7], [1, s * 1.2], [1, s * 3.4], [-0.1, s * 3.4]], W);
      ears(ear, G, G); const tail = limb(0); tail.fill(G); bars(tail, [[0.6, 0.5]], W); limb(1).fill(W); limb(2).fill(W);
    }),
  };
  const made = new Map();
  window.CatSkins = { SIZE, has: (id) => id in SKINS, get(id) { if (!made.has(id)) made.set(id, SKINS[id]()); return made.get(id); } };
})();
