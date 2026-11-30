import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

// Contextual teacher, read-only (T13): the Endodontics detail page and the Endodontics section of teacher-clinical.astro,
// compiled from the real .astro sources. The real pods (API client, JWT, context discovery, list and detail helpers, fields
// component codec) are linked from source and run against a synthetic in-memory backend. Page-level Oral Surgery,
// Hygiene and Kinesiology reads are explicit mocks, as in the existing teacher render tests.
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const root = new URL('../', import.meta.url);
const detailPagePath = 'src/pages/teacher-clinical/endodontics/[id].astro';
const listPagePath = 'src/pages/teacher-clinical.astro';
const componentPath = 'src/components/clinical/EndodonticsDiagnosticFields.astro';

const ids = {
 patient: '11111111-1111-4111-8111-111111111111',
 subject: '22222222-2222-4222-8222-222222222222',
 group: '33333333-3333-4333-8333-333333333333',
 otherSubject: '44444444-4444-4444-8444-444444444444',
 otherGroup: '55555555-5555-4555-8555-555555555555',
 teacher: '66666666-6666-4666-8666-666666666666',
 student: '77777777-7777-4777-8777-777777777777',
 habilitation: '99999999-8888-4777-8666-555555555555',
};
const iso = '2026-11-06T12:00:00.000Z';
const later = '2026-11-07T09:30:00.000Z';
const DRAFT_ID = '8';
const MARKER = 'PRIVATE-DIAGNOSIS-MARKER';
const OBSERVATION = 'OBSERVACION-DOCENTE-NO-MOSTRAR';
const content = { tooth_or_region: 'Pieza 36', pain: { location: MARKER, intensity: 4 }, teacher_observations: OBSERVATION };
const reportContent = { diagnosis: 'Informe de tratamiento reservado', treatment_plan: 'Irrigación y obturación' };
const reportFixture = (overrides = {}) => ({ draft_id: DRAFT_ID, content: reportContent, version: '2', status: 'draft', created_by: ids.student, created_at: iso, updated_at: later, closed_by: null, closed_at: null, teacher_habilitation_id: null, ...overrides });
const LOGIN_PREFIX = '/auth/login?returnTo=';
const DENIED = 'No tenés permiso para consultar este diagnóstico de Endodoncia como docente.';
const UNAVAILABLE = 'no está disponible en tus contextos docentes';
const UNCERTAIN = 'No se pudo verificar este diagnóstico';
const LIST_HEADING = 'Borradores de Endodoncia de tus contextos docentes';
const CAP_NOTE = 'máximo de 50 entre los visibles para tu cuenta';
const EMPTY_LIST = 'No hay borradores de Endodoncia en esta lista reciente.';
const LIST_FAILURE = 'No se pudieron cargar los borradores de Endodoncia';
const LIST_PERMISSIONS = ['patient-assignments:read', 'kinesiology-evaluations:read', 'oral-surgery-drafts:read', 'endodontics-drafts:read'];
const patientRow = { id: '15', patient_id: ids.patient, student_id: ids.student, subject_id: ids.subject, academic_group_id: ids.group, nombres: 'Ana', apellidos: 'Pérez', documento: '123' };

const tokenFor = (claims) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
const claims = (overrides = {}) => ({ sub: ids.teacher, username: 'docente', role: 'teacher', permissions: ['endodontics-drafts:read'], exp: Math.floor(Date.now() / 1000) + 3600, iat: 1, ...overrides });
const teacherToken = (overrides = {}) => tokenFor(claims(overrides));
const draftFixture = (overrides = {}) => ({
 id: DRAFT_ID, clinical_record_id: '2', patient_id: ids.patient, author_id: ids.student,
 origin_student_habilitation_id: ids.habilitation, origin_subject_id: ids.subject, origin_group_id: ids.group,
 content, status: 'draft', version: '3', created_at: iso, updated_at: later, ...overrides,
});

