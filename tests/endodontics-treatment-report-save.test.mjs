import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const author = '11111111-2222-4333-8444-555555555555';
const draft = {
 id: '8', clinical_record_id: '2', patient_id: 'a1b2c3d4-e5f6-4890-abcd-ef0123456789', author_id: author,
 origin_student_habilitation_id: '33333333-4444-4555-8666-777777777777',
 origin_subject_id: '01234567-89ab-4def-8123-456789abcdef', origin_group_id: 'abcdef01-2345-4789-abcd-ef0123456789',
 content: {}, status: 'draft', version: '7', created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z',
};
const report = { draft_id: '8', content: { diagnosis: 'old', unknown: { keep: true }, session_count: 0 }, version: '3', status: 'draft', created_by: author, created_at: '2025-01-01T00:00:00Z', updated_at: '2025-01-01T00:00:00Z', closed_by: null, closed_at: null, teacher_habilitation_id: null };
const token = `header.${Buffer.from(JSON.stringify({ sub: author, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1 })).toString('base64url')}.signature`;

async function harness({ snapshot = { status: 'visible', draft, lock: 'open', canEdit: true }, current = report, getError, writeError, networkError = false, writeResult } = {}) {
 const calls = { snapshots: [], gets: [], posts: [], patches: [] };
 const sandbox = vm.createContext({ BigInt, Set, Map, Date, FormData, Object, Reflect, Number, String, Array, RegExp, Math, JSON });
 const cache = new Map();
 async function compile(file) {
  if (cache.has(file)) return cache.get(file);
  const source = await readFile(file.startsWith('file:') ? fileURLToPath(file) : file, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(code, { context: sandbox, identifier: file }); cache.set(file, mod);
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   if (specifier.endsWith('/shared/jwt')) return new vm.SyntheticModule(['decodeJwt', 'isTokenValid'], function () {
    this.setExport('decodeJwt', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()));
    this.setExport('isTokenValid', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()).exp > Date.now() / 1000);
   }, { context: sandbox });
   if (specifier.endsWith('/shared/apiClient')) return new vm.SyntheticModule(['ApiError'], function () {
    this.setExport('ApiError', class ApiError extends Error { constructor(status, code) { super(`HTTP ${status}`); this.status = status; this.code = code; } });
   }, { context: sandbox });
   if (specifier.endsWith('/student-detail')) return new vm.SyntheticModule(['loadEndodonticsStudentSnapshot'], function () {
    this.setExport('loadEndodonticsStudentSnapshot', async (...args) => { calls.snapshots.push(args); return snapshot; });
   }, { context: sandbox });
   if (specifier.endsWith('/api')) return new vm.SyntheticModule(['ApiError', 'getEndodonticsTreatmentReport', 'createEndodonticsTreatmentReport', 'replaceEndodonticsTreatmentReport'], function () {
    const ApiError = class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; this.code = status === 404 ? 'NOT_FOUND' : undefined; } };
    this.setExport('ApiError', ApiError);
    this.setExport('getEndodonticsTreatmentReport', async (...args) => { calls.gets.push(args); if (getError) throw new ApiError(getError); return current; });
    this.setExport('createEndodonticsTreatmentReport', async (...args) => { calls.posts.push(args); if (writeError) throw new ApiError(writeError); if (networkError) throw new Error('network'); return writeResult ?? { ...report, version: '1', content: args[1] }; });
    this.setExport('replaceEndodonticsTreatmentReport', async (...args) => { calls.patches.push(args); if (writeError) throw new ApiError(writeError); if (networkError) throw new Error('network'); return writeResult ?? { ...report, version: '4', content: args[2] }; });
   }, { context: sandbox });
   return compile(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href);
  });
  return mod;
 }
 const mod = await compile(new URL('src/pods/endodontics-draft/actions/save-treatment-report.ts', root).href); await mod.evaluate();
 const cookies = { get: () => ({ value: token }) };
 return { save: mod.namespace.handleSaveEndodonticsTreatmentReport, calls, cookies };
}
function submitted({ reportVersion = '3', edits = [['__field.diagnosis', 'set'], ['diagnosis', 'new']] } = {}) {
 const form = new FormData();
 for (const [key, value] of Object.entries({ draft_id: '8', assignment_id: '15', expected_version: '7', expected_report_version: reportVersion })) form.append(key, value);
 for (const [key, value] of edits) form.append(key, value);
 return form;
}

test('sparse report save merges into same-request stored content and uses one exact-version PATCH', async () => {
 const h = await harness(); const result = await h.save(submitted(), { cookies: h.cookies });
 assert.equal(result.success, true); assert.equal(result.version, '4');
 assert.equal(h.calls.snapshots.length, 1); assert.equal(h.calls.gets.length, 1); assert.equal(h.calls.patches.length, 1); assert.equal(h.calls.posts.length, 0);
 assert.equal(h.calls.patches[0][1], '3');
 assert.equal(JSON.stringify(h.calls.patches[0][2]), JSON.stringify({ diagnosis: 'new', unknown: { keep: true }, session_count: 0 }));
});

test('create requires explicit expected absence and PATCH/POST outcomes are never retried', async () => {
 const h = await harness({ current: null }); const result = await h.save(submitted({ reportVersion: 'absent' }), { cookies: h.cookies });
 assert.equal(result.success, true); assert.equal(h.calls.posts.length, 1); assert.equal(h.calls.patches.length, 0);
 for (const [status, outcome] of [[409, 'conflict'], [401, 'denied'], [422, 'rejected']]) {
  const x = await harness({ current: null, writeError: status });
  const failed = await x.save(submitted({ reportVersion: 'absent' }), { cookies: x.cookies }); assert.equal(failed.outcome, outcome); assert.equal(x.calls.posts.length, 1, `status ${status}: ${JSON.stringify(failed)}`);
 }
 const uncertain = await harness({ current: null, networkError: true });
 assert.equal((await uncertain.save(submitted({ reportVersion: 'absent' }), { cookies: uncertain.cookies })).outcome, 'uncertain');
 assert.equal(uncertain.calls.posts.length, 1);
});

