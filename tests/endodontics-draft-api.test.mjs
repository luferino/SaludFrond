import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const apiPath = 'src/pods/endodontics-draft/api.ts';
const patient = 'a1b2c3d4-e5f6-4890-abcd-ef0123456789';
const subject = '01234567-89ab-4def-8123-456789abcdef';
const group = 'abcdef01-2345-4789-abcd-ef0123456789';
const author = '11111111-2222-4333-8444-555555555555';
const habilitation = '99999999-8888-4777-8666-555555555555';
const timestamp = '2026-11-06T12:00:00.000Z';
const content = { pain: { intensity: 0, note: null }, extra: ['preserved', false] };
const row = (overrides = {}) => ({
 id: '9223372036854775807', clinical_record_id: '9223372036854775806', patient_id: patient,
 author_id: author, origin_student_habilitation_id: habilitation, origin_subject_id: subject,
 origin_group_id: group, content, status: 'draft', version: '3', created_at: timestamp, updated_at: timestamp,
 ...overrides,
});

async function harness(responses = []) {
 const requests = [];
 const headers = [];
 const deleted = [];
 const cookies = { get: (name) => name === 'session' ? { value: 'token' } : undefined, delete(name) { deleted.push(name); } };
 const sandbox = vm.createContext({ URL, Response, Error, Date, BigInt, Set, fetch: async (url, init) => {
  requests.push({ url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) });
  headers.push(init.headers);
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
   if (specifier === './session') return new vm.SyntheticModule(['getSession', 'clearSession'], function () {
    this.setExport('getSession', (jar) => jar.get('session')?.value ?? null);
    this.setExport('clearSession', (jar) => jar.delete('session', { path: '/' }));
   }, { context: sandbox });
   return compile(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href);
  });
  return mod;
 }
 const mod = await compile(new URL(apiPath, root).href);
 await mod.evaluate();
 return { api: mod.namespace, cookies, requests, headers, deleted, ApiError: mod.namespace.ApiError };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test('discovers active subject/group pairs through the exact items envelope and no-query route', async () => {
 const { api, cookies, requests } = await harness([{ body: { items: [{ subject_id: subject, academic_group_id: group }] } }]);
 assert.deepEqual(plain(await api.listEndodonticsContexts(cookies)), { status: 'ok', items: [{ subject_id: subject, academic_group_id: group }] });
 assert.deepEqual(requests, [{ url: 'https://backend.invalid/endodontics-subjects/mine', method: 'GET', body: undefined }]);
 const empty = await harness([{ body: { items: [] } }]);
 assert.deepEqual(plain(await empty.api.listEndodonticsContexts(empty.cookies)), { status: 'ok', items: [] });
});

test('discovery rejects malformed pairs and preserves forbidden as distinct from empty', async () => {
 for (const body of [{ items: [{ subject_id: subject }] }, { items: [{ subject_id: subject, academic_group_id: 'x' }] }, { items: [], extra: true }, []]) {
  const h = await harness([{ body }]);
  await assert.rejects(h.api.listEndodonticsContexts(h.cookies));
 }
 const denied = await harness([{ status: 403, body: { error: { code: 'FORBIDDEN', message: 'forbidden' } } }]);
 assert.deepEqual(plain(await denied.api.listEndodonticsContexts(denied.cookies)), { status: 'forbidden' });
});

test('lists the exact first-page endpoint and validates the bounded rows envelope', async () => {
 const h = await harness([{ body: { items: [row()] } }]);
 assert.deepEqual(plain(await h.api.listEndodonticsDrafts(h.cookies)), [row()]);
 assert.deepEqual(h.requests, [{ url: 'https://backend.invalid/endodontics-drafts', method: 'GET', body: undefined }]);
 for (const body of [{ items: [row()], limit: 50 }, { items: [row({ version: 3 })] }, { items: [row({ status: 'closed' })] }, { items: Array(51).fill(row()) }]) {
  const bad = await harness([{ body }]);
  await assert.rejects(bad.api.listEndodonticsDrafts(bad.cookies));
 }
});

test('reads one decimal-string id and rejects a mismatched response id', async () => {
 const h = await harness([{ body: row() }]);
 assert.equal((await h.api.getEndodonticsDraft('9223372036854775807', h.cookies)).id, '9223372036854775807');
 assert.equal(h.requests[0].url, 'https://backend.invalid/endodontics-drafts/9223372036854775807');
 const bad = await harness([{ body: row({ id: '4' }) }]);
 await assert.rejects(bad.api.getEndodonticsDraft('5', bad.cookies));
});

