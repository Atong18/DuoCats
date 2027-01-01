// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
// Draws the animals with a signed-distance-field shader (WebGL2), and with plain shapes wherever that cannot be had.
// View space: x right, y up the screen, z towards the viewer. 1 unit = 1 CSS px at scale 1.
//
// All of them are drawn on one canvas that nobody sees, and copied from there: a canvas that loses its graphics chip shows a
// sad face, and this one is never on the page. Until the programs are compiled, and while there is no chip, the plain
// drawing at the end of this file stands in. The programs are compiled beside everything else and only as they are needed:
// each coat and build has its own, short ones, as a long one keeps a slow computer busy until its graphics are restarted.
(function () {
  'use strict';

  const CAPSULES = 23; // torso, neck, 4 x (upper, lower, paw), 8 tail segments, belly
  const VIEW = { left: 104, right: 104, up: 136, down: 64 }; // visible box around the root, in units

  const VERT = `#version 300 es
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2. - 1., 0., 1.);
  }`;

  // What both the shape and the paint have to know. DOG: a snout; CHEEK: round cheeks; HANG: hanging ears; HAIR: on end.
  const BODY = `
  precision highp float; precision highp int; precision highp usampler2D; precision highp sampler2DArray;
  uniform vec4 uA[${CAPSULES}], uB[${CAPSULES}];
  uniform vec3 uHead, uSkull;
  uniform mat3 uHeadInv;
  uniform vec3 uEarL, uEarR, uEarRoot;
  uniform vec4 uMood;      // hair on end, hissing, cross (lids slant inwards), wide eyes
  uniform vec3 uMelt;      // how far legs melt into the body, into each other, and the head into the neck
  uniform vec4 uView;      // left, down (units), units per pixel, sin(elevation)
  uniform vec4 uEarShape;  // radius at the root and at the tip, how round the sides are, how flat it is
  uniform vec4 uSnout;     // y, how far it reaches, radius, how narrow
  uniform vec4 uCheek;     // x, y, radius, depth
  uniform vec3 uBead;      // size of a dog's nose, width of its smile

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
    vec3 d = pa - ba * h, f = vec3(uEarShape.w, 1., 1.);
    float l = length(d * f);
    return (l - mix(uEarShape.x, uEarShape.y, pow(h, uEarShape.z))) * .84 * l / max(length(d * f * f), 1e-3);
  }
  float skull(vec3 q) {
    float a = length(q / uSkull), b = length(q / (uSkull * uSkull));
    return a * (a - 1.) / max(b, 1e-4);
  }
#if CHEEK
  float round3(vec3 q) { return smin(skull(q), length(vec3(abs(q.x) - uCheek.x, q.y - uCheek.y, q.z - uCheek.w) * vec3(1., 1.1, 1.)) - uCheek.z, 8.); }
#else
  float round3(vec3 q) { return skull(q); }
#endif
#if DOG
  float snout(vec3 q) { // a blunt cone in front of the skull
    vec3 a = vec3(q.x * uSnout.w, q.y - uSnout.x, q.z);
    float h = clamp(a.z / uSnout.y, .3, 1.);
    return (length(a - vec3(0., 0., h * uSnout.y)) - uSnout.z * mix(1.22, 1., h)) / uSnout.w;
  }
  vec3 noseAt() { return vec3(0., uSnout.x + uSnout.z * .5, uSnout.y + uSnout.z * .84); }
  float nose(vec3 q) { vec3 d = (q - noseAt()) / uBead.x; d.y += abs(d.x) * .16; return (length(d / vec3(3.9, 2.9, 2.7)) - 1.) * 2.7 * uBead.x; }
#endif
`;

  // Pass 1: march one orthographic ray per pixel. For rays that miss, the smallest distance met along the way is the 2D
  // distance to the silhouette, which later gives the sticker border. Out comes how near to the viewer the surface is, the
  // distance (0: hit) and how much shadow lies there. One loop, one place where the shape is asked for: what is written
  // here twice is also compiled twice.
  const MARCH = `
  uniform vec4 uBox;       // left, down, right, up of the cat with some room for its edge
  uniform vec3 uLight, uSide, uUp;
  uniform float uRump;
  out uvec2 outGeo;
  const float NEAR = 96., FAR = -96.;
#if HAIR
  // Hair on end: locks of uneven length that lean backwards. s: along the body, w: around it.
  float lock(float s, float w, float size) {
    float k = floor(s / size), f = s / size - k, row = floor(w + .5);
    float tip = f < .7 ? f / .7 : (1. - f) / .3, tall = .55 + .45 * fract(sin(k * 12.98 + row * 4.1) * 43.7);
    return tip * tip * tall * (.55 + .45 * cos((w - row) * 6.283));
  }
#endif
  float map(vec3 p) {
    float torso = smin(smin(cap(p, 0), cap(p, 1), 9.), cap(p, 22), 12.);
    float legs = 1e3;
    for (int i = 2; i < 14; i += 3) legs = smin(legs, smin(smin(cap(p, i), cap(p, i + 1), 5.), cap(p, i + 2), 5.), uMelt.y);
    float tail = 1e3;
#if HAIR
    float s2 = 0.;
    for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < tail) { tail = d; vec3 ba = uB[i].xyz - uA[i].xyz; float l = max(length(ba), .1); s2 = float(i - 14) * l + clamp(dot(p - uA[i].xyz, ba / l), 0., l); } }
    if (torso < 14.) { // only along the back
      vec3 a = uA[0].xyz, ba = uB[0].xyz - a; float l = length(ba), s = dot(p - a, ba) / max(l, 1.);
      vec3 o = p - a - ba * clamp(s / l, 0., 1.); float up = dot(o, uUp) / max(length(o), 1.);
      torso -= uMood.x * smoothstep(.1, .75, up) * (1. + 8.5 * lock(60. - s, dot(o, uSide) / 9., 8.2));
    }
    if (tail < 14.) tail -= uMood.x * (.8 + 7. * lock(s2 + 40., p.z / 8., 7.4));
#else
    for (int i = 14; i < 22; i++) tail = min(tail, cap(p, i));
#endif
    vec3 q = uHeadInv * (p - uHead);
    float head = smin(round3(q), min(ear(q, uEarL), ear(q, uEarR)), HANG == 1 ? 2. : 5.);
#if DOG
    head = min(smin(head, snout(q), 6.), nose(q));
#endif
    return min(min(smin(torso, legs, uMelt.x), smin(torso, tail, uRump)), smin(torso, head, uMelt.z));
  }
  void main() {
    vec2 v = uView.xy + gl_FragCoord.xy * uView.z;
    float s = uView.w, c = sqrt(1. - s * s);
    vec3 ground = vec3(v, -v.y / s * c); // the point of the ground plane under this pixel
    bool shaded = v.y < 44. && v.y > -46. && abs(ground.z) <= 110.;
    bool outside = any(lessThan(v, uBox.xy)) || any(greaterThan(v, uBox.zw)); // nothing here but perhaps its shadow
    // work 0: along the ray; 1: the closest approach is made sharper, one side and then the other; 2: from the ground to the light.
    int work = outside ? 2 : 0, n = 0;
    float z = NEAR, best = 1e3, bestZ = 0., w = 0., a = 0., res = 1., t = 1.5;
    // Spikes are steeper than a distance may be, so the ray goes in smaller steps past them.
    float pace = HAIR == 1 ? .5 : .82;
    bool hit = false;
    if (!(outside && !shaded)) for (int i = 0; i < 124; i++) {
      vec3 p = work == 0 ? vec3(v, z) : work == 1 ? vec3(v, bestZ + ((n & 1) == 0 ? w : -w)) : ground + uLight * t;
      float d = map(p);
      if (work == 0) {
        if (d < best) { best = d; bestZ = z; }
        if (d < .03) { hit = true; break; }
        z -= d * pace; n++;
        if (z < FAR || n >= 96) { if (best < 9.) { work = 1; n = 0; w = best * .6; } else if (shaded) { work = 2; n = 0; } else break; }
      } else if (work == 1) {
        if ((n & 1) == 0) a = d;
        else { if (a < best) { best = a; bestZ += w; } else if (d < best) { best = d; bestZ -= w; } w *= .5; }
        n++;
        if (n >= 10) { if (best > .5 && shaded) { work = 2; n = 0; } else break; }
      } else {
        res = min(res, .5 + d / (5. + t * .42)); n++;
        if (res <= 0. || t > 90. || n >= 18) break;
        t += clamp(d, 2.5, 14.);
      }
    }
    res = clamp(res, 0., 1.);
    float dark = hit || !outside && best <= .5 ? 1. : 1. - res * res * (3. - 2. * res);
    outGeo = uvec2(floatBitsToUint(z), packHalf2x16(vec2(hit ? 0. : max(outside ? 12. : best, .001), dark)));
  }`;

  // Pass 2: the coat and the face, once for each point that was hit. Out come the colour and which part it belongs to:
  // 0 torso, 1 head, 2-5 legs, 6 tail.
  const PAINT = `
  uniform usampler2D uGeo;
  uniform vec4 uEye;       // open, lookX, lookY, mode (0 ring, 1 happy, 2 dizzy, 3 screwed up)
  uniform vec4 uFace;      // mouth open, spinner alpha, spinner phase, spiral phase
  uniform vec3 uFur, uIris, uIris2, uStripe, uPale, uWhite, uNose;
  uniform vec3 uFwd, uSide, uUp; // the body's own directions
  uniform vec3 uEyeKind;   // 0 ring, 3 ring on black of its own; pen width; size
  uniform vec2 uEyeAt;     // azimuth and elevation of the eyes on the skull
  uniform vec3 uEarFlat;
  uniform float uTongue;
  uniform sampler2DArray uSkin; // a painted coat, see skins.js
  uniform float uSkinned;  // how blurred it is to be read at this size
  out vec4 outColor;

  float part(vec3 p, vec3 q) {
    float best = min(min(cap(p, 0), cap(p, 1)), cap(p, 22)), id = 0.;
    float d = min(round3(q), min(ear(q, uEarL), ear(q, uEarR)));
#if DOG
    d = min(d, snout(q));
#endif
    if (d < best) { best = d; id = 1.; }
    for (int i = 2; i < 22; i++) {
      d = cap(p, i);
      if (d < best) { best = d; id = i < 14 ? float(2 + (i - 2) / 3) : 6.; }
    }
    return id;
  }
  float line(float d) { return clamp(.5 - d / uView.z, 0., 1.); }
#if COAT == 1
  // The ginger's: a mark on the brow, three bars over the back, rings on the tail.
  vec3 coat(vec3 p, vec3 q, float id) {
    if (id == 1.) {
      vec3 s = q / uSkull;
      if (s.y > .42 && q.z > -7. && min(ear(q, uEarL), ear(q, uEarR)) > 1.2) {
        float x = abs(q.x), top = smoothstep(.42, .68, s.y);
        if (x < 1.5 * top || abs(x - 5.6) < 1.4 * top * step(.5, s.y)) return uStripe;
      }
      return uFur;
    }
    if (id == 6.) {
      float best = 1e3; int k = 14;
      for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < best) { best = d; k = i; } }
      return k == 17 || k == 19 || k == 21 ? uStripe : uFur;
    }
    if (id > 1.) return uFur;
    vec3 a = uA[0].xyz, ba = uB[0].xyz - a;
    float len = length(ba), h = dot(p - a, ba) / max(dot(ba, ba), 1e-4), r = mix(uA[0].w, uB[0].w, clamp(h, 0., 1.));
    vec3 out3 = p - a - ba * clamp(h, 0., 1.);
    float up = dot(out3, uUp) / r;
    float along = h * len; // three bars over the back
    for (int i = 0; i < 3; i++) if (abs(along - (float(i) * 9.5 - 5.)) < 2.1 * smoothstep(.28, .8, up)) return uStripe;
    return uFur;
  }
#elif COAT == 4
  vec3 coat(vec3 p, vec3 q, float id) { // dark in the middle of the face, on the ears, the feet and the tail
    if (id == 1.) {
      vec3 s = q / uSkull; float ears = min(ear(q, uEarL), ear(q, uEarR)), d = length(vec2(s.x * .92, (s.y + .3) * .86));
      return mix(uFur, uStripe, ears < skull(q) - .4 ? 1. : q.z > -4. ? line((d - .62) * 17.) : 0.);
    }
    if (id == 6.) return uStripe;
    if (id > 1.) { int leg = 2 + (int(id) - 2) * 3; return mix(uFur, uStripe, line(1. - cap(p, leg) + min(cap(p, leg + 1), cap(p, leg + 2)))); }
    return uFur;
  }
#elif COAT == 5
  float blob(vec2 v, vec2 at, vec2 size) { return (length((v - at) / size) - 1.) * min(size.x, size.y); }
  vec3 coat(vec3 p, vec3 q, float id) { // pale cheeks, muzzle, belly and feet, and two dots over the eyes
    if (id == 1.) {
      vec3 s = q / uSkull; float x = abs(s.x), d = round3(q); bool muzzle = snout(q) < d - .2;
      if (min(ear(q, uEarL), ear(q, uEarR)) < d - .4) return uFur;
      float low = max(s.y + .16 - .5 * smoothstep(.34, .95, x), (-2. - q.z) / 17. + .55 * s.y + .16), dots = blob(vec2(x, s.y), vec2(.33, .42), vec2(.13, .09)) + step(q.z, 0.);
      return mix(uFur, uPale, muzzle ? line((s.y - .02) * 17.) : line(min(low, dots) * 17.));
    }
    if (id == 6.) {
      float best = 1e3, at = 0.;
      for (int i = 14; i < 22; i++) { float d = cap(p, i); if (d < best) { best = d; vec3 ba = uB[i].xyz - uA[i].xyz; at = (float(i - 14) + clamp(dot(p - uA[i].xyz, ba) / max(dot(ba, ba), .01), 0., 1.)) / 8.; } }
      return mix(uFur, uPale, smoothstep(.62, .64, at));
    }
    if (id > 1.) { int leg = 2 + (int(id) - 2) * 3; return mix(uFur, uPale, line(cap(p, leg + 2) - min(cap(p, leg), cap(p, leg + 1)) + 1.4)); }
    vec3 a = uA[0].xyz, ba = uB[0].xyz - a; float len = length(ba), s = dot(p - a, ba) / max(len, .1);
    vec3 o = p - a - ba * clamp(s / max(len, .1), 0., 1.); float r = mix(uA[0].w, uB[0].w, clamp(s / max(len, .1), 0., 1.)), up = dot(o, uUp) / r;
    float chest = dot(p - uB[0].xyz, uFwd) / uB[0].w;
    return mix(uFur, uPale, max(line((up + .72) * r), smoothstep(.58, .64, chest) * line((up - .3) * r)));
  }
#elif COAT == 9
  vec3 coat(vec3 p, vec3 q, float id) {
    if (id == 1.) {
      vec3 n = normalize(q / uSkull);
      vec2 way = normalize(n.xy + vec2(1e-5, 0.)) * acos(clamp(n.z, -1., 1.)) / 6.28319;
      vec3 head = textureLod(uSkin, vec3(.5 + way.x, .5 - way.y, 0.), uSkinned).rgb;
      float l = ear(q, uEarL), r = ear(q, uEarR); bool leaf = uEarShape.z > .9;
      if (min(l, r) < (leaf ? round3(q) + 1.5 : min(.8, round3(q) - .3))) {
        vec3 tip = l < r ? uEarL : uEarR; float s = sign(tip.x);
        vec3 base = vec3(s * uEarRoot.x, uEarRoot.yz), ba = tip - base, pa = q - base, up = normalize(ba), fw = vec3(s * uEarFlat.y, 0., 1.); fw = normalize(fw - up * dot(fw, up));
        float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.), across = clamp(dot(pa - ba * h, cross(up, fw)) * s / (mix(uEarShape.x, uEarShape.y, h) * 1.06), -1., 1.);
        vec3 col = textureLod(uSkin, vec3((clamp(across * .5 + .5, .02, .98) + step(0., s)) * .5, (1. - clamp(h, .02, .98) + (dot(pa - ba * h, fw) > 0. ? 0. : 1.)) * .5, 2.), uSkinned - 1.).rgb;
        return leaf ? mix(head, col, line((.1 - h) * 24.) * line(min(l, r) - round3(q))) : col;
      }
      return head;
    }
    vec3 a = uA[0].xyz, ba = uB[0].xyz - a; float len = max(length(ba), .1), s = dot(p - a, ba) / len;
    vec3 o = p - a - ba * clamp(s / len, 0., 1.);
    float u = s < 0. ? .25 + .25 * max(s / uA[0].w, -1.) : s > len ? .75 + .25 * min((s - len) / uB[0].w, 1.) : .25 + .5 * s / len, v = atan(dot(o, uSide), dot(o, uUp)) / 6.28319;
    vec3 body = textureLod(uSkin, vec3(u, .5 - v, 1.), uSkinned).rgb;
    if (id < 2.) return body;
    int n0 = id == 6. ? 14 : 2 + (int(id) - 2) * 3, n = id == 6. ? 8 : 3; float best = 1e3, at = 0., turn = 0.;
    for (int i = 0; i < n; i++) {
      float d = cap(p, n0 + i);
      if (d < best) { best = d; vec3 b2 = uB[n0 + i].xyz - uA[n0 + i].xyz, pa = p - uA[n0 + i].xyz; float h = clamp(dot(pa, b2) / max(dot(b2, b2), .01), 0., 1.); at = (float(i) + h) / float(n); vec3 q2 = pa - b2 * h; turn = dot(q2, uSide) / max(length(q2), .1); }
    }
    vec3 limb = textureLod(uSkin, vec3(clamp(at, .01, .99), ((id == 6. ? 0. : id < 3.5 ? 1. : 2.) + .5 + turn * .45) * .25, 3.), uSkinned).rgb;
    float away = min(min(cap(p, 0), cap(p, 1)), cap(p, 22)) - best; // 0 where it leaves the body
    return mix(body, limb, line((id == 6. ? .6 : 3.) - away));
  }
#else
  vec3 coat(vec3 p, vec3 q, float id) { return uFur; }
#endif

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
#if DOG
    bool ok = spot(q, vec3(0., uSnout.x - uSnout.z * .27, uSnout.y + uSnout.z * .92), vec3(0., -.12, 1.), e);
    e.y += 1.2;
    return ok;
#else
    return decal(q, uEye.y * .5, -.5, e);
#endif
  }
  vec3 face(vec3 q, vec3 col) {
    vec2 e;
    if (skull(q) < 2.4 + max(0., uMelt.z - 10.) * .6) for (int s = -1; s <= 1; s += 2) {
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
        if (uEyeKind.x > 2.5) { // 3: the black cat's eye on a coat of any colour, a thin ring on black of its own
          float seen = lid > -8. ? line(lid) : 1.;
          col = mix(col, vec3(.043, .04, .043), min(line((l - R) / grad - uEyeKind.y - .55), seen));
          col = mix(col, uWhite, min(line(abs(l - R) / grad - uEyeKind.y), seen));
          if (uMood.w > .3) col = mix(col, uWhite, line((l - 1.5) / grad));
        } else {
          a = line(max(abs(l - R) / grad - uEyeKind.y, lid));
          if (uMood.z > .02) a = max(a, line(max(abs(lid) - uEyeKind.y, (l - R) / grad - uEyeKind.y)));
          if (uMood.w > .3) a = max(a, line((l - 1.5) / grad)); // a small pupil: startled
        }
      }
      col = mix(col, iris, a);
    }
#if DOG
    { // a wet nose, and a mouth that always smiles a little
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
    }
#endif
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
  void main() {
    uvec2 g = texelFetch(uGeo, ivec2(gl_FragCoord.xy), 0).rg;
    outColor = vec4(uFur, 0.);
    if (unpackHalf2x16(g.g).x > 0.) return;
    vec3 p = vec3(uView.xy + gl_FragCoord.xy * uView.z, uintBitsToFloat(g.r)), q = uHeadInv * (p - uHead);
    float id = part(p, q);
    vec3 col = coat(p, q, id);
    bool front = skull(q) < 2.4 + max(0., uMelt.z - 10.) * .6;
#if DOG
    front = front || snout(q) < 4.5 * uBead.x;
#endif
    if (q.z > 0. && front) col = face(q, col);
    outColor = vec4(col, id / 255.);
  }`;

  // Pass 3: shadow, sticker border, fur, and thin lines where one body part overlaps another.
  const COMPOSE = `#version 300 es
  precision highp float; precision highp int; precision highp usampler2D;
  uniform sampler2D uColor;
  uniform usampler2D uGeo;
  uniform ivec2 uSize;     // of the picture, which is only a corner of these
  uniform float uPx;       // units per pixel
  uniform vec3 uBorder, uRim;
  uniform float uBorderWidth, uShadow;
  uniform vec3 uMouth;     // where a dog's mouth is, in pixels, and how far around it no line may run across
  uniform vec4 uLine;      // a contour for light coats, which would drown in the white edge
  out vec4 frag;
  float miss(uvec2 g) { return unpackHalf2x16(g.g).x; } // 0: the cat is here, otherwise how far off it is
  float id(ivec2 v) { return floor(texelFetch(uColor, v, 0).a * 255. + .5); }
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), top = uSize - 1;
    uvec2 g = texelFetch(uGeo, at, 0).rg;
    vec2 far = unpackHalf2x16(g.g); float m = min(far.x, 12.);
    vec4 c = vec4(texelFetch(uColor, at, 0).rgb, m > 0. ? clamp(1. - m / uPx, 0., 1.) : 1.);
    vec4 o = vec4(0., 0., 0., (m > 0. ? far.y : 1.) * uShadow); // premultiplied from here on
    float border = clamp(.5 - (m - uBorderWidth) / uPx, 0., 1.);
    o = mix(o, vec4(uBorder, 1.), border);
    if (uLine.a > 0.) o = mix(o, vec4(uLine.rgb, 1.), clamp(.5 - (m - uLine.a) / uPx, 0., 1.));
    vec3 fur = c.rgb;
    if (m <= 0.) {
      // Where one part ends in front of another, draw a hairline that thins out as the two melt together.
      float here = uintBitsToFloat(g.r), me = id(at), rim = 0., inside = 0.;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * .3927;
        vec2 dir = vec2(cos(a), sin(a)) / uPx;
        inside += step(miss(texelFetch(uGeo, clamp(at + ivec2(round(dir * 4.)), ivec2(0), top), 0).rg), 0.);
        ivec2 by = clamp(at + ivec2(round(dir * 2.2)), ivec2(0), top); uvec2 f = texelFetch(uGeo, by, 0).rg;
        if (miss(f) > 0.) continue;
        bool other = id(by) != me;
        float gap = here - uintBitsToFloat(f.r);
        float w = 1.05 * (other ? smoothstep(2.2, 7., gap) : smoothstep(7., 13., gap));
        for (int j = 1; j <= 5; j++) {
          float d = float(j) * .22;
          if (d > w) break;
          uvec2 n = texelFetch(uGeo, clamp(at + ivec2(round(dir * d)), ivec2(0), top), 0).rg;
          if (miss(n) <= 0. && here - uintBitsToFloat(n.r) > max(1.6, gap * .5)) { rim = 1.; break; }
        }
      }
      if (uMouth.z > 0.) rim *= smoothstep(.75, 1.1, length(gl_FragCoord.xy - uMouth.xy) / uMouth.z);
      fur = mix(fur, uRim, rim * smoothstep(.6, .85, inside / 16.));
    } else if (m < 3.) {
      // Pinholes between the legs would read as specks: fill them in.
      float around = 0.;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * .3927;
        around += step(miss(texelFetch(uGeo, clamp(at + ivec2(round(vec2(cos(a), sin(a)) * 3.4 / uPx)), ivec2(0), top), 0).rg), 0.);
      }
      if (around > 13.5) c.a = 1.;
    }
    o = mix(o, vec4(fur, 1.), c.a);
    frag = o;
  }`;

  const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  const coatOf = (q) => (typeof q === 'string' ? window.CatLooks.coat(q) : q); // see looks.js

  // --- The one canvas with a graphics chip behind it.
  const QUIET = 20000; // ms: a chip that has failed is left alone for so long
  const studio = { canvas: null, gl: null, soft: false, off: false, falls: [], waits: 0, cost: 0, width: 0, height: 0, ss: 0, sets: new Map() };
  function open() {
    const s = studio;
    if (s.off || s.gl) return;
    const canvas = s.canvas = document.createElement('canvas');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); fall(); });
    canvas.addEventListener('webglcontextrestored', () => { if (s.canvas === canvas) setTimeout(begin, 300); });
    let gl = null;
    try { gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' }); } catch { /* none */ }
    if (!gl) { s.canvas = null; s.off = true; return; }
    s.gl = gl;
    begin();
  }
  function begin() {
    const s = studio, { gl } = s;
    if (!gl || gl.isContextLost()) return;
    const about = gl.getExtension('WEBGL_debug_renderer_info'), chip = about ? String(gl.getParameter(about.UNMASKED_RENDERER_WEBGL)) : '';
    s.chip = chip; s.soft = /swiftshader|llvmpipe|basic render|software/i.test(chip); // no real graphics chip behind this
    s.aside = gl.getExtension('KHR_parallel_shader_compile'); s.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    s.sets = new Map(); s.programs = new Map(); s.skins = new Map(); s.asked = []; s.width = s.height = s.ss = 0; s.cost = 0;
    s.vao = gl.createVertexArray(); s.vert = shader(gl.VERTEX_SHADER, VERT);
    s.geo = target(); s.color = target(); s.flat = target();
    s.up = true;
  }
  // The graphics were taken away: by a driver that has crashed, or because something kept it busy for too long. It may come
  // back. After the third time in ten minutes the plain drawing stays, before the whole screen suffers.
  function fall() {
    const s = studio, now = performance.now();
    s.up = false;
    s.falls = s.falls.filter((t) => now - t < 600000).concat(now);
    if (s.falls.length >= 3) { s.off = true; s.gl = s.canvas = null; return; }
    setTimeout(() => { if (!s.up && s.gl && s.gl.isContextLost()) { s.gl = s.canvas = null; open(); } }, QUIET);
  }
  function shader(type, src) { const { gl } = studio, q = gl.createShader(type); gl.shaderSource(q, src); gl.compileShader(q); return q; }
  function target() { const { gl } = studio; return { tex: gl.createTexture(), fbo: gl.createFramebuffer() }; }
  // Compiled in the background where the browser can do that: asked for here, looked at again with every picture.
  function program(key, src) {
    const { gl, programs, aside } = studio;
    let q = programs.get(key);
    if (!q) {
      const p = gl.createProgram(), f = shader(gl.FRAGMENT_SHADER, src), at = {};
      gl.attachShader(p, studio.vert); gl.attachShader(p, f); gl.linkProgram(p);
      programs.set(key, q = { p, f, ready: false, bad: false, since: performance.now(), u: (n) => (n in at ? at[n] : (at[n] = gl.getUniformLocation(p, n))) });
      if (aside) return q;
    }
    return finish(q, key);
  }
  function finish(q, key) { // has it been compiled by now?
    const { gl, aside } = studio;
    if (!q.ready && !q.bad && (!aside || gl.getProgramParameter(q.p, aside.COMPLETION_STATUS_KHR))) {
      if (gl.getProgramParameter(q.p, gl.LINK_STATUS)) q.ready = true;
      else if (!gl.isContextLost()) { q.bad = true; console.error(key, gl.getShaderInfoLog(q.f) || gl.getProgramInfoLog(q.p)); }
    }
    return q;
  }
  // The three programs for this animal, or null while one of them is missing. hair: wanted, but it goes without.
  function setOf(C, shape, hair) {
    const dog = +(shape.snout[2] > 0.5), hang = +(shape.earShape[3] > 1.2), cheek = +(shape.cheek[2] >= 1), kind = `${dog}${cheek}${hang}`, coat = C.skin ? 9 : C.kind === 1 || C.kind === 4 || C.kind === 5 && dog ? C.kind : 0;
    const def = (more) => `#version 300 es\n#define DOG ${dog}\n#define CHEEK ${cheek}\n#define HANG ${hang}\n${more}${BODY}`;
    const march = (h) => program(`march${kind}${h}`, def(`#define HAIR ${h}\n`) + MARCH);
    let m = march(0); const p = program(`paint${kind}${coat}`, def(`#define COAT ${coat}\n`) + PAINT), c = program('compose', COMPOSE);
    if (!m.ready || !p.ready || !c.ready) return m.bad || p.bad || c.bad ? false : null;
    if (hair) { const h = march(1); if (h.ready) m = h; }
    return { march: m, paint: p, compose: c };
  }
  function room(w, h, ss) { // the picture is a corner of these; they only ever grow, in large steps
    const s = studio, { gl } = s;
    if (w <= s.width && h <= s.height && ss === s.ss) return;
    s.width = Math.max(s.width, Math.ceil(w / 64) * 64); s.height = Math.max(s.height, Math.ceil(h / 64) * 64); s.ss = ss;
    s.canvas.width = s.width; s.canvas.height = s.height;
    for (const [q, kind, form, type] of [[s.geo, gl.RG32UI, gl.RG_INTEGER, gl.UNSIGNED_INT], [s.color, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], [s.flat, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE]]) {
      gl.bindTexture(gl.TEXTURE_2D, q.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, kind, s.width * ss, s.height * ss, 0, form, type, null);
      for (const n of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, n, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, q.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, q.tex, 0);
    }
  }
  function skinOf(id) { // painted coats, see skins.js
    const { gl, skins } = studio;
    if (!skins.has(id)) {
      const t = gl.createTexture(), { SIZE } = window.CatSkins, levels = 7;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, SIZE, SIZE, 4);
      window.CatSkins.get(id).forEach((c, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, SIZE, SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, c));
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
      skins.set(id, t);
    }
    return skins.get(id);
  }
  // How long the chip works on one picture of a cat, ms: asked for now and then, the answer comes some pictures later.
  function clocked(points, draw) {
    const s = studio, { gl, timer, asked } = s;
    while (asked.length && gl.getQueryParameter(asked[0].q, gl.QUERY_RESULT_AVAILABLE)) {
      const { q, points: n } = asked.shift(), ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT) && ms > 0 && ms < 4000) { const each = ms / n; s.cost += (each - s.cost) * (s.cost ? 0.2 : 1); }
      gl.deleteQuery(q);
    }
    const q = timer && asked.length < 3 && s.waits++ % 5 === 0 ? gl.createQuery() : null;
    if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
    draw();
    if (q) { gl.endQuery(timer.TIME_ELAPSED_EXT); asked.push({ q, points }); }
  }

  // shape: result of CatPose.solve. ppu: device pixels per unit. fx, fy: sub-pixel shift. Leaves the picture in the lower
  // left corner of the canvas; false: not now.
  function shoot(C, shape, ppu, fx, fy, ss, ground, width, height) {
    const s = studio;
    if (!s.up || s.off) return false;
    const { gl } = s, set = setOf(C, shape, shape.mood[0] > 0.02);
    if (!set) return false;
    room(width, height, ss);
    const w = width * ss, h = height * ss, view = [-VIEW.left - fx / ppu, VIEW.up - height / ppu + fy / ppu, 1 / ppu / ss, shape.sinE];
    const box = [1e3, 1e3, -1e3, -1e3], grow = (x, y, r) => { box[0] = Math.min(box[0], x - r); box[1] = Math.min(box[1], y - r); box[2] = Math.max(box[2], x + r); box[3] = Math.max(box[3], y + r); };
    for (const q of [shape.a, shape.b]) for (let i = 0; i < q.length; i += 4) grow(q[i], q[i + 1], q[i + 3] + 10);
    grow(shape.head[0], shape.head[1], 40);
    for (const e of [shape.earL, shape.earR]) { const t = shape.onHead(e); grow(t[0], t[1], 14); }
    const skin = C.skin ? skinOf(C.skin) : null;
    const use = (q, to) => { gl.useProgram(q.p); gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); return (kind, name, v) => { const at = q.u(name); if (at) kind === 'm3' ? gl.uniformMatrix3fv(at, false, v) : kind === 'i' ? gl.uniform1i(at, v) : kind === 'f' ? gl.uniform1f(at, v) : gl[`uniform${kind}fv`](at, v); }; };
    const body = (set2) => {
      for (const [k, n, v] of [[4, 'uA', shape.a], [4, 'uB', shape.b], [3, 'uHead', shape.head], [3, 'uSkull', shape.skull], ['m3', 'uHeadInv', shape.headInv], [3, 'uEarRoot', shape.ear], [3, 'uEarL', shape.earL], [3, 'uEarR', shape.earR], [4, 'uMood', shape.mood], [3, 'uMelt', shape.melt],
        [4, 'uView', view], [4, 'uEarShape', shape.earShape], [4, 'uSnout', shape.snout], [4, 'uCheek', shape.cheek], [3, 'uBead', [C.bead || 1, C.smile === undefined ? 1 : C.smile, 0]], [3, 'uFwd', shape.fwd], [3, 'uSide', shape.side], [3, 'uUp', shape.up]]) set2(k, n, v);
    };
    clocked(w * h, () => {
      gl.bindVertexArray(s.vao); gl.disable(gl.BLEND); gl.viewport(0, 0, w, h);
      let put = use(set.march, s.geo);
      body(put); put(4, 'uBox', box); put(3, 'uLight', shape.light); put('f', 'uRump', shape.rump);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      put = use(set.paint, s.color);
      body(put);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.geo.tex); put('i', 'uGeo', 0);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, skin); gl.activeTexture(gl.TEXTURE0); put('i', 'uSkin', 2);
      put('f', 'uSkinned', Math.max(0, Math.log2(4 / ppu / ss))); // about four of its points to a unit
      put(4, 'uEye', shape.eye); put(4, 'uFace', shape.face); put(2, 'uEyeAt', shape.eyeAt); put(3, 'uEarFlat', shape.earFlat); put(3, 'uEyeKind', C.look || [0, 0.74, 1]);
      put('f', 'uTongue', Math.max(shape.tongue, shape.eye[0] > 0.3 && shape.face[0] < 0.05 && shape.mood[1] < 0.05 && shape.mood[2] < 0.1 ? C.tongue || 0 : 0));
      for (const [n, v] of [['uFur', C.fur], ['uIris', C.eye], ['uIris2', C.eye2 || C.eye], ['uStripe', C.stripe || C.fur], ['uPale', C.pale || C.fur], ['uWhite', C.white || '#ffffff'], ['uNose', C.nose || '#1f1613']]) put(3, n, hex(v));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      put = use(set.compose, s.flat);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, s.color.tex); gl.activeTexture(gl.TEXTURE0);
      put('i', 'uGeo', 0); put('i', 'uColor', 1); gl.uniform2i(set.compose.u('uSize'), w, h);
      put('f', 'uPx', 1 / ppu / ss);
      put(3, 'uMouth', [((VIEW.left + shape.mouthAt[0]) * ppu + fx) * ss, (height - (VIEW.up - shape.mouthAt[1]) * ppu - fy) * ss, shape.snout[2] > 0.5 ? 8.5 * ppu * ss : 0]);
      const seam = C.line ? C.seam || 1.05 : 0;
      put(3, 'uBorder', hex(C.edge)); put(3, 'uRim', hex(C.rim)); put(4, 'uLine', [...hex(C.line || '#000000'), seam]); put('f', 'uBorderWidth', 2.8 + seam); put('f', 'uShadow', 0.17 * ground);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.flat.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    });
    return !gl.isContextLost();
  }

  // --- The same animal in plain shapes: each part a stroke, one behind the other.
  const poly = (g, p) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  function cone(path, x0, y0, r0, x1, y1, r1) { // two circles and the straight sides that touch both
    const d = Math.hypot(x1 - x0, y1 - y0), turn = Math.atan2(y1 - y0, x1 - x0);
    if (d <= Math.abs(r0 - r1) + 0.01) { const big = r0 > r1; path.moveTo((big ? x0 : x1) + Math.max(r0, r1), big ? y0 : y1); path.arc(big ? x0 : x1, big ? y0 : y1, Math.max(r0, r1), 0, 2 * Math.PI); path.closePath(); return; }
    const a = Math.acos((r0 - r1) / d);
    path.moveTo(x0 + Math.cos(turn + a) * r0, y0 + Math.sin(turn + a) * r0);
    path.arc(x0, y0, r0, turn + a, turn - a + 2 * Math.PI); path.arc(x1, y1, r1, turn - a, turn + a); path.closePath();
  }
  function plain(g, C, shape, ppu, fx, fy, ground) {
    const { a, b, skull } = shape, top = (v) => [v[0], -v[1]], [hx, hy, hz] = shape.head, parts = [];
    const add = (from, to, col, z) => { const p = new Path2D(); for (let i = from; i < to; i++) cone(p, a[i * 4], -a[i * 4 + 1], a[i * 4 + 3], b[i * 4], -b[i * 4 + 1], b[i * 4 + 3]); parts.push({ p, col, z: z === undefined ? (a[from * 4 + 2] + b[(to - 1) * 4 + 2]) / 2 : z }); };
    const dark = C.kind === 4 ? C.stripe : null, pale = C.plain || C.pale, feet = dark || pale || C.fur;
    add(14, 22, dark || C.fur); for (let i = 2; i < 14; i += 3) { add(i, i + 3, C.fur); add(i + 1, i + 3, feet, parts[parts.length - 1].z + 0.01); }
    add(0, 2, C.fur, 0); parts[parts.length - 1].p.addPath((() => { const p = new Path2D(); cone(p, a[88], -a[89], a[91], b[88], -b[89], b[91]); return p; })());
    // The skull is an ellipsoid: what of it can be seen is an ellipse.
    const ax = [0, 1, 2].map((i) => { const v = [0, 0, 0]; v[i] = skull[i]; const p = shape.onHead(v); return [p[0] - hx, -(p[1] - hy)]; });
    const xx = ax.reduce((n, v) => n + v[0] * v[0], 0), yy = ax.reduce((n, v) => n + v[1] * v[1], 0), xy = ax.reduce((n, v) => n + v[0] * v[1], 0);
    const mid = (xx + yy) / 2, dif = Math.hypot((xx - yy) / 2, xy), r1 = Math.sqrt(mid + dif), r2 = Math.sqrt(Math.max(mid - dif, 1)), turn = Math.atan2(2 * xy, xx - yy) / 2;
    const head = new Path2D(), ears = new Path2D();
    head.ellipse(hx, -hy, r1, r2, turn, 0, 2 * Math.PI); head.closePath();
    for (const tip of [shape.earL, shape.earR]) { const s = Math.sign(tip[0]), r = top(shape.onHead([s * shape.ear[0], shape.ear[1], shape.ear[2]])), t = top(shape.onHead(tip)); cone(ears, r[0], r[1], shape.earShape[0] * 0.8, t[0], t[1], shape.earShape[1]); }
    const sn = shape.snout, muzzle = new Path2D();
    if (sn[2] > 0.5) { const p = top(shape.onHead([0, sn[0], sn[1] * 0.45])), t = top(shape.onHead([0, sn[0], sn[1]])); cone(muzzle, p[0], p[1], sn[2] * 1.15, t[0], t[1], sn[2]); }
    parts.push({ p: ears, col: dark || C.fur, z: hz + 11 }, { p: head, col: C.fur, z: hz + 12 }); if (sn[2] > 0.5) parts.push({ p: muzzle, col: pale || C.fur, z: shape.onHead([0, 0, 1])[2] >= hz ? hz + 13 : hz + 10 });
    parts.sort((p, q) => p.z - q.z);
    g.save(); g.translate(VIEW.left * ppu + fx, VIEW.up * ppu + fy); g.scale(ppu, ppu); g.lineJoin = g.lineCap = 'round';
    if (ground) { g.fillStyle = `rgba(0,0,0,${0.13 * ground})`; g.beginPath(); g.ellipse(6, 2, 40, 11, 0, 0, 2 * Math.PI); g.fill(); }
    const seam = C.line ? 1 : 0;
    g.strokeStyle = C.edge; g.lineWidth = 2 * (2.8 + seam); for (const { p } of parts) g.stroke(p);
    if (seam) { g.strokeStyle = C.line; g.lineWidth = 2 * seam; for (const { p } of parts) g.stroke(p); }
    for (const { p, col } of parts) { g.fillStyle = col; g.fill(p); }
    if (dark) { const c = shape.onHead([0, -skull[1] * 0.28, skull[2] * 0.96]), to = c[2] - hz; if (to > 3) { g.save(); g.clip(head); g.fillStyle = dark; g.beginPath(); g.ellipse(c[0], -c[1], 11.5 * Math.max(0.45, to / skull[2]), 11.5, 0, 0, 2 * Math.PI); g.fill(); g.restore(); } }
    // The eyes, where they can be seen.
    const ring = C.look && C.look[0] > 2.5, size = 4.4 * (C.look ? C.look[2] : 1), pen = C.look ? C.look[1] : 0.74, [open, lx, ly, mode] = shape.eye;
    for (const s of [-1, 1]) {
      const az = shape.eyeAt[0] * s + lx, el = shape.eyeAt[1] + ly, n = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)], c = shape.onHead(n.map((v, i) => v * skull[i])), f = shape.onHead(n), out = [f[0] - hx, f[2] - hz];
      if (out[1] < 0.12) continue;
      const wide = Math.max(0.2, Math.sqrt(Math.max(0, 1 - out[0] * out[0]))), iris = s < 0 ? C.eye2 || C.eye : C.eye;
      g.save(); g.translate(c[0], -c[1]); g.scale(wide, 1); g.lineWidth = 2 * pen;
      if (mode > 1.5) { g.strokeStyle = iris; g.beginPath(); g.moveTo(-3.4, -3.4); g.lineTo(3.4, 3.4); g.moveTo(3.4, -3.4); g.lineTo(-3.4, 3.4); g.stroke(); }
      else if (mode > 0.5 || open < 0.2) { g.strokeStyle = iris; g.beginPath(); g.arc(0, mode > 0.5 ? 3 : -3, 4.4, mode > 0.5 ? 3.6 : 0.5, mode > 0.5 ? 5.8 : 2.64); g.stroke(); }
      else { if (ring) { g.fillStyle = '#0b0a0b'; g.beginPath(); g.ellipse(0, 0, size + pen, (size + pen) * open, 0, 0, 2 * Math.PI); g.fill(); } g.strokeStyle = ring ? C.white : iris; g.beginPath(); g.ellipse(0, 0, size, size * open, 0, 0, 2 * Math.PI); g.stroke(); }
      g.restore();
    }
    if (sn[2] > 0.5 && shape.onHead([0, 0, 1])[2] > hz - 0.3) { const p = top(shape.onHead([0, sn[0] + sn[2] * 0.5, sn[1] + sn[2] * 0.84])); g.fillStyle = C.nose || '#1f1613'; g.beginPath(); g.ellipse(p[0], p[1], 3.7, 2.8, 0, 0, 2 * Math.PI); g.fill(); }
    if (shape.face[0] > 0.1) { g.fillStyle = '#db5c6b'; g.beginPath(); g.ellipse(shape.mouthAt[0], -shape.mouthAt[1] + shape.face[0], 1.6 + shape.face[0], 3.2 * shape.face[0], 0, 0, 2 * Math.PI); g.fill(); }
    g.restore();
  }

  // --- One animal on a canvas of its own.
  function create(canvas, who) {
    const g = canvas.getContext('2d');
    let C = coatOf(who);
    open();
    return {
      canvas, coat(q) { C = coatOf(q); },
      get soft() { return studio.soft; },
      // samples: 2 draws at double size and averages, 1 is for slow graphics chips.
      render(shape, ppu, fx = 0, fy = 0, samples = 2, ground = 1) {
        const width = Math.ceil((VIEW.left + VIEW.right) * ppu), height = Math.ceil((VIEW.up + VIEW.down) * ppu);
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; } else g.clearRect(0, 0, width, height);
        if (shoot(C, shape, ppu, fx, fy, samples, ground, width, height)) { g.drawImage(studio.canvas, 0, studio.height - height, width, height, 0, 0, width, height); return true; }
        plain(g, C, shape, ppu, fx, fy, ground);
        return false;
      },
    };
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

  window.CatRender = {
    create, VIEW, CAPSULES, whiskers,
    // settled: what is drawn now is what it will look like. cost: ms the chip needs for a million points, 0: not known; timed: it will be.
    get settled() { return studio.off || studio.up && [...studio.programs].map(([k, q]) => finish(q, k)).every((q) => q.ready || q.bad); },
    get plain() { return studio.off || !studio.up; }, get cost() { return studio.cost * 1e6; }, get timed() { return !!studio.timer; }, get chip() { return studio.chip || ''; }, get falls() { return studio.falls.length; }, studio,
  };
})();
