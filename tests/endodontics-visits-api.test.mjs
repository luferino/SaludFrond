import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const apiPath = 'src/pods/endodontics-draft/api.ts';
const author = '11111111-2222-4333-8444-555555555555';
const teacher = '66666666-6666-4666-8666-666666666666';
const habilitation = '99999999-8888-4777-8666-555555555555';
const timestamp = '2026-11-06T12:00:00.000Z';
const draftId = '8';
const reportPath = 'https://backend.invalid/endodontics-drafts/8/treatment-report';
const attendancePath = `${reportPath}/attendance`;
const dischargePath = `${reportPath}/discharge`;
const intervention = { tooth: '16', treatment: 'Pulpectomía' };
const approval = { approved_by: teacher, approved_at: timestamp, teacher_habilitation_id: habilitation };
const visit = (overrides = {}) => ({ id: '21', draft_id: draftId, session_date: '2026-11-06', interventions: [intervention], teacher_approval: null, ...overrides });
const created = (overrides = {}) => ({ id: '21', draft_id: draftId, session_date: '2026-11-06', interventions: [intervention], ...overrides });
const approved = (overrides = {}) => ({ id: '21', draft_id: draftId, approved_by: teacher, approved_at: timestamp, teacher_habilitation_id: habilitation, ...overrides });
const discharge = (overrides = {}) => ({ draft_id: draftId, discharge_date: '2026-11-06', return_date: '2026-11-20', created_by: author, created_at: timestamp, teacher_habilitation_id: habilitation, days_until_return: 14, ...overrides });
const backendError = (status, code, message) => ({ status, body: { error: { code, message } } });
const plain = (value) => JSON.parse(JSON.stringify(value));

