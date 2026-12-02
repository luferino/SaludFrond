import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'astro/zod';

// Student detail page and registered Endodontics actions, through the real pods (registry, save/create, snapshot, API client,
// lock and context reads) against a synthetic in-memory backend. The .astro page and component are compiled with the Astro
// compiler and executed with explicit runtime mocks. Own loader: the shared helper's sandbox has no FormData, which the native diff needs.
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const root = new URL('../', import.meta.url);
const pagePath = 'src/pages/endodontics-drafts/[id].astro';
const componentPath = 'src/components/clinical/EndodonticsDiagnosticFields.astro';
const reportComponentPath = 'src/components/clinical/EndodonticsTreatmentReportFields.astro';
const ids = {
 patient: 'a1b2c3d4-e5f6-4890-abcd-ef0123456789', subject: '01234567-89ab-4def-8123-456789abcdef',
 group: 'abcdef01-2345-4789-abcd-ef0123456789', actor: '11111111-2222-4333-8444-555555555555',
 habilitation: '99999999-8888-4777-8666-555555555555',
};
const iso = '2026-11-06T12:00:00.000Z';
const DRAFT_ID = '8';
const ASSIGNMENT_ID = '15';
const EDIT_URL = `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}`;
const MARKER = 'PRIVATE-DIAGNOSIS-MARKER';
const SUBMITTED = 'NUEVO-TEXTO';
const content = { pain: { location: MARKER, intensity: 0 }, teacher_observations: 'Observación docente' };

const tokenFor = (claims) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;
const sessionToken = (overrides = {}) => tokenFor({
 sub: ids.actor, role: 'estudiante', permissions: ['endodontics-drafts:read', 'endodontics-drafts:write'],
 exp: Math.floor(Date.now() / 1000) + 3600, iat: 1, ...overrides,
});
const assignment = (overrides = {}) => ({
 id: ASSIGNMENT_ID, patient_id: ids.patient, student_habilitation_id: ids.habilitation, subject_id: ids.subject,
 academic_group_id: ids.group, assigned_by: ids.actor, nombres: 'Ana', apellidos: 'Pérez', documento: '123',
 assigned_at: iso, ended_by: null, ended_at: null, end_reason: null, ...overrides,
});
const draftFixture = (overrides = {}) => ({
 id: DRAFT_ID, clinical_record_id: '2', patient_id: ids.patient, author_id: ids.actor,
 origin_student_habilitation_id: ids.habilitation, origin_subject_id: ids.subject, origin_group_id: ids.group,
 content, status: 'draft', version: '1', created_at: iso, updated_at: iso, ...overrides,
});

/** Synthetic backend state; every request is counted and every PATCH and create body is recorded. */
function reportFixture(overrides = {}) {
 return {
  draft_id: DRAFT_ID, content: { diagnosis: 'REPORT-CONTENT-MARKER', treated_teeth: ['36'] }, version: '2', status: 'draft', created_by: ids.actor,
  created_at: iso, updated_at: iso, closed_by: null, closed_at: null, teacher_habilitation_id: null, ...overrides,
 };
}
const TEACHER = '33333333-4444-4555-8666-777777777777';
const TEACHER_HAB = '44444444-5555-4666-8777-888888888888';
const APPROVED_AT = '2026-11-03T15:30:00.000Z';
const visitFixture = (overrides = {}) => ({ id: '101', draft_id: DRAFT_ID, session_date: '2026-11-02', interventions: [{ tooth: '36', treatment: 'Pulpotomía' }], teacher_approval: null, ...overrides });
const approvedVisit = () => visitFixture({ id: '102', session_date: '2026-11-09', interventions: [{ tooth: '46', treatment: 'Obturación' }], teacher_approval: { approved_by: TEACHER, approved_at: APPROVED_AT, teacher_habilitation_id: TEACHER_HAB } });
const closedReport = (overrides = {}) => reportFixture({ status: 'closed', version: '3', closed_by: TEACHER, closed_at: iso, teacher_habilitation_id: TEACHER_HAB, ...overrides });
const dischargeFixture = (overrides = {}) => ({ draft_id: DRAFT_ID, discharge_date: '2026-11-20', return_date: '2026-12-04', created_by: TEACHER, created_at: iso, teacher_habilitation_id: TEACHER_HAB, days_until_return: 14, ...overrides });

