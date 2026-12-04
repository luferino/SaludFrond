import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const author = '11111111-2222-4333-8444-555555555555';
const teacher = '66666666-6666-4666-8666-666666666666';
const habilitation = '99999999-8888-4777-8666-555555555555';
const timestamp = '2026-11-06T12:00:00.000Z';
const plain = (value) => JSON.parse(JSON.stringify(value));
const draft = { id: '8', clinical_record_id: '2', patient_id: 'a1b2c3d4-e5f6-4890-abcd-ef0123456789', author_id: author, origin_student_habilitation_id: '33333333-4444-4555-8666-777777777777', origin_subject_id: '01234567-89ab-4def-8123-456789abcdef', origin_group_id: 'abcdef01-2345-4789-abcd-ef0123456789', content: {}, status: 'draft', version: '7', created_at: timestamp, updated_at: timestamp };
const report = (overrides = {}) => ({ draft_id: '8', content: {}, version: '3', status: 'draft', created_by: author, created_at: timestamp, updated_at: timestamp, closed_by: null, closed_at: null, teacher_habilitation_id: null, ...overrides });
const closed = () => report({ status: 'closed', version: '4', closed_by: teacher, closed_at: timestamp, teacher_habilitation_id: habilitation });
const tokenFor = (claims) => `header.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, iat: 1, ...claims })).toString('base64url')}.signature`;
const studentToken = tokenFor({ sub: author, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'] });
const studentReadOnlyToken = tokenFor({ sub: author, role: 'estudiante', permissions: ['endodontics-drafts:read'] });
const teacherToken = tokenFor({ sub: teacher, role: 'teacher', permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] });
const cookiesFor = (token) => ({ get: (name) => (name === 'session' && token ? { value: token } : undefined) });
const studentSnapshot = (overrides = {}) => ({ status: 'visible', draft, lock: 'open', canEdit: true, ...overrides });
const teacherSnapshot = (reportState = { status: 'present', report: report() }, overrides = {}) => ({ status: 'visible', draft, report: reportState, ...overrides });

class ApiError extends Error {
 constructor(status, message, code) { super(message); this.name = 'ApiError'; this.status = status; this.code = code; }
}

async function harness(options = {}) {
 const o = {
  snapshot: studentSnapshot(), current: report(), teacherDetail: teacherSnapshot(), writeError: undefined, networkError: false, readError: undefined, teacherDetailError: undefined,
  ...options,
 };
 const calls = [];
 const writes = [];
 const write = (name, args, success) => {
  calls.push(`write:${name}`);
  writes.push({ name, args: plain(args) });
  if (o.networkError) throw new Error('Service unavailable');
  if (o.writeError) throw new ApiError(o.writeError.status, o.writeError.message, o.writeError.code ?? 'ERR');
  return success();
 };
 const api = {
  getEndodonticsTreatmentReport: async () => { calls.push('report'); if (o.readError) throw o.readError; return o.current; },
  createEndodonticsTreatmentAttendance: async (...args) => write('create-attendance', args, () => ({ id: '21', draft_id: '8', session_date: args[1].session_date, interventions: args[1].interventions, teacher_approval: null })),
  approveEndodonticsTreatmentAttendance: async (...args) => write('approve', args, () => ({ id: args[1], draft_id: '8', approved_by: teacher, approved_at: timestamp, teacher_habilitation_id: habilitation })),
  createEndodonticsTreatmentDischarge: async (...args) => write('discharge', args, () => ({ draft_id: '8', discharge_date: args[1].discharge_date, return_date: args[1].return_date, created_by: teacher, created_at: timestamp, teacher_habilitation_id: habilitation, days_until_return: args[1].return_date === null ? null : 0 })),
 };
 const sandbox = vm.createContext({ BigInt, Set, Map, Date, FormData, Object, Reflect, Number, String, Array, RegExp, Math, JSON, Symbol, Error, Buffer });
 const mocks = {
  '../api': new vm.SyntheticModule(['ApiError', 'getEndodonticsTreatmentReport', 'createEndodonticsTreatmentAttendance', 'approveEndodonticsTreatmentAttendance', 'createEndodonticsTreatmentDischarge'], function () {
   this.setExport('ApiError', ApiError);
   for (const [name, fn] of Object.entries(api)) this.setExport(name, fn);
  }, { context: sandbox }),
  '../student-detail': new vm.SyntheticModule(['loadEndodonticsStudentSnapshot'], function () {
   this.setExport('loadEndodonticsStudentSnapshot', async () => { calls.push('snapshot'); return o.snapshot; });
  }, { context: sandbox }),
  '../teacher-detail': new vm.SyntheticModule(['loadEndodonticsTeacherDetail'], function () {
   this.setExport('loadEndodonticsTeacherDetail', async () => { calls.push('teacher-detail'); if (o.teacherDetailError) throw o.teacherDetailError; return o.teacherDetail; });
  }, { context: sandbox }),
  '../../../shared/jwt': new vm.SyntheticModule(['decodeJwt', 'isTokenValid'], function () {
   this.setExport('decodeJwt', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()));
   this.setExport('isTokenValid', (value) => JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString()).exp > Date.now() / 1000);
  }, { context: sandbox }),
  '../../teacher-clinical/api': new vm.SyntheticModule(['teacherGrant'], function () {
   this.setExport('teacherGrant', (cookies, grant) => {
    const token = cookies.get('session')?.value;
    const actor = token ? JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) : null;
    return !!actor && ['teacher', 'docente'].includes(String(actor.role).toLowerCase()) && actor.permissions.includes(grant);
   });
  }, { context: sandbox }),
 };
 const cache = new Map();
 async function compile(identifier) {
  if (cache.has(identifier)) return cache.get(identifier);
  const source = await readFile(new URL(identifier), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(code, { context: sandbox, identifier });
  cache.set(identifier, mod);
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], function () {}, { context: sandbox });
   if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
   return compile(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href);
  });
  return mod;
 }
 const actions = 'src/pods/endodontics-draft/actions/';
 const [createAttendance, approve, discharge] = await Promise.all([
  compile(new URL(`${actions}create-attendance.ts`, root).href),
  compile(new URL(`${actions}approve-attendance.ts`, root).href),
  compile(new URL(`${actions}create-discharge.ts`, root).href),
 ]);
 for (const mod of [createAttendance, approve, discharge]) if (mod.status !== 'evaluated') await mod.evaluate();
 return {
  calls, writes, cookies: cookiesFor,
  createAttendance: createAttendance.namespace.handleCreateEndodonticsAttendance,
  approve: approve.namespace.handleApproveEndodonticsAttendance,
  discharge: discharge.namespace.handleCreateEndodonticsDischarge,
 };
}

