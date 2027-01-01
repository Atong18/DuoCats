// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
(function () {
  'use strict';
  const { slim, fat } = window.CatPose.BUILD;
  // The black cat is the mould: everybody has its body, its ears and its eyes. eyes(): that thin ring, on black where the coat is not.
  const eyes = (ring, shut, more = {}) => ({ look: [3, 0.72, 0.9], white: ring, eye: shut, ...more });
  // Where legs can be told from the body they stand straight and close together, on a slightly longer back.
  const cat = { ...slim, long: 2.6, bend: [0.35, 0.6], stance: 0.84, stride: 0.85 };
  const pup = { ...cat, neck: 12.4, snout: [-5.2, 16.6, 6.6, 1.06], eyeAt: [0.42, 0.06] };
  const EDGE = '#fbfaf6';
  const LIST = [
    { id: 'mo', name: '黑猫', kind: 'cat', dot: '#0a0a0b', build: slim, coat: { fur: '#060607', eye: '#f0b63a', rim: '#48484e' }, voice: 1.05 },
    { id: 'nuo', name: '大橘', kind: 'cat', dot: '#f2963a', build: fat, heavy: 1, coat: { kind: 1, fur: '#f2963a', eye: '#2b1609', rim: '#b9621c', stripe: '#d5741f', look: [0, 0.95, 1.06] }, voice: 0.84 },
    { id: 'xian', name: '暹罗', kind: 'cat', dot: '#5b4438', build: cat, coat: { kind: 4, fur: '#f3e6cf', stripe: '#4a352c', eye: '#7cc4f4', rim: '#b39c82', line: '#8b7664' }, voice: 1.12 },
    { id: 'ha', name: '哈士奇', kind: 'dog', dot: '#5c6675', build: { ...pup, che: 1.06, tail: [6, 4.4, 6.2], tailAdd: [0.55, 1.5, 0.3], earLen: 0.9 }, coat: { skin: 'ha', plain: '#f8f6f1', fur: '#5d6779', nose: '#17181c', smile: 0, rim: '#3c4452', line: '#7b8494', ...eyes('#8fd0f5', '#1c2129') }, voice: 0.8 },
    { id: 'sa', name: '萨摩耶', kind: 'dog', dot: '#d8d3c8', build: { ...pup, broad: 5, che: 1.2, pel: 1.14, neck: 14.6, leg: 1.08, wide: 1.08, belly: [-1, 0, 11], cheek: [11.6, -6, 9.6, 3], earLen: 0.74, earShape: [9.4, 2.2, 1.2, 1], tail: [6.6, 5.4, 6], tailAdd: [0.7, 2.6, 0.35] }, heavy: 0.3, coat: { fur: '#f7f3ec', nose: '#1f1a1a', smile: 0, rim: '#b9b0a4', line: '#b9b0a4', ...eyes('#f0b63a', '#2a2320') }, voice: 1.1 },
  ];
  for (const { build: b } of LIST) b.ahead = b.long ? Math.max(0, Math.round(1.2 * (b.long + (b.snout ? b.snout[1] + b.snout[2] * 0.9 - 25.2 : b.skull[2] - 18.2)))) : 0;
  for (const q of LIST) q.coat.edge = EDGE;
  const byId = new Map(LIST.map((q) => [q.id, q]));
  const of = (id) => byId.get(id) || byId.get('mo');
  window.CatLooks = { LIST, of, has: (id) => byId.has(id), build: (id) => of(id).build, coat: (id) => of(id).coat, dog: (id) => of(id).kind === 'dog' };
})();
