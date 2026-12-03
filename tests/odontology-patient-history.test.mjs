import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const apiPath = 'src/pods/odontology-patient-history/api.ts';
const patientId = 'a1b2c3d4-e5f6-4890-abcd-ef0123456789';
const largeId = '9223372036854775807';
const finalizedAt = '2026-11-18T12:00:00.000Z';
const item = (overrides = {}) => ({ kind: 'hygiene_procedure', id: largeId, draft_id: largeId, status: 'approved', finalized_at: finalizedAt, ...overrides });

async function harness(responses = []) {
 const requests = [];
 const writes = [];
 const cookies = {
  get: (name) => name === 'session' ? { value: 'session-token' } : undefined,
  set: (...args) => writes.push(['set', ...args]), delete: (...args) => writes.push(['delete', ...args]),
 };
 const sandbox = vm.createContext({ URL, URLSearchParams, Response, Error, Date, BigInt, fetch: async (url, init) => {
  requests.push({ url, method: init.method, authorization: init.headers.Authorization, body: init.body === undefined ? undefined : JSON.parse(init.body) });
  const response = responses.shift();
  if (!response) throw new Error(`Unexpected request ${init.method} ${url}`);
  return Response.json(response.body, { status: response.status ?? 200 });
 } });
 const cache = new Map();
 async function compile(identifier) {
  if (cache.has(identifier)) return cache.get(identifier);
  const code = await readFile(new URL(identifier), 'utf8');
  const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(output, { context: sandbox, identifier, initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid' }; } });
  cache.set(identifier, mod);
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   if (specifier === '../../shared/session') return new vm.SyntheticModule(['getSession', 'clearSession'], function () {
    this.setExport('getSession', (jar) => jar.get('session')?.value ?? null);
    this.setExport('clearSession', (jar) => jar.delete('session', { path: '/' }));
   }, { context: sandbox });
   return compile(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href);
  });
  return mod;
 }
 const mod = await compile(new URL(apiPath, root).href);
 await mod.evaluate();
 return { api: mod.namespace, cookies, requests, writes };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test('history listing is authenticated GET, preserves every approved row and BIGINT strings', async () => {
 const rows = [
  item({ kind: 'oral_surgery', id: '7', draft_id: '3', status: 'closed', finalized_at: '2026-11-19T12:00:00Z' }),
  item({ kind: 'endodontics', id: largeId, draft_id: '9', status: 'discharged' }),
  item({ kind: 'endodontics', id: '10', draft_id: '4', status: 'closed' }),
  item({ kind: 'hygiene_procedure', id: '10', draft_id: '3' }),
  item({ kind: 'hygiene_procedure', id: '9', draft_id: '3', finalized_at: '2026-11-18T09:00:00-03:00' }),
 ];
 const env = await harness([{ body: { items: rows } }]);
 assert.deepEqual(plain(await env.api.listOdontologyPatientHistory(patientId, env.cookies, { limit: 7, offset: 11 })), rows);
 assert.deepEqual(env.requests, [{ url: `https://backend.invalid/odontology-patient-history/${patientId}?limit=7&offset=11`, method: 'GET', authorization: 'Bearer session-token', body: undefined }]);
 assert.deepEqual(env.writes, []);
});

test('empty history is an empty list and server errors remain errors', async () => {
 const empty = await harness([{ body: { items: [] } }]);
 assert.deepEqual(plain(await empty.api.listOdontologyPatientHistory(patientId, empty.cookies)), []);
 assert.equal(empty.requests[0].url, `https://backend.invalid/odontology-patient-history/${patientId}?limit=50&offset=0`);
 for (const status of [400, 401, 403]) {
  const rejected = await harness([{ status, body: { error: { message: 'fixture refusal' } } }]);
  await assert.rejects(rejected.api.listOdontologyPatientHistory(patientId, rejected.cookies), (error) => error.status === status);
  assert.equal(rejected.requests.length, 1);
  assert.deepEqual(plain(rejected.writes), status === 401 ? [['delete', 'session', { path: '/' }]] : []);
 }
});

test('invalid patient UUID and paging inputs are rejected before fetching', async () => {
 const env = await harness();
 for (const id of ['', 'x', 'a1b2c3d4-e5f6-4890-abcd-ef012345678z']) await assert.rejects(env.api.listOdontologyPatientHistory(id, env.cookies));
 for (const page of [{ limit: 0, offset: 0 }, { limit: 101, offset: 0 }, { limit: 1, offset: -1 }, { limit: 1, offset: 2147483648 }, { limit: 1.5, offset: 0 }]) {
  await assert.rejects(env.api.listOdontologyPatientHistory(patientId, env.cookies, page));
 }
 assert.equal(env.requests.length, 0);
});

test('page parser defaults, accepts bounded canonical values, and rejects repeats or invalid values', async () => {
 const { api } = await harness();
 assert.deepEqual(plain(api.parseOdontologyHistoryPage(new URLSearchParams())), { limit: 50, offset: 0 });
 assert.deepEqual(plain(api.parseOdontologyHistoryPage(new URLSearchParams('history_limit=100&history_offset=2147483647'))), { limit: 100, offset: 2147483647 });
 for (const query of ['history_limit=1&history_limit=2', 'history_offset=0&history_offset=1', 'history_limit=0', 'history_limit=101', 'history_limit=01', 'history_limit=1.5', 'history_offset=-1', 'history_offset=2147483648', 'history_offset=01']) {
  assert.throws(() => api.parseOdontologyHistoryPage(new URLSearchParams(query)), Error, query);
 }
});

test('history response and each row must have exact fields, supported kind/status, decimal IDs and ISO timestamp', async () => {
 const invalidBodies = [
  {}, { items: [], extra: true }, { items: [item({ extra: true })] },
  { items: [item({ kind: 'hygiene', status: 'approved' })] },
  ...Object.entries({ oral_surgery: ['approved', 'discharged', 'draft'], endodontics: ['approved', 'draft'], hygiene_procedure: ['closed', 'discharged', 'draft'] })
   .flatMap(([kind, statuses]) => statuses.map((status) => ({ items: [item({ kind, status })] }))),
  { items: [item({ id: 3 })] }, { items: [item({ id: '0' })] }, { items: [item({ id: '01' })] },
  { items: [item({ draft_id: '1.0' })] }, { items: [item({ finalized_at: '2026-02-30T12:00:00.000Z' })] },
  { items: [item({ finalized_at: 'today' })] }, { items: [null] },
 ];
 for (const body of invalidBodies) {
  const env = await harness([{ body }]);
  await assert.rejects(env.api.listOdontologyPatientHistory(patientId, env.cookies), Error, JSON.stringify(body));
 }
 const oversized = await harness([{ body: { items: [item({ id: '1' }), item({ id: '2' })] } }]);
 await assert.rejects(oversized.api.listOdontologyPatientHistory(patientId, oversized.cookies, { limit: 1, offset: 0 }), Error);
});