function attendanceForm(rows = [{ tooth: '16', treatment: 'Pulpectomía' }], fields = {}) {
 const form = new FormData();
 const values = { id: '8', assignment_id: '15', session_date: '2026-11-06', ...fields };
 for (const [key, value] of Object.entries(values)) if (value !== undefined) form.append(key, value);
 rows.forEach((row) => {
  for (const key of ['tooth', 'treatment']) if (row[key] !== undefined) form.append(`interventions.${rows.indexOf(row)}.${key}`, row[key]);
 });
 return form;
}
const teacherForm = (fields = {}) => ({ id: '8', attendance_id: '21', ...fields });
const dischargeForm = (fields = {}) => ({ id: '8', discharge_date: '2026-11-06', return_date: '', ...fields });
const ids = (...keys) => keys;

// ---- S1: attendance create ----

test('student registers one visit: authorized snapshot, one report read, exactly one trimmed POST, blank rows ignored', async () => {
 const h = await harness();
 const result = plain(await h.createAttendance(attendanceForm([
  { tooth: '16', treatment: 'Pulpectomía' }, { tooth: '', treatment: '' }, { tooth: ' 17 ', treatment: 'Obturación' },
 ]), { cookies: h.cookies(studentToken) }));
 assert.deepEqual(result, { success: true, id: '21' });
 assert.deepEqual(h.calls, ids('snapshot', 'report', 'write:create-attendance'));
 assert.equal(h.writes.length, 1);
 assert.deepEqual(h.writes[0].args.slice(0, 2), ['8', { session_date: '2026-11-06', interventions: [{ tooth: '16', treatment: 'Pulpectomía' }, { tooth: '17', treatment: 'Obturación' }] }]);
});