function newState(overrides = {}) {
 return {
  draft: draftFixture(), assignments: [assignment()], contexts: [{ subject_id: ids.subject, academic_group_id: ids.group }],
  report: reportFixture(), draftStatus: 0, patch: null, calls: 0, reportReads: 0, patches: [], creates: [], reportWrites: [],
  visits: [], attendance: null, attendanceReads: 0, attendanceWrites: [], attendanceWrite: null, discharge: null, dischargeReads: 0, ...overrides,
 };
}
function backend(state) {
 const json = (body, status = 200) => Response.json(body, { status });
 return async (url, init = {}) => {
  state.calls += 1;
  const { pathname, searchParams } = new URL(url);
  const method = init.method ?? 'GET';
  if (method === 'GET' && pathname === '/endodontics-subjects/mine') return json({ items: state.contexts });
  if (method === 'GET' && pathname === '/patient-assignments/mine') {
   return json({ items: state.assignments, limit: Number(searchParams.get('limit')), offset: Number(searchParams.get('offset')) });
  }
  if (method === 'GET' && pathname === `/endodontics-drafts/${DRAFT_ID}`) {
   return state.draftStatus ? json({ error: { message: 'backend' } }, state.draftStatus) : json(state.draft);
  }
  if (pathname === `/endodontics-drafts/${DRAFT_ID}/treatment-report`) {
   if (method === 'GET') {
    state.reportReads += 1;
    if (state.report === 'error') return json({ error: { message: 'backend' } }, 500);
    if (state.report === 401) return json({ error: { message: 'session expired' } }, 401);
    if (state.report === null) return json({ error: { code: 'NOT_FOUND', message: 'endodontics treatment report was not found' } }, 404);
    return json(typeof state.report === 'string' ? reportFixture({ status: state.report }) : state.report);
   }
   if (method === 'POST' || method === 'PATCH') {
    state.reportWrites.push({ method, body: JSON.parse(init.body) });
    const version = method === 'POST' ? '1' : String(Number(state.report.version) + 1);
    state.report = reportFixture({ content: JSON.parse(init.body).content, version });
    return json(state.report, method === 'POST' ? 201 : 200);
   }
  }
  if (method === 'PATCH' && pathname === `/endodontics-drafts/${DRAFT_ID}`) {
   const body = JSON.parse(init.body);
   state.patches.push(body);
   if (state.patch === 'network') throw new TypeError('fetch failed');
   if (state.patch) return json({ error: { message: 'rejected' } }, state.patch);
   state.draft = draftFixture({ version: String(Number(state.draft.version) + 1), content: body.content });
   return json(state.draft);
  }
  if (method === 'POST' && pathname === '/endodontics-drafts') {
   state.creates.push(JSON.parse(init.body));
   return json(draftFixture({ id: '9', content: {} }), 201);
  }
  if (pathname === `/endodontics-drafts/${DRAFT_ID}/treatment-report/attendance`) {
   if (method === 'GET') {
    state.attendanceReads += 1;
    if (state.attendance === 'error') return json({ error: { message: 'backend' } }, 500);
    if (state.attendance === 'missing') return json({ error: { code: 'NOT_FOUND', message: 'endodontics treatment report was not found' } }, 404);
    return json({ items: state.visits });
   }
   if (method === 'POST') {
    const body = JSON.parse(init.body);
    state.attendanceWrites.push(body);
    if (state.attendanceWrite === 'network') throw new TypeError('fetch failed');
    if (state.attendanceWrite) return json({ error: { message: 'rejected' } }, state.attendanceWrite);
    const visit = { id: String(100 + state.visits.length + 1), draft_id: DRAFT_ID, session_date: body.session_date, interventions: body.interventions };
    state.visits.push({ ...visit, teacher_approval: null });
    state.report = { ...state.report, version: String(Number(state.report.version) + 1) };
    return json(visit, 201);
   }
  }
  if (method === 'GET' && pathname === `/endodontics-drafts/${DRAFT_ID}/treatment-report/discharge`) {
   state.dischargeReads += 1;
   if (state.discharge === 'error') return json({ error: { message: 'backend' } }, 500);
   if (!state.discharge) return json({ error: { code: 'NOT_FOUND', message: 'endodontics treatment discharge was not found' } }, 404);
   return json(state.discharge);
  }
  throw new Error(`Unexpected ${method} ${pathname}`);
 };
}

