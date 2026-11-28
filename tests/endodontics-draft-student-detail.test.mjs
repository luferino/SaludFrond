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
const draftId = '8';
const assignmentId = '15';
const assignment = { id: assignmentId, patient_id: patient, student_habilitation_id: '44444444-5555-4666-8777-888888888888', subject_id: subject, academic_group_id: group };
const draft = {
 id: draftId, clinical_record_id: '2', patient_id: patient, author_id: student,
 origin_student_habilitation_id: '33333333-4444-4555-8666-777777777777',
 origin_subject_id: subject, origin_group_id: group, content: { private: 'draft contents' },
 status: 'draft', version: '1', created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
};

function tokenFor(claims) { return `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`; }

async function harness({ token = tokenFor({ sub: student, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 }), draftValue = draft, assignments = [[assignment]], contexts = { status: 'ok', items: [{ subject_id: subject, academic_group_id: group }] }, report = { draft_id: draftId, status: 'draft', secret_report_content: 'must not escape' }, reportError, draftError } = {}) {
 const calls = { drafts: [], pages: [], contexts: 0, reports: [] };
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
   if (specifier.endsWith('/shared/jwt')) return new vm.SyntheticModule(['decodeJwt', 'isTokenValid'], function () {
    this.setExport('decodeJwt', (value) => { try { return JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()); } catch { return null; } });
    this.setExport('isTokenValid', (value) => { const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()); return claims.exp > Date.now() / 1000; });
   }, { context: sandbox });
   if (specifier.endsWith('/shared/apiClient')) return new vm.SyntheticModule(['ApiError', 'apiFetch'], function () {
    class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; } }
    this.setExport('ApiError', ApiError);
    this.setExport('apiFetch', async (path) => {
     if (path.endsWith('/treatment-report')) { calls.reports.push(path); if (reportError) { if (reportError.status) throw new ApiError(reportError.status); throw reportError; } return report; }
     throw new Error(`Unexpected API fetch: ${path}`);
    });
   }, { context: sandbox });
   if (specifier.endsWith('/patient-assignment/api')) return new vm.SyntheticModule(['listAssignedPatients'], function () {
    this.setExport('listAssignedPatients', async (page) => { calls.pages.push(page); return { items: assignments.shift() ?? [] }; });
   }, { context: sandbox });
   if (['./api', '../api'].includes(specifier) && parent.identifier.includes('/endodontics-draft/')) return new vm.SyntheticModule(['getEndodonticsDraft', 'listEndodonticsContexts'], function () {
    this.setExport('getEndodonticsDraft', async (id) => { calls.drafts.push(id); if (draftError) throw draftError; return draftValue; });
    this.setExport('listEndodonticsContexts', async () => contexts);
   }, { context: sandbox });
   const path = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href;
   return compile(path);
  });
  return mod;
 }
 const module = await compile(new URL('src/pods/endodontics-draft/student-detail.ts', root).href);
 await module.evaluate();
 const lockModule = await compile(new URL('src/pods/endodontics-draft/lock-state.ts', root).href);
 await lockModule.evaluate();
 const cookies = { get: () => token ? ({ value: token }) : undefined };
 return { load: module.namespace.loadEndodonticsStudentDetail, lock: lockModule.namespace.getEndodonticsLockState, calls, cookies };
}

const baseClaims = { sub: student, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 };

test('returns only a draft read model after matching author, active assignment patient and origin context', async () => {
 const h = await harness();
 const result = await h.load(draftId, assignmentId, h.cookies);
 assert.equal(result.status, 'visible');
 assert.equal(result.draft.status, 'draft');
 assert.equal(result.draft.id, draftId);
 assert.equal(result.draft.content, undefined);
 assert.equal(result.lock, 'open');
 assert.equal(result.canEdit, true);
 assert.deepEqual(h.calls.reports, ['/endodontics-drafts/8/treatment-report']);
});

test('rejects a different JWT author or mismatched assignment context without report lookup', async () => {
 for (const overrides of [
  { draftValue: { ...draft, author_id: otherStudent } },
  { assignments: [[{ ...assignment, patient_id: '99999999-aaaa-4bbb-8ccc-dddddddddddd' }]] },
  { assignments: [[{ ...assignment, subject_id: '99999999-aaaa-4bbb-8ccc-dddddddddddd' }]] },
  { assignments: [[{ ...assignment, academic_group_id: '99999999-aaaa-4bbb-8ccc-dddddddddddd' }]] },
 ]) {
  const h = await harness(overrides);
  const result = await h.load(draftId, assignmentId, h.cookies);
  assert.notEqual(result.status, 'visible');
  assert.equal(result.draft, undefined);
  assert.deepEqual(h.calls.reports, []);
 }
});

test('a draft response for a different id is uncertain and stops before any scope or report read', async () => {
 const h = await harness({ draftValue: { ...draft, id: '999' } });
 const result = await h.load(draftId, assignmentId, h.cookies);
 assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 'uncertain' });
 assert.deepEqual(h.calls.drafts, [draftId]);
 assert.deepEqual(h.calls.pages, []);
 assert.deepEqual(h.calls.reports, []);
});

test('closed reports and malformed or unexpected lock states never yield an editable model', async () => {
 for (const options of [
  { report: { draft_id: draftId, status: 'closed' } },
  { report: { draft_id: '9', status: 'draft' } },
  { report: { draft_id: draftId, status: 'unknown' } },
  { reportError: new Error('service unavailable') },
 ]) {
  const h = await harness(options);
  const result = await h.load(draftId, assignmentId, h.cookies);
  assert.equal(result.status, 'visible');
  assert.notEqual(result.canEdit, true);
  assert.equal(result.lock === 'closed', options.report?.status === 'closed');
 }
});

test('an absent report is open only after draft, author, active assignment and current context are confirmed', async () => {
 const h = await harness({ reportError: Object.assign(new Error('not found'), { status: 404 }) });
 const result = await h.load(draftId, assignmentId, h.cookies);
 assert.equal(result.status, 'visible');
 assert.equal(result.lock, 'open');
 assert.equal(result.canEdit, true);
});

test('read permission alone loads a visible read-only draft without requiring write or querying the report', async () => {
 const token = tokenFor({ ...baseClaims, permissions: ['endodontics-drafts:read'] });
 const h = await harness({ token });
 const result = await h.load(draftId, assignmentId, h.cookies);
 assert.equal(result.status, 'visible');
 assert.equal(result.canEdit, false);
 assert.equal(result.lock, 'unknown');
 assert.deepEqual(h.calls.reports, []);
});

test('does not query or infer an open report without independently confirmed scope', async () => {
 const h = await harness({ reportError: Object.assign(new Error('not found'), { status: 404 }) });
 assert.equal(await h.lock(draftId, h.cookies, false), 'unknown');
 assert.deepEqual(h.calls.reports, []);
});

test('requires a valid estudiante read grant before requesting a draft', async () => {
 for (const claims of [
  { ...baseClaims, role: 'docente' },
  { ...baseClaims, permissions: ['endodontics-drafts:write'] },
 ]) {
  const h = await harness({ token: tokenFor(claims) });
  const result = await h.load(draftId, assignmentId, h.cookies);
  assert.notEqual(result.status, 'visible');
  assert.deepEqual(h.calls.drafts, []);
 }
});