async function harness(responses = []) {
 const requests = [];
 const cookies = { get: (name) => name === 'session' ? { value: 'token' } : undefined, delete() {} };
 const sandbox = vm.createContext({ URL, Response, Error, Date, BigInt, Set, Map, Object, Reflect, Symbol, fetch: async (url, init) => {
  requests.push({ url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(init.body) });
  const response = responses.shift();
  if (!response) throw new Error(`Unexpected request ${init.method} ${url}`);
  if (response.network) throw new TypeError('fetch failed');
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
 return { api: mod.namespace, cookies, requests, ApiError: mod.namespace.ApiError };
}

test('lists attendance through the exact GET path and parses every visit; approval time is parsed, not string-compared', async () => {
 const h = await harness([{ body: { items: [
  visit(),
  visit({ id: '22', session_date: '2026-11-07', teacher_approval: approval }),
  visit({ id: '23', teacher_approval: { ...approval, approved_at: 'Nov 6 2026 12:00:00 GMT' } }),
 ] } }]);
 assert.deepEqual(plain(await h.api.listEndodonticsTreatmentAttendance(draftId, h.cookies)), [
  visit(),
  visit({ id: '22', session_date: '2026-11-07', teacher_approval: approval }),
  visit({ id: '23', teacher_approval: { ...approval, approved_at: 'Nov 6 2026 12:00:00 GMT' } }),
 ]);
 assert.deepEqual(h.requests, [{ url: attendancePath, method: 'GET', body: undefined }]);
});

test('attendance list accepts an empty list and the maximum 64-row visit at 4000 code points', async () => {
 const longText = '😀'.repeat(4000);
 const rows = Array.from({ length: 64 }, (_, i) => ({ tooth: String(11 + (i % 8)), treatment: i === 0 ? longText : 'x' }));
 const h = await harness([{ body: { items: [] } }, { body: { items: [visit({ interventions: rows })] } }]);
 assert.deepEqual(plain(await h.api.listEndodonticsTreatmentAttendance(draftId, h.cookies)), []);
 assert.deepEqual(plain(await h.api.listEndodonticsTreatmentAttendance(draftId, h.cookies)), [visit({ interventions: rows })]);
});

test('attendance list rejects malformed visit payloads and envelopes without partial results', async () => {
 const bad = [
  { items: [visit()], extra: true },
  { items: [visit({ id: 21 })] },
  { items: [visit({ id: '0' })] },
  { items: [visit({ draft_id: '9' })] },
  { items: [visit({ session_date: '2026-02-30' })] },
  { items: [visit({ session_date: '2026-1-01' })] },
  { items: [visit({ interventions: [] })] },
  { items: [visit({ interventions: Array.from({ length: 65 }, () => intervention) })] },
  { items: [visit({ interventions: [{ tooth: '16' }] })] },
  { items: [visit({ interventions: [{ ...intervention, note: 'x' }] })] },
  { items: [visit({ interventions: [{ tooth: '', treatment: 'x' }] })] },
  { items: [visit({ interventions: [{ tooth: '16', treatment: 'a\u0000b' }] })] },
  { items: [visit({ interventions: [{ tooth: '16', treatment: '😀'.repeat(4001) }] })] },
  { items: [visit({ teacher_approval: { ...approval, approved_by: 'teacher' } })] },
  { items: [visit({ teacher_approval: { approved_by: teacher, approved_at: timestamp } })] },
  { items: [visit({ teacher_approval: { ...approval, approved_at: '' } })] },
  { items: [visit({ teacher_approval: { ...approval, approved_at: 'soon' } })] },
  { items: [visit({ teacher_approval: { ...approval, teacher_habilitation_id: '0' } })] },
  { items: 'none' },
 ];
 for (const body of bad) {
  const h = await harness([{ body }]);
  await assert.rejects(h.api.listEndodonticsTreatmentAttendance(draftId, h.cookies), /response is invalid/, JSON.stringify(body).slice(0, 120));
  assert.equal(h.requests.length, 1);
 }
});

test('attendance list validates the draft id before any request', async () => {
 const h = await harness();
 await assert.rejects(h.api.listEndodonticsTreatmentAttendance('08', h.cookies), /invalid/);
 assert.equal(h.requests.length, 0);
});

test('creates one attendance with the exact POST body and returns the confirmed visit', async () => {
 const h = await harness([{ status: 201, body: created() }]);
 assert.deepEqual(plain(await h.api.createEndodonticsTreatmentAttendance(draftId, { session_date: '2026-11-06', interventions: [intervention] }, h.cookies)), visit());
 assert.deepEqual(h.requests, [{ url: attendancePath, method: 'POST', body: { session_date: '2026-11-06', interventions: [intervention] } }]);
});

test('attendance create rejects malformed input before any request is sent', async () => {
 const day = '2026-11-06';
 const bad = [
  { session_date: '2026-02-30', interventions: [intervention] },
  { session_date: '0000-01-01', interventions: [intervention] },
  { session_date: '2026-13-01', interventions: [intervention] },
  { session_date: '2026-11-6', interventions: [intervention] },
  { session_date: day, interventions: [] },
  { session_date: day, interventions: Array.from({ length: 65 }, () => intervention) },
  { session_date: day, interventions: [{ tooth: '16' }] },
  { session_date: day, interventions: [{ ...intervention, note: 'x' }] },
  { session_date: day, interventions: [{ tooth: '16', treatment: '   ' }] },
  { session_date: day, interventions: [{ tooth: '16', treatment: 'a\u0000' }] },
  { session_date: day, interventions: [{ tooth: '16', treatment: '😀'.repeat(4001) }] },
  { session_date: day, interventions: 'many' },
 ];
 for (const input of bad) {
  const h = await harness();
  await assert.rejects(h.api.createEndodonticsTreatmentAttendance(draftId, input, h.cookies), /invalid/, JSON.stringify(input).slice(0, 120));
  assert.equal(h.requests.length, 0, JSON.stringify(input).slice(0, 120));
 }
 const boundary = [{ tooth: '16', treatment: '😀'.repeat(4000) }];
 const h = await harness([{ status: 201, body: created({ interventions: boundary }) }]);
 assert.equal((await h.api.createEndodonticsTreatmentAttendance(draftId, { session_date: day, interventions: boundary }, h.cookies)).interventions[0].treatment.length, 8000);
 assert.equal(h.requests.length, 1);
});

test('attendance create rejects a 201 that does not echo the sent visit or carries extra keys', async () => {
 const input = { session_date: '2026-11-06', interventions: [intervention] };
 for (const body of [
  created({ draft_id: '9' }), created({ session_date: '2026-11-07' }), created({ interventions: [{ tooth: '17', treatment: 'x' }] }),
  { ...created(), teacher_approval: null }, created({ id: 21 }),
 ]) {
  const h = await harness([{ status: 201, body }]);
  await assert.rejects(h.api.createEndodonticsTreatmentAttendance(draftId, input, h.cookies), /could not be confirmed|invalid/);
  assert.equal(h.requests.length, 1);
 }
});

test('attendance create surfaces 409 and 500 as typed ApiErrors and never retries a write', async () => {
 const input = { session_date: '2026-11-06', interventions: [intervention] };
 for (const [status, code, message] of [
  [409, 'CONFLICT', 'treatment report changed or is closed; reload before saving'],
  [500, 'INTERNAL_SERVER_ERROR', 'Internal server error'],
 ]) {
  const h = await harness([{ status, body: { error: { code, message } } }]);
  await assert.rejects(h.api.createEndodonticsTreatmentAttendance(draftId, input, h.cookies), (e) => e instanceof h.ApiError && e.status === status && e.message === message);
  assert.equal(h.requests.length, 1);
 }
 const network = await harness([{ network: true }]);
 await assert.rejects(network.api.createEndodonticsTreatmentAttendance(draftId, input, network.cookies), /Service unavailable/);
 assert.equal(network.requests.length, 1, 'network failure is not retried');
});

test('approve posts the exact per-visit path with an empty object body and confirms the 201 approval', async () => {
 const h = await harness([{ status: 201, body: approved() }]);
 assert.deepEqual(plain(await h.api.approveEndodonticsTreatmentAttendance(draftId, '21', h.cookies)), approved());
 assert.deepEqual(h.requests, [{ url: `${attendancePath}/21/approve`, method: 'POST', body: {} }]);
});

test('approve validates ids before any request and rejects unconfirmable responses without retry', async () => {
 const badAttendance = await harness();
 await assert.rejects(badAttendance.api.approveEndodonticsTreatmentAttendance(draftId, '0', badAttendance.cookies), /invalid/);
 const badDraft = await harness();
 await assert.rejects(badDraft.api.approveEndodonticsTreatmentAttendance('08', '21', badDraft.cookies), /invalid/);
 assert.equal(badAttendance.requests.length + badDraft.requests.length, 0);
 for (const body of [
  approved({ id: '22' }), approved({ draft_id: '9' }), approved({ approved_at: '2026-11-06 12:00' }),
  approved({ approved_by: 'teacher' }), approved({ teacher_habilitation_id: 7 }), { ...approved(), extra: true },
 ]) {
  const h = await harness([{ status: 201, body }]);
  await assert.rejects(h.api.approveEndodonticsTreatmentAttendance(draftId, '21', h.cookies), /could not be confirmed|invalid/);
  assert.equal(h.requests.length, 1);
 }
 const network = await harness([{ network: true }]);
 await assert.rejects(network.api.approveEndodonticsTreatmentAttendance(draftId, '21', network.cookies), /Service unavailable/);
 assert.equal(network.requests.length, 1, 'network failure is not retried');
});

test('approve surfaces both documented 409 messages as typed ApiErrors and never retries', async () => {
 for (const message of ['attendance already has teacher approval', 'treatment report changed or is closed; reload before saving']) {
  const h = await harness([backendError(409, 'CONFLICT', message)]);
  await assert.rejects(h.api.approveEndodonticsTreatmentAttendance(draftId, '21', h.cookies), (e) => e instanceof h.ApiError && e.status === 409 && e.message === message);
  assert.equal(h.requests.length, 1);
 }
});

test('reads the discharge through the exact GET path, keeping the server-computed days_until_return', async () => {
 const h = await harness([
  { body: discharge() },
  { body: discharge({ return_date: null, days_until_return: null }) },
  { body: discharge({ return_date: '2026-11-06', days_until_return: 0 }) },
 ]);
 assert.deepEqual(plain(await h.api.getEndodonticsTreatmentDischarge(draftId, h.cookies)), discharge());
 assert.deepEqual(plain(await h.api.getEndodonticsTreatmentDischarge(draftId, h.cookies)), discharge({ return_date: null, days_until_return: null }));
 assert.deepEqual(plain(await h.api.getEndodonticsTreatmentDischarge(draftId, h.cookies)), discharge({ return_date: '2026-11-06', days_until_return: 0 }));
 assert.deepEqual(h.requests, Array.from({ length: 3 }, () => ({ url: dischargePath, method: 'GET', body: undefined })));
});

test('discharge read returns null only for the exact not-found message; every other failure propagates', async () => {
 const absent = await harness([backendError(404, 'NOT_FOUND', 'endodontics treatment discharge was not found')]);
 assert.equal(await absent.api.getEndodonticsTreatmentDischarge(draftId, absent.cookies), null);
 for (const [status, code, message] of [
  [404, 'NOT_FOUND', 'endodontics treatment report was not found'],
  [404, 'NOT_FOUND', 'endodontics draft was not found'],
  [404, 'OTHER', 'endodontics treatment discharge was not found'],
  [403, 'FORBIDDEN', 'Permission \'endodontics-drafts:read\' required'],
  [500, 'INTERNAL_SERVER_ERROR', 'Internal server error'],
 ]) {
  const h = await harness([backendError(status, code, message)]);
  await assert.rejects(h.api.getEndodonticsTreatmentDischarge(draftId, h.cookies), (e) => e.status === status && e.message === message, message);
 }
});

test('discharge read rejects malformed DTOs and inconsistent return or day counts', async () => {
 const bad = [
  discharge({ extra: 1 }),
  discharge({ draft_id: '9' }),
  discharge({ discharge_date: '2026-02-30' }),
  discharge({ return_date: '2026-11-05', days_until_return: 0 }),
  discharge({ days_until_return: -1 }),
  discharge({ days_until_return: 1.5 }),
  discharge({ days_until_return: '14' }),
  discharge({ days_until_return: null }),
  discharge({ return_date: null }),
  discharge({ created_by: 'author' }),
  discharge({ created_at: 'yesterday' }),
  discharge({ teacher_habilitation_id: 7 }),
 ];
 for (const body of bad) {
  const h = await harness([{ body }]);
  await assert.rejects(h.api.getEndodonticsTreatmentDischarge(draftId, h.cookies), /response is invalid/, JSON.stringify(body).slice(0, 120));
  assert.equal(h.requests.length, 1);
 }
});

test('creates one discharge with the exact body and sends an omitted return date as null', async () => {
 const h = await harness([
  { status: 201, body: discharge({ return_date: null, days_until_return: null }) },
  { status: 201, body: discharge({ return_date: '2026-11-06', days_until_return: 0 }) },
 ]);
 assert.deepEqual(plain(await h.api.createEndodonticsTreatmentDischarge(draftId, { discharge_date: '2026-11-06', return_date: null }, h.cookies)), discharge({ return_date: null, days_until_return: null }));
 assert.deepEqual(plain(await h.api.createEndodonticsTreatmentDischarge(draftId, { discharge_date: '2026-11-06', return_date: '2026-11-06' }, h.cookies)), discharge({ return_date: '2026-11-06', days_until_return: 0 }));
 assert.deepEqual(h.requests, [
  { url: dischargePath, method: 'POST', body: { discharge_date: '2026-11-06', return_date: null } },
  { url: dischargePath, method: 'POST', body: { discharge_date: '2026-11-06', return_date: '2026-11-06' } },
 ]);
});

test('discharge create rejects invalid or reversed dates before any request', async () => {
 for (const input of [
  { discharge_date: '2026-02-30', return_date: null },
  { discharge_date: '2026-11-06', return_date: '2026-13-01' },
  { discharge_date: '2026-11-06', return_date: '2026-11-05' },
  { discharge_date: '', return_date: null },
  { discharge_date: '2026-11-06', return_date: '' },
 ]) {
  const h = await harness();
  await assert.rejects(h.api.createEndodonticsTreatmentDischarge(draftId, input, h.cookies), /invalid/, JSON.stringify(input));
  assert.equal(h.requests.length, 0, JSON.stringify(input));
 }
});

test('discharge create rejects a response that does not echo the sent dates', async () => {
 for (const body of [discharge({ discharge_date: '2026-11-07' }), discharge({ return_date: null, days_until_return: null }), discharge({ draft_id: '9' })]) {
  const h = await harness([{ status: 201, body }]);
  await assert.rejects(h.api.createEndodonticsTreatmentDischarge(draftId, { discharge_date: '2026-11-06', return_date: '2026-11-20' }, h.cookies), /could not be confirmed|invalid/);
  assert.equal(h.requests.length, 1);
 }
});

test('discharge create surfaces both documented 409 messages as typed ApiErrors and never retries', async () => {
 for (const message of ['treatment discharge already exists; reload before saving', 'treatment report must be closed before discharge']) {
  const h = await harness([backendError(409, 'CONFLICT', message)]);
  await assert.rejects(h.api.createEndodonticsTreatmentDischarge(draftId, { discharge_date: '2026-11-06', return_date: null }, h.cookies), (e) => e instanceof h.ApiError && e.status === 409 && e.message === message);
  assert.equal(h.requests.length, 1);
 }
 const network = await harness([{ network: true }]);
 await assert.rejects(network.api.createEndodonticsTreatmentDischarge(draftId, { discharge_date: '2026-11-06', return_date: null }, network.cookies), /Service unavailable/);
 assert.equal(network.requests.length, 1, 'network failure is not retried');
});
