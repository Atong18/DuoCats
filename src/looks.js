(function () {
  'use strict';
  const { slim, fat } = window.CatPose.BUILD;
  const EDGE = '#fbfaf6';
  const LIST = [
    { id: 'mo', name: '黑猫', kind: 'cat', dot: '#0a0a0b', build: slim, coat: { fur: '#060607', eye: '#f0b63a', rim: '#48484e' }, voice: 1.05 },
    { id: 'nuo', name: '大橘', kind: 'cat', dot: '#f2963a', build: fat, heavy: 1, coat: { kind: 1, fur: '#f2963a', eye: '#2b1609', rim: '#b9621c', stripe: '#d5741f', look: [0, 0.95, 1.06] }, voice: 0.84 },
  ];
  for (const { build: b } of LIST) b.ahead = b.long ? Math.max(0, Math.round(1.2 * (b.long + (b.snout ? b.snout[1] + b.snout[2] * 0.9 - 25.2 : b.skull[2] - 18.2)))) : 0;
  for (const q of LIST) q.coat.edge = EDGE;
  const byId = new Map(LIST.map((q) => [q.id, q]));
  const of = (id) => byId.get(id) || byId.get('mo');
  window.CatLooks = { LIST, of, has: (id) => byId.has(id), build: (id) => of(id).build, coat: (id) => of(id).coat, dog: () => false };
})();
