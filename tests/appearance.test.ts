import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultAppearance, defaultBackdrop, parseAppearance, parseBackdrop, parseBackdropImage } from '../packages/appearance/index.ts';
import { AppearanceStore } from '../apps/host/appearance.ts';

const png = 'data:image/png;base64,iVBORw0KGgo=';
test('backdrops validate scene, accent, dim, motion and image references', () => {
  assert.deepEqual(parseBackdrop(defaultBackdrop()), { scene: 'aurora', hue: 186, dim: 0, motion: true });
  for (const bad of [{ ...defaultBackdrop(), scene: 'lava' }, { ...defaultBackdrop(), hue: 360 }, { ...defaultBackdrop(), dim: 95 }, { ...defaultBackdrop(), motion: 'yes' },
    { ...defaultBackdrop(), scene: 'image' }, { ...defaultBackdrop(), imageId: 'a'.repeat(64) }, { ...defaultBackdrop(), scene: 'image', imageId: '../x' }]) assert.throws(() => parseBackdrop(bad), /backdrop|image/i);
  assert.equal(parseBackdrop({ ...defaultBackdrop(), scene: 'image', imageId: 'a'.repeat(64) }).imageId, 'a'.repeat(64));
  assert.throws(() => parseAppearance({ ...defaultAppearance(), workspaces: { '../bad': defaultBackdrop() } }), /Invalid/);
  assert.equal(parseBackdropImage(png), png);
  for (const bad of ['https://example.com/a.png', 'data:text/html;base64,PGI+', `data:image/png;base64,${'A'.repeat(2_800_000)}`]) assert.throws(() => parseBackdropImage(bad), /image under 2 MB/);
});
test('the host keeps dashboard and per-workspace backdrops with revisions, and drops deleted workspaces', t => {
  const root = mkdtempSync(join(tmpdir(), 'appearance-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AppearanceStore(root);
  assert.deepEqual(store.list(), defaultAppearance());
  const stars = { ...defaultBackdrop(), scene: 'starfield' as const, hue: 300 };
  assert.equal(store.save({ revision: 0, backdrop: stars }, ['a']).dashboard.scene, 'starfield');
  assert.throws(() => store.save({ revision: 0, backdrop: stars }, ['a']), error => (error as { status: number }).status === 409);
  assert.deepEqual(store.save({ revision: 1, workspaceId: 'a', backdrop: { ...stars, scene: 'circuit' } }, ['a']).workspaces.a?.scene, 'circuit');
  assert.throws(() => store.save({ revision: 2, workspaceId: 'gone', backdrop: stars }, ['a']), /no longer exists/);
  assert.deepEqual(new AppearanceStore(root).save({ revision: 2, backdrop: stars }, []).workspaces, {}, 'deleted workspaces lose their entries');
  const back = store.save({ revision: 3, workspaceId: 'a', backdrop: stars }, ['a']);
  assert.equal(store.save({ revision: back.revision, workspaceId: 'a', backdrop: null }, ['a']).workspaces.a, undefined);
  writeFileSync(join(root, 'appearance.json'), '{"version":1}');
  assert.throws(() => store.list(), /preserved/);
});
test('images are stored once by content, must exist when referenced, and are pruned after a grace period', t => {
  const root = mkdtempSync(join(tmpdir(), 'appearance-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new AppearanceStore(root);
  const { id } = store.storeImage(png);
  assert.equal(store.storeImage(png).id, id); assert.equal(store.image(id).src, png);
  assert.throws(() => store.save({ revision: 0, backdrop: { ...defaultBackdrop(), scene: 'image', imageId: 'b'.repeat(64) } }, []), /no longer on this host/);
  store.save({ revision: 0, backdrop: { ...defaultBackdrop(), scene: 'image', imageId: id } }, []);
  const old = store.storeImage('data:image/png;base64,AAAA').id, path = join(root, 'backdrops', `${old}.txt`);
  store.save({ revision: 1, backdrop: { ...defaultBackdrop(), scene: 'image', imageId: id } }, []);
  assert.ok(existsSync(path), 'a fresh upload survives until it is used');
  utimesSync(path, new Date(0), new Date(0));
  store.save({ revision: 2, backdrop: defaultBackdrop() }, []);
  assert.equal(existsSync(path), false); assert.equal(readdirSync(join(root, 'backdrops')).length, 1, 'the recently used image stays within its grace period');
  assert.throws(() => store.image('c'.repeat(64)), /not found/);
});