/** Synthetic backend state; every request is recorded so tests can prove that denied states never read the draft. */
function newState(overrides = {}) {
 return {
  draft: draftFixture(), drafts: [draftFixture()], contexts: [{ subject_id: ids.subject, academic_group_id: ids.group }],
  draftStatus: 0, contextStatus: 0, listStatus: 0, report: reportFixture(), reportStatus: 0,
  calls: [], ...overrides,
 };
}
function backend(state) {
 const json = (body, status = 200) => Response.json(body, { status });
 const failure = (status) => json({ error: { message: 'backend' } }, status);
 return async (url, init = {}) => {
  const { pathname } = new URL(url);
  const method = init.method ?? 'GET';
  state.calls.push(`${method} ${pathname}`);
  if (method === 'GET' && pathname === '/endodontics-subjects/mine') return state.contextStatus ? failure(state.contextStatus) : json({ items: state.contexts });
  if (method === 'GET' && pathname === '/endodontics-drafts') return state.listStatus ? failure(state.listStatus) : json({ items: state.drafts });
  if (method === 'GET' && pathname === `/endodontics-drafts/${DRAFT_ID}`) return state.draftStatus ? failure(state.draftStatus) : json(state.draft);
  if (method === 'GET' && pathname === `/endodontics-drafts/${DRAFT_ID}/treatment-report`) {
   if (state.reportStatus === 404) return json({ error: { code: 'NOT_FOUND', message: 'endodontics treatment report was not found' } }, 404);
   return state.reportStatus ? failure(state.reportStatus) : json(state.report);
  }
  throw new Error(`Unexpected ${method} ${pathname}`);
 };
}

/** Real TypeScript pods linked from source. The teacher detail helper loads lazily so its absence fails only the tests that need it. */
async function world(state) {
 const sandbox = vm.createContext({ URL, URLSearchParams, Response, Error, Date, BigInt, atob, fetch: backend(state) });
 const cache = new Map();
 const modules = (identifier) => {
  if (!cache.has(identifier)) cache.set(identifier, load(identifier));
  return cache.get(identifier);
 };
 async function load(identifier) {
  const code = await readFile(new URL(identifier), 'utf8');
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(js, {
   context: sandbox, identifier,
   initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid', PROD: false }; },
  });
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro') return new vm.SyntheticModule([], () => {}, { context: sandbox });
   const file = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier);
   return modules((existsSync(fileURLToPath(file)) ? file : new URL(`${specifier}/index.ts`, parent.identifier)).href);
  });
  return mod;
 }
 async function importModule(path) {
  const mod = await modules(new URL(path, root).href);
  if (mod.status !== 'evaluated') await mod.evaluate();
  return mod.namespace;
 }
 const apiClient = await importModule('src/shared/apiClient.ts');
 const jwt = await importModule('src/shared/jwt.ts');
 const api = await importModule('src/pods/endodontics-draft/api.ts');
 const editorContent = await importModule('src/pods/endodontics-draft/editor-content.ts');
 const editorForm = await importModule('src/pods/endodontics-draft/editor-form.ts');
 return {
  state, api, editorForm, ApiError: apiClient.ApiError, isTokenValid: jwt.isTokenValid, decodeJwt: jwt.decodeJwt,
  descriptors: editorContent.createEndodonticsEditorFieldDescriptors(),
  loadTeacherDetail: async (...args) => (await importModule('src/pods/endodontics-draft/teacher-detail.ts')).loadEndodonticsTeacherDetail(...args),
  component: null,
 };
}

const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return String(value);
}
/** Astro runtime shims shared by the pages and the component compiled from source. */
const runtime = {
 $$createAstro: () => ({}), $$createComponent: (component) => component,
 $$render: async (strings, ...values) => { let out = ''; for (let i = 0; i < strings.length; i++) out += strings[i] + await html(values[i]); return out; },
 $$renderComponent: async (_result, _name, component, props, slots) => (typeof component === 'function' ? component({ createAstro: () => ({}) }, props, slots) : slots?.default?.() ?? ''),
 $$addAttribute: (value, name) => (value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${esc(value)}"`),
 $$spreadAttributes: (attributes) => Object.entries(attributes ?? {}).map(([name, value]) => (value == null || value === false ? '' : ` ${name}="${esc(value)}"`)).join(''),
 $$maybeRenderHead: () => '', $$renderHead: () => '', $$unescapeHTML: (value) => value, $$Fragment: null, Fragment: null,
};

/** Compile an .astro file to executable CommonJS with its imports replaced by explicit mocks. */
async function compileAstro(path, mocks) {
 const result = await transform(await readFile(new URL(path, root), 'utf8'), { filename: path });
 const ast = ts.createSourceFile('compiled.ts', result.code, ts.ScriptTarget.Latest, true);
 const removals = ast.statements.filter((statement) => ts.isImportDeclaration(statement) || statement.getText(ast).startsWith('export const $$metadata'))
  .map((statement) => [statement.getStart(ast), statement.getEnd()]);
 let code = result.code;
 for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);
 const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports = {};
 new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
 return exports.default;
}