test('creates once with exact context and untouched JSON content', async () => {
 const h = await harness([{ status: 201, body: row({ version: '1' }) }]);
 const result = await h.api.createEndodonticsDraft({ patient_id: patient, subject_id: subject, academic_group_id: group, content }, h.cookies);
 assert.deepEqual(h.requests, [{ url: 'https://backend.invalid/endodontics-drafts', method: 'POST', body: { patient_id: patient, subject_id: subject, academic_group_id: group, content } }]);
 assert.deepEqual(plain(result.content), content);
 const invalid = await harness();
 await assert.rejects(invalid.api.createEndodonticsDraft({ patient_id: patient, subject_id: subject, academic_group_id: group, content: [] }));
 assert.equal(invalid.requests.length, 0);
});

test('rejects content that JSON cannot round-trip unchanged before any create or replace request', async () => {
 class Note { constructor() { this.text = 'x'; } }
 let getterReads = 0;
 const withGetter = Object.defineProperty({}, 'pain', { enumerable: true, get: () => { getterReads += 1; return 1; } });
 const withHiddenKey = Object.defineProperty({}, 'pain', { enumerable: false, value: 1 });
 const toJsonAccessorPrototype = Object.defineProperty(Object.create(null), 'toJSON', { get: () => { getterReads += 1; return () => 'changed'; } });
 const arrayWithExtraKey = Object.assign([1, 2], { note: 'x' });
 class List extends Array {}
 const nonJson = [
  ['Date', { taken_at: new Date(timestamp) }], ['Map', { answers: new Map() }], ['Set', { answers: new Set() }], ['RegExp', { pattern: /x/ }],
  ['class instance', { note: new Note() }], ['inherited toJSON', { pain: Object.create({ toJSON: () => 'changed' }) }],
  ['sparse array', { list: [1, , 3] }], ['array extra key', { list: arrayWithExtraKey }], ['array subclass', { list: List.from([1]) }],
  ['accessor', withGetter], ['non-enumerable key', withHiddenKey], ['symbol key', { [Symbol('x')]: 1 }],
  ['inherited toJSON accessor', { pain: Object.create(toJsonAccessorPrototype) }],
 ];
 for (const [name, value] of nonJson) {
  const create = await harness();
  await assert.rejects(create.api.createEndodonticsDraft({ patient_id: patient, subject_id: subject, academic_group_id: group, content: value }, create.cookies), /JSON object/, name);
  assert.equal(create.requests.length, 0, name);
  const replace = await harness();
  await assert.rejects(replace.api.replaceEndodonticsDraft('1', '3', value, replace.cookies), /JSON object/, name);
  assert.equal(replace.requests.length, 0, name);
 }
 assert.equal(getterReads, 0, 'validation reads descriptors, never getters');
 const nullPrototype = Object.assign(Object.create(null), { pain: { intensity: 2 }, list: [null, 'a', { b: false }] });
 const accepted = await harness([{ body: row({ id: '1', version: '4' }) }]);
 await accepted.api.replaceEndodonticsDraft('1', '3', nullPrototype, accepted.cookies);
 assert.deepEqual(accepted.requests[0].body, { expected_version: '3', content: { pain: { intensity: 2 }, list: [null, 'a', { b: false }] } });
 // An own `__proto__` key is valid JSON and serializes unchanged, so it is accepted and sent as is.
 const protoKey = JSON.parse('{"__proto__":{"a":1},"b":2}');
 const ownProto = await harness([{ body: row({ id: '1', version: '4' }) }]);
 await ownProto.api.replaceEndodonticsDraft('1', '3', protoKey, ownProto.cookies);
 assert.deepEqual(ownProto.requests[0].body.content, JSON.parse('{"__proto__":{"a":1},"b":2}'));
});

test('replaces complete content with exact expected version without numeric conversion or retry', async () => {
 const h = await harness([{ body: row({ version: '4' }) }]);
 const result = await h.api.replaceEndodonticsDraft('9223372036854775807', '3', content, h.cookies);
 assert.equal(result.version, '4');
 assert.deepEqual(h.requests, [{ url: 'https://backend.invalid/endodontics-drafts/9223372036854775807', method: 'PATCH', body: { expected_version: '3', content } }]);
 const badVersion = await harness();
 await assert.rejects(badVersion.api.replaceEndodonticsDraft('1', '03', {}, badVersion.cookies));
 assert.equal(badVersion.requests.length, 0);
 const conflict = await harness([{ status: 409, body: { error: { code: 'CONFLICT', message: 'stale' } } }]);
 await assert.rejects(conflict.api.replaceEndodonticsDraft('1', '3', {}, conflict.cookies), (error) => error.status === 409 && error.code === 'CONFLICT' && error.message === 'stale');
 assert.equal(conflict.requests.length, 1);
 for (const status of [401, 500]) {
  const failure = await harness([{ status, body: { error: { code: `HTTP_${status}`, message: 'upstream failure' } } }]);
  await assert.rejects(failure.api.replaceEndodonticsDraft('1', '3', {}, failure.cookies), (error) => error.status === status && error.code === (status === 401 ? 'UNAUTHORIZED' : `HTTP_${status}`));
  assert.equal(failure.requests.length, 1);
 }
 const unchanged = await harness([{ body: row({ id: '1', version: '3' }) }]);
 await assert.rejects(unchanged.api.replaceEndodonticsDraft('1', '3', {}, unchanged.cookies), /could not be confirmed/);
 assert.equal(unchanged.requests.length, 1);
});