test('student attendance create refuses without any write for every precondition failure', async () => {
 const cases = [
  ['read-only student grant', { cookies: cookiesFor(studentReadOnlyToken) }, 'denied'],
  ['teacher token', { cookies: cookiesFor(teacherToken) }, 'denied'],
  ['no session', { cookies: cookiesFor(undefined) }, 'denied'],
  ['snapshot denied', { snapshot: { status: 'denied' } }, 'denied'],
  ['snapshot unavailable', { snapshot: { status: 'unavailable' } }, 'rejected'],
  ['snapshot uncertain', { snapshot: { status: 'uncertain' } }, 'uncertain'],
  ['snapshot draft mismatch', { snapshot: studentSnapshot({ draft: { ...draft, id: '9' } }) }, 'uncertain'],
  ['lock closed', { snapshot: studentSnapshot({ lock: 'closed', canEdit: false }) }, 'locked'],
  ['lock unknown', { snapshot: studentSnapshot({ lock: 'unknown', canEdit: false }) }, 'rejected'],
  ['report absent', { current: null }, 'locked'],
  ['report closed', { current: closed() }, 'locked'],
  ['report owner mismatch', { current: report({ created_by: teacher }) }, 'uncertain'],
  ['report draft mismatch', { current: report({ draft_id: '9' }) }, 'uncertain'],
  ['report read denied', { readError: new ApiError(403, 'forbidden') }, 'denied'],
  ['report read rejected', { readError: new ApiError(422, 'bad') }, 'rejected'],
  ['report read network failure', { readError: new Error('Service unavailable') }, 'uncertain'],
 ];
 for (const [name, options, outcome] of cases) {
  const h = await harness(options);
  const cookies = options.cookies ?? cookiesFor(studentToken);
  const result = plain(await h.createAttendance(attendanceForm(), { cookies }));
  assert.equal(result.success, false, name);
  assert.equal(result.outcome, outcome, name);
  assert.equal(h.writes.length, 0, `${name}: no POST`);
 }
});

test('student attendance create validates the form before any POST, including half-filled, duplicate, oversized and NUL input', async () => {
 const tooMany = Array.from({ length: 65 }, () => ({ tooth: '16', treatment: 'x' }));
 const duplicate = attendanceForm(); duplicate.append('session_date', '2026-11-07');
 const extra = attendanceForm(); extra.append('note', 'x');
 const bad = [
  attendanceForm([{ tooth: '16', treatment: 'x' }], { session_date: '2026-02-30' }),
  attendanceForm([{ tooth: '16', treatment: 'x' }], { session_date: '2026-1-01' }),
  attendanceForm([{ tooth: '16', treatment: 'x' }], { session_date: '0000-01-01' }),
  attendanceForm([{ tooth: '16', treatment: '' }]),
  attendanceForm([{ tooth: '', treatment: 'x' }]),
  attendanceForm([{ tooth: '16' }]),
  attendanceForm([]),
  attendanceForm([{ tooth: '   ', treatment: '  ' }]),
  attendanceForm(tooMany),
  attendanceForm([{ tooth: '16', treatment: 'a\u0000' }]),
  attendanceForm([{ tooth: '16', treatment: '😀'.repeat(4001) }]),
  attendanceForm([{ tooth: '16', treatment: 'x' }], { id: '0' }),
  attendanceForm([{ tooth: '16', treatment: 'x' }], { assignment_id: undefined }),
  duplicate,
  extra,
  { id: '8', assignment_id: '15', session_date: '2026-11-06' },
 ];
 for (const form of bad) {
  const h = await harness();
  const result = plain(await h.createAttendance(form, { cookies: cookiesFor(studentToken) }));
  assert.deepEqual(result, { success: false, outcome: 'input', error: result.error }, JSON.stringify(result));
  assert.equal(h.writes.length, 0);
  assert.equal(h.calls.includes('write:create-attendance'), false);
 }
});