/** The real diagnostic fields component, rendered from the same content the page passes. */
async function renderFields(w, props) {
 w.component ??= await compileAstro(componentPath, {
  ...runtime, createEndodonticsEditorFieldDescriptors: () => w.descriptors,
  ENDODONTICS_FORM_MARKER: w.editorForm.ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION: w.editorForm.ENDODONTICS_FORM_VERSION,
 });
 return w.component({ createAstro: () => ({ props }) }, props, {});
}

/** Render the real detail page; a redirect is returned as its location, every other response as HTML. */
async function renderDetail(w, { token = teacherToken(), url = `/teacher-clinical/endodontics/${DRAFT_ID}`, actionResult } = {}) {
 const pageUrl = new URL(url, 'https://fixture.invalid');
 const Astro = {
  params: { id: DRAFT_ID }, url: pageUrl,
  cookies: { get: (name) => (name === 'session' && token ? { value: token } : undefined), set() {}, delete() {} },
  request: new Request(pageUrl), response: { headers: new Headers() }, redirect: (location) => `REDIRECT:${location}`, getActionResult: () => actionResult,
 };
 const page = await compileAstro(detailPagePath, {
  ...runtime, Layout: null, ApiError: w.ApiError, isTokenValid: w.isTokenValid, decodeJwt: w.decodeJwt,
  actions: { closeEndodonticsTreatmentReport: { toString: () => '/_actions/closeEndodonticsTreatmentReport' } },
  teacherGrant: (cookies, grant) => { const actor = w.decodeJwt(cookies.get('session')?.value ?? ''); return ['teacher', 'docente'].includes(String(actor?.role).toLowerCase()) && actor?.permissions?.includes(grant); },
  actionHrefWithContext: (action, params) => `${action}?${new URLSearchParams(params)}`,
  EndodonticsDiagnosticFields: (_astro, props) => renderFields(w, props),
  EndodonticsTreatmentReportFields: (_astro, props) => { assert.equal(props.editable, false, 'teacher report renderer is read-only'); return `<div class="report-fixture">${esc(props.content.diagnosis ?? '')} ${esc(props.content.treatment_plan ?? '')}</div>`; },
  loadEndodonticsTeacherDetail: (...args) => { w.state.detailLoads = (w.state.detailLoads ?? 0) + 1; return w.loadTeacherDetail(...args); },
 });
 const output = await html(page({ createAstro: () => Astro }, {}, {}));
 const cacheControl = Astro.response.headers.get('Cache-Control');
 if (output.startsWith('REDIRECT:')) return { redirect: output.slice('REDIRECT:'.length), html: '', cacheControl };
 return { redirect: undefined, html: output, cacheControl };
}

