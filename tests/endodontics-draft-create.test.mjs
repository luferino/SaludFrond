import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const patient = 'a1b2c3d4-e5f6-4890-abcd-ef0123456789';
const subject = '01234567-89ab-4def-8123-456789abcdef';
const group = 'abcdef01-2345-4789-abcd-ef0123456789';
const student = '11111111-2222-4333-8444-555555555555';
const otherStudent = '22222222-3333-4444-8555-666666666666';
const assignment = { id: '15', patient_id: patient, subject_id: subject, academic_group_id: group };

// One shared class: the apiClient stub is re-created per importer, so instanceof must compare against a single ApiError.
const ApiErrorStub = class ApiError extends Error { constructor(status, message = 'error', code) { super(message); this.status = status; this.code = code; } };

function tokenFor(claims) { return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`; }

/**
 * `transport` runs the real `api.ts` (its response validation included) behind a path-routed `apiFetch` stub instead of
 * replacing `createEndodonticsDraft`; `transport.draft` is the POST response body and `calls.posts` records each POST.
 */
async function harness({ initialCookies = {}, pages = [], discovery = { status: 'ok', items: [{ subject_id: subject, academic_group_id: group }] }, create, transport, token = tokenFor({ sub: student, role: 'estudiante', permissions: ['endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 }) } = {}) {
 const calls = { pages: [], creates: [], posts: [], keys: [], cookiesAtCreate: [], headers: [] };
 const jar = new Map(Object.entries(initialCookies));
 const writes = { sets: [], deletes: [] };
 // `transport` scripts the apiFetch outcome of the keyed POST: a draft, an ApiError (status, error), or a networkError.
 const sandbox = vm.createContext({ BigInt, Set, Date, URLSearchParams, atob, crypto: globalThis.crypto });
 const cache = new Map();
 function compile(file) {
  if (!cache.has(file)) {
   const pending = readFile(file.startsWith('file:') ? fileURLToPath(file) : file, 'utf8').then((source) => {
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    return new vm.SourceTextModule(code, { context: sandbox, identifier: file, initializeImportMeta: (meta) => { meta.env = { PROD: false, PUBLIC_API_URL: 'https://backend.invalid' }; } });
   });
   cache.set(file, pending);
  }
  return cache.get(file);
 }
 // Link the graph once, so sibling imports cannot race separate link operations for the same dependency.
 async function link(specifier, parent) {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   if (specifier.endsWith('/shared/apiClient')) return new vm.SyntheticModule(['ApiError', 'apiFetch'], function () {
    this.setExport('ApiError', ApiErrorStub);
    this.setExport('apiFetch', async (path, init = {}) => {
     if (!transport) throw new Error('Unexpected API fetch');
     if (path === '/endodontics-subjects/mine' && !init.method) return { items: discovery.items };
     if (path === '/endodontics-drafts' && init.method === 'POST') {
      calls.posts.push(init.body);
      calls.headers.push(init.headers);
      if (transport.networkError) throw new Error('Service unavailable');
      if (transport.error) throw new ApiErrorStub(transport.status, transport.error.message, transport.error.code);
      return transport.draft;
     }
     throw new Error(`Unexpected API fetch ${init.method ?? 'GET'} ${path}`);
    });
   }, { context: sandbox });
   if (specifier.endsWith('/patient-assignment/api')) return new vm.SyntheticModule(['listAssignedPatients'], function () {
    this.setExport('listAssignedPatients', async (page) => { calls.pages.push(page); return { items: pages.shift() ?? [] }; });
   }, { context: sandbox });
   if (!transport && ['../api', './api'].includes(specifier) && parent.identifier.includes('/endodontics-draft/')) return new vm.SyntheticModule(['listEndodonticsContexts', 'createEndodonticsDraft'], function () {
    this.setExport('listEndodonticsContexts', async () => discovery);
    this.setExport('createEndodonticsDraft', async (input, _cookies, options) => { const index = calls.creates.length; calls.creates.push(input); calls.keys.push(options?.idempotencyKey); calls.cookiesAtCreate.push(new Map(jar)); const outcome = typeof create === 'function' ? create(index) : create; if (outcome instanceof Error) throw outcome; return outcome ?? { id: '8' }; });
   }, { context: sandbox });
   const path = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href;
   return compile(path);
 }
 const module = await compile(new URL('src/pods/endodontics-draft/actions/create.ts', root).href);
 await module.link(link);
 await module.evaluate();
 const cookies = {
  get: (name) => (name === 'session' ? (token ? { value: token } : undefined) : jar.has(name) ? { value: jar.get(name) } : undefined),
  set: (name, value, options) => { jar.set(name, value); writes.sets.push({ name, value, options }); },
  delete: (name, options) => { jar.delete(name); writes.deletes.push({ name, options }); },
 };
 return { handle: module.namespace.handleCreateEndodonticsDraft, calls, cookies, jar, writes };
}

test('creates one empty draft from the confirmed active assignment and returns redirect context', async () => {
 const h = await harness({ pages: [[assignment]], create: { id: '8', author_id: student } });
 assert.deepEqual(JSON.parse(JSON.stringify(await h.handle({ assignment_id: '15' }, { cookies: h.cookies }))), {
  success: true, id: '8', assignment_id: '15', patient_id: patient, subject_id: subject, academic_group_id: group,
 });
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.creates)), [{ patient_id: patient, subject_id: subject, academic_group_id: group, content: {} }]);
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.pages)), [{ limit: 100, offset: 0 }]);
});

test('confirms a create only after the real transport validates the response context, never repeating the POST', async () => {
 const draft = (overrides = {}) => ({
  id: '8', clinical_record_id: '9', patient_id: patient, author_id: student, origin_student_habilitation_id: '99999999-8888-4777-8666-555555555555',
  origin_subject_id: subject, origin_group_id: group, content: {}, status: 'draft', version: '1',
  created_at: '2026-11-06T12:00:00.000Z', updated_at: '2026-11-06T12:00:00.000Z', ...overrides,
 });
 const ok = await harness({ pages: [[assignment]], transport: { draft: draft() } });
 assert.deepEqual(JSON.parse(JSON.stringify(await ok.handle({ assignment_id: '15' }, { cookies: ok.cookies }))), {
  success: true, id: '8', assignment_id: '15', patient_id: patient, subject_id: subject, academic_group_id: group,
 });
 assert.deepEqual(JSON.parse(JSON.stringify(ok.calls.posts)), [{ patient_id: patient, subject_id: subject, academic_group_id: group, content: {} }]);
 const other = '33333333-4444-4555-8666-777777777777';
 for (const [name, overrides] of [['patient', { patient_id: other }], ['subject', { origin_subject_id: other }], ['group', { origin_group_id: other }], ['author', { author_id: otherStudent }], ['malformed', { version: 1 }]]) {
  const h = await harness({ pages: [[assignment]], transport: { draft: draft(overrides) } });
  const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { success: false, outcome: 'uncertain', error: 'The draft creation could not be confirmed. Check the assignment before attempting another creation.' }, name);
  assert.equal(h.calls.posts.length, 1, `${name}: exactly one POST, no retry`);
 }
});

test('rejects extra or malformed inputs, missing assignments, and nonmatching discovered context without writing', async () => {
 const cases = [
  [{ assignment_id: '15', patient_id: patient }, [[assignment]], undefined],
  [{ assignment_id: '015' }, [[assignment]], undefined],
  [{ assignment_id: '15' }, [[]], undefined],
  [{ assignment_id: '15' }, [[{ ...assignment, subject_id: '11111111-2222-4333-8444-555555555555' }]], undefined],
 ];
 for (const [input, pages, discovery] of cases) {
  const h = await harness({ pages, ...(discovery ? { discovery } : {}) });
  assert.equal((await h.handle(input, { cookies: h.cookies })).success, false);
  assert.equal(h.calls.creates.length, 0);
 }
 const denied = await harness({ token: tokenFor({ sub: student, role: 'teacher', permissions: ['endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 }), pages: [[assignment]] });
 assert.equal((await denied.handle({ assignment_id: '15' }, { cookies: denied.cookies })).outcome, 'denied');
 assert.equal(denied.calls.pages.length, 0);
});

test('rejects expired or malformed sessions before discovery, assignment scans, or mutation', async () => {
 for (const token of [
  tokenFor({ sub: student, role: 'estudiante', permissions: ['endodontics-drafts:write'], exp: 1, iat: 1 }),
  'malformed-token',
 ]) {
  const h = await harness({ pages: [[assignment]], token });
  assert.equal((await h.handle({ assignment_id: '15' }, { cookies: h.cookies })).success, false);
  assert.deepEqual(h.calls.pages, []);
  assert.deepEqual(h.calls.creates, []);
 }
});

test('does not confirm a POST response authored by a different JWT subject and never repeats the POST', async () => {
 const h = await harness({ pages: [[assignment]], create: { id: '8', author_id: otherStudent } });
 const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
 assert.equal(result.success, false);
 assert.equal(result.outcome, 'uncertain');
 assert.equal(h.calls.creates.length, 1);
});

test('empty discovery skips assignment scans', async () => {
 const empty = await harness({ discovery: { status: 'ok', items: [] }, pages: [[assignment]] });
 assert.equal((await empty.handle({ assignment_id: '15' }, { cookies: empty.cookies })).outcome, 'denied');
 assert.deepEqual(empty.calls.pages, []);
});

test('full assignment pages stop at the conservative scan bound and do not claim absence', async () => {
 const full = await harness({ pages: Array.from({ length: 12 }, () => Array.from({ length: 100 }, (_, index) => ({ ...assignment, id: String(index + 1000) }))) });
 const result = await full.handle({ assignment_id: '15' }, { cookies: full.cookies });
 assert.equal(result.success, false);
 assert.equal(result.outcome, 'uncertain');
 assert.ok(full.calls.pages.length <= 10, `assignment scans were unbounded: ${full.calls.pages.length}`);
});

test('does not infer a missing context from forbidden discovery and never retries uncertain create', async () => {
 const forbidden = await harness({ discovery: { status: 'forbidden' }, pages: [[assignment]] });
 assert.equal((await forbidden.handle({ assignment_id: '15' }, { cookies: forbidden.cookies })).outcome, 'denied');
 assert.equal(forbidden.calls.creates.length, 0);
 const h = await harness({ pages: [[assignment]], create: new Error('transport lost') });
 const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
 assert.equal(result.success, false);
 assert.equal(result.outcome, 'uncertain');
 assert.equal(h.calls.creates.length, 1);
});

// Idempotency-Key rules (S11). The key lives in one httpOnly cookie per assignment and is sent on every keyed POST.
const CREATE_KEY = '6f1c2b8e-4d3a-4f5b-9c7d-8e9f0a1b2c3d';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cookieName = 'endodontics_create_key_15';
const cookieOptions = { httpOnly: true, sameSite: 'lax', path: '/', secure: false, maxAge: 23 * 60 * 60 };
const backendConflict = 'Idempotency-Key was already used with a different request';
const plain = (value) => JSON.parse(JSON.stringify(value));
const draftRow = (overrides = {}) => ({
 id: '8', clinical_record_id: '9', patient_id: patient, author_id: student, origin_student_habilitation_id: '99999999-8888-4777-8666-555555555555',
 origin_subject_id: subject, origin_group_id: group, content: {}, status: 'draft', version: '1',
 created_at: '2026-11-06T12:00:00.000Z', updated_at: '2026-11-06T12:00:00.000Z', ...overrides,
});

test('a create stores a fresh UUID v4 key cookie before the POST and sends that same key', async () => {
 const h = await harness({ pages: [[assignment]], create: { id: '8', author_id: student } });
 const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
 assert.equal(result.success, true);
 const [key] = h.calls.keys;
 assert.match(key, UUID_V4);
 assert.equal(h.calls.cookiesAtCreate[0].get(cookieName), key, 'the cookie is already stored when the POST is made');
 assert.deepEqual(plain(h.writes.sets), [{ name: cookieName, value: key, options: cookieOptions }]);
});

test('a stored valid key is reused, while an invalid stored value is replaced by a new UUID v4', async () => {
 for (const stored of [CREATE_KEY, CREATE_KEY.toUpperCase()]) {
  const h = await harness({ pages: [[assignment]], create: { id: '8', author_id: student }, initialCookies: { [cookieName]: stored } });
  await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  assert.deepEqual(h.calls.keys, [stored], `reuse ${stored}`);
  assert.deepEqual(h.writes.sets, [], 'a reused key keeps its original cookie expiry');
 }
 for (const stored of ['not-a-uuid', '', '6f1c2b8e-4d3a-1f5b-9c7d-8e9f0a1b2c3d']) {
  const h = await harness({ pages: [[assignment]], create: { id: '8', author_id: student }, initialCookies: { [cookieName]: stored } });
  await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  const [key] = h.calls.keys;
  assert.match(key, UUID_V4, `replace ${stored || 'empty value'}`);
  assert.notEqual(key, stored);
  assert.deepEqual(h.writes.sets.map((set) => set.value), [key]);
 }
});

test('a replayed 200 with the stored key is a confirmed create with the same id and clears the cookie', async () => {
 const h = await harness({ pages: [[assignment]], transport: { status: 200, draft: draftRow() }, initialCookies: { [cookieName]: CREATE_KEY } });
 const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
 assert.deepEqual(plain(result), { success: true, id: '8', assignment_id: '15', patient_id: patient, subject_id: subject, academic_group_id: group });
 assert.equal(h.calls.headers[0]['Idempotency-Key'], CREATE_KEY);
 assert.deepEqual(plain(h.writes.deletes), [{ name: cookieName, options: { path: '/' } }]);
 assert.equal(h.jar.has(cookieName), false);
});

test('a 201 first insert clears the key cookie once the draft is confirmed', async () => {
 const h = await harness({ pages: [[assignment]], transport: { status: 201, draft: draftRow() } });
 const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
 assert.equal(result.success, true);
 assert.match(h.calls.headers[0]['Idempotency-Key'], UUID_V4);
 assert.deepEqual(h.writes.deletes.map((entry) => entry.name), [cookieName]);
 assert.equal(h.jar.has(cookieName), false);
});

test('an uncertain outcome keeps the cookie, and the retry sends the same key', async () => {
 const failures = {
  'server error': { status: 500, error: { code: 'INTERNAL', message: 'boom' } },
  'network error': { networkError: true },
  'mismatched row': { status: 201, draft: draftRow({ patient_id: '33333333-4444-4555-8666-777777777777' }) },
  'other author': { status: 201, draft: draftRow({ author_id: otherStudent }) },
  'request timeout 408': { status: 408, error: { code: 'REQUEST_TIMEOUT', message: 'timeout' } },
  'rate limit 429': { status: 429, error: { code: 'TOO_MANY_REQUESTS', message: 'slow down' } },
 };
 for (const [name, transport] of Object.entries(failures)) {
  const h = await harness({ pages: [[assignment], [assignment]], transport });
  const first = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  assert.equal(first.success, false, name);
  assert.equal(first.outcome, 'uncertain', name);
  const [key] = h.calls.headers.map((headers) => headers['Idempotency-Key']);
  assert.equal(h.jar.get(cookieName), key, `${name}: cookie kept`);
  assert.deepEqual(h.writes.deletes, [], `${name}: nothing cleared`);
  for (const field of Object.keys(transport)) delete transport[field];
  Object.assign(transport, { status: 201, draft: draftRow() });
  const retry = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  assert.equal(retry.success, true, name);
  assert.deepEqual(h.calls.headers.map((headers) => headers['Idempotency-Key']), [key, key], `${name}: same key on retry`);
 }
});

test('a definite 4xx clears the cookie, and a 409 conflict shows the Spanish reload message without English', async () => {
 for (const [status, error] of [
  [400, { code: 'VALIDATION_ERROR', message: 'Idempotency-Key must be a UUID v4' }],
  [404, { code: 'NOT_FOUND', message: 'Assignment not found' }],
  [409, { code: 'CONFLICT', message: backendConflict }],
 ]) {
  const h = await harness({ pages: [[assignment]], transport: { status, error }, initialCookies: { [cookieName]: CREATE_KEY } });
  const result = await h.handle({ assignment_id: '15' }, { cookies: h.cookies });
  assert.equal(result.success, false, String(status));
  assert.equal(result.outcome, 'rejected', String(status));
  assert.equal(h.jar.has(cookieName), false, `${status} clears the cookie`);
  assert.equal(h.calls.posts.length, 1, `${status}: one POST, no retry`);
  assert.equal(JSON.stringify(result).includes(error.message), false, `${status}: backend text never reaches the result`);
  if (status === 409) {
   assert.equal(result.reason, 'idempotency_conflict');
   assert.match(result.error, /Recargá la página e intentá de nuevo\./);
  } else {
   assert.equal(result.error, 'The draft could not be created for this assignment.');
   assert.equal(result.reason, undefined);
  }
 }
});
