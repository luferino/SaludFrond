import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const KEY = '6f1c2b8e-4d3a-4f5b-9c7d-8e9f0a1b2c3d';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const options = { httpOnly: true, sameSite: 'lax', path: '/', secure: false, maxAge: 23 * 60 * 60 };

async function load() {
 const file = new URL('src/pods/endodontics-draft/create-idempotency.ts', root);
 const code = ts.transpileModule(await readFile(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
 const sandbox = vm.createContext({ crypto: globalThis.crypto });
 const mod = new vm.SourceTextModule(code, { context: sandbox, identifier: file.href, initializeImportMeta: (meta) => { meta.env = { PROD: false }; } });
 await mod.link(() => { throw new Error('create-idempotency.ts must not import runtime modules'); });
 await mod.evaluate();
 return mod.namespace;
}

function jar(initial = {}) {
 const values = new Map(Object.entries(initial));
 const sets = [];
 const deletes = [];
 return {
  values, sets, deletes,
  get: (name) => (values.has(name) ? { value: values.get(name) } : undefined),
  set: (name, value, opts) => { values.set(name, value); sets.push({ name, value, options: opts }); },
  delete: (name, opts) => { values.delete(name); deletes.push({ name, options: opts }); },
 };
}

test('the key cookie is scoped to one assignment', async () => {
 const helper = await load();
 assert.equal(helper.createKeyCookieName('15'), 'endodontics_create_key_15');
 assert.notEqual(helper.createKeyCookieName('15'), helper.createKeyCookieName('16'));
});

test('isUuidV4 accepts only canonical version 4 UUIDs in any letter case', async () => {
 const { isUuidV4 } = await load();
 for (const valid of [KEY, KEY.toUpperCase(), '0b9d7c4e-1a2f-4e6b-8d3c-5f7a9b1c2d4e']) assert.equal(isUuidV4(valid), true, valid);
 for (const invalid of [
  '6f1c2b8e-4d3a-1f5b-9c7d-8e9f0a1b2c3d', // version 1
  '6f1c2b8e-4d3a-3f5b-9c7d-8e9f0a1b2c3d', // version 3
  '6f1c2b8e-4d3a-4f5b-cc7d-8e9f0a1b2c3d', // invalid variant nibble
  `${KEY} `, ' 6f1c2b8e-4d3a-4f5b-9c7d-8e9f0a1b2c3d', 'not-a-uuid', '', null, 42,
 ]) assert.equal(isUuidV4(invalid), false, String(invalid));
});

test('a stored valid key is reused without rewriting its cookie', async () => {
 const helper = await load();
 const cookies = jar({ endodontics_create_key_15: KEY });
 assert.equal(helper.resolveCreateKey(cookies, '15'), KEY);
 assert.deepEqual(cookies.sets, []);
});

test('a missing or invalid stored value is replaced by a new UUID v4 stored with the required cookie options', async () => {
 const helper = await load();
 for (const stored of [undefined, 'not-a-uuid', '', '6f1c2b8e-4d3a-1f5b-9c7d-8e9f0a1b2c3d']) {
  const cookies = jar(stored === undefined ? {} : { endodontics_create_key_15: stored });
  const key = helper.resolveCreateKey(cookies, '15');
  assert.match(key, UUID_V4);
  assert.deepEqual(JSON.parse(JSON.stringify(cookies.sets)), [{ name: 'endodontics_create_key_15', value: key, options }], String(stored));
 }
});

test('clearCreateKey deletes only this assignment cookie at path /', async () => {
 const helper = await load();
 const cookies = jar({ endodontics_create_key_15: KEY, endodontics_create_key_16: KEY });
 helper.clearCreateKey(cookies, '15');
 assert.deepEqual(JSON.parse(JSON.stringify(cookies.deletes)), [{ name: 'endodontics_create_key_15', options: { path: '/' } }]);
 assert.equal(cookies.values.has('endodontics_create_key_16'), true);
});