/** Render the real teacher-clinical page; Oral Surgery, Hygiene and Kinesiology reads are mocks, Endodontics reads are the real pods. */
async function renderList(w, { token = teacherToken({ permissions: LIST_PERMISSIONS }), query = '', oralContexts = [], oralDrafts = [] } = {}) {
 const url = new URL(`/teacher-clinical?${query}`, 'https://fixture.invalid');
 const Astro = {
  url, request: new Request(url), response: { headers: new Headers() }, redirect: (location) => `REDIRECT:${location}`,
  cookies: { get: (name) => (name === 'session' ? { value: token } : undefined), set() {}, delete() {} },
 };
 const actor = w.decodeJwt(token) ?? {};
 const teacherRole = ['teacher', 'docente'].includes(String(actor.role).toLowerCase());
 const teacherGrant = (_cookies, grant) => teacherRole && Array.isArray(actor.permissions) && actor.permissions.includes(grant);
 const page = await compileAstro(listPagePath, {
  ...runtime, Layout: null, ApiError: w.ApiError, teacherGrant,
  parseTeacherPagination: () => ({ limit: 50, offset: 0 }),
  parseTeacherAssignmentFilters: () => ({}),
  listTeacherPatients: async () => ({ items: [patientRow], limit: 50, offset: 0 }),
  listTeacherEvaluations: async () => [],
  listTeacherCrossContextEvaluations: async () => [],
  otherContext: () => false,
  loadOriginNames: async () => ({ subjects: {}, groups: {} }),
  assignmentListCarrier: () => ({}),
  clinicalFilterCarrier: () => ({}),
  listKinesiologyEvolutions: async () => [],
  parseEvolutionListFilters: () => ({}),
  listOralSurgeryDrafts: async () => oralDrafts,
  isOralSurgeryContext: (items, subjectId, groupId) => items.some((item) => item.subject_id === subjectId && item.academic_group_id === groupId),
  listOralSurgeryContexts: async () => ({ status: 'ok', items: oralContexts }),
  listHygieneDrafts: async () => [],
  isHygieneContext: () => false,
  listHygieneContexts: async () => ({ status: 'ok', items: [] }),
  listEndodonticsContexts: w.api.listEndodonticsContexts,
  listEndodonticsDrafts: w.api.listEndodonticsDrafts,
 });
 const output = await html(page({ createAstro: () => Astro }, {}, {}));
 if (output.startsWith('REDIRECT:')) return { redirect: output.slice('REDIRECT:'.length), html: '' };
 return { redirect: undefined, html: output };
}

const endodonticsLinks = (markup) => [...markup.matchAll(/href="\/teacher-clinical\/endodontics\/(\d+)"/g)].map((match) => match[1]);
const oralSection = (markup) => markup.match(/<section aria-labelledby="oral-records-title"[^>]*>[\s\S]*?<\/section>/)?.[0];
const draftCalls = (state) => state.calls.filter((call) => call === `GET /endodontics-drafts/${DRAFT_ID}`);

// Detail page: a visible draft is read-only, and every non-visible state exposes no content.

test('a visible draft renders read-only with version, dates and no form, save or close control', async () => {
 const w = await world(newState());
 const page = await renderDetail(w);
 assert.equal(page.redirect, undefined);
 assert.equal(page.cacheControl, 'no-store');
 assert.match(page.html, /Diagnóstico endodóntico/);
 assert.match(page.html, /<strong[^>]*>3<\/strong>/, 'shows the draft version');
 assert.ok(page.html.includes(`datetime="${iso}"`) && page.html.includes(`datetime="${later}"`), 'shows the created and updated dates');
 assert.ok(page.html.includes(MARKER), 'shows the stored diagnostic value through the fields component');
 assert.ok(page.html.includes(reportContent.diagnosis), 'shows the complete stored treatment report');
 assert.ok(page.html.includes(reportContent.treatment_plan), 'shows report fields read-only');
 assert.match(page.html, /<fieldset class="diagnostic[^"]*"[^>]*\sdisabled/, 'the field group is disabled');
 assert.equal(/<form\b/i.test(page.html), false, 'no form element');
 assert.equal(/<button\b/i.test(page.html), false, 'no button');
 assert.equal(/type="submit"/i.test(page.html), false, 'no submit control');
 assert.equal(/Guardar|Cerrar/.test(page.html), false, 'no save or close copy');
 assert.equal(page.html.includes(OBSERVATION), false, 'teacher observations are not rendered');
});

