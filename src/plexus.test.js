import test from 'node:test';
import assert from 'node:assert/strict';
import { project } from './plexus.js';

test('3D projection: centre stays put, nearer points look bigger', () => {
  assert.deepEqual(project([0, 0, 0], 1, 1, 2), { x: 0, y: 0, s: 1, z: 0 });
  const near = project([0.5, 0, -1], 0, 0, 2), far = project([0.5, 0, 1], 0, 0, 2);
  assert.ok(near.s > 1 && far.s < 1);
  assert.ok(near.x > far.x); // نفس النقطة أبعد = أقرب للمركز
  const turned = project([1, 0, 0], Math.PI / 2, 0, 2); // ربع لفة حول Y تودّي X لعمق الشاشة
  assert.ok(Math.abs(turned.x) < 1e-9 && turned.z < 0);
});