/** Real pods compiled from source: the registry, the snapshot, the codec and the JWT helper, with an isolated fetch. */
async function world(state) {
 const sandbox = vm.createContext({ URL, URLSearchParams, Response, Error, Date, BigInt, atob, FormData, crypto: globalThis.crypto, fetch: backend(state) });
 const cache = new Map();
 const synthetic = (names, values) => new vm.SyntheticModule(names, function () { for (const name of names) this.setExport(name, values[name]); }, { context: sandbox });
 function modules(identifier) {
  if (!cache.has(identifier)) cache.set(identifier, link(identifier));
  return cache.get(identifier);
 }
 async function link(identifier) {
  const code = await readFile(new URL(identifier), 'utf8');
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = new vm.SourceTextModule(js, { context: sandbox, identifier, initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid', PROD: false }; } });
  await mod.link(async (specifier, parent) => {
   if (specifier === 'astro:actions') return synthetic(['defineAction'], { defineAction: (definition) => definition });
   if (specifier === 'astro/zod') return synthetic(['z'], { z });
   if (specifier === 'astro') return synthetic([], {});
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
 const server = (await importModule('src/actions/index.ts')).server;
 return {
  server, importModule, state,
  snapshot: (await importModule('src/pods/endodontics-draft/student-detail.ts')).loadEndodonticsStudentSnapshot,
  isTokenValid: (await importModule('src/shared/jwt.ts')).isTokenValid,
  descriptors: (await importModule('src/pods/endodontics-draft/editor-content.ts')).createEndodonticsEditorFieldDescriptors(),
  formMarker: await importModule('src/pods/endodontics-draft/editor-form.ts'),
  component: null,
  reportDescriptors: (await importModule('src/pods/endodontics-draft/treatment-report-fields.ts')).createEndodonticsTreatmentReportFieldDescriptors,
  readReportValue: (await importModule('src/pods/endodontics-draft/treatment-report-browser-form.ts')).readTreatmentReportValue,
 };
}

const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return String(value);
}
/** Astro runtime shims shared by the page and the component compiled from source. */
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

/** Render the real diagnostic fields component (read-only or editable) from the same authorized content the page passes. */
async function renderFields(w, props) {
 w.component ??= await compileAstro(componentPath, {
  ...runtime, createEndodonticsEditorFieldDescriptors: () => w.descriptors,
  ENDODONTICS_FORM_MARKER: w.formMarker.ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION: w.formMarker.ENDODONTICS_FORM_VERSION,
 });
 return w.component({ createAstro: () => ({ props }) }, props, {});
}
/** Render the real report fields component from source, with the same descriptors and value reader the browser form uses. */
async function renderReportComponent(w, props) {
 w.reportComponent ??= await compileAstro(reportComponentPath, {
  ...runtime, createEndodonticsTreatmentReportFieldDescriptors: w.reportDescriptors, readTreatmentReportValue: w.readReportValue,
 });
 return w.reportComponent({ createAstro: () => ({ props }) }, props, {});
}

/** Render the real page; a redirect is returned as its location, every other response as its HTML. */
async function renderPage(w, { url = EDIT_URL, token = sessionToken(), actionResults = {} } = {}) {
 const pageUrl = new URL(url, 'https://fixture.invalid');
 // Astro's form action string is a query-only URL (`?_action=<name>`), which a browser resolves by replacing the page query.
 const stub = (name) => Object.assign(() => undefined, { toString: () => `?_action=${name}` });
 const actions = {
  saveEndodonticsDraft: stub('saveEndodonticsDraft'), saveEndodonticsTreatmentReport: stub('saveEndodonticsTreatmentReport'),
  createEndodonticsAttendance: stub('createEndodonticsAttendance'),
 };
 const Astro = {
  params: { id: DRAFT_ID }, url: pageUrl,
  cookies: { get: (name) => (name === 'session' && token ? { value: token } : undefined), set() {}, delete() {} },
  getActionResult: (action) => action === actions.saveEndodonticsDraft ? actionResults.saveEndodonticsDraft
   : action === actions.saveEndodonticsTreatmentReport ? actionResults.saveEndodonticsTreatmentReport
   : action === actions.createEndodonticsAttendance ? actionResults.createEndodonticsAttendance : undefined,
  request: new Request(pageUrl), response: { headers: new Headers() },
  redirect: (location) => `REDIRECT:${location}`,
 };
 const page = await compileAstro(pagePath, {
  ...runtime, actions, isInputError: () => false, ApiError: (await w.importModule('src/shared/apiClient.ts')).ApiError, Layout: null,
  actionHrefWithContext: (await w.importModule('src/pods/kinesiology-evaluation/api.ts')).actionHrefWithContext,
  EndodonticsDiagnosticFields: (_astro, props) => renderFields(w, props),
  EndodonticsTreatmentReportFields: (_astro, props) => renderReportComponent(w, props),
  getEndodonticsTreatmentReport: (draftId) => w.importModule('src/pods/endodontics-draft/api.ts').then(({ getEndodonticsTreatmentReport }) => getEndodonticsTreatmentReport(draftId, cookies(token))),
  loadEndodonticsStudentSnapshot: w.snapshot, isTokenValid: w.isTokenValid,
  listEndodonticsTreatmentAttendance: (...args) => w.importModule('src/pods/endodontics-draft/api.ts').then((api) => api.listEndodonticsTreatmentAttendance(...args)),
  getEndodonticsTreatmentDischarge: (...args) => w.importModule('src/pods/endodontics-draft/api.ts').then((api) => api.getEndodonticsTreatmentDischarge(...args)),
  formatDateOnlyLong: (await w.importModule('src/shared/dateOnly.ts')).formatDateOnlyLong,
 });
 const output = await html(page({ createAstro: () => Astro }, {}, {}));
 if (output.startsWith('REDIRECT:')) return { redirect: output.slice('REDIRECT:'.length), html: '', cacheControl: Astro.response.headers.get('Cache-Control') };
 return { redirect: undefined, html: output, cacheControl: Astro.response.headers.get('Cache-Control') };
}

// Browser-style successful controls read from the rendered markup: disabled controls, unchecked radios and checkboxes are omitted.
function attributesOf(tag) {
 const out = {};
 for (const match of tag.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>/]+)))?/g)) out[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
 return out;
}
function controlsOf(block) {
 const found = [];
 const disabled = [];
 const tokens = /<fieldset\b[^>]*>|<\/fieldset\s*>|<input\b[^>]*>|<textarea\b[^>]*>[\s\S]*?<\/textarea\s*>|<select\b[^>]*>[\s\S]*?<\/select\s*>/gi;
 for (const [token] of block.matchAll(tokens)) {
  if (/^<fieldset/i.test(token)) { disabled.push(disabled.at(-1) === true || /\sdisabled(\s|>|=|\/)/i.test(token)); continue; }
  if (/^<\/fieldset/i.test(token)) { disabled.pop(); continue; }
  const inert = disabled.at(-1) === true;
  if (/^<input/i.test(token)) {
   const attrs = attributesOf(token);
   if (attrs.name === undefined) continue;
   found.push({ tag: 'input', type: (attrs.type ?? 'text').toLowerCase(), name: attrs.name, value: attrs.value ?? '', checked: attrs.checked !== undefined, disabled: inert || attrs.disabled !== undefined });
  } else if (/^<textarea/i.test(token)) {
   const attrs = attributesOf(token.slice(0, token.indexOf('>') + 1));
   const text = token.replace(/^<textarea[^>]*>/i, '').replace(/<\/textarea\s*>$/i, '');
   found.push({ tag: 'textarea', name: attrs.name, text: text.replace(/^\n/, ''), disabled: inert || attrs.disabled !== undefined });
  } else {
   const attrs = attributesOf(token.slice(0, token.indexOf('>') + 1));
   const options = [...token.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option\s*>/gi)].map((option) => ({ value: attributesOf(`<option${option[1]}>`).value ?? option[2].trim(), selected: attributesOf(`<option${option[1]}>`).selected !== undefined }));
   found.push({ tag: 'select', name: attrs.name, options, disabled: inert || attrs.disabled !== undefined });
  }
 }
 return found;
}
function formBlock(markup, formId) {
 const match = [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find((item) => attributesOf(`<form${item[1]}>`).id === formId);
 assert.ok(match, `rendered form #${formId}`);
 return match[2];
}
function submit(markup, formId, changes = {}) {
 const list = controlsOf(formBlock(markup, formId));
 for (const [name, value] of Object.entries(changes)) {
  const owned = list.find((control) => control.name === name);
  assert.ok(owned, `rendered control ${name}`);
  owned.text = value;
 }
 const data = new FormData();
 for (const control of list) {
  if (control.disabled) continue;
  if (control.tag === 'textarea') data.append(control.name, control.text.replaceAll(/\r?\n/g, '\r\n'));
  else if (control.tag === 'select') data.append(control.name, (control.options.find((option) => option.selected) ?? control.options[0]).value);
  else if (control.type === 'radio' || control.type === 'checkbox') { if (control.checked) data.append(control.name, control.value); }
  else data.append(control.name, control.value);
 }
 return data;
}
const formOf = (entries) => { const data = new FormData(); for (const [name, value] of entries) data.append(name, value); return data; };
const cookies = (token = sessionToken()) => ({ get: (name) => (name === 'session' ? { value: token } : undefined), set() {}, delete() {} });
const saveWith = (w, data) => w.server.saveEndodonticsDraft.handler(data, { cookies: cookies() });
const controlNamed = (markup, name) => controlsOf(markup).find((control) => control.name === name);

test('denied, unavailable and uncertain snapshots render a safe Spanish message with no draft content and no form', async () => {
 for (const [state, copy] of [
  [newState(), 'No tenés acceso'],
  [newState({ assignments: [] }), 'no está disponible'],
  [newState({ draftStatus: 500 }), 'No se pudo verificar'],
 ]) {
  const w = await world(state);
  const token = copy === 'No tenés acceso' ? sessionToken({ role: 'docente' }) : sessionToken();
  const page = await renderPage(w, { token });
  assert.ok(page.html.includes(copy), copy);
  assert.equal(page.html.includes(MARKER), false, copy);
  assert.equal(/<form\b/i.test(page.html), false, copy);
  assert.equal(page.html.includes('Guardar diagnóstico'), false, copy);
 }
});

test('an open draft with write permission renders the editable native form with scoped hidden fields and no-store caching', async () => {
 const w = await world(newState());
 const page = await renderPage(w);
 assert.equal(page.cacheControl, 'no-store');
 assert.match(page.html, /id="endodontics-form"/);
 const scoped = controlsOf(formBlock(page.html, 'endodontics-form'));
 assert.equal(scoped.find((control) => control.name === 'draft_id').value, DRAFT_ID);
 assert.equal(scoped.find((control) => control.name === 'assignment_id').value, ASSIGNMENT_ID);
 assert.equal(scoped.find((control) => control.name === 'expected_version').value, '1');
 assert.equal(controlNamed(page.html, 'pain.location').disabled, false);
 assert.equal(controlNamed(page.html, 'pain.location').text, MARKER);
 assert.equal(page.html.includes('teacher_observations'), false);
});

test('closed, unknown or read-only locks render read-only with a short explanation and no form', async () => {
 for (const [state, token, copy] of [
  [newState({ report: 'closed' }), sessionToken(), 'cerrado por el docente'],
  [newState({ report: 'error' }), sessionToken(), 'solo lectura'],
  [newState(), sessionToken({ permissions: ['endodontics-drafts:read'] }), 'solo lectura'],
 ]) {
  const w = await world(state);
  const page = await renderPage(w, { token });
  assert.equal(/<form\b/i.test(page.html), false, copy);
  assert.ok(page.html.includes(copy), copy);
  assert.equal(controlNamed(page.html, 'pain.location').disabled, true, copy);
  assert.equal(page.html.includes(MARKER), true, copy);
 }
});

test('a missing or expired session redirects to login before any backend read', async () => {
 const w = await world(newState());
 const page = await renderPage(w, { token: null });
 assert.match(page.redirect, /^\/auth\/login\?returnTo=/);
 assert.equal(w.state.calls, 0);
});

test('S1-S3 a visible editable draft has a separate report form with exact versions and initializes its save button disabled', async () => {
 const w = await world(newState());
 const page = await renderPage(w);
 assert.match(page.html, /<h2 id="treatment-report-title"[^>]*>Informe de tratamiento<\/h2>/);
 assert.match(page.html, /id="endodontics-report-form"[^>]*>/);
 const fields = controlsOf(formBlock(page.html, 'endodontics-report-form'));
 assert.equal(fields.find((control) => control.name === 'draft_id').value, DRAFT_ID);
 assert.equal(fields.find((control) => control.name === 'assignment_id').value, ASSIGNMENT_ID);
 assert.equal(fields.find((control) => control.name === 'expected_version').value, '1');
 assert.equal(fields.find((control) => control.name === 'expected_report_version').value, '2');
 assert.match(page.html, /id="endodontics-report-save"[^>]*disabled/);
 assert.ok(page.html.includes('REPORT-CONTENT-MARKER'));
 assert.ok(page.html.includes(MARKER));
 assert.ok(w.state.reportReads >= 1);
});

test('S1-S3 explicit absence allows report creation, while unavailable report reads keep the diagnostic visible and report non-editable', async () => {
 const absent = await world(newState({ report: null }));
 const createPage = await renderPage(absent);
 const createFields = controlsOf(formBlock(createPage.html, 'endodontics-report-form'));
 assert.equal(createFields.find((control) => control.name === 'expected_report_version').value, 'absent');
 const data = formOf([
  ['draft_id', DRAFT_ID], ['assignment_id', ASSIGNMENT_ID], ['expected_version', '1'], ['expected_report_version', 'absent'],
  ['__field.diagnosis', 'set'], ['diagnosis', 'Pulpitis aguda'],
 ]);
 const created = await absent.server.saveEndodonticsTreatmentReport.handler(data, { cookies: cookies() });
 assert.equal(created.success, true);
 assert.deepEqual(absent.state.reportWrites.map(({ method }) => method), ['POST']);
 assert.deepEqual(absent.state.reportWrites[0].body, { content: { diagnosis: 'Pulpitis aguda' } });

 const unavailable = await world(newState({ report: 'error' }));
 const unavailablePage = await renderPage(unavailable);
 assert.ok(unavailablePage.html.includes(MARKER));
 assert.equal(unavailablePage.html.includes('REPORT-CONTENT-MARKER'), false);
 assert.equal(/id="endodontics-report-form"/.test(unavailablePage.html), false);
 assert.equal(unavailablePage.html.includes('backend'), false);
 const expired = await world(newState({ report: 401 }));
 const expiredPage = await renderPage(expired);
 assert.match(expiredPage.redirect, /^\/auth\/login\?returnTo=/);
});

test('S1-S3 closed, report-author mismatch and read-only draft never expose editable report controls', async () => {
 for (const [state, token] of [
  [newState({ report: 'closed' }), sessionToken()],
  [newState({ report: reportFixture({ created_by: '22222222-2222-4222-8222-222222222222' }) }), sessionToken()],
  [newState(), sessionToken({ permissions: ['endodontics-drafts:read'] })],
 ]) {
  const w = await world(state);
  const page = await renderPage(w, { token });
  assert.equal(/id="endodontics-report-form"/.test(page.html), false);
  assert.ok(page.html.includes(MARKER));
  assert.equal(page.html.includes('REPORT-CONTENT-MARKER'), w.state.report.created_by === ids.actor);
 }
});

test('S1-S3 report conflicts and uncertain writes ask to review the stored report before retry and never expose backend errors', async () => {
 const w = await world(newState({ reportWrites: [] }));
 const bad = formOf([
  ['draft_id', DRAFT_ID], ['assignment_id', ASSIGNMENT_ID], ['expected_version', '1'], ['expected_report_version', '1'],
  ['__field.diagnosis', 'set'], ['diagnosis', 'Cambio sin guardar'],
 ]);
 const wrongVersion = await w.server.saveEndodonticsTreatmentReport.handler(bad, { cookies: cookies() });
 assert.deepEqual(JSON.parse(JSON.stringify(wrongVersion)), { success: false, outcome: 'conflict', error: 'El informe cambió o se cerró en otra sesión. Tus cambios fueron conservados; volvé a cargarlo antes de guardar.' });
 assert.equal(w.state.reportWrites.length, 0);
 const page = await renderPage(w, { actionResults: { saveEndodonticsTreatmentReport: { data: wrongVersion } } });
 assert.match(page.html, /Revisá el informe guardado antes de volver a editar/);
 assert.equal(page.html.includes('Cambio sin guardar'), false);
 assert.equal(page.html.includes('backend'), false);
 assert.equal(/id="endodontics-report-form"/.test(page.html), false);
});

test('successful report action uses safe current route PRG before any report read', async () => {
 const w = await world(newState());
 const page = await renderPage(w, {
  url: `${EDIT_URL}&returnTo=https://attacker.invalid`,
  actionResults: { saveEndodonticsTreatmentReport: { data: { success: true, draft_id: DRAFT_ID, version: '3', changed: true } } },
 });
 assert.equal(page.redirect, `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}&report_saved=3`);
 assert.equal(w.state.reportReads, 0);
});

test('report success requires the version of a matching visible report', async () => {
 const savedCopy = 'Informe de tratamiento guardado.';
 for (const report of [null, 'error', reportFixture({ created_by: '22222222-2222-4222-8222-222222222222' }), reportFixture({ version: '3' })]) {
  const w = await world(newState({ report }));
  const page = await renderPage(w, { url: `${EDIT_URL}&report_saved=2` });
  assert.equal(page.html.includes(savedCopy), false);
 }
 const absent = await world(newState({ report: null }));
 assert.equal((await renderPage(absent, { url: `${EDIT_URL}&report_saved=1` })).html.includes(savedCopy), false);
 const visible = await world(newState());
 assert.ok((await renderPage(visible, { url: `${EDIT_URL}&report_saved=2` })).html.includes(savedCopy));
});

test('an untouched submit issues no PATCH and redirects back with the unchanged notice', async () => {
 const w = await world(newState());
 const first = await renderPage(w);
 const result = await saveWith(w, submit(first.html, 'endodontics-form'));
 assert.equal(result.success, true);
 assert.equal(result.changed, false);
 assert.equal(w.state.patches.length, 0);
 const after = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.equal(after.redirect, `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}&unchanged=1`);
});

test('a typed change sends exactly one PATCH with the exact version, keeps untouched content, and redirects after success', async () => {
 const w = await world(newState());
 const first = await renderPage(w);
 const result = await saveWith(w, submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED }));
 assert.equal(result.success, true);
 assert.equal(w.state.patches.length, 1);
 assert.equal(w.state.patches[0].content.pain.location, SUBMITTED);
 assert.equal(w.state.patches[0].content.teacher_observations, 'Observación docente');
 assert.equal(JSON.stringify(w.state.patches[0].expected_version), '"1"');
 const after = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.equal(after.redirect, `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}&saved=1`);
});

