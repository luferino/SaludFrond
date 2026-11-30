import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const ids = { patient: '11111111-1111-4111-8111-111111111111', subject: '22222222-2222-4222-8222-222222222222', group: '33333333-3333-4333-8333-333333333333', teacher: '66666666-6666-4666-8666-666666666666', student: '77777777-7777-4777-8777-777777777777', habilitation: '99999999-8888-4777-8666-555555555555' };
const id = '8';
const iso = '2026-11-06T12:00:00.000Z';
const draft = { id, clinical_record_id: '2', patient_id: ids.patient, author_id: ids.student, origin_student_habilitation_id: ids.habilitation, origin_subject_id: ids.subject, origin_group_id: ids.group, content: { diagnosis: 'private' }, status: 'draft', version: '3', created_at: iso, updated_at: iso };
const report = (overrides = {}) => ({ draft_id: id, content: { diagnosis: 'treatment' }, version: '2', status: 'draft', created_by: ids.student, created_at: iso, updated_at: iso, closed_by: null, closed_at: null, teacher_habilitation_id: null, ...overrides });
const claims = (overrides = {}) => ({ sub: ids.teacher, role: 'teacher', permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1, ...overrides });
const tokenFor = (value) => `header.${Buffer.from(JSON.stringify(value)).toString('base64url')}.signature`;
const input = (overrides = {}) => ({ id, expected_version: '2', expected_draft_version: '3', irreversible_confirmed: 'on', ...overrides });

async function world(overrides = {}) {
 const state = { draft, report: report(), contexts: [{ subject_id: ids.subject, academic_group_id: ids.group }], calls: [], writes: 0, conflict: false, ...overrides };
 const sandbox = vm.createContext({ URL, URLSearchParams, Response, Error, Date, BigInt, atob, fetch: async (url, init = {}) => {
  const { pathname } = new URL(url); const method = init.method ?? 'GET';
  state.calls.push(`${method} ${pathname}`);
  const json = (body, status = 200) => Response.json(body, { status });
  if (method === 'GET' && pathname === '/endodontics-drafts/8') return json(state.draft);
  if (method === 'GET' && pathname === '/endodontics-subjects/mine') return json({ items: state.contexts });
  if (method === 'GET' && pathname === '/endodontics-drafts/8/treatment-report') return state.report ? json(state.report) : json({ error: { code: 'NOT_FOUND', message: 'endodontics treatment report was not found' } }, 404);
  if (method === 'POST' && pathname === '/endodontics-drafts/8/treatment-report/close') {
   state.writes++;
   assert.deepEqual(JSON.parse(init.body), { expected_version: '2', expected_draft_version: '3' });
   if (state.conflict) return json({ error: { code: 'CONFLICT', message: 'report changed' } }, 409);
   state.report = report({ status: 'closed', version: '3', closed_by: ids.teacher, closed_at: iso, teacher_habilitation_id: ids.habilitation });
   return json(state.report);
  }
  throw new Error(`Unexpected ${method} ${pathname}`);
 } });
 const cache = new Map();
 const modules = (identifier) => {
  if (!cache.has(identifier)) cache.set(identifier, load(identifier));
  return cache.get(identifier);
 };
 async function load(identifier) {
  const code = ts.transpileModule(readFileSync(new URL(identifier), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = new vm.SourceTextModule(code, { context: sandbox, identifier, initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid', PROD: false }; } });
  await module.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], () => {}, { context: sandbox });
   if (specifier === './session') return new vm.SyntheticModule(['getSession', 'clearSession'], function () {
    this.setExport('getSession', (jar) => jar.get('session')?.value ?? null);
    this.setExport('clearSession', (jar) => jar.delete('session', { path: '/' }));
   }, { context: sandbox });
   const file = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier);
   return modules((existsSync(fileURLToPath(file)) ? file : new URL(`${specifier}/index.ts`, parent.identifier)).href);
  });
  return module;
 }
 const module = await modules(new URL('src/pods/endodontics-draft/actions/close-treatment-report.ts', root).href);
 if (module.status !== 'evaluated') await module.evaluate();
 const cookies = { get: () => ({ value: tokenFor(claims()) }) };
 return { state, close: (form, session = cookies) => module.namespace.handleCloseEndodonticsTreatmentReport(form, { cookies: session }) };
}

test('closes once with exact versions; an ensuing read observes closed and cannot close again', async () => {
 const w = await world();
 assert.deepEqual(Object.keys(input()), ['id', 'expected_version', 'expected_draft_version', 'irreversible_confirmed']);
 const result = await w.close(input());
 assert.equal(result.success, true, `${JSON.stringify(result)} ${JSON.stringify(w.state.calls)}`);
 assert.equal(w.state.writes, 1);
 assert.ok(w.state.calls.includes('POST /endodontics-drafts/8/treatment-report/close'));
 assert.ok(w.state.calls.some((call) => call.startsWith('GET /endodontics-drafts/8/treatment-report')));
 const again = await w.close(input());
 assert.equal(again.success, false);
 assert.equal(w.state.writes, 1);
});

test('role, permission, context, report and exact versions are rechecked before any write', async () => {
 const cases = [
  ['missing grant', claims({ permissions: [] }), input()],
  ['alias is read-only', claims({ role: 'docente' }), input()],
  ['admin cannot close', claims({ role: 'admin' }), input()],
  ['no confirmation', claims(), input({ irreversible_confirmed: '' })],
  ['invalid form key', claims(), input({ extra: 'no' })],
  ['stale report version', claims(), input({ expected_version: '1' })],
  ['stale draft version', claims(), input({ expected_draft_version: '2' })],
 ];
 for (const [name, actor, form] of cases) {
  const w = await world();
  const result = await w.close(form, { get: () => ({ value: tokenFor(actor) }) });
  assert.equal(result.success, false, name);
  if (name.startsWith('stale')) assert.equal(w.state.calls.filter((call) => call.startsWith('GET ')).length, 3, `${name}: one authorized snapshot`);
  else assert.equal(w.state.calls.length, 0, `${name}: rejected before API reads`);
  assert.equal(w.state.writes, 0, `${name}: no close write`);
 }
 for (const state of [
  { draft: { ...draft, origin_group_id: '55555555-5555-4555-8555-555555555555' } },
  { contexts: [] },
  { report: null },
  { report: report({ status: 'closed', closed_by: ids.teacher, closed_at: iso, teacher_habilitation_id: ids.habilitation }) },
  { report: report({ created_by: ids.teacher }) },
 ]) {
  const w = await world(state);
  assert.equal((await w.close(input())).success, false);
  assert.equal(w.state.writes, 0);
  if (state.draft || state.contexts) assert.equal(w.state.calls.some((call) => call.includes('/treatment-report')), false, 'no report read before contextual visibility');
 }
});

test('backend conflict is returned safely and is never retried', async () => {
 const w = await world({ conflict: true });
 const result = await w.close(input());
 assert.equal(result.success, false);
 assert.equal(w.state.writes, 1);
 assert.equal(w.state.calls.filter((call) => call === 'POST /endodontics-drafts/8/treatment-report/close').length, 1);
});