const reportPath = 'https://backend.invalid/endodontics-drafts/8/treatment-report';
const reportContent = { treated_teeth: ['16'], session_count: 0, observations: null };
const report = (overrides = {}) => ({
 draft_id: '8', content: reportContent, version: '1', status: 'draft', created_by: author,
 created_at: timestamp, updated_at: timestamp, closed_by: null, closed_at: null,
 teacher_habilitation_id: null, ...overrides,
});
const closedReport = (version = '3') => report({
 status: 'closed', version, closed_by: author, closed_at: timestamp, teacher_habilitation_id: habilitation,
});
const backendError = (status, code, message) => ({ status, body: { error: { code, message } } });

test('reads the report by diagnostic ID without turning unrelated 404s into absence', async () => {
 const h = await harness([{ body: report() }, { body: closedReport() },
  backendError(404, 'NOT_FOUND', 'endodontics treatment report was not found'),
  backendError(404, 'NOT_FOUND', 'endodontics draft was not found')]);
 assert.deepEqual(plain(await h.api.getEndodonticsTreatmentReport('8', h.cookies)), report());
 assert.deepEqual(plain(await h.api.getEndodonticsTreatmentReport('8', h.cookies)), closedReport());
 assert.equal(await h.api.getEndodonticsTreatmentReport('8', h.cookies), null);
 await assert.rejects(h.api.getEndodonticsTreatmentReport('8', h.cookies), (e) => e.status === 404 && e.message === 'endodontics draft was not found');
 assert.deepEqual(h.requests, Array.from({ length: 4 }, () => ({ url: reportPath, method: 'GET', body: undefined })));
});

test('creates once with the report content and no diagnostic idempotency key', async () => {
 const h = await harness([{ status: 201, body: report() }, backendError(409, 'CONFLICT', 'treatment report already exists; reload before saving')]);
 assert.deepEqual(plain(await h.api.createEndodonticsTreatmentReport('8', reportContent, h.cookies)), report());
 await assert.rejects(h.api.createEndodonticsTreatmentReport('8', reportContent, h.cookies), (e) => e.status === 409 && e.code === 'CONFLICT');
 assert.deepEqual(h.requests, Array.from({ length: 2 }, () => ({ url: reportPath, method: 'POST', body: { content: reportContent } })));
 assert.deepEqual(h.headers.map((value) => value['Idempotency-Key']), [undefined, undefined]);
});

test('replaces report content by exact version and does not retry a stale edit', async () => {
 const h = await harness([{ body: report({ version: '2', content: {} }) }, backendError(409, 'CONFLICT', 'treatment report changed or is closed; reload before saving')]);
 assert.deepEqual(plain(await h.api.replaceEndodonticsTreatmentReport('8', '1', {}, h.cookies)), report({ version: '2', content: {} }));
 await assert.rejects(h.api.replaceEndodonticsTreatmentReport('8', '1', {}, h.cookies), (e) => e.status === 409 && e.code === 'CONFLICT');
 assert.deepEqual(h.requests, Array.from({ length: 2 }, () => ({ url: reportPath, method: 'PATCH', body: { expected_version: '1', content: {} } })));
});

test('closes with both exact versions and never retries a conflict', async () => {
 const h = await harness([{ body: closedReport() }, backendError(409, 'CONFLICT', 'draft version changed; reload before saving')]);
 assert.deepEqual(plain(await h.api.closeEndodonticsTreatmentReport('8', '2', '9007199254740993', h.cookies)), closedReport());
 await assert.rejects(h.api.closeEndodonticsTreatmentReport('8', '2', '9007199254740993', h.cookies), (e) => e.status === 409 && e.code === 'CONFLICT');
 assert.deepEqual(h.requests, Array.from({ length: 2 }, () => ({ url: `${reportPath}/close`, method: 'POST', body: { expected_version: '2', expected_draft_version: '9007199254740993' } })));
});

