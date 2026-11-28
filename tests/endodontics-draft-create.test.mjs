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

async function harness({ pages = [], discovery = { status: 'ok', items: [{ subject_id: subject, academic_group_id: group }] }, create, token = tokenFor({ sub: student, role: 'estudiante', permissions: ['endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 }) } = {}) {
 const calls = { pages: [], creates: [] };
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
    this.setExport('apiFetch', async () => { throw new Error('Unexpected API fetch'); });
   }, { context: sandbox });
   if (specifier.endsWith('/patient-assignment/api')) return new vm.SyntheticModule(['listAssignedPatients'], function () {
    this.setExport('listAssignedPatients', async (page) => { calls.pages.push(page); return { items: pages.shift() ?? [] }; });
   }, { context: sandbox });
   if (['../api', './api'].includes(specifier) && parent.identifier.includes('/endodontics-draft/')) return new vm.SyntheticModule(['listEndodonticsContexts', 'createEndodonticsDraft'], function () {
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
