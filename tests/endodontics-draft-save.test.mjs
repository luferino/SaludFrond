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
const author = '11111111-2222-4333-8444-555555555555';
const draft = {
 id: '8', clinical_record_id: '2', patient_id: patient, author_id: author,
 origin_student_habilitation_id: '33333333-4444-4555-8666-777777777777',
 origin_subject_id: subject, origin_group_id: group,
 content: { pain: { intensity: 0, location: 'old' }, teacher_observations: 'keep', private_key: false },
 status: 'draft', version: '7', created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
};
const token = `header.${Buffer.from(JSON.stringify({ sub: author, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 })).toString('base64url')}.signature`;

async function harness({ snapshot = { status: 'visible', draft, lock: 'open', canEdit: true }, patchResult, patchErrorStatus, networkError = false } = {}) {
 const calls = { snapshots: [], patches: [] };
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
    this.setExport('decodeJwt', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()));
    this.setExport('isTokenValid', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()).exp > Date.now() / 1000);
   }, { context: sandbox });
   if (specifier.endsWith('/shared/apiClient')) return new vm.SyntheticModule(['ApiError'], function () {
    this.setExport('ApiError', class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; } });
   }, { context: sandbox });
   if (specifier.endsWith('/student-detail')) return new vm.SyntheticModule(['loadEndodonticsStudentSnapshot'], function () {
    this.setExport('loadEndodonticsStudentSnapshot', async (...args) => { calls.snapshots.push(args); return snapshot; });
   }, { context: sandbox });
   if (specifier.endsWith('/api')) return new vm.SyntheticModule(['ApiError', 'replaceEndodonticsDraft'], function () {
    const ApiError = class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; } };
    calls.ApiError = ApiError;
    this.setExport('ApiError', ApiError);
    this.setExport('replaceEndodonticsDraft', async (...args) => { calls.patches.push(args); if (patchErrorStatus) throw new ApiError(patchErrorStatus); if (networkError) throw new Error('network'); return patchResult ?? { ...draft, version: '8', content: args[2] }; });
   }, { context: sandbox });
   const path = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href;
   return compile(path);
  });
  return mod;
 }
 const module = await compile(new URL('src/pods/endodontics-draft/actions/save.ts', root).href);
 await module.evaluate();
 const cookies = { get: () => ({ value: token }) };
 return { save: module.namespace.handleSaveEndodonticsDraft, calls, cookies };
}

const input = { draft_id: '8', assignment_id: '15', expected_version: '7', edits: { 'pain.intensity': { state: 'set', value: 0 }, 'pain.location': { state: 'untouched' } } };

test('validates exact input before work and performs one versioned replacement preserving untouched and noneditable content', async () => {
 const h = await harness();
 const result = await h.save(input, { cookies: h.cookies });
 assert.equal(result.success, true);
 assert.equal(result.version, '8');
 assert.equal(h.calls.snapshots.length, 1);
 assert.equal(h.calls.patches.length, 1);
 assert.equal(h.calls.patches[0][0], '8');
 assert.equal(h.calls.patches[0][1], '7');
 assert.equal(JSON.stringify(h.calls.patches[0][2]), JSON.stringify({ pain: { intensity: 0, location: 'old' }, teacher_observations: 'keep', private_key: false }));
 for (const malformed of [null, {}, { ...input, extra: true }, { ...input, draft_id: 8 }, { ...input, expected_version: 7 }, { ...input, edits: null }, { ...input, edits: { 'pain.location': { state: 'set', value: 'x', extra: true } } }]) {
  const invalid = await h.save(malformed, { cookies: h.cookies });
  assert.equal(invalid.success, false);
 }
 assert.equal(h.calls.snapshots.length, 1);
 assert.equal(h.calls.patches.length, 1);
});

test('distinguishes server conflict, known rejection, and uncertain or mismatched write outcomes without retry', async () => {
 for (const [status, patchResult, outcome] of [
  [409, undefined, 'conflict'],
  [422, undefined, 'rejected'],
  [0, undefined, 'uncertain'],
  [undefined, { ...draft, version: '7' }, 'uncertain'],
  [undefined, { ...draft, version: '8', patient_id: subject }, 'uncertain'],
  [undefined, { ...draft, version: '8', author_id: subject }, 'uncertain'],
  [undefined, { ...draft, version: '8', origin_group_id: subject }, 'uncertain'],
 ]) {
  const h = await harness({ patchErrorStatus: status > 0 ? status : undefined, networkError: status === 0, patchResult });
  const result = await h.save(input, { cookies: h.cookies });
  assert.equal(result.success, false);
  assert.equal(result.outcome, outcome);
  assert.equal(h.calls.patches.length, 1);
 }
});

test('refuses a stale snapshot or non-editable lock without issuing a patch', async () => {
 for (const snapshot of [
  { status: 'visible', draft: { ...draft, version: '8' }, lock: 'open', canEdit: true },
  { status: 'visible', draft, lock: 'closed', canEdit: false },
  { status: 'visible', draft, lock: 'unknown', canEdit: false },
 ]) {
  const h = await harness({ snapshot });
  const result = await h.save(input, { cookies: h.cookies });
  assert.equal(result.success, false);
  assert.equal(result.outcome, snapshot.draft.version === '8' ? 'conflict' : snapshot.lock === 'closed' ? 'rejected' : 'uncertain');
  assert.equal(h.calls.patches.length, 0);
 }
});
