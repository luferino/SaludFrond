import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const KEY = '6f1c2b8e-4d3a-4f5b-9c7d-8e9f0a1b2c3d';
const plain = (value) => JSON.parse(JSON.stringify(value));

/** Compiles the real `src/shared/apiClient.ts` (and its real `session.ts`) with a recording fetch stub. */
async function harness({ token = 'token', responses = [] } = {}) {
 const requests = [];
 const deleted = [];
 const cookies = {
  get: (name) => (name === 'session' && token ? { value: token } : undefined),
  delete(name) { deleted.push(name); },
 };
 const sandbox = vm.createContext({ URL, Response, Error, Date, fetch: async (url, init) => {
  requests.push({ url, method: init.method, headers: init.headers, body: init.body, redirect: init.redirect });
  const response = responses.shift();
  if (!response) throw new Error(`Unexpected request ${init.method} ${url}`);
  if (response.networkError) throw new TypeError('fetch failed');
  if (response.location) {
   if (init.redirect === 'error') throw new TypeError('unexpected redirect');
   requests.push({ url: response.location, method: init.method, body: init.body });
   return new Response('fixture', { headers: { 'Content-Type': 'application/pdf' } });
  }
  return Response.json(response.body ?? {}, { status: response.status ?? 200 });
 } });
 const cache = new Map();
 async function compile(identifier) {
  if (cache.has(identifier)) return cache.get(identifier);
  const file = identifier.startsWith('file:') ? identifier : new URL(identifier, root).href;
  const code = await readFile(new URL(file), 'utf8');
  const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(output, { context: sandbox, identifier: file, initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid', PROD: false }; } });
  cache.set(identifier, mod);
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   return compile(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href);
  });
  return mod;
 }
 const mod = await compile('src/shared/apiClient.ts');
 await mod.evaluate();
 return { apiFetch: mod.namespace.apiFetch, apiFetchBinary: mod.namespace.apiFetchBinary, requests, deleted, cookies };
}

test('a supplied header is sent, and a caller cannot override Authorization or Content-Type', async () => {
 const h = await harness({ responses: [{ body: { ok: true } }] });
 await h.apiFetch('/endodontics-drafts', {
  method: 'POST', body: { a: 1 }, cookies: h.cookies,
  headers: { 'Idempotency-Key': KEY, Authorization: 'Bearer hostile', authorization: 'Bearer hostile-lower', 'content-type': 'text/plain' },
 });
 assert.deepEqual(plain(h.requests[0].headers), { 'Idempotency-Key': KEY, 'Content-Type': 'application/json', Authorization: 'Bearer token' });
 assert.equal(h.requests[0].body, JSON.stringify({ a: 1 }));

 // Without a session the client sends no Authorization, and it still does not take the caller's value.
 const anonymous = await harness({ token: null, responses: [{ body: { ok: true } }] });
 await anonymous.apiFetch('/endodontics-drafts', { cookies: anonymous.cookies, headers: { Authorization: 'Bearer hostile', 'Idempotency-Key': KEY } });
 assert.deepEqual(plain(anonymous.requests[0].headers), { 'Idempotency-Key': KEY, 'Content-Type': 'application/json' });
});

test('a call without headers keeps the exact request shape and the 401 session clear', async () => {
 const get = await harness({ responses: [{ body: { items: [] } }] });
 await get.apiFetch('/groups', { cookies: get.cookies });
 assert.deepEqual(Object.keys(get.requests[0].headers), ['Content-Type', 'Authorization']);
 assert.deepEqual(plain(get.requests[0].headers), { 'Content-Type': 'application/json', Authorization: 'Bearer token' });
 assert.equal(get.requests[0].method, 'GET');
 assert.equal(get.requests[0].body, undefined);
 assert.equal(get.requests[0].redirect, undefined);

 const post = await harness({ responses: [{ body: { ok: true } }] });
 await post.apiFetch('/x', { method: 'POST', body: { b: 2 }, cookies: post.cookies });
 assert.deepEqual(plain(post.requests[0].headers), { 'Content-Type': 'application/json', Authorization: 'Bearer token' });
 assert.equal(post.requests[0].body, JSON.stringify({ b: 2 }));

 const unauthorized = await harness({ responses: [{ status: 401, body: { error: { code: 'EXPIRED', message: 'expired' } } }] });
 await assert.rejects(unauthorized.apiFetch('/x', { cookies: unauthorized.cookies }), (error) => error.status === 401 && error.code === 'UNAUTHORIZED');
 assert.deepEqual(unauthorized.deleted, ['session']);
});

test('authenticated PDF GET and POST refuse upstream redirects instead of returning or forwarding bytes', async () => {
 const path = '/oral-surgery-drafts/1/consent/2/attachment';
 for (const method of ['GET', 'POST']) {
  const h = await harness({ responses: [{ location: 'https://redirect.invalid/other.pdf' }] });
  const body = method === 'POST' ? new TextEncoder().encode('%PDF-fictitious') : undefined;
  await assert.rejects(h.apiFetchBinary(path, { method, body, contentType: 'application/pdf', cookies: h.cookies }), /^Error: Service unavailable$/);
  assert.deepEqual(h.requests.map(({ url, redirect }) => [url, redirect]), [[`https://backend.invalid${path}`, 'error']]);
  assert.deepEqual(h.deleted, []);
 }
});