test('a conflict keeps the current draft and an unsaved copy of the submitted values, asks to reload, and never retries', async () => {
 const w = await world(newState({ patch: 409 }));
 const first = await renderPage(w);
 const result = await saveWith(w, submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED }));
 assert.equal(result.outcome, 'conflict');
 assert.equal(w.state.patches.length, 1);
 const page = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.match(page.html, /Recargá la página/);
 assert.match(page.html, /Valores no guardados/);
 assert.ok(page.html.includes(SUBMITTED));
 assert.equal(controlNamed(page.html, 'pain.location').text, MARKER);
});

test('a stale version is refused before any PATCH and shows the current draft with the unsaved copy', async () => {
 const w = await world(newState());
 const first = await renderPage(w);
 w.state.draft = draftFixture({ version: '2' });
 const result = await saveWith(w, submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED }));
 assert.equal(result.outcome, 'conflict');
 assert.equal(w.state.patches.length, 0);
 const page = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.equal(controlsOf(formBlock(page.html, 'endodontics-form')).find((control) => control.name === 'expected_version').value, '2');
 assert.ok(page.html.includes(SUBMITTED));
});

test('an uncertain outcome keeps the submitted copy, shows the current state, and never retries', async () => {
 const w = await world(newState({ patch: 'network' }));
 const first = await renderPage(w);
 const result = await saveWith(w, submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED }));
 assert.equal(result.outcome, 'uncertain');
 assert.equal(w.state.patches.length, 1);
 const page = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.match(page.html, /No se pudo confirmar/);
 assert.ok(page.html.includes(SUBMITTED));
});