test('rejects invalid requests before transport and cannot confirm mismatched or malformed reports', async () => {
 const h = await harness([{ body: report({ draft_id: '9' }) }, { body: report({ status: 'open' }) },
  { body: report({ content: [] }) }, { body: closedReport('2') }, { body: report({ version: '2' }) }]);
 await assert.rejects(h.api.getEndodonticsTreatmentReport('08', h.cookies), /invalid/i);
 await assert.rejects(h.api.createEndodonticsTreatmentReport('8', [], h.cookies), /JSON object/);
 await assert.rejects(h.api.replaceEndodonticsTreatmentReport('8', '01', {}, h.cookies), /invalid/i);
 await assert.rejects(h.api.closeEndodonticsTreatmentReport('8', '2', '00', h.cookies), /invalid/i);
 assert.equal(h.requests.length, 0);
 for (let i = 0; i < 3; i += 1) await assert.rejects(h.api.getEndodonticsTreatmentReport('8', h.cookies), /response/i);
 await assert.rejects(h.api.closeEndodonticsTreatmentReport('8', '2', '1', h.cookies), /could not be confirmed/);
 await assert.rejects(h.api.closeEndodonticsTreatmentReport('8', '1', '1', h.cookies), /could not be confirmed/);
 assert.equal(h.requests.length, 5);
});

const KEY = '6f1c2b8e-4d3a-4f5b-9c7d-8e9f0a1b2c3d';
const createInput = { patient_id: patient, subject_id: subject, academic_group_id: group, content: {} };

test('a keyed create sends one UUID v4 Idempotency-Key header and the unchanged body', async () => {
 const h = await harness([{ status: 201, body: row({ version: '1' }) }]);
 await h.api.createEndodonticsDraft(createInput, h.cookies, { idempotencyKey: KEY });
 assert.equal(h.headers[0]['Idempotency-Key'], KEY);
 assert.equal(h.headers[0].Authorization, 'Bearer token');
 assert.deepEqual(h.requests, [{ url: 'https://backend.invalid/endodontics-drafts', method: 'POST', body: createInput }]);
});

test('a keyed create confirms a 200 replay and a 201 insert through the same validated response', async () => {
 for (const status of [200, 201]) {
  const h = await harness([{ status, body: row({ version: '1' }) }]);
  const draft = await h.api.createEndodonticsDraft(createInput, h.cookies, { idempotencyKey: KEY });
  assert.equal(draft.id, '9223372036854775807', String(status));
 }
});

test('a keyed create maps 400, 404, 409 and 500 to typed ApiErrors and never retries', async () => {
 for (const [status, code, message] of [
  [400, 'VALIDATION_ERROR', 'Idempotency-Key must be a UUID v4'],
  [404, 'NOT_FOUND', 'Assignment not found'],
  [409, 'CONFLICT', 'Idempotency-Key was already used with a different request'],
  [500, 'INTERNAL', 'boom'],
 ]) {
  const h = await harness([{ status, body: { error: { code, message } } }]);
  await assert.rejects(h.api.createEndodonticsDraft(createInput, h.cookies, { idempotencyKey: KEY }), (error) => error instanceof h.ApiError && error.status === status && error.code === code && error.message === message, String(status));
  assert.equal(h.requests.length, 1, String(status));
 }
});

test('an unkeyed create sends no Idempotency-Key header and keeps the shared transport body', async () => {
 const h = await harness([{ status: 201, body: row({ version: '1' }) }]);
 await h.api.createEndodonticsDraft(createInput, h.cookies);
 assert.equal(h.headers[0]['Idempotency-Key'], undefined);
 assert.deepEqual(h.requests[0].body, createInput);
});

test('a keyed 401 clears the session cookie exactly like the shared client', async () => {
 const h = await harness([{ status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'expired' } } }]);
 await assert.rejects(h.api.createEndodonticsDraft(createInput, h.cookies, { idempotencyKey: KEY }), (error) => error.status === 401 && error.code === 'UNAUTHORIZED');
 assert.deepEqual(h.deleted, ['session']);
});

test('a keyed create rejects a non-UUID-v4 key before any request is sent', async () => {
 for (const key of ['not-a-uuid', '6f1c2b8e-4d3a-1f5b-9c7d-8e9f0a1b2c3d']) {
  const h = await harness();
  await assert.rejects(h.api.createEndodonticsDraft(createInput, h.cookies, { idempotencyKey: key }), /idempotency key is invalid/);
  assert.equal(h.requests.length, 0, key);
 }
});