test('attendance create maps write outcomes and never retries; the uncertain copy tells the user not to resend', async () => {
 const cases = [
  [{ status: 409, message: 'treatment report changed or is closed; reload before saving' }, 'conflict'],
  [{ status: 401, message: 'Invalid or missing token' }, 'denied'],
  [{ status: 403, message: 'Permission required' }, 'denied'],
  [{ status: 400, message: 'session_date must be a valid YYYY-MM-DD date' }, 'rejected'],
  [{ status: 404, message: 'endodontics draft was not found' }, 'rejected'],
  [{ status: 500, message: 'Internal server error' }, 'uncertain'],
  [{ status: 429, message: 'slow down' }, 'uncertain'],
  [{ network: true }, 'uncertain'],
 ];
 for (const [failure, outcome] of cases) {
  const h = await harness(failure.network ? { networkError: true } : { writeError: failure });
  const result = plain(await h.createAttendance(attendanceForm(), { cookies: cookiesFor(studentToken) }));
  assert.equal(result.success, false, JSON.stringify(failure));
  assert.equal(result.outcome, outcome, JSON.stringify(failure));
  assert.equal(h.writes.length, 1, `${JSON.stringify(failure)}: exactly one POST`);
  if (failure.message) assert.equal(result.error.includes(failure.message), false, 'backend text is never surfaced');
  if (outcome === 'uncertain') assert.match(result.error, /no la vuelvas a enviar|no repetimos/i);
 }
});

// ---- S2: approval ----

test('teacher approves one visit with exactly one POST after the detail reload; the success carries the attendance id', async () => {
 const h = await harness();
 const result = plain(await h.approve(teacherForm(), { cookies: cookiesFor(teacherToken) }));
 assert.deepEqual(result, { success: true, id: '21' });
 assert.deepEqual(h.calls, ids('teacher-detail', 'write:approve'));
 assert.deepEqual(h.writes[0].args.slice(0, 2), ['8', '21']);
});

test('approval refuses without any write for every precondition failure', async () => {
 const cases = [
  ['student role', { cookies: cookiesFor(studentToken) }, 'denied'],
  ['docente alias', { cookies: cookiesFor(tokenFor({ sub: teacher, role: 'docente', permissions: ['endodontics-treatment-reports:close'] })) }, 'denied'],
  ['admin role', { cookies: cookiesFor(tokenFor({ sub: teacher, role: 'admin', permissions: ['endodontics-treatment-reports:close'] })) }, 'denied'],
  ['teacher without close grant', { cookies: cookiesFor(tokenFor({ sub: teacher, role: 'teacher', permissions: ['endodontics-drafts:read'] })) }, 'denied'],
  ['detail denied', { teacherDetail: { status: 'denied' } }, 'denied'],
  ['detail unavailable', { teacherDetail: { status: 'unavailable' } }, 'denied'],
  ['detail uncertain', { teacherDetail: { status: 'uncertain' } }, 'uncertain'],
  ['detail draft mismatch', { teacherDetail: teacherSnapshot({ status: 'present', report: report() }, { draft: { ...draft, id: '9' } }) }, 'changed'],
  ['report missing', { teacherDetail: teacherSnapshot({ status: 'missing' }) }, 'locked'],
  ['report unavailable', { teacherDetail: teacherSnapshot({ status: 'unavailable' }) }, 'rejected'],
  ['report already closed', { teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) }, 'locked'],
  ['detail read unauthorized', { teacherDetailError: new ApiError(401, 'Invalid or missing token') }, 'denied'],
 ];
 for (const [name, options, outcome] of cases) {
  const h = await harness(options);
  const cookies = options.cookies ?? cookiesFor(teacherToken);
  const result = plain(await h.approve(teacherForm(), { cookies }));
  assert.equal(result.success, false, name);
  assert.equal(result.outcome, outcome, name);
  assert.equal(h.writes.length, 0, `${name}: no POST`);
 }
});