test('a known rejection shows a generic message and keeps the submitted copy without retry', async () => {
 const w = await world(newState({ patch: 422 }));
 const first = await renderPage(w);
 const result = await saveWith(w, submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED }));
 assert.equal(result.outcome, 'rejected');
 const page = await renderPage(w, { actionResults: { saveEndodonticsDraft: { data: result } } });
 assert.match(page.html, /No se pudo guardar el diagnóstico/);
 assert.ok(page.html.includes(SUBMITTED));
 assert.equal(w.state.patches.length, 1);
});

test('meta fields are stripped before the diff while unknown and duplicate entries are rejected before any PATCH', async () => {
 const w = await world(newState());
 const first = await renderPage(w);
 const unknown = submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED });
 unknown.append('surprise', 'x');
 assert.equal((await saveWith(w, unknown)).success, false);
 const duplicate = submit(first.html, 'endodontics-form', { 'pain.location': SUBMITTED });
 duplicate.append('draft_id', DRAFT_ID);
 assert.equal((await saveWith(w, duplicate)).success, false);
 assert.equal(w.state.patches.length, 0);
});

test('the create action sends exactly one POST for assignment_id only and rejects any extra field', async () => {
 const w = await world(newState());
 const created = await w.server.createEndodonticsDraft.handler(formOf([['assignment_id', ASSIGNMENT_ID]]), { cookies: cookies() });
 assert.equal(created.success, true);
 assert.equal(w.state.creates.length, 1);
 const extra = await w.server.createEndodonticsDraft.handler(formOf([['assignment_id', ASSIGNMENT_ID], ['patient_id', ids.patient]]), { cookies: cookies() });
 assert.equal(extra.success, false);
 assert.equal(w.state.creates.length, 1);
});