test('the closure state comes only from an exact report read; absent, failed or malformed reports never imply open', async () => {
 const closed = await renderDetail(await world(newState({ report: reportFixture({ status: 'closed', closed_by: ids.teacher, closed_at: later, teacher_habilitation_id: ids.habilitation }) })));
 assert.match(closed.html, /Informe de tratamiento cerrado/);
 assert.ok(closed.html.includes(MARKER), 'a closed visible draft stays visible, read-only');
 const draft = await renderDetail(await world(newState({ report: reportFixture() })));
 assert.match(draft.html, /Informe de tratamiento en borrador/);
 const missing = await renderDetail(await world(newState({ reportStatus: 404 })));
 assert.match(missing.html, /El alumno todavía no guardó el informe de tratamiento/);
 assert.equal(missing.html.includes(reportContent.diagnosis), false);
 for (const state of [
  newState({ reportStatus: 500 }),
  newState({ report: { draft_id: '9', status: 'draft' } }),
  newState({ report: { draft_id: DRAFT_ID, status: 'open' } }),
 ]) {
  const page = await renderDetail(await world(state));
  assert.match(page.html, /No se pudo verificar el informe de tratamiento/, 'failed or malformed report is unavailable');
  assert.equal(page.html.includes(reportContent.diagnosis), false, 'malformed report content is hidden');
  assert.ok(page.html.includes(MARKER), 'the visible draft is still shown read-only');
  assert.equal(/<form\b/i.test(page.html), false);
 }
});

test('a report from another creator is unavailable and its content is not disclosed', async () => {
 const page = await renderDetail(await world(newState({ report: reportFixture({ created_by: ids.teacher }) })));
 assert.match(page.html, /No se pudo verificar el informe de tratamiento/);
 assert.equal(page.html.includes(reportContent.diagnosis), false);
 assert.equal(/<form\b/i.test(page.html), false);
});

test('close form posts only the validated draft ID, exact versions, and confirmation to the plain action URL', async () => {
 const token = teacherToken({ permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] });
 const page = await renderDetail(await world(newState()), { token });
 const form = page.html.match(/<form method="POST" action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
 assert.ok(form, 'authorized report renders a close form');
 assert.equal(form[1], '/_actions/closeEndodonticsTreatmentReport');
 const names = [...form[2].matchAll(/name="([^"]+)"/g)].map((match) => match[1]).sort();
 assert.deepEqual(names, ['expected_draft_version', 'expected_version', 'id', 'irreversible_confirmed']);
 assert.match(form[2], /name="id" value="8"/);
 assert.match(form[2], /name="expected_version" value="2"/);
 assert.match(form[2], /name="expected_draft_version" value="3"/);
});

test('a failed close keeps the report read-only and does not expose action error details', async () => {
 const token = teacherToken({ permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] });
 const page = await renderDetail(await world(newState()), { token, actionResult: { data: { success: false, outcome: 'uncertain', error: 'private backend payload' } } });
 assert.match(page.html, /No se pudo confirmar el cierre/);
 assert.equal(page.html.includes('private backend payload'), false);
 assert.equal(page.html.includes('Cerrar informe de tratamiento'), false);
 assert.ok(page.html.includes(reportContent.diagnosis), 'authorized report remains read-only visible');
});

test('confirmed close redirects to its exact local ID before another detail read', async () => {
 const w = await world(newState());
 const page = await renderDetail(w, { actionResult: { data: { success: true, id: DRAFT_ID } } });
 assert.equal(page.redirect, `/teacher-clinical/endodontics/${DRAFT_ID}`);
 assert.equal(w.state.detailLoads ?? 0, 0);
 assert.equal(w.state.calls.length, 0);
});

test('only an exact teacher with close grant and an open report gets a confirmed close form', async () => {
 const token = teacherToken({ permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] });
 const open = await renderDetail(await world(newState()), { token });
 assert.match(open.html, /Cerrar informe de tratamiento/);
 assert.match(open.html, /name="irreversible_confirmed"[^>]*required/);
 assert.match(open.html, /bloquea el informe y el diagnóstico/);
 for (const restricted of [
  teacherToken({ role: 'docente', permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] }),
  teacherToken({ role: 'admin', permissions: ['endodontics-drafts:read', 'endodontics-treatment-reports:close'] }),
  teacherToken({ permissions: ['endodontics-drafts:read'] }),
 ]) {
  const page = await renderDetail(await world(newState()), { token: restricted });
  assert.equal(page.html.includes('Cerrar informe de tratamiento'), false);
 }
 const closed = await renderDetail(await world(newState({ report: reportFixture({ status: 'closed', closed_by: ids.teacher, closed_at: later, teacher_habilitation_id: ids.habilitation }) })), { token });
 assert.equal(closed.html.includes('Cerrar informe de tratamiento'), false);
});