test('repeatable edits update existing slots or append the next slot while preserving unknown row data; omissions never delete', async () => {
 const existing = { ...report, content: { treated_teeth: ['16', '26'], canal_measurements: [{ tooth: '16', canal: 'MB', retained: 0 }], preserved: null } };
 const h = await harness({ current: existing });
 const form = submitted({ edits: [
  ['__field.treated_teeth.1', 'set'], ['treated_teeth.1', '27'],
  ['__field.treated_teeth.2', 'set'], ['treated_teeth.2', '36'],
  ['__field.canal_measurements.0.tooth', 'set'], ['canal_measurements.0.tooth', '17'],
  ['__field.canal_measurements.1.canal', 'set'], ['canal_measurements.1.canal', 'DB'],
 ] });
 await h.save(form, { cookies: h.cookies });
 assert.equal(JSON.stringify(h.calls.patches[0][2]), JSON.stringify({ treated_teeth: ['16', '27', '36'], canal_measurements: [{ tooth: '17', canal: 'MB', retained: 0 }, { canal: 'DB' }], preserved: null }));
 const bad = await harness({ current: existing });
 const sparse = await bad.save(submitted({ edits: [['__field.canal_measurements.2.tooth', 'set'], ['canal_measurements.2.tooth', '16']] }), { cookies: bad.cookies });
 assert.equal(sparse.success, false); assert.equal(bad.calls.patches.length, 0);
});

test('public handler preserves nested obturation cells when editing both supported nested fields', async () => {
 const existing = { ...report, content: { canal_measurements: [{ tooth: '16', obturation_cut: { option: 'canal_entry', apex_mm: 'old', retained: 'keep' } }] } };
 const h = await harness({ current: existing });
 const form = submitted({ edits: [
  ['__field.canal_measurements.0.obturation_cut.option', 'set'], ['canal_measurements.0.obturation_cut.option', 'apex_mm'],
  ['__field.canal_measurements.0.obturation_cut.apex_mm', 'set'], ['canal_measurements.0.obturation_cut.apex_mm', '0.5'],
 ] });
 const result = await h.save(form, { cookies: h.cookies });
 assert.equal(result.success, true);
 assert.equal(JSON.stringify(h.calls.patches[0][2].canal_measurements[0].obturation_cut), JSON.stringify({ option: 'apex_mm', apex_mm: '0.5', retained: 'keep' }));
});

test('explicit row removals target original slots after edits; invalid or duplicate removals and removed-slot writes never write', async () => {
 const existing = { ...report, content: { treated_teeth: ['16', '26', '36'], canal_measurements: [{ tooth: '16' }, { tooth: '26' }, { tooth: '36', retained: 0 }] } };
 const h = await harness({ current: existing });
 const form = submitted({ edits: [ ['__field.canal_measurements.2.tooth', 'set'], ['canal_measurements.2.tooth', '37'] ] });
 form.append('__remove.treated_teeth.1', '1'); form.append('__remove.canal_measurements.0', '1');
 const result = await h.save(form, { cookies: h.cookies });
 assert.equal(result.success, true);
 assert.equal(JSON.stringify(h.calls.patches[0][2]), JSON.stringify({ treated_teeth: ['16', '36'], canal_measurements: [{ tooth: '26' }, { tooth: '37', retained: 0 }] }));
 for (const removals of [
  [['__remove.treated_teeth.0', '1'], ['__remove.treated_teeth.0', '1']],
  [['__remove.treated_teeth.3', '1']], [['__remove.canal_measurements.0', 'yes']],
  [['__remove.canal_measurements.2', '1'], ['__field.canal_measurements.2.tooth', 'set'], ['canal_measurements.2.tooth', '99']],
 ]) {
  const bad = await harness({ current: existing }); const request = submitted();
  for (const pair of removals) request.append(...pair);
  await bad.save(request, { cookies: bad.cookies });
  assert.equal(bad.calls.posts.length + bad.calls.patches.length, 0, JSON.stringify(removals));
 }
});

test('closed, inaccessible, stale, malformed version, and malformed sparse row inputs cannot write', async () => {
 for (const options of [
  { current: { ...report, status: 'closed' } }, { current: null, getError: 403 },
  { snapshot: { status: 'visible', draft, lock: 'closed', canEdit: false } },
 ]) { const h = await harness(options); await h.save(submitted(), { cookies: h.cookies }); assert.equal(h.calls.posts.length + h.calls.patches.length, 0); }
 const stale = await harness({ current: { ...report, version: '4' } }); assert.equal((await stale.save(submitted(), { cookies: stale.cookies })).outcome, 'conflict');
 for (const current of [{ ...report, created_by: draft.origin_subject_id }, { ...report, draft_id: '9' }]) {
  const mismatched = await harness({ current });
  assert.equal((await mismatched.save(submitted(), { cookies: mismatched.cookies })).outcome, 'uncertain');
  assert.equal(mismatched.calls.patches.length, 0);
 }
 const invalid = await harness(); for (const version of ['', '0', '01', 'absentx']) await invalid.save(submitted({ reportVersion: version }), { cookies: invalid.cookies });
 const malformed = await invalid.save(submitted({ edits: [['__field.canal_measurements.2.tooth', 'set'], ['canal_measurements.2.tooth', '16']] }), { cookies: invalid.cookies });
 assert.equal(malformed.success, false); assert.equal(invalid.calls.posts.length + invalid.calls.patches.length, 0);
});
