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

function tokenFor(claims) { return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`; }

/**
 * `transport` runs the real `api.ts` (its response validation included) behind a path-routed `apiFetch` stub instead of
 * replacing `createEndodonticsDraft`; `transport.draft` is the POST response body and `calls.posts` records each POST.
 */
async function harness({ pages = [], discovery = { status: 'ok', items: [{ subject_id: subject, academic_group_id: group }] }, create, transport, token = tokenFor({ sub: student, role: 'estudiante', permissions: ['endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 }) } = {}) {
 const calls = { pages: [], creates: [], posts: [] };
 const sandbox = vm.createContext({ BigInt, Set, Date, URLSearchParams, atob });
 const cache = new Map();
 async function compile(file) {
  if (cache.has(file)) return cache.get(file);
  const source = await readFile(file.startsWith('file:') ? fileURLToPath(file) : file, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(code, { context: sandbox, identifier: file });
  cache.set(file, mod);
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   if (specifier.endsWith('/shared/apiClient')) return new vm.SyntheticModule(['ApiError', 'apiFetch'], function () {
    this.setExport('ApiError', class ApiError extends Error { constructor(status, message = 'error') { super(message); this.status = status; } });
    this.setExport('apiFetch', async (path, init = {}) => {
     if (!transport) throw new Error('Unexpected API fetch');
     if (path === '/endodontics-subjects/mine' && !init.method) return { items: discovery.items };
     if (path === '/endodontics-drafts' && init.method === 'POST') { calls.posts.push(init.body); return transport.draft; }
     throw new Error(`Unexpected API fetch ${init.method ?? 'GET'} ${path}`);
    });
   }, { context: sandbox });
   if (specifier.endsWith('/patient-assignment/api')) return new vm.SyntheticModule(['listAssignedPatients'], function () {
    this.setExport('listAssignedPatients', async (page) => { calls.pages.push(page); return { items: pages.shift() ?? [] }; });
   }, { context: sandbox });
   if (!transport && ['../api', './api'].includes(specifier) && parent.identifier.includes('/endodontics-draft/')) return new vm.SyntheticModule(['listEndodonticsContexts', 'createEndodonticsDraft'], function () {
    this.setExport('listEndodonticsContexts', async () => discovery);
    this.setExport('createEndodonticsDraft', async (input) => { calls.creates.push(input); if (create instanceof Error) throw create; return create ?? { id: '8' }; });
   }, { context: sandbox });
   const path = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href;
   return compile(path);
  });
  return mod;
 }
 const module = await compile(new URL('src/pods/endodontics-draft/actions/create.ts', root).href);
 await module.evaluate();
 const cookies = { get: () => token ? ({ value: token }) : undefined };
 return { handle: module.namespace.handleCreateEndodonticsDraft, calls, cookies };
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