test('denied, unavailable and uncertain reads expose no draft content and no form', async () => {
 const { version: _version, ...withoutVersion } = draftFixture();
 const cases = [
  ['draft 403', newState({ draftStatus: 403 }), DENIED],
  ['draft 404', newState({ draftStatus: 404 }), UNAVAILABLE],
  ['origin group mismatch', newState({ draft: draftFixture({ origin_group_id: ids.otherGroup }) }), UNAVAILABLE],
  ['no matching context', newState({ contexts: [{ subject_id: ids.otherSubject, academic_group_id: ids.otherGroup }] }), UNAVAILABLE],
  ['empty context discovery', newState({ contexts: [] }), UNAVAILABLE],
  ['context discovery forbidden', newState({ contextStatus: 403 }), DENIED],
  ['context discovery failure', newState({ contextStatus: 500 }), UNCERTAIN],
  ['draft 500', newState({ draftStatus: 500 }), UNCERTAIN],
  ['malformed draft', newState({ draft: withoutVersion }), UNCERTAIN],
  ['draft id mismatch', newState({ draft: draftFixture({ id: '9' }) }), UNCERTAIN],
 ];
 for (const [name, state, copy] of cases) {
  const page = await renderDetail(await world(state));
  assert.equal(page.redirect, undefined, name);
  assert.equal(page.cacheControl, 'no-store', name);
  assert.ok(page.html.includes(copy), `${name}: safe Spanish copy`);
  assert.equal(page.html.includes(MARKER), false, `${name}: no diagnostic content`);
  assert.equal(page.html.includes(OBSERVATION), false, `${name}: no observations`);
  assert.equal(state.calls.some((call) => call.includes('/treatment-report')), false, `${name}: report is not requested before visibility checks`);
  assert.equal(/<form\b/i.test(page.html), false, `${name}: no form`);
  assert.equal(/<fieldset class="diagnostic/.test(page.html), false, `${name}: no field group`);
 }
});

test('non-teacher roles and teachers without the grant are rejected before any draft read', async () => {
 for (const [name, token] of [
  ['student', teacherToken({ role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'] })],
  ['admin', teacherToken({ role: 'admin', permissions: ['endodontics-drafts:read'] })],
  ['teacher without the grant', teacherToken({ permissions: [] })],
 ]) {
  const state = newState();
  const page = await renderDetail(await world(state), { token });
  assert.ok(page.html.includes(DENIED), name);
  assert.equal(page.html.includes(MARKER), false, name);
  assert.equal(draftCalls(state).length, 0, `${name}: the draft is never requested`);
 }
});

test('a missing, expired or cleared session redirects to login', async () => {
 const missing = await renderDetail(await world(newState()), { token: null });
 assert.ok(missing.redirect?.startsWith(LOGIN_PREFIX), 'no session');
 const expired = await renderDetail(await world(newState()), { token: tokenFor(claims({ exp: 1 })) });
 assert.ok(expired.redirect?.startsWith(LOGIN_PREFIX), 'expired session');
 const state = newState({ draftStatus: 401 });
 const rejected = await renderDetail(await world(state));
 assert.ok(rejected.redirect?.startsWith(LOGIN_PREFIX), 'backend 401 after a valid session');
 assert.equal(rejected.html, '');
});

// teacher-clinical: the Endodontics section lists the teacher's matching contexts, is isolated, and never reaches other roles.

test('the Endodontics list shows only drafts in the teacher contexts and links each to the read-only page', async () => {
 const state = newState({
  drafts: [
   draftFixture({ id: '8' }),
   draftFixture({ id: '9', origin_group_id: ids.otherGroup }),
   draftFixture({ id: '10' }),
   draftFixture({ id: '11', origin_subject_id: ids.otherSubject, origin_group_id: ids.otherGroup }),
  ],
 });
 const page = await renderList(await world(state));
 assert.equal(page.redirect, undefined);
 assert.ok(page.html.includes(LIST_HEADING), 'the Endodontics list is shown');
 assert.deepEqual(endodonticsLinks(page.html), ['8', '10']);
 assert.equal((page.html.match(/Abrir borrador de Endodoncia/g) ?? []).length, 2);
 assert.ok(state.calls.includes('GET /endodontics-drafts'), 'the draft list is requested');
});

test('the Endodontics list states its cap and uses neutral empty copy', async () => {
 const full = Array.from({ length: 50 }, (_, index) => draftFixture({ id: String(100 + index) }));
 const capped = await renderList(await world(newState({ drafts: full })));
 assert.ok(capped.html.includes(CAP_NOTE), 'the cap is stated with a full list');
 assert.equal(endodonticsLinks(capped.html).length, 50);
 const empty = await renderList(await world(newState({ drafts: [] })));
 assert.ok(empty.html.includes(CAP_NOTE), 'the cap is stated with an empty list');
 assert.ok(empty.html.includes(EMPTY_LIST), 'neutral empty copy');
 assert.equal(/no existe|ningún borrador|no tenés borradores/i.test(empty.html), false, 'the empty copy does not claim absence');
});

test('an Endodontics discovery or list failure changes only the Endodontics section', async () => {
 for (const state of [newState({ contextStatus: 500 }), newState({ listStatus: 500 })]) {
  const page = await renderList(await world(state), { query: `assignment_id=${patientRow.id}`, oralContexts: [{ subject_id: ids.subject, academic_group_id: ids.group }], oralDrafts: [{ id: '9007199254741070', version: '4' }] });
  assert.ok(page.html.includes(LIST_FAILURE), 'the Endodontics section reports its own failure');
  assert.ok(page.html.includes('Borradores de Cirugía Oral I de Pérez, Ana'), 'Oral Surgery still renders');
  assert.match(page.html, /\/teacher-clinical\/oral-surgery\/9007199254741070\?/);
  assert.equal(page.html.includes('No se pudo cargar el acceso clínico'), false, 'the page-wide error is not shown');
  assert.equal(page.html.includes('No se pudo determinar qué ficha clínica corresponde'), false, 'no Oral Surgery discovery error');
 }
});

test('students, admins and teachers without the grant never see the Endodontics section or request its endpoints', async () => {
 for (const token of [
  teacherToken({ role: 'estudiante', permissions: LIST_PERMISSIONS }),
  teacherToken({ role: 'admin', permissions: LIST_PERMISSIONS }),
  teacherToken({ permissions: LIST_PERMISSIONS.filter((grant) => grant !== 'endodontics-drafts:read') }),
 ]) {
  const state = newState();
  const page = await renderList(await world(state), { token });
  assert.equal(page.html.includes(LIST_HEADING), false);
  assert.equal(page.html.includes('Abrir borrador de Endodoncia'), false);
  assert.equal(state.calls.some((call) => call.includes('/endodontics-')), false, 'no Endodontics request');
 }
});

test('an existing Oral Surgery teacher section renders the same with or without the Endodontics grant', async () => {
 const oralContexts = [{ subject_id: ids.subject, academic_group_id: ids.group }];
 const oralDrafts = [{ id: '9007199254741070', version: '4' }];
 const query = `assignment_id=${patientRow.id}`;
 const withEndodontics = await renderList(await world(newState()), { query, oralContexts, oralDrafts });
 const withoutEndodontics = await renderList(await world(newState()), {
  query, oralContexts, oralDrafts, token: teacherToken({ permissions: LIST_PERMISSIONS.filter((grant) => grant !== 'endodontics-drafts:read') }),
 });
 const section = oralSection(withoutEndodontics.html);
 assert.ok(section, 'the Oral Surgery section renders');
 assert.match(section, /Borradores de Cirugía Oral I de Pérez, Ana/);
 assert.match(section, /Abrir borrador de Cirugía Oral I · versión 4/);
 assert.equal(oralSection(withEndodontics.html), section, 'enabling Endodontics does not change the Oral Surgery section');
});

test('a 401 from the Endodontics reads redirects to login', async () => {
 const page = await renderList(await world(newState({ contextStatus: 401 })));
 assert.ok(page.redirect?.startsWith(LOGIN_PREFIX), 'redirect to login');
});