// ---- Dated visits, visit save, read-only session_count and read-only discharge (T2, S1 S3 S4 S5) ----
const esLong = (value) => new Date(value).toLocaleDateString('es-AR', { timeZone: 'UTC', dateStyle: 'long' });
const esDateTime = (value) => new Date(value).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' });
const sectionOf = (markup, titleId) => {
 const start = markup.indexOf(`aria-labelledby="${titleId}"`);
 return start < 0 ? '' : markup.slice(start, markup.indexOf('</section>', start));
};
const visitForm = (rows = [['36', 'Pulpotomía']], date = '2026-11-02') => formOf([
 ['id', DRAFT_ID], ['assignment_id', ASSIGNMENT_ID], ['session_date', date],
 ...rows.flatMap(([tooth, treatment], index) => [[`interventions.${index}.tooth`, tooth], [`interventions.${index}.treatment`, treatment]]),
]);
const reportSaveData = (expectedReportVersion, text = 'Pulpitis aguda') => formOf([
 ['draft_id', DRAFT_ID], ['assignment_id', ASSIGNMENT_ID], ['expected_version', '1'], ['expected_report_version', expectedReportVersion],
 ['__field.diagnosis', 'set'], ['diagnosis', text],
]);

test('S1 the visits section is absent without a treatment report and never reads attendance', async () => {
 const w = await world(newState({ report: null }));
 const page = await renderPage(w);
 assert.equal(page.html.includes('visits-title'), false);
 assert.equal(page.html.includes('Visitas'), false);
 assert.equal(w.state.attendanceReads, 0);
});

test('S1 each visit lists its date, interventions and approval state, with the approval time formatted for es-AR and never raw', async () => {
 const w = await world(newState({ visits: [visitFixture(), approvedVisit()] }));
 const page = await renderPage(w);
 const section = sectionOf(page.html, 'visits-title');
 assert.match(page.html, /<h2 id="visits-title"[^>]*>Visitas<\/h2>/);
 assert.ok(section.includes(esLong('2026-11-02')));
 assert.ok(section.includes(esLong('2026-11-09')));
 assert.ok(section.includes('Pulpotomía'));
 assert.ok(section.includes('Obturación'));
 assert.ok(section.includes('Pendiente de visto bueno'));
 assert.ok(section.includes('Visto bueno del docente'));
 assert.ok(section.includes(esDateTime(APPROVED_AT)));
 assert.equal(section.includes(APPROVED_AT), false);
 assert.equal(w.state.attendanceReads, 1);
});

test('S1 an empty visit list shows the short empty state, not an error', async () => {
 const w = await world(newState({ visits: [] }));
 const section = sectionOf((await renderPage(w)).html, 'visits-title');
 assert.ok(section.includes('Todavía no hay visitas registradas.'));
 assert.equal(section.includes('No se pudieron cargar las visitas.'), false);
});

