// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
// Hand-inked bubbles. The line has thick and thin parts (perfect-freehand) and is redrawn a few times a second,
// the way drawn animation keeps a held picture alive. Entrances and pops are timed with anime.js springs.
(function () {
  'use strict';
  const { sin, cos, PI, min, max, exp, abs, sign } = Math;
  const { getStroke } = window.PerfectFreehand, { animate, createTimeline, spring } = window.anime;
  const NS = 'http://www.w3.org/2000/svg', INK = '#1c211d', PAPER = '#fffefb';
  const PRESS = [0.065, 0.084, 0.032, 0.083, 0.067, 0.073, 0.069, 0.078, 0.067, 0.069, 0.032, 0.076, 0.065, 0.066]; // how unevenly the pen is held
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const layer = document.getElementById('ink');
  const add = (name, attrs, to) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); to.append(n); return n; };
  const f = (v) => v.toFixed(1);

  function smooth(pts) { // closed curve through the middles of its points
    let d = `M${f((pts[0][0] + pts[pts.length - 1][0]) / 2)} ${f((pts[0][1] + pts[pts.length - 1][1]) / 2)}`;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; d += `Q${f(p[0])} ${f(p[1])} ${f((p[0] + q[0]) / 2)} ${f((p[1] + q[1]) / 2)}`; });
    return d + 'Z';
  }
  // An egg drawn by hand: w, h outer size; take 0-2 is which of the three drawings; heavy is the pen.
  // box: a sheet with rounded corners instead of an egg.
  function egg(w, h, take, seed, heavy, box) {
    const ring = [], n = Math.round(max(18, min(box ? 72 : 44, (w + h) / 7))), wob = min(w, h) * 0.011 + 0.2, e = box ? 0.3 : 1 - 0.13 * min(1, max(0, w / h - 1.2)); // long ones are a little boxier
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * PI - 2.1, c = cos(a), s = sin(a), r = wob * (sin(a * 3 + seed + take * 1.7) + 0.6 * sin(a * 5 - seed * 2 + take * 2.9));
      ring.push([sign(c) * abs(c) ** e * (w / 2 + r), sign(s) * abs(s) ** e * (h / 2 + r), 0.45 + PRESS[i % PRESS.length] + 0.4 * sin(a - 0.5) + 0.06 * sin(a * 4 + seed)]);
    }
    const line = [...ring, ring[0], [ring[1][0] + 1, ring[1][1] - 1.4, 0.25], [ring[2][0] + 1.5, ring[2][1] - 2.6, 0.05]]; // the pen runs on past where it began
    return [smooth(ring), smooth(getStroke(line, { size: heavy, thinning: 0.72, smoothing: 0.6, streamline: 0.25, simulatePressure: false, last: true }))];
  }

  // One bubble. opt: w, h (fixed) or fit: element whose size it takes; heavy: pen; float: how far it drifts.
  function create(opt = {}) {
    const g = add('g', { class: 'bubble', style: 'display:none' }, layer);
    const fill = add('path', { fill: PAPER }, g), line = add('path', { fill: INK }, g);
    const seed = Math.random() * 9, size = { w: opt.w || 60, h: opt.h || 40 }, look = { k: 0, turn: 0 };
    const at = { x: 0, y: 0, vx: 0, vy: 0 };
    let t = Math.random() * 9, take = -1, open = false, drawn = '', run = null, fresh = true;
    const b = {
      at, look, size, get open() { return open; }, set box(v) { opt.box = v; drawn = ''; },
      show(delay = 0, bounce = 0.52) {
        open = true; fresh = true;
        if (run) run.pause();
        look.k = 0; look.turn = (Math.random() - 0.5) * 26;
        g.style.display = ''; if (opt.el) opt.el.hidden = false;
        run = animate(look, { k: 1, turn: 0, delay, ease: spring({ bounce: calm.matches ? 0 : bounce, duration: 430 }) });
      },
      // how: 'pop' bursts, anything else shrinks back to where it came from.
      hide(how, delay = 0) {
        if (!open) return;
        open = false;
        if (run) run.pause();
        const gone = () => { g.style.display = 'none'; if (opt.el) opt.el.hidden = true; };
        if (how === 'pop') { burst(at.x, at.y, size.w * look.k, size.h * look.k); gone(); look.k = 0; return; }
        run = animate(look, { k: 0, delay, duration: 170, ease: 'inBack(2)', onComplete: gone });
      },
      // Follows (x, y) loosely, like something light on a string.
      update(dt, x, y, grow = 1) {
        if (!open && look.k < 0.01) return;
        t += dt;
        const lazy = calm.matches ? 0 : opt.float === undefined ? 1 : opt.float;
        if (opt.fit && open) { const e = 1 - exp(-dt / 0.05); size.w += (opt.fit.offsetWidth - size.w) * e; size.h += (opt.fit.offsetHeight - size.h) * e; }
        const tx = x + sin(t * 1.05 + seed) * 4.5 * lazy, ty = y + sin(t * 1.6 + seed * 2) * 5 * lazy;
        if (fresh) { at.x = opt.from ? opt.from()[0] : x; at.y = opt.from ? opt.from()[1] : y + 30; at.vx = at.vy = 0; fresh = false; }
        for (let i = 0, n = Math.ceil(dt / 0.008); i < n; i++) {
          const h = dt / n;
          at.vx += (95 * (tx - at.x) - 9.5 * at.vx) * h; at.vy += (95 * (ty - at.y) - 9.5 * at.vy) * h;
          at.x += at.vx * h; at.y += at.vy * h;
        }
        const now = calm.matches ? 0 : Math.floor(t * 6.5) % 3, key = `${now}|${size.w | 0}|${size.h | 0}`;
        if (key !== drawn) { drawn = key; take = now; const [a, c] = egg(size.w, size.h, take, seed, opt.heavy || 3.4, opt.box); fill.setAttribute('d', a); line.setAttribute('d', c); }
        const speed = Math.hypot(at.vx, at.vy), stretch = min(0.12, speed / 5200), s = max(0.001, look.k * grow);
        const turn = look.turn + max(-6, min(6, at.vx * 0.018)) + sin(t * 1.2 + seed) * 1.2 * lazy;
        const m = `translate(${f(at.x)} ${f(at.y)}) rotate(${turn.toFixed(2)}) scale(${(s * (1 - stretch * 0.5)).toFixed(3)} ${(s * (1 + stretch)).toFixed(3)})`;
        g.setAttribute('transform', m);
        if (opt.el) opt.el.style.transform = `translate(${f(at.x)}px, ${f(at.y)}px) translate(-50%, -50%) rotate(${turn.toFixed(2)}deg) scale(${s.toFixed(3)})`;
      },
    };
    return b;
  }

  // The little ones that lead from the head to the bubble.
  function trail(sizes) {
    const list = sizes.map((d) => create({ w: d, h: d * 0.92, heavy: 1.5 + d * 0.05, float: 0.4 }));
    return {
      show() { list.forEach((b, i) => b.show(i * 70, 0.6)); },
      hide(how) { list.forEach((b) => b.hide(how === 'pop' ? 'fade' : how)); },
      update(dt, x0, y0, x1, y1) { list.forEach((b, i) => { const u = (i + 0.6) / (list.length + 0.35); b.update(dt, x0 + (x1 - x0) * u + sin(u * PI) * 7, y0 + (y1 - y0) * u); }); },
    };
  }

  // Popped: short pen strokes fly outwards and a few drops fall.
  function burst(x, y, w, h) {
    if (calm.matches) return;
    const g = add('g', { transform: `translate(${f(x)} ${f(y)})` }, layer), tl = createTimeline({ onComplete: () => g.remove() });
    const n = Math.round(max(9, min(18, (w + h) / 22)));
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * PI + 0.2, c = cos(a), s = sin(a), l = 9 + (i % 3) * 6, bit = i % 4 === 3;
      const o = { r: 0.94, l, k: 1 };
      const n1 = bit ? add('circle', { r: 3, fill: PAPER, stroke: INK, 'stroke-width': 1.8 }, g) : add('path', { fill: INK }, g);
      tl.add(o, {
        r: 1.24 + (i % 3) * 0.1, k: 0, duration: 330 + (i % 3) * 60, ease: 'outExpo',
        onUpdate: () => {
          const px = c * w / 2 * o.r, py = s * h / 2 * o.r;
          if (bit) { n1.setAttribute('cx', f(px)); n1.setAttribute('cy', f(py + (1 - o.k) * 16)); n1.setAttribute('r', f(3.4 * o.k)); return; }
          const stroke = getStroke([[px, py, 0.9], [px + c * l * o.k * 0.5, py + s * l * o.k * 0.5, 0.6], [px + c * l * o.k, py + s * l * o.k, 0.1]], { size: 5 * o.k + 0.5, thinning: 0.8, simulatePressure: false, last: true });
          n1.setAttribute('d', stroke.length > 3 ? smooth(stroke) : '');
        },
      }, 0);
    }
  }
  window.Bubble = { create, trail, burst, smooth, INK, PAPER };
})();