test('approval validates the form before any detail read or POST', async () => {
 for (const form of [
  teacherForm({ id: '0' }), teacherForm({ attendance_id: 'abc' }), teacherForm({ attendance_id: undefined }),
  teacherForm({ extra: 'x' }), { id: '8' }, [],
 ]) {
  const h = await harness();
  const result = plain(await h.approve(form, { cookies: cookiesFor(teacherToken) }));
  assert.deepEqual(result.outcome, 'input', JSON.stringify(form));
  assert.equal(h.calls.length, 0, JSON.stringify(form));
  assert.equal(h.writes.length, 0);
 }
});

test('approval maps the two documented 409 messages to distinct outcomes and every other failure without retry', async () => {
 const cases = [
  [{ status: 409, message: 'attendance already has teacher approval' }, 'approved'],
  [{ status: 409, message: 'treatment report changed or is closed; reload before saving' }, 'changed'],
  [{ status: 409, message: 'some other conflict' }, 'changed'],
  [{ status: 401, message: 'Invalid or missing token' }, 'denied'],
  [{ status: 403, message: 'Permission required' }, 'denied'],
  [{ status: 404, message: 'endodontics treatment report was not found' }, 'rejected'],
  [{ status: 500, message: 'Internal server error' }, 'uncertain'],
  [{ network: true }, 'uncertain'],
 ];
 for (const [failure, outcome] of cases) {
  const h = await harness(failure.network ? { networkError: true } : { writeError: failure });
  const result = plain(await h.approve(teacherForm(), { cookies: cookiesFor(teacherToken) }));
  assert.equal(result.outcome, outcome, JSON.stringify(failure));
  assert.equal(h.writes.length, 1, `${JSON.stringify(failure)}: exactly one POST`);
 }
 const alreadyHarness = await harness({ writeError: { status: 409, message: 'attendance already has teacher approval' } });
 const alreadyCopy = plain(await alreadyHarness.approve(teacherForm(), { cookies: cookiesFor(teacherToken) }));
 assert.equal(typeof alreadyCopy.error, 'string');
 assert.equal(alreadyCopy.error.includes('attendance already has teacher approval'), false, 'backend text is never surfaced');
});

// ---- S3: discharge ----

test('teacher registers one discharge after the report is closed: one POST, same-day return allowed, blank return becomes null', async () => {
 const h = await harness({ teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) });
 assert.deepEqual(plain(await h.discharge(dischargeForm(), { cookies: cookiesFor(teacherToken) })), { success: true, id: '8' });
 assert.deepEqual(h.calls, ids('teacher-detail', 'write:discharge'));
 assert.deepEqual(h.writes[0].args.slice(0, 2), ['8', { discharge_date: '2026-11-06', return_date: null }]);
 const same = await harness({ teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) });
 assert.equal((plain(await same.discharge(dischargeForm({ return_date: '2026-11-06' }), { cookies: cookiesFor(teacherToken) }))).success, true);
 assert.deepEqual(same.writes[0].args.slice(0, 2), ['8', { discharge_date: '2026-11-06', return_date: '2026-11-06' }]);
 const later = await harness({ teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) });
 await later.discharge(dischargeForm({ return_date: '2026-11-20' }), { cookies: cookiesFor(teacherToken) });
 assert.deepEqual(later.writes[0].args.slice(0, 2), ['8', { discharge_date: '2026-11-06', return_date: '2026-11-20' }]);
});

test('discharge refuses without any write when the report is not closed or the caller lacks the teacher grant', async () => {
 const cases = [
  ['report still draft', { teacherDetail: teacherSnapshot({ status: 'present', report: report() }) }, cookiesFor(teacherToken), 'locked'],
  ['report missing', { teacherDetail: teacherSnapshot({ status: 'missing' }) }, cookiesFor(teacherToken), 'locked'],
  ['student role', {}, cookiesFor(studentToken), 'denied'],
  ['docente alias', {}, cookiesFor(tokenFor({ sub: teacher, role: 'docente', permissions: ['endodontics-treatment-reports:close'] })), 'denied'],
  ['teacher without grant', {}, cookiesFor(tokenFor({ sub: teacher, role: 'teacher', permissions: [] })), 'denied'],
  ['detail denied', { teacherDetail: { status: 'denied' } }, cookiesFor(teacherToken), 'denied'],
  ['detail uncertain', { teacherDetail: { status: 'uncertain' } }, cookiesFor(teacherToken), 'uncertain'],
 ];
 for (const [name, options, cookies, outcome] of cases) {
  const h = await harness(options);
  const result = plain(await h.discharge(dischargeForm(), { cookies }));
  assert.equal(result.outcome, outcome, name);
  assert.equal(h.writes.length, 0, `${name}: no POST`);
 }
});