test('S1 an attendance load failure or a 404 shows an error only inside the visits section and keeps the report and diagnostic usable', async () => {
 for (const attendance of ['error', 'missing']) {
  const w = await world(newState({ attendance }));
  const page = await renderPage(w);
  const section = sectionOf(page.html, 'visits-title');
  assert.ok(section.includes('No se pudieron cargar las visitas.'), attendance);
  assert.equal(section.includes('Todavía no hay visitas registradas.'), false, attendance);
  assert.match(page.html, /id="endodontics-report-form"/, attendance);
  assert.match(page.html, /id="endodontics-form"/, attendance);
  assert.equal(page.html.includes('backend'), false, attendance);
 }
});

test('S1 the add-visit form is shown only to an editable student while the report is a draft', async () => {
 for (const [state, token, shown] of [
  [newState(), sessionToken(), true],
  [newState({ report: closedReport() }), sessionToken(), false],
  [newState(), sessionToken({ permissions: ['endodontics-drafts:read'] }), false],
  [newState({ report: null }), sessionToken(), false],
 ]) {
  const w = await world(state);
  const page = await renderPage(w, { token });
  assert.equal(/id="endodontics-visit-form"/.test(page.html), shown, JSON.stringify(shown));
 }
});

test('S1 every student form keeps assignment_id in its POST URL, so a visit save returns to the same assignment', async () => {
 const w = await world(newState());
 const page = await renderPage(w);
 const noReportPage = await renderPage(await world(newState({ report: null })));
 const actionOf = (formId) => {
  const tag = [...`${page.html}${noReportPage.html}`.matchAll(/<form\b[^>]*>/gi)].map((match) => match[0]).find((item) => attributesOf(item).id === formId);
  assert.ok(tag, formId);
  return new URL(attributesOf(tag).action.replaceAll('&amp;', '&'), `https://fixture.invalid${EDIT_URL}`);
 };
 for (const [formId, action] of [['endodontics-form', 'saveEndodonticsDraft'], ['endodontics-report-form', 'saveEndodonticsTreatmentReport'], ['endodontics-visit-form', 'createEndodonticsAttendance']]) {
  const url = actionOf(formId);
  assert.equal(url.pathname, `/endodontics-drafts/${DRAFT_ID}`, formId);
  assert.equal(url.searchParams.get('_action'), action, formId);
  assert.equal(url.searchParams.get('assignment_id'), ASSIGNMENT_ID, formId);
 }
 const posted = actionOf('endodontics-visit-form');
 const after = await renderPage(w, { url: posted.pathname + posted.search, actionResults: { createEndodonticsAttendance: { data: { success: true, id: '41' } } } });
 assert.equal(after.redirect, `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}&visit_saved=41`);
});

test('S1 the add-visit form posts to the visit action with a required date and starts with exactly one intervention row', async () => {
 const w = await world(newState());
 const page = await renderPage(w);
 const tag = [...page.html.matchAll(/<form\b[^>]*>/gi)].map((match) => match[0]).find((item) => attributesOf(item).id === 'endodontics-visit-form');
 assert.ok(tag, 'visit form');
 assert.equal(new URL(attributesOf(tag).action, `https://fixture.invalid${EDIT_URL}`).searchParams.get('_action'), 'createEndodonticsAttendance');
 assert.equal(attributesOf(tag).method.toLowerCase(), 'post');
 const controls = controlsOf(formBlock(page.html, 'endodontics-visit-form'));
 assert.deepEqual(controls.map((control) => control.name), ['id', 'assignment_id', 'session_date', 'interventions.0.tooth', 'interventions.0.treatment']);
 assert.equal(controls.find((control) => control.name === 'id').value, DRAFT_ID);
 assert.equal(controls.find((control) => control.name === 'assignment_id').value, ASSIGNMENT_ID);
 const dateTag = page.html.match(/<input[^>]*name="session_date"[^>]*>/)[0];
 assert.match(dateTag, /type="date"/);
 assert.match(dateTag, /\brequired\b/);
 assert.equal(page.html.includes('interventions.1.'), false);
});

test('S1 a successful visit save redirects with visit_saved before any read, and the notice shows only when that visit is in the fresh list', async () => {
 const w = await world(newState());
 const result = await w.server.createEndodonticsAttendance.handler(visitForm(), { cookies: cookies() });
 assert.deepEqual(JSON.parse(JSON.stringify(result)), { success: true, id: '101' });
 assert.equal(w.state.attendanceWrites.length, 1);
 const redirect = await renderPage(w, { actionResults: { createEndodonticsAttendance: { data: result } } });
 assert.equal(redirect.redirect, `/endodontics-drafts/${DRAFT_ID}?assignment_id=${ASSIGNMENT_ID}&visit_saved=101`);
 assert.equal(w.state.attendanceReads, 0);
 const fresh = await renderPage(w, { url: `${EDIT_URL}&visit_saved=101` });
 assert.ok(sectionOf(fresh.html, 'visits-title').includes('Visita registrada.'));
 const stale = await renderPage(w, { url: `${EDIT_URL}&visit_saved=999` });
 assert.equal(stale.html.includes('Visita registrada.'), false);
});

