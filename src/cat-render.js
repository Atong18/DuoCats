// Draws the cat with a signed-distance-field shader (WebGL2).
// View space: x right, y up the screen, z towards the viewer. 1 unit = 1 CSS px at scale 1.
(function () {
  'use strict';

  const CAPSULES = 23; // torso, neck, 4 x (upper, lower, paw), 8 tail segments, belly
  const VIEW = { left: 104, right: 104, up: 136, down: 64 }; // visible box around the root, in units

  const VERT = `#version 300 es
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2. - 1., 0., 1.);
  }`;

  // Pass 1: march one orthographic ray per pixel. For rays that miss, the smallest distance met
  // along the way is the 2D distance to the silhouette, which later gives the sticker border.
  const MARCH = `#version 300 es
  precision highp float;
  uniform vec4 uA[${CAPSULES}], uB[${CAPSULES}];
  uniform vec3 uHead, uSkull;
  uniform mat3 uHeadInv;
  uniform vec3 uEarL, uEarR, uEarRoot;
  uniform vec4 uEye;       // open, lookX, lookY, mode (0 ring, 1 happy, 2 dizzy, 3 screwed up)
  uniform vec4 uMood;      // hair on end, hissing, cross (lids slant inwards), wide eyes
  uniform vec3 uMelt;      // how far legs melt into the body, into each other, and the head into the neck
  uniform vec4 uFace;      // mouth open, spinner alpha, spinner phase, spiral phase
  uniform vec4 uBox;       // left, down, right, up of the cat with some room for its edge
  uniform vec4 uView;      // left, down (units), units per pixel, sin(elevation)
  uniform vec3 uLight;
  uniform vec3 uFur, uIris, uSheen;
  uniform vec3 uStripe, uPale, uFwd, uSide, uUp; // markings, and the body's own directions
  uniform int uTabby;
  uniform vec3 uEyeKind;  // 0 ring, 1 ring filled with uWhite, 2 dot with a glint, 4 large and dark in a ring of uWhite, 5 white under a heavy lid; pen width; size
  uniform vec3 uWhite;
  uniform vec4 uEarShape; // radius at the root and at the tip, how round the sides are, how flat it is
  uniform vec4 uSnout;    // y, how far it reaches, radius (0: none), how narrow
  uniform vec2 uEyeAt;    // azimuth and elevation of the eyes on the skull
  uniform vec3 uIris2, uThird, uNose; // the second eye, one more colour of the coat, the nose
  uniform int uCoat;      // which markings, see looks.js
  uniform float uTongue, uPupil, uFluff;
  uniform vec4 uInner, uBlush; // colour of the inside of the ears and of the cheeks, and how much of it
  uniform vec3 uEarFlat;
  uniform float uRump;
  uniform vec4 uPuff, uEyeForm; // eyes: wide for their height, slant, how far the lid hangs, a lash
  uniform vec2 uNoseSize;  // of a cat: width, height
  uniform vec3 uBead;     // size of a dog's nose, width of its smile; how high a cat's nose sits
  uniform vec4 uCheek;    // x, y, radius (0: none), depth
  layout(location = 0) out vec4 outColor;
  layout(location = 1) out vec4 outGeo;

  const float NEAR = 96., FAR = -96.;

  float smin(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.) / k;
    return min(a, b) - h * h * k * .25;
  }
  float cap(vec3 p, int i) {
    vec3 pa = p - uA[i].xyz, ba = uB[i].xyz - uA[i].xyz;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.);
    return length(pa - ba * h) - mix(uA[i].w, uB[i].w, h);
  }
  float ear(vec3 q, vec3 tip) {
    float s = sign(tip.x);
    vec3 base = vec3(s * uEarRoot.x, uEarRoot.yz);
    vec3 pa = q - base, ba = tip - base;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
    if (uEarFlat.x > 0.) { // a flat leaf: two circles, a large one at the root and a small one at the tip, and the straight sides that touch both
      float len = length(ba); vec3 up = ba / len, fw = vec3(s * uEarFlat.y, 0., 1.); fw = normalize(fw - up * dot(fw, up));
      vec2 c = vec2(dot(pa, cross(up, fw)), dot(pa, fw) / uEarFlat.x); float x = length(c), y = dot(pa, up);
      float b = (uEarShape.x - uEarShape.y) / len, a = sqrt(1. - b * b), k = a * y - b * x;
      vec2 way = k < 0. ? vec2(x, y) : k > a * len ? vec2(x, y - len) : vec2(a, b); // away from the nearest point, which is one unit of distance ...
      float d = k < 0. ? length(way) - uEarShape.x : k > a * len ? length(way) - uEarShape.y : a * x + b * y - uEarShape.x;
      way /= max(length(way), 1e-4);
      return d / max(length(vec2(way.x * length(vec2(c.x, c.y / uEarFlat.x)) / max(x, 1e-3), way.y)), 1.) * .97; // ... only as far as the ear is not flattened
    }
    vec3 d = pa - ba * h, f = vec3(uEarShape.w, 1., 1.);
    float l = length(d * f);
    return (l - mix(uEarShape.x, uEarShape.y, pow(h, uEarShape.z))) * .84 * l / max(length(d * f * f), 1e-3);
  }
  float skull(vec3 q) {
    float a = length(q / uSkull), b = length(q / (uSkull * uSkull));
    return a * (a - 1.) / max(b, 1e-4);
  }
  float round3(vec3 q) { // skull with cheeks
    float d = skull(q);
    if (uPuff.z > 0.) d = smin(d, length(vec3(abs(q.x) - uPuff.w, (q.y - uPuff.x) * 1.12, q.z - uPuff.y)) - uPuff.z, 4.);
    return uCheek.z < 1. ? d : smin(d, length(vec3(abs(q.x) - uCheek.x, q.y - uCheek.y, q.z - uCheek.w) * vec3(1., 1.1, 1.)) - uCheek.z, 8.);
  }
  float snout(vec3 q) { // a blunt cone in front of the skull
    vec3 a = vec3(q.x * uSnout.w, q.y - uSnout.x, q.z);
    float h = clamp(a.z / uSnout.y, .3, 1.);
    return (length(a - vec3(0., 0., h * uSnout.y)) - uSnout.z * mix(1.22, 1., h)) / uSnout.w;
  }
  vec3 noseAt() { return vec3(0., uSnout.x + uSnout.z * .5, uSnout.y + uSnout.z * .84); }
  float nose(vec3 q) { vec3 d = (q - noseAt()) / uBead.x; d.y += abs(d.x) * .16; return (length(d / vec3(3.9, 2.9, 2.7)) - 1.) * 2.7 * uBead.x; }
  // Hair on end: locks of uneven length that lean backwards. s: along the body, w: around it.
  float lock(float s, float w, float size) {
    float k = floor(s / size), f = s / size - k, row = floor(w + .5);
    float tip = f < .7 ? f / .7 : (1. - f) / .3, tall = .55 + .45 * fract(sin(k * 12.98 + row * 4.1) * 43.7);
    return tip * tip * tall * (.55 + .45 * cos((w - row) * 6.283));
  }
  float map(vec3 p) {
    float torso = smin(smin(cap(p, 0), cap(p, 1), 9.), cap(p, 22), 12.);
    float legs = 1e3;
    for (int i = 0; i < 4; i++) {
      float l = smin(cap(p, 2 + i * 3), cap(p, 3 + i * 3), 5.);
      legs = smin(legs, smin(l, cap(p, 4 + i * 3), 5.), uMelt.y);
    }
    float tail = 1e3;
    for (int i = 14; i < 22; i++) tail = min(tail, cap(p, i));
    if (uFluff > 0.) { float w = sin(p.x * .62 + p.y * .3) * sin(p.y * .58 - p.x * .22 + p.z * .3); torso -= uFluff * w; tail -= uFluff * w; }
    if (uMood.x > .02) {
      if (torso < 14.) { // only along the back
        vec3 a = uA[0].xyz, ba = uB[0].xyz - a; float l = length(ba), s = dot(p - a, ba) / max(l, 1.);
        vec3 o = p - a - ba * clamp(s / l, 0., 1.); float up = dot(o, uUp) / max(length(o), 1.);
        torso = (torso - uMood.x * smoothstep(.1, .75, up) * (1. + 8.5 * lock(60. - s, dot(o, uSide) / 9., 8.2)));
      }
      if (tail < 14.) {
        float best = 1e3, s = 0.; vec3 ax = vec3(1., 0., 0.);
        for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < best) { best = d; vec3 ba = uB[i].xyz - uA[i].xyz; float l = max(length(ba), .1); ax = ba / l; s = float(i - 14) * l + clamp(dot(p - uA[i].xyz, ax), 0., l); } }
        tail = (tail - uMood.x * (.8 + 7. * lock(s + 40., p.z / 8., 7.4)));
      }
    }
    vec3 q = uHeadInv * (p - uHead);
    float head = smin(round3(q), min(ear(q, uEarL), ear(q, uEarR)), uEarShape.w > 1.2 ? 2. : uEarFlat.x > 0. ? uEarFlat.z : 5.);
    if (uFluff > .6) head -= uFluff * .8 * smoothstep(2., -8., q.y) * smoothstep(14., 4., q.z) * sin(q.y * .55 + q.z * .2);
    if (uSnout.z > .5) head = min(smin(head, snout(q), 6.), nose(q));
    return min(min(smin(torso, legs, uMelt.x), smin(torso, tail, uRump)), smin(torso, head, uMelt.z));
  }

  // Which part a surface point belongs to: 0 torso, 1 head, 2-5 legs, 6 tail.
  float part(vec3 p) {
    float best = min(min(cap(p, 0), cap(p, 1)), cap(p, 22)), id = 0.;
    vec3 q = uHeadInv * (p - uHead);
    float d = min(round3(q), min(ear(q, uEarL), ear(q, uEarR)));
    if (uSnout.z > .5) d = min(d, snout(q));
    if (d < best) { best = d; id = 1.; }
    for (int i = 2; i < 22; i++) {
      d = cap(p, i);
      if (d < best) { best = d; id = i < 14 ? float(2 + (i - 2) / 3) : 6.; }
    }
    return id;
  }

  float line(float d) { return clamp(.5 - d / uView.z, 0., 1.); }
  float inner(vec3 q, vec3 tip) { // the inside of a standing ear
    float side = sign(tip.x);
    vec3 pa = q - vec3(side * uEarRoot.x, uEarRoot.yz), ba = tip - vec3(side * uEarRoot.x, uEarRoot.yz);
    float len = length(ba), h = dot(pa, ba) / dot(ba, ba), r = mix(uEarShape.x, uEarShape.y, pow(clamp(h, 0., 1.), uEarShape.z));
    vec3 d = pa - ba * h, up = ba / len, fw = vec3(side * .3, 0., 1.); fw = normalize(fw - up * dot(fw, up));
    float a = abs(dot(d, cross(up, fw))), y = h * len, wide = r * .74, high = .8 * len;
    float tri = (a / wide + (y - .16 * len) / high - 1.) / length(vec2(1. / wide, 1. / high)); // two slanting sides
    return max(length(max(vec2(tri + 1.6, .2 * len - y + 1.6 - a * .22), 0.)) - 1.6 + min(max(tri + 1.6, .2 * len - y + 1.6 - a * .22), 0.), r * .2 - dot(d, fw));
  }
  float blob(vec2 v, vec2 at, vec2 size) { return (length((v - at) / size) - 1.) * min(size.x, size.y); }

  // The painted coat at this point.

  // Flat markings of the other coats. On the head: s in skull radii and t, the way around it (0 the face, 1.57 the side);
  // on the body: along it in units, around it in radii.
  vec3 markings(vec3 p, vec3 q, float id) {
    float ears = min(ear(q, uEarL), ear(q, uEarR));
    if (id == 1.) {
      vec3 s = q / uSkull; float x = abs(s.x), y = s.y, t = atan(x, s.z), U = uSkull.y * .8; bool isEar = uEarShape.z < .9 ? ears < 1.5 : ears < round3(q) - .4; // hanging ears lie on the head
      bool muzzle = uSnout.z > .5 && snout(q) < round3(q) - .2;
      if (uCoat == 4) { // dark in the middle of the face
        float d = length(vec2(s.x * .92, (s.y + .3) * .86));
        return mix(uFur, uStripe, isEar ? 1. : q.z > -4. ? line((d - .62) * 17.) : 0.);
      }
      if (uCoat == 5) { // shiba: pale cheeks, muzzle and two dots over the eyes
        if (isEar) return uFur;
        float low = max(s.y + .16 - .5 * smoothstep(.34, .95, x), (-2. - q.z) / 17. + .55 * s.y + .16), dots = blob(vec2(x, s.y), vec2(.33, .42), vec2(.13, .09)) + step(q.z, 0.);
        return mix(uFur, uPale, muzzle ? line((s.y - .02) * 17.) : line(min(low, dots) * 17.));
      }
      if (uCoat == 6) { // corgi: a blaze that widens into a white muzzle and chin, and two white brows
        if (isEar) return uFur;
        float blaze = x - .12 - .05 * smoothstep(.2, .8, y) - .62 * smoothstep(.2, -.46, y), chin = y + .47 + .3 * smoothstep(.8, 1.4, t);
        vec2 b = vec2(x - .37, y - .3); b = vec2(b.x * .97 - b.y * .24, b.y * .97 + b.x * .24);
        return muzzle ? uPale : mix(uFur, uPale, line(min(min(max(blaze, -s.z), chin), blob(b, vec2(0.), vec2(.15, .1)) + step(q.z, 0.)) * U));
      }
      if (uCoat == 7) { // husky: a white heart of a face under a dark cap
        if (isEar) return uFur;
        float heart = mix(-.1, .37, smoothstep(.02, .3, t)) - .62 * smoothstep(.62, 1.35, t);
        float brow = blob(vec2(x, y), vec2(.36, .5), vec2(.13, .085)) + step(q.z, 0.);
        return muzzle ? mix(uFur, uPale, line(max(y + .14, .0) * U - x * 26. + 1.)) : mix(uFur, uPale, line(min(y - heart, brow) * U));
      }
      if (uCoat == 8) { // golden: paler towards the muzzle and the chin
        if (isEar) return uStripe;
        return mix(uFur, uPale, muzzle ? 1. : smoothstep(.12, -.12, y + .3 * smoothstep(.45, 1.15, t) + .12));
      }
      if (uCoat == 12) return mix(uFur, uPale, isEar ? .5 : smoothstep(-.45, -.95, y) * .9);
      return uFur;
    }
    if (id == 6.) {
      float best = 1e3, at = 0.;
      for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < best) { best = d; vec3 ba = uB[i].xyz - uA[i].xyz; at = (float(i - 14) + clamp(dot(p - uA[i].xyz, ba) / max(dot(ba, ba), .01), 0., 1.)) / 8.; } }
      if (uCoat == 4) return uStripe;
      if (uCoat == 5 || uCoat == 7) return mix(uFur, uPale, smoothstep(.62, .64, at));
      if (uCoat == 6) return uFur;
      if (uCoat == 8) return mix(uFur, uPale, smoothstep(.35, .95, at));
      if (uCoat == 12) return mix(uFur, uPale, smoothstep(.5, 1., at) * .8);
      return uFur;
    }
    if (id > 1.) {
      int leg = 2 + (int(id) - 2) * 3; bool front = id < 3.5;
      float high = cap(p, leg) - min(cap(p, leg + 1), cap(p, leg + 2)); // above 0: below the elbow
      float foot = cap(p, leg + 2) - min(cap(p, leg), cap(p, leg + 1));
      if (uCoat == 4) return mix(uFur, uStripe, line(1. - high));
      if (uCoat == 5) return mix(uFur, uPale, line(foot + 1.4));
      if (uCoat == 6 || uCoat == 7) return front ? uPale : mix(uFur, uPale, line(-high + 1.));
      if (uCoat == 8) return mix(uFur, uPale, smoothstep(2., -3., foot) * .8);
      return uFur;
    }
    vec3 a = uA[0].xyz, ba = uB[0].xyz - a; float len = length(ba), s = dot(p - a, ba) / max(len, .1);
    vec3 o = p - a - ba * clamp(s / max(len, .1), 0., 1.); float r = mix(uA[0].w, uB[0].w, clamp(s / max(len, .1), 0., 1.)), up = dot(o, uUp) / r, side = dot(o, uSide) / r;
    float chest = dot(p - uB[0].xyz, uFwd) / uB[0].w;
    if (uCoat == 5) return mix(uFur, uPale, max(line((up + .72) * r), smoothstep(.58, .64, chest) * line((up - .3) * r)));
    if (uCoat == 6) return mix(uFur, uPale, max(line((up + .42) * r), line((.34 - chest + .3 * max(up, 0.)) * uB[0].w)));
    if (uCoat == 7) return mix(uFur, uPale, max(line((up + .3) * r), line((.42 - chest + .5 * max(up, 0.)) * uB[0].w)));
    if (uCoat == 8) return mix(uFur, uPale, max(smoothstep(-.3, -.7, up), smoothstep(.3, .75, chest) * smoothstep(.9, .3, up)));
    if (uCoat == 12) return mix(uFur, uPale, smoothstep(.1, -.8, up) * .9);
    return uFur;
  }

  // The ginger's: uTabby says which: 1 brow, 2 back, 4 tail, 8 muzzle, 16 belly and feet, 32 nose.
  bool has(int bit) { return (uTabby & bit) > 0; }
  vec3 tabby(vec3 p, vec3 q, float id) {
    if (id == 1.) {
      vec3 s = q / uSkull;
      if (has(8) && q.z > 0. && min(length(vec2((abs(s.x) - .16) / .27, (s.y + .55) / .27)), 9.) < 1.) return uPale;
      if (has(1) && s.y > .42 && q.z > -7. && min(ear(q, uEarL), ear(q, uEarR)) > 1.2) {
        float x = abs(q.x), top = smoothstep(.42, .68, s.y);
        if (x < 1.5 * top || abs(x - 5.6) < 1.4 * top * step(.5, s.y)) return uStripe;
      }
      return uFur;
    }
    if (id == 6.) {
      if (!has(4)) return uFur;
      float best = 1e3; int k = 14;
      for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < best) { best = d; k = i; } }
      return k == 17 || k == 19 || k == 21 ? uStripe : uFur;
    }
    if (id > 1.) {
      int leg = 2 + (int(id) - 2) * 3;
      return has(16) && cap(p, leg + 2) < min(cap(p, leg), cap(p, leg + 1)) - .6 ? uPale : uFur;
    }
    vec3 a = uA[0].xyz, ba = uB[0].xyz - a;
    float len = length(ba), h = dot(p - a, ba) / max(dot(ba, ba), 1e-4), r = mix(uA[0].w, uB[0].w, clamp(h, 0., 1.));
    vec3 out3 = p - a - ba * clamp(h, 0., 1.);
    float up = dot(out3, uUp) / r;
    if (has(16) && dot(p - uB[0].xyz, uFwd) > uB[0].w * .62 && up < .3) return uPale;
    if (!has(2)) return uFur;
    float along = h * len; // three bars over the back
    for (int i = 0; i < 3; i++) if (abs(along - (float(i) * 9.5 - 5.)) < 2.1 * smoothstep(.28, .8, up)) return uStripe;
    return uFur;
  }


  // Flat coordinates (in units) around a point of the skull given by azimuth and elevation.
  // Measured on screen and only squeezed sideways as the spot turns away, so features stay upright like ink on a sticker.
  bool decal(vec3 q, float az, float el, out vec2 e);
  bool spot(vec3 q, vec3 c, vec3 out3, out vec2 e) {
    mat3 toView = transpose(uHeadInv);
    vec3 n = toView * normalize(out3);
    vec2 d = (toView * (q - c)).xy;
    vec2 u = (toView * vec3(0., 1., 0.)).xy;
    u = length(u) > .05 ? normalize(u) : vec2(0., 1.);
    vec2 r = vec2(u.y, -u.x);
    float side = dot(n.xy, r);
    e = vec2(dot(d, r) / max(sqrt(1. - side * side), .16), dot(d, u));
    return n.z > .02 && dot(e, e) < 230.;
  }
  bool decal(vec3 q, float az, float el, out vec2 e) {
    vec3 c = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
    return spot(q, c * uSkull, c / uSkull, e);
  }
  // Where the mouth is: on the face, or below the tip of the snout.
  bool lips(vec3 q, out vec2 e) {
    if (uSnout.z < .5) return decal(q, uEye.y * .5, -.5, e);
    bool ok = spot(q, vec3(0., uSnout.x - uSnout.z * .27, uSnout.y + uSnout.z * .92), vec3(0., -.12, 1.), e);
    e.y += 1.2;
    return ok;
  }

  vec3 face(vec3 q, vec3 col) {
    vec2 e;
    if (uBlush.a > 0.) for (int s = -1; s <= 1; s += 2) if (decal(q, (uEyeAt.x + .29) * float(s) + uEye.y * .6, uEyeAt.y - .3, e)) col = mix(col, uBlush.rgb, uBlush.a * (1. - smoothstep(.45, 1., length(e / vec2(4.6, 2.9)))));
    if (skull(q) < 2.4 + max(0., uMelt.z - 10.) * .6 + uPuff.z * .4) for (int s = -1; s <= 1; s += 2) {
      if (!decal(q, uEyeAt.x * float(s) + uEye.y, uEyeAt.y + uEye.z, e)) continue;
      vec3 iris = s < 0 ? uIris2 : uIris;
      float open = uEye.x, a = 0.;
      if (uEye.w > 2.5) { // > <
        vec2 g = vec2(3.4 - e.x * float(s), abs(e.y)), k = vec2(.86, .51);
        a = line(length(g - k * clamp(dot(g, k), 0., 7.2)) - .95);
      } else if (uEye.w > 1.5) {
        float l = length(e), turnAt = atan(e.y, e.x) * float(s) / 6.28318;
        float d = abs(fract(l / 2.9 - turnAt + uFace.w) - .5) * 2.9;
        a = line(max(d - .62, l - 6.2));
      } else if (uEye.w > .5 || open < .2) {
        float up = uEye.w > .5 ? -1. : 1.;
        float y = up * e.y + 2.4 - e.x * e.x * .1;
        float across = abs(y) / sqrt(1. + .04 * e.x * e.x);
        a = line(length(vec2(max(abs(e.x) - 4., 0.), across)) - .8);
      } else {
        vec2 g = vec2(e.x, e.y / open);
        float l = max(length(g), 1e-3);
        float grad = max(length(vec2(g.x, g.y / open) / l), .2), R = 4.4 * uEyeKind.z * (1. + .24 * uMood.w);
        float lid = uMood.z > .02 ? (e.y - mix(6., .9, uMood.z) + e.x * float(s) * -.55 * uMood.z) * .87 : -9.; // slants down towards the nose
        if (uEyeKind.x > 3.5) { // with a drawn upper lid: 4 a dark eye in a ring of colour, 5 a white one with a large pupil
          float c = cos(uEyeForm.y * float(s)), k = sin(uEyeForm.y * float(s)); vec2 f = vec2(e.x * c + e.y * k, e.y * c - e.x * k), n = f / vec2(uEyeForm.x, open);
          float m = max(length(n), 1e-3), slope = max(length(vec2(n.x / uEyeForm.x, n.y / open) / m), .2), out2 = n.x * float(s) / R;
          float cut = f.y - R * mix(1.4 - uEyeForm.z * 1.6, 1.4, uMood.w), seen = lid > -8. ? line(lid) : 1., ball = max((m - R) / slope, cut), pen = uEyeKind.y * mix(.75, 1.7, smoothstep(-.3, .8, n.y / R));
          float edge = max((m - R) / slope - pen, cut - pen);
          if (uEyeForm.w > 0.) { vec2 w = f - vec2(float(s) * R * .82 * uEyeForm.x, R * .5); float a2 = clamp(w.x * float(s), 0., 2.6 * uEyeForm.w); edge = min(edge, length(w - vec2(a2 * float(s), a2 * .75)) - .75 + a2 * .16); }
          col = mix(col, iris, line(edge) * seen);
          if (uEyeKind.x > 4.5) {
            vec2 b = f - vec2(-float(s) * .14, .02) * R;
            col = mix(col, uWhite, line(ball) * seen); col = mix(col, iris, line(max(length(b / vec2(1., open)) - R * uPupil * (1. - .25 * uMood.w), cut)) * seen);
          } else { col = mix(col, uWhite, line(ball + .15) * seen); col = mix(col, iris, line(max((m - R * uPupil * (1. - .4 * uMood.w)) / slope, cut)) * seen); }
          if (open > .5) { float g2 = uEyeKind.x > 4.5 ? .24 : .27; col = mix(col, vec3(1.), min(line(max(length(e - vec2(-.24, .3 * open) * R) - g2 * R, cut)), seen)); col = mix(col, vec3(1.), line(length(e - vec2(.3, -.34 * open) * R) - .12 * R)); }
        } else if (uEyeKind.x > 2.5) { // 3: the black cat's eye on a coat of any colour, a thin ring on black of its own
          float seen = lid > -8. ? line(lid) : 1.;
          col = mix(col, vec3(.043, .04, .043), min(line((l - R) / grad - uEyeKind.y - .55), seen));
          col = mix(col, uWhite, min(line(abs(l - R) / grad - uEyeKind.y), seen));
          if (uMood.w > .3) col = mix(col, uWhite, line((l - 1.5) / grad));
        } else if (uEyeKind.x > 1.5) {
          a = line((l - R) / grad);
          if (lid > -8.) a = min(a, line(lid)); col = mix(col, iris, a); a = 0.;
          if (open > .5) { col = mix(col, uWhite, line(length(e - vec2(-1.2, 1.6 * open) * uEyeKind.z) - 1.25 * uEyeKind.z)); col = mix(col, uWhite, line(length(e - vec2(1.5, -1.5 * open) * uEyeKind.z) - .6 * uEyeKind.z)); }
        } else {
          if (uEyeKind.x > .5) { col = mix(col, uWhite, line((l - R) / grad)); }
          a = line(max(abs(l - R) / grad - uEyeKind.y, lid));
          if (uMood.z > .02) a = max(a, line(max(abs(lid) - uEyeKind.y, (l - R) / grad - uEyeKind.y)));
          if (uMood.w > .3) a = max(a, line((l - 1.5) / grad)); // a small pupil: startled
        }
      }
      col = mix(col, iris, a);
    }
    if (uSnout.z > .5) { // a wet nose, and a mouth that always smiles a little
      if (spot(q, vec3(0., uSnout.x - uSnout.z * .27, uSnout.y + uSnout.z * .92), vec3(0., -.1, 1.), e) && uBead.y > .05 && uFace.x < .1 && uMood.y < .05) {
        vec2 t = vec2(abs(e.x), e.y - .4 + (uBead.x - 1.) * 1.2) / uBead.y;
        col = mix(col, uNose, line((max(abs(length(t - vec2(2.5, 1.)) - 2.5) - .5 / uBead.y, t.y - 1.)) * uBead.y));
      }
      if (uTongue > .03 && lips(q, e)) { // panting
        float l = 5.4 * uTongue; vec2 t = vec2(e.x, e.y + 1. + clamp(-(e.y + 1.), 0., l - 2.3));
        col = mix(col, uNose, line(length(e * vec2(1., 1.5)) - 2.9)); col = mix(col, vec3(.95, .5, .52), line(length(t) - 2.4)); col = mix(col, vec3(.8, .34, .4), line(max(abs(e.x) - .34, max(e.y + .6, -e.y - l * .75))));
      }
      col = mix(col, uNose, line(nose(q) - .15));
      col = mix(col, vec3(1.), .75 * line(length((q - noseAt() - vec3(-1.1, 1.3, 2.)).xy) - .75) * step(nose(q), .3));
    } else if ((uTabby & 32) > 0 && decal(q, uEye.y * .5, uBead.z, e)) { // nose and a short lip line
      vec2 t = vec2(abs(e.x), e.y) / uNoseSize; t.y += (uNoseSize.y - 1.) * .4;
      float tri2 = max(dot(t - vec2(2.5, 1.), normalize(vec2(1.6, -2.3))), t.y - 1.3) - .5;
      col = mix(col, uNose, line(tri2));
      t = vec2(abs(e.x), e.y);
      if (uFace.x < .1) col = mix(col, uCoat > 1 ? vec3(.33, .26, .25) : uIris, line(min(max(abs(length(t - vec2(2., -2.8)) - 2.) - .42, e.y + 2.7), 9.)));
    }
    float hiss = uMood.y;
    if (hiss > .05 && lips(q, e)) { // wide open, with four teeth
      vec2 m = e + vec2(0., .6 + hiss), size = vec2(5.6, 5. * hiss + .4);
      float d = (length(m / size) - 1.) * min(size.x, size.y);
      col = mix(col, vec3(.55, .13, .19), line(d));
      col = mix(col, vec3(.90, .45, .50), line(max(d + .5, length((m + vec2(0., size.y * .72)) / vec2(3.6, 2.6)) * 2.6 - 2.6)));
      vec2 t = vec2(abs(m.x) - 2.9, m.y);
      float up = max(max(t.y - size.y * .84, -t.y + size.y * .84 - 3.4 * hiss), abs(t.x) - 1.15 * clamp((t.y - size.y * .84 + 3.4 * hiss) / 3.4, 0., 1.));
      float low = max(max(-t.y - size.y * .74, t.y + size.y * .74 - 2. * hiss), abs(t.x + .5) - .85 * clamp(1. - (t.y + size.y * .74) / 2., 0., 1.));
      col = mix(col, vec3(1., .99, .95), line(min(up, low)));
    }
    float mouth = hiss > .05 ? 0. : uFace.x;
    if (mouth > .05 && lips(q, e)) {
      float more = max(mouth - 1., 0.); // beyond 1 it is all mouth
      vec2 m = e + vec2(0., mouth - more * 1.9);
      vec2 size = vec2(1.6 + mouth + more * 1.9, 3.4 * mouth - more * 1.5);
      float d = (length(m / size) - 1.) * min(size.x, size.y);
      vec3 inside = vec3(.86, .36, .42);
      col = mix(col, mix(inside, vec3(.45, .1, .16), min(more * 2., 1.)), line(d));
      if (more > .05) col = mix(col, vec3(.93, .47, .52), line(max(d + .4, (length((m + vec2(0., size.y * .8)) / vec2(size.x * .8, size.y * .62)) - 1.) * 3.)));
    }
    if (uFace.y > .01 && decal(q, uEye.y * .5, .8, e)) {
      float a = atan(e.y, e.x), k = floor(a / .7854 + .5), b = k * .7854;
      vec2 t = vec2(cos(b), sin(b));
      float along = clamp(dot(e, t), 4.6, 7.2);
      float d = length(e - t * along) - 1.15;
      float glow = fract(k / 8. + uFace.z);
      col = mix(col, vec3(mix(.2, 1., glow * glow)), line(d) * uFace.y);
    }
    return col;
  }

  float shadow(vec2 v) {
    float s = uView.w, c = sqrt(1. - s * s);
    vec3 g = vec3(v, -v.y / s * c); // the point of the ground plane under this pixel
    if (abs(g.z) > 110.) return 0.;
    float res = 1., t = 1.5;
    for (int i = 0; i < 18; i++) {
      float d = map(g + uLight * t);
      res = min(res, .5 + d / (5. + t * .42));
      if (res <= 0. || t > 90.) break;
      t += clamp(d, 2.5, 14.);
    }
    res = clamp(res, 0., 1.);
    return 1. - res * res * (3. - 2. * res);
  }

  void main() {
    vec2 v = uView.xy + gl_FragCoord.xy * uView.z;
    if (any(lessThan(v, uBox.xy)) || any(greaterThan(v, uBox.zw))) { // nothing here but perhaps its shadow
      outColor = vec4(uFur, 0.);
      outGeo = vec4(0., 0., 1., v.y < 44. && v.y > -46. ? shadow(v) : 0.);
      return;
    }
    // Spikes are steeper than a distance may be, so the ray goes in smaller steps past them.
    float z = NEAR, best = 1e3, bestZ = 0., pace = uMood.x > .02 ? .5 : uFluff > 0. ? .7 : .82;
    bool hit = false;
    for (int i = 0; i < 96; i++) {
      float d = map(vec3(v, z));
      if (d < best) { best = d; bestZ = z; }
      if (d < .03) { hit = true; break; }
      z -= d * pace;
      if (z < FAR) break;
    }
    if (!hit && best < 9.) { // sharpen the closest approach
      float w = best * .6;
      for (int i = 0; i < 5; i++) {
        float a = map(vec3(v, bestZ + w)), b = map(vec3(v, bestZ - w));
        if (a < best) { best = a; bestZ += w; } else if (b < best) { best = b; bestZ -= w; }
        w *= .5;
      }
    }
    vec3 col = uFur;
    if (hit) {
      best = 0.;
      vec3 p = vec3(v, z);
      vec3 q = uHeadInv * (p - uHead);
      // A trace of light from above keeps the black from looking like a hole.
      vec2 h = vec2(.6, -.6);
      vec3 n = normalize(h.xyy * map(p + h.xyy) + h.yyx * map(p + h.yyx) + h.yxy * map(p + h.yxy) + h.xxx * map(p + h.xxx));
      col += uSheen * pow(clamp(dot(n, normalize(vec3(-.45, .8, .35))), 0., 1.), 2.2);
      if (uCoat == 1) col = tabby(p, q, part(p)); else if (uCoat > 1) col = markings(p, q, part(p));
      if (uInner.a > 0. && part(p) == 1.) col = mix(col, uInner.rgb, uInner.a * max(line(inner(q, uEarL)), line(inner(q, uEarR))));
      if (q.z > 0. && (skull(q) < 2.4 + max(0., uMelt.z - 10.) * .6 + uPuff.z * .7 || uSnout.z > .5 && snout(q) < 4.5 * uBead.x)) col = face(q, col);
    }
    float dep = clamp((z - FAR) / (NEAR - FAR), 0., 1.) * 255.;
    float sh = hit ? part(vec3(v, z)) / 255. : best > .5 ? shadow(v) : 1.; // the fourth channel holds the part inside the cat
    outColor = vec4(col, hit ? 1. : clamp(1. - best / uView.z, 0., 1.));
    outGeo = vec4(floor(dep) / 255., fract(dep), min(best / 12., 1.), sh);
  }`;

  // Pass 2: shadow, sticker border, fur, and thin lines where one body part overlaps another.
  const COMPOSE = `#version 300 es
  precision highp float;
  uniform sampler2D uColor, uGeo;
  uniform float uPx;       // units per pixel
  uniform vec3 uBorder, uRim;
  uniform float uBorderWidth, uShadow;
  uniform vec3 uMouth;     // where a dog's mouth is, in pixels, and how far around it no line may run across
  uniform vec4 uLine;      // a contour for light coats, which would drown in the white edge
  out vec4 frag;
  float depthOf(vec4 g) { return (g.r * 255. + g.g) / 255. * 192.; }
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), top = textureSize(uGeo, 0) - 1;
    vec4 c = texelFetch(uColor, at, 0), g = texelFetch(uGeo, at, 0);
    float m = g.b * 12.;
    vec4 o = vec4(0., 0., 0., g.a * uShadow); // premultiplied from here on
    float border = clamp(.5 - (m - uBorderWidth) / uPx, 0., 1.);
    o = mix(o, vec4(uBorder, 1.), border);
    if (uLine.a > 0.) o = mix(o, vec4(uLine.rgb, 1.), clamp(.5 - (m - uLine.a) / uPx, 0., 1.));
    vec3 fur = c.rgb;
    if (c.a > .99) {
      // Where one part ends in front of another, draw a hairline that thins out as the two melt together.
      float here = depthOf(g), id = floor(g.a * 255. + .5), rim = 0., inside = 0.;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * .3927;
        vec2 dir = vec2(cos(a), sin(a)) / uPx;
        inside += step(texelFetch(uGeo, clamp(at + ivec2(round(dir * 4.)), ivec2(0), top), 0).b, 0.);
        vec4 f = texelFetch(uGeo, clamp(at + ivec2(round(dir * 2.2)), ivec2(0), top), 0);
        if (f.b > 0.) continue;
        bool other = floor(f.a * 255. + .5) != id;
        float gap = here - depthOf(f);
        float w = 1.05 * (other ? smoothstep(2.2, 7., gap) : smoothstep(7., 13., gap));
        for (int j = 1; j <= 5; j++) {
          float d = float(j) * .22;
          if (d > w) break;
          vec4 n = texelFetch(uGeo, clamp(at + ivec2(round(dir * d)), ivec2(0), top), 0);
          if (n.b <= 0. && here - depthOf(n) > max(1.6, gap * .5)) { rim = 1.; break; }
        }
      }
      if (uMouth.z > 0.) rim *= smoothstep(.75, 1.1, length(gl_FragCoord.xy - uMouth.xy) / uMouth.z);
      fur = mix(fur, uRim, rim * smoothstep(.6, .85, inside / 16.));
    } else if (m < 3.) {
      // Pinholes between the legs would read as specks: fill them in.
      float around = 0.;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * .3927;
        around += step(texelFetch(uGeo, clamp(at + ivec2(round(vec2(cos(a), sin(a)) * 3.4 / uPx)), ivec2(0), top), 0).b, 0.);
      }
      if (around > 13.5) c.a = 1.;
    }
    o = mix(o, vec4(fur, 1.), c.a);
    frag = o;
  }`;

  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);

  function createRenderer(canvas, who) {
    const coatOf = (q) => (typeof q === 'string' ? window.CatLooks.coat(q) : q); // see looks.js
    let C = coatOf(who);
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error('WebGL2 is not available');

    function program(frag) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const at = {};
      return { p, u: (n) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(p, n))) };
    }
    const march = program(MARCH);
    const compose = program(COMPOSE);
    const vao = gl.createVertexArray();
    const fbo = gl.createFramebuffer();
    const tex = [gl.createTexture(), gl.createTexture()];
    const flat = gl.createTexture(); // composed picture before it is averaged down
    const flatFbo = gl.createFramebuffer();
    let width = 0;
    let height = 0;

    let ss = 0;

    function resize(w, h, k) {
      if (w === width && h === height && k === ss) return;
      if (w !== width || h !== height) { canvas.width = w; canvas.height = h; }
      width = w;
      height = h;
      ss = k;
      const attach = (t, slot) => {
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w * k, h * k, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + slot, gl.TEXTURE_2D, t, 0);
      };
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      tex.forEach(attach);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, flatFbo);
      attach(flat, 0);
    }

    // shape: result of CatPose.solve. ppu: device pixels per unit. fx, fy: sub-pixel shift.
    // samples: 2 draws at double size and averages, 1 is for slow graphics chips.
    function render(shape, ppu, fx, fy, samples = 2, ground = 1) {
      resize(Math.ceil((VIEW.left + VIEW.right) * ppu), Math.ceil((VIEW.up + VIEW.down) * ppu), samples);
      gl.bindVertexArray(vao);
      gl.viewport(0, 0, width * ss, height * ss);
      gl.disable(gl.BLEND);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.useProgram(march.p);
      const box = [1e3, 1e3, -1e3, -1e3], grow = (x, y, r) => { box[0] = Math.min(box[0], x - r); box[1] = Math.min(box[1], y - r); box[2] = Math.max(box[2], x + r); box[3] = Math.max(box[3], y + r); };
      for (const q of [shape.a, shape.b]) for (let i = 0; i < q.length; i += 4) grow(q[i], q[i + 1], q[i + 3] + 10);
      grow(shape.head[0], shape.head[1], 40);
      for (const e of [shape.earL, shape.earR]) { const t = shape.onHead(e); grow(t[0], t[1], 14); }
      gl.uniform4fv(march.u('uBox'), box);
      gl.uniform4fv(march.u('uA'), shape.a);
      gl.uniform4fv(march.u('uB'), shape.b);
      gl.uniform3fv(march.u('uHead'), shape.head);
      gl.uniform3fv(march.u('uSkull'), shape.skull);
      gl.uniformMatrix3fv(march.u('uHeadInv'), false, shape.headInv);
      gl.uniform3fv(march.u('uEarRoot'), shape.ear);
      gl.uniform3fv(march.u('uEarL'), shape.earL);
      gl.uniform3fv(march.u('uEarR'), shape.earR);
      gl.uniform4fv(march.u('uEye'), shape.eye);
      gl.uniform4fv(march.u('uFace'), shape.face);
      gl.uniform4fv(march.u('uMood'), shape.mood);
      gl.uniform3fv(march.u('uMelt'), shape.melt);
      gl.uniform3fv(march.u('uLight'), shape.light);
      // The canvas is anchored at its top, so measure the bottom edge from there.
      gl.uniform4f(march.u('uView'), -VIEW.left - (fx || 0) / ppu, VIEW.up - height / ppu + (fy || 0) / ppu, 1 / ppu / ss, shape.sinE);
      gl.uniform3fv(march.u('uFur'), hex(C.fur));
      gl.uniform1i(march.u('uCoat'), C.kind || 0);
      gl.uniform1i(march.u('uTabby'), C.kind === 1 ? 7 : C.nose ? 32 : 0);
      gl.uniform3fv(march.u('uThird'), hex(C.third || C.fur));
      gl.uniform3fv(march.u('uNose'), hex(C.nose || '#1f1613'));
      gl.uniform3fv(march.u('uIris2'), hex(C.eye2 || C.eye));
      gl.uniform4fv(march.u('uSnout'), shape.snout);
      gl.uniform2fv(march.u('uEyeAt'), shape.eyeAt);
      gl.uniform1f(march.u('uTongue'), Math.max(shape.tongue, shape.eye[0] > 0.3 && shape.face[0] < 0.05 && shape.mood[1] < 0.05 && shape.mood[2] < 0.1 ? C.tongue || 0 : 0));
      gl.uniform1f(march.u('uPupil'), C.pupil || 1.75);
      gl.uniform1f(march.u('uFluff'), C.fluff || 0);
      gl.uniform3fv(march.u('uEarFlat'), shape.earFlat); gl.uniform1f(march.u('uRump'), shape.rump); gl.uniform4fv(march.u('uPuff'), shape.puff); gl.uniform4fv(march.u('uEyeForm'), C.eyes || [1, 0, 0, 0]); gl.uniform2fv(march.u('uNoseSize'), C.noseSize || [1, 1]);
      gl.uniform4fv(march.u('uInner'), [...hex(C.inner || C.fur), C.inner ? 1 : 0]);
      gl.uniform4fv(march.u('uBlush'), [...hex(C.blush || C.fur), C.blush ? C.blushed || 0.5 : 0]);
      gl.uniform3fv(march.u('uBead'), [C.bead || 1, C.smile === undefined ? 1 : C.smile, C.noseAt || -0.3]);
      gl.uniform3fv(march.u('uEyeKind'), C.look || [0, 0.74, 1]);
      gl.uniform3fv(march.u('uWhite'), hex(C.white || '#ffffff'));
      gl.uniform3fv(march.u('uStripe'), hex(C.stripe || C.fur));
      gl.uniform3fv(march.u('uPale'), hex(C.pale || C.fur));
      for (const [n, v] of [['uFwd', shape.fwd], ['uSide', shape.side], ['uUp', shape.up]]) gl.uniform3fv(march.u(n), v);
      gl.uniform4fv(march.u('uEarShape'), shape.earShape);
      gl.uniform4fv(march.u('uCheek'), shape.cheek);
      gl.uniform3f(march.u('uSheen'), 0, 0, 0);
      gl.uniform3fv(march.u('uIris'), hex(C.eye));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, flatFbo);
      gl.useProgram(compose.p);
      tex.forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t);
      });
      gl.uniform1i(compose.u('uColor'), 0);
      gl.uniform1i(compose.u('uGeo'), 1);
      gl.uniform1f(compose.u('uPx'), 1 / ppu / ss);
      gl.uniform3f(compose.u('uMouth'), ((VIEW.left + shape.mouthAt[0]) * ppu + (fx || 0)) * ss, (height - (VIEW.up - shape.mouthAt[1]) * ppu - (fy || 0)) * ss, shape.snout[2] > 0.5 ? 8.5 * ppu * ss : 0);
      gl.uniform3fv(compose.u('uBorder'), hex(C.edge));
      gl.uniform3fv(compose.u('uRim'), hex(C.rim));
      const seam = C.line ? C.seam || 1.05 : 0;
      gl.uniform4fv(compose.u('uLine'), [...hex(C.line || '#000000'), seam]);
      gl.uniform1f(compose.u('uBorderWidth'), 2.8 + seam);
      gl.uniform1f(compose.u('uShadow'), 0.17 * ground);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, flatFbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, width * ss, height * ss, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }

    // Is there a real graphics chip behind this?
    const about = gl.getExtension('WEBGL_debug_renderer_info'), chip = about ? String(gl.getParameter(about.UNMASKED_RENDERER_WEBGL)) : '';
    return { canvas, gl, render, soft: /swiftshader|llvmpipe|basic render|software/i.test(chip), coat(q) { C = coatOf(q); } };
  }

  // Long whiskers, on the canvas above the animal: g in units, y down, the origin under the body; ppu: pixels to a unit.
  function whiskers(g, shape, coat, ppu = 2) {
    if (!coat.whiskers) return;
    const [w, h, d] = shape.skull, at = (v) => { const p = shape.onHead(v); return [p[0], -p[1], p[2]]; }, mid = shape.head[2];
    g.save(); g.lineCap = 'round';
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const a = at([s * w * (0.32 + (i % 2) * 0.05), -h * (0.42 + i * 0.05), d * 0.98]), b = at([s * w * (0.98 - i * 0.05), -h * (0.36 + i * 0.17), d * 0.8]), c = at([s * w * (1.4 - i * 0.13), -h * (0.78 + i * 0.3), d * 0.5]);
      if (a[2] < mid + 5) continue; // on the side that looks away
      if (ppu < 1.1 && i % 2) continue;
      for (const [wide, col] of ppu < 1.1 ? [[0.95 / ppu, coat.whiskers[0]]] : [[Math.max(0.95, 1.7 / ppu), coat.whiskers[1]], [Math.max(0.5, 0.9 / ppu), coat.whiskers[0]]]) { g.strokeStyle = col; g.lineWidth = wide; g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo(b[0], b[1], c[0], c[1]); g.stroke(); }
    }
    g.restore();
  }

  window.CatRender = { create: createRenderer, VIEW, CAPSULES, whiskers };
})();