test('discharge validates dates before any POST: calendar dates, return not before discharge, unknown keys', async () => {
 const closedDetail = { teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) };
 for (const form of [
  dischargeForm({ discharge_date: '2026-02-30' }),
  dischargeForm({ discharge_date: '' }),
  dischargeForm({ discharge_date: undefined }),
  dischargeForm({ return_date: '2026-13-01' }),
  dischargeForm({ discharge_date: '2026-11-06', return_date: '2026-11-05' }),
  dischargeForm({ id: '0' }),
  dischargeForm({ note: 'x' }),
 ]) {
  const h = await harness(closedDetail);
  const result = plain(await h.discharge(form, { cookies: cookiesFor(teacherToken) }));
  assert.equal(result.outcome, 'input', JSON.stringify(form));
  assert.equal(h.writes.length, 0, JSON.stringify(form));
 }
});

test('discharge maps the two documented 409 messages to distinct outcomes and every other failure without retry', async () => {
 const closedDetail = { teacherDetail: teacherSnapshot({ status: 'present', report: closed() }) };
 const cases = [
  [{ status: 409, message: 'treatment discharge already exists; reload before saving' }, 'exists'],
  [{ status: 409, message: 'treatment report must be closed before discharge' }, 'changed'],
  [{ status: 401, message: 'Invalid or missing token' }, 'denied'],
  [{ status: 403, message: 'Permission required' }, 'denied'],
  [{ status: 422, message: 'bad' }, 'rejected'],
  [{ status: 500, message: 'Internal server error' }, 'uncertain'],
  [{ network: true }, 'uncertain'],
 ];
 for (const [failure, outcome] of cases) {
  const h = await harness(failure.network ? { ...closedDetail, networkError: true } : { ...closedDetail, writeError: failure });
  const result = plain(await h.discharge(dischargeForm(), { cookies: cookiesFor(teacherToken) }));
  assert.equal(result.outcome, outcome, JSON.stringify(failure));
  assert.equal(h.writes.length, 1, `${JSON.stringify(failure)}: exactly one POST`);
 }
});

// ---- registry ----

test('registry exposes the three visit actions with form accept and strict schemas where the form is an object', async () => {
 const registry = await readFile(new URL('src/actions/index.ts', root), 'utf8');
 assert.match(registry, /import \{ handleCreateEndodonticsAttendance \} from '\.\.\/pods\/endodontics-draft\/actions\/create-attendance';/);
 assert.match(registry, /import \{ handleApproveEndodonticsAttendance \} from '\.\.\/pods\/endodontics-draft\/actions\/approve-attendance';/);
 assert.match(registry, /import \{ handleCreateEndodonticsDischarge \} from '\.\.\/pods\/endodontics-draft\/actions\/create-discharge';/);
 assert.match(registry, /createEndodonticsAttendance: defineAction\(\{\s*accept: 'form',\s*handler: handleCreateEndodonticsAttendance,\s*\}\),/);
 assert.match(registry, /approveEndodonticsAttendance: defineAction\(\{\s*accept: 'form',\s*input: z\.object\(\{\s*id: z\.string\(\),\s*attendance_id: z\.string\(\),\s*\}\)\.strict\(\),\s*handler: handleApproveEndodonticsAttendance,\s*\}\),/);
 assert.match(registry, /createEndodonticsDischarge: defineAction\(\{\s*accept: 'form',\s*input: z\.object\(\{\s*id: z\.string\(\),\s*discharge_date: z\.string\(\),\s*return_date: z\.string\(\)\.optional\(\),\s*\}\)\.strict\(\),\s*handler: handleCreateEndodonticsDischarge,\s*\}\),/);
});