test('S1 action failures show the action copy in an alert; an uncertain or conflicting save hides the form, a known rejection keeps it', async () => {
 const { ENDO_ATTENDANCE_CREATE_COPY: copy } = await (await world(newState())).importModule('src/pods/endodontics-draft/actions/create-attendance.ts');
 for (const [write, outcome, formShown] of [['network', 'uncertain', false], [409, 'conflict', false], [422, 'rejected', true]]) {
  const w = await world(newState({ attendanceWrite: write }));
  const result = await w.server.createEndodonticsAttendance.handler(visitForm(), { cookies: cookies() });
  assert.equal(result.success, false, outcome);
  assert.equal(result.outcome, outcome, outcome);
  const page = await renderPage(w, { actionResults: { createEndodonticsAttendance: { data: result } } });
  // Astro adds scope classes to elements, so the alert is matched by its class list, role and text.
 const alerts = [...page.html.matchAll(/<p class="notice error[^"]*" role="alert">([^<]*)<\/p>/g)].map((match) => match[1]);
 assert.ok(alerts.includes(copy[outcome]), outcome);
  assert.equal(/id="endodontics-visit-form"/.test(page.html), formShown, outcome);
  assert.equal(w.state.attendanceWrites.length, 1, outcome);
 }
});

test('S5 after a visit save the reloaded report carries the bumped report version, and a report save with that version succeeds while the old one conflicts', async () => {
 const w = await world(newState());
 const result = await w.server.createEndodonticsAttendance.handler(visitForm(), { cookies: cookies() });
 assert.equal(result.success, true);
 assert.equal(w.state.report.version, '3');
 const page = await renderPage(w, { url: `${EDIT_URL}&visit_saved=${result.id}` });
 assert.equal(controlsOf(formBlock(page.html, 'endodontics-report-form')).find((control) => control.name === 'expected_report_version').value, '3');
 const stale = await w.server.saveEndodonticsTreatmentReport.handler(reportSaveData('2', 'Cambio viejo'), { cookies: cookies() });
 assert.equal(stale.outcome, 'conflict');
 const fresh = await w.server.saveEndodonticsTreatmentReport.handler(reportSaveData('3'), { cookies: cookies() });
 assert.equal(fresh.success, true);
 assert.equal(w.state.reportWrites.length, 1);
});

test('S4 session_count is read-only with its effective value only when at least one visit exists', async () => {
 const report = reportFixture({ content: { session_count: 2, diagnosis: 'REPORT-CONTENT-MARKER', treated_teeth: ['36'] } });
 const none = await renderPage(await world(newState({ report, visits: [] })));
 assert.equal(controlNamed(none.html, 'session_count').value, '2');
 assert.ok(none.html.includes('aria-label="Borrar Número de sesiones"'));
 const withVisit = await renderPage(await world(newState({ report, visits: [visitFixture()] })));
 assert.equal(/name="session_count"/.test(withVisit.html), false);
 assert.equal(withVisit.html.includes('aria-label="Borrar Número de sesiones"'), false);
 assert.match(withVisit.html, /data-readonly-path="session_count"[\s\S]{0,400}?>2</);
 assert.match(withVisit.html, /name="diagnosis"/);
});

test('S4 a report save after visits does not send session_count, so the stored value is carried into the replacement', async () => {
 const report = reportFixture({ content: { session_count: 2, diagnosis: 'REPORT-CONTENT-MARKER', treated_teeth: ['36'] } });
 const w = await world(newState({ report, visits: [visitFixture()] }));
 const page = await renderPage(w);
 assert.equal(/name="session_count"/.test(formBlock(page.html, 'endodontics-report-form')), false);
 const saved = await w.server.saveEndodonticsTreatmentReport.handler(reportSaveData('2', 'Pulpitis aguda'), { cookies: cookies() });
 assert.equal(saved.success, true);
 assert.equal(w.state.reportWrites[0].body.content.session_count, 2);
 assert.equal(w.state.reportWrites[0].body.content.diagnosis, 'Pulpitis aguda');
});

test('S3 the discharge section is never loaded while the report is a draft', async () => {
 const w = await world(newState());
 const page = await renderPage(w);
 assert.equal(page.html.includes('discharge-title'), false);
 assert.equal(w.state.dischargeReads, 0);
});

test('S3 a closed report without a discharge shows the no-discharge copy and no visit form', async () => {
 const w = await world(newState({ report: closedReport() }));
 const page = await renderPage(w);
 assert.ok(sectionOf(page.html, 'discharge-title').includes('Todavía no hay alta registrada.'));
 assert.equal(w.state.dischargeReads, 1);
 assert.equal(/id="endodontics-visit-form"/.test(page.html), false);
});

test('S3 a closed discharge shows its date, return date and the same-day, N-day and no-return copy', async () => {
 const cases = [
  [dischargeFixture({ return_date: null, days_until_return: null }), 'Sin retorno programado', null],
  [dischargeFixture({ return_date: '2026-11-20', days_until_return: 0 }), 'Retorno el mismo día', null],
  [dischargeFixture({ return_date: '2026-12-04', days_until_return: 14 }), '14 días entre el alta y el retorno', null],
  [dischargeFixture({ return_date: '2026-11-21', days_until_return: 1 }), '1 día entre el alta y el retorno', null],
 ];
 for (const [discharge, copy] of cases) {
  const w = await world(newState({ report: closedReport(), discharge }));
  const section = sectionOf((await renderPage(w)).html, 'discharge-title');
  assert.ok(section.includes(esLong(discharge.discharge_date)), copy);
  assert.ok(section.includes(copy), copy);
  if (discharge.return_date === null) assert.equal(section.includes('días'), false, copy);
 }
});

test('S3 a discharge load failure is isolated to the discharge section while the closed report and visits keep rendering', async () => {
 const w = await world(newState({ report: closedReport(), discharge: 'error', visits: [approvedVisit()] }));
 const page = await renderPage(w);
 assert.ok(sectionOf(page.html, 'discharge-title').includes('No se pudo cargar el alta.'));
 assert.ok(sectionOf(page.html, 'visits-title').includes('Obturación'));
 assert.ok(page.html.includes('Versión guardada del informe'));
 assert.equal(page.html.includes('backend'), false);
});
