import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { formDataFromHtml } from './helpers/clinical-form-submit.mjs';

// Student assignment page (/my-patients/[assignmentId]) Endodontics section, rendered through the real compiled page.
// The page's imports are replaced by explicit mocks; the Endodontics assignment-entry helper, the list/parser modules and
// the kinesiology action-href helper are real TypeScript compiled from source. Pod API clients and the network are faked.
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const root = new URL('../', import.meta.url);
const pagePath = 'src/pages/my-patients/[assignmentId].astro';
const helperPath = 'src/pods/endodontics-draft/assignment-entry.ts';

const READ = 'endodontics-drafts:read';
const WRITE = 'endodontics-drafts:write';
const ids = {
 patient: 'a1b2c3d4-e5f6-4890-abcd-ef0123456789', subject: '01234567-89ab-4def-8123-456789abcdef',
 group: 'abcdef01-2345-4789-abcd-ef0123456789', actor: '11111111-2222-4333-8444-555555555555',
 habilitation: '99999999-8888-4777-8666-555555555555', otherPatient: 'b2c3d4e5-f6a7-4891-8bcd-f0123456789a',
 otherSubject: '2345678a-9bcd-4efa-8234-56789abcdef0', otherGroup: 'bcdef012-3456-489a-8bcd-f0123456789b',
};
const ASSIGNMENT_ID = '17';
const LIST_URL = `/my-patients/${ASSIGNMENT_ID}?limit=50&offset=0`;
const iso = '2026-11-06T12:00:00.000Z';
const PAIR = { subject_id: ids.subject, academic_group_id: ids.group };
const READ_WRITE = [READ, WRITE];

class FakeApiError extends Error {
 constructor(status) { super(`API ${status}`); this.status = status; }
}

const assignment = (overrides = {}) => ({
 id: ASSIGNMENT_ID, patient_id: ids.patient, student_habilitation_id: ids.habilitation, subject_id: ids.subject,
 academic_group_id: ids.group, assigned_by: ids.actor, nombres: 'Ana', apellidos: 'Pérez', documento: '123',
 assigned_at: iso, ended_by: null, ended_at: null, end_reason: null, ...overrides,
});
const otherAssignment = () => assignment({ id: '18', patient_id: ids.otherPatient, subject_id: ids.otherSubject, academic_group_id: ids.otherGroup });
const draft = (id, overrides = {}) => ({
 id, clinical_record_id: String(Number(id) + 1000), patient_id: ids.patient, author_id: ids.actor,
 origin_student_habilitation_id: ids.habilitation, origin_subject_id: ids.subject, origin_group_id: ids.group,
 content: {}, status: 'draft', version: '1', created_at: '2026-11-01T12:00:00.000Z', updated_at: '2026-11-02T12:00:00.000Z', ...overrides,
});
const dateText = (value) => new Date(value).toLocaleDateString('es');

/** Compile a TypeScript module to CommonJS. Relative imports load real source; overrides replace specific specifiers. */
function loadTsModule(fileUrl, overrides = {}) {
 const output = ts.transpileModule(readFileSync(fileUrl, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const module = { exports: {} };
 const requireFrom = (specifier) => {
  if (Object.hasOwn(overrides, specifier)) return overrides[specifier];
  if (!specifier.startsWith('.')) throw new Error(`unexpected import ${specifier} in ${fileUrl.pathname}`);
  return loadTsModule(new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, fileUrl), overrides);
 };
 new Function('exports', 'require', 'module', output)(module.exports, requireFrom, module);
 return module.exports;
}
const sourceUrl = (path) => new URL(path, root);
const apiClientOverride = { ApiError: FakeApiError, apiFetch: async () => { throw new Error('network is not allowed in this test'); } };
const listCoordinates = loadTsModule(sourceUrl('src/pods/patient-assignment/list-coordinates.ts'));
const listing = loadTsModule(sourceUrl('src/pods/kinesiology-evolution/listing.ts'), { '../../shared/apiClient': apiClientOverride });
const kinesiologyApi = loadTsModule(sourceUrl('src/pods/kinesiology-evaluation/api.ts'), { '../../shared/apiClient': apiClientOverride });

const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return String(value);
}
/** Astro runtime shims used by the compiled page. */
const runtime = {
 $$createAstro: () => ({}), $$createComponent: (component) => component,
 $$render: async (strings, ...values) => { let out = ''; for (let i = 0; i < strings.length; i++) out += strings[i] + await html(values[i]); return out; },
 $$renderComponent: async (_result, _name, component, props, slots) => (typeof component === 'function' ? component({ createAstro: () => ({}) }, props, slots) : slots?.default?.() ?? ''),
 $$addAttribute: (value, name) => (value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${esc(value)}"`),
 $$spreadAttributes: (attributes) => Object.entries(attributes ?? {}).map(([name, value]) => (value == null || value === false ? '' : ` ${name}="${esc(value)}"`)).join(''),
 $$maybeRenderHead: () => '', $$renderHead: () => '', $$unescapeHTML: (value) => value, $$Fragment: null, Fragment: null,
};

/** Compile an .astro page to CommonJS with its imports removed; the caller supplies every identifier the page uses. */
async function compilePage(path, mocks) {
 const result = await transform(await readFile(new URL(path, root), 'utf8'), { filename: path });
 const ast = ts.createSourceFile('compiled-page.ts', result.code, ts.ScriptTarget.Latest, true);
 const removals = ast.statements.filter((statement) => ts.isImportDeclaration(statement) || statement.getText(ast).startsWith('export const $$metadata'))
  .map((statement) => [statement.getStart(ast), statement.getEnd()]);
 let code = result.code;
 for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);
 const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports = {};
 new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
 return exports.default;
}

/** Render the assignment page for one synthetic student. Returns HTML, a redirect string, and the backend call counts. */
async function renderPage(scenario = {}) {
 const {
  permissions = READ_WRITE, contexts = { status: 'ok', items: [PAIR] }, drafts = [], url = LIST_URL, actionResults = {},
  assignments = [assignment(), otherAssignment()], oralContexts = [], oralDrafts = [], method = 'GET', historyItems = [],
 } = scenario;
 const calls = { assignmentLists: 0, contexts: 0, drafts: 0, kinesiologyLists: 0, oralLists: 0 };
 let redirectStatus;
 const actionNames = new Map();
 const action = (name) => {
  const fn = () => undefined;
  fn.toString = () => `/_actions/${name}`;
  actionNames.set(fn, name);
  return fn;
 };
 const actions = Object.fromEntries(['createKinesiologyEvaluation', 'createOralSurgeryDraft', 'createHygieneDraft', 'createEndodonticsDraft'].map((name) => [name, action(name)]));
 const pageUrl = new URL(url, 'https://fixture.invalid');
 const actor = { sub: ids.actor, role: 'estudiante', permissions };
 const Astro = {
  params: { assignmentId: ASSIGNMENT_ID }, url: pageUrl,
  cookies: { get: (name) => (name === 'session' ? { value: 'synthetic-session' } : undefined), set() {}, delete() {} },
  getActionResult: (fn) => actionResults[actionNames.get(fn)],
  request: new Request(pageUrl, { method }), response: { headers: new Headers() },
  redirect: (href, status) => { redirectStatus = status; return `REDIRECT:${href}`; },
 };
 // The Endodontics helper is compiled only for students with the read grant, so other scenarios do not load it.
 const endodontics = permissions.includes(READ)
  ? loadTsModule(sourceUrl(helperPath), {
   './api': {
    listEndodonticsContexts: async () => {
     calls.contexts += 1;
     if (contexts instanceof Error) throw contexts;
     return contexts;
    },
    listEndodonticsDrafts: async () => {
     calls.drafts += 1;
     if (drafts instanceof Error) throw drafts;
     return drafts;
    },
   },
   '../../shared/apiClient': { ApiError: FakeApiError },
  })
  : {};
 const oralMatch = (items, subjectId, groupId) => items.some((item) => item.subject_id === subjectId && item.academic_group_id === groupId);
 const page = await compilePage(pagePath, {
  ...runtime,
  actions, Layout: null, OdontologyPatientHistory: (_astro, props) => `<section>HISTORY:${props.state}:${props.items.length}:LINKS${Object.values(props.links ?? {}).join('|')}</section>`, ApiError: FakeApiError, decodeJwt: () => actor,
  listAssignedPatients: async (pageRequest) => {
   calls.assignmentLists += 1;
   if (assignments instanceof Error) throw assignments;
   return { items: assignments, limit: pageRequest.limit, offset: pageRequest.offset };
  },
  parseAssignmentListCoordinates: listCoordinates.parseAssignmentListCoordinates,
  assignmentListCarrier: listCoordinates.assignmentListCarrier,
  assignmentListQuery: listCoordinates.assignmentListQuery,
  actionHrefWithContext: kinesiologyApi.actionHrefWithContext,
  parseEvolutionListFilters: listing.parseEvolutionListFilters,
  clinicalFilterCarrier: listing.clinicalFilterCarrier,
  listEvaluations: async () => { calls.kinesiologyLists += 1; return []; },
  listSubmittedEvaluations: async () => { calls.kinesiologyLists += 1; return []; },
  listKinesiologyEvolutions: async () => [],
  EVALUATION_STATUS_LABELS: { draft: 'Borrador', submitted: 'Enviada', validated: 'Validada' },
  listOralSurgeryContexts: async () => ({ status: 'ok', items: oralContexts }),
  isOralSurgeryContext: oralMatch,
  listOralSurgeryDrafts: async () => { calls.oralLists += 1; return oralDrafts; },
  listHygieneContexts: async () => ({ status: 'ok', items: [] }),
  isHygieneContext: () => false,
  listHygieneDrafts: async () => [],
  parseOdontologyHistoryPage: (params) => ({ limit: Number(params.get('history_limit') ?? 50), offset: Number(params.get('history_offset') ?? 0) }),
  listOdontologyPatientHistory: async () => historyItems,
  loadEndodonticsAssignmentEntry: endodontics.loadEndodonticsAssignmentEntry,
  endodonticsCreateFailureMessage: endodontics.endodonticsCreateFailureMessage,
 });
 const rendered = await html(page({ createAstro: () => Astro }, {}, {}));
 return { html: rendered, calls, redirectStatus };
}

const endodonticsSection = (rendered) => {
 const match = rendered.match(/<section[^>]*aria-labelledby="endodontics-drafts-title"[^>]*>[\s\S]*?<\/section>/);
 return match ? match[0] : null;
};

test('endodontics section stays hidden without the read grant, even with a matching context, and reads nothing', async () => {
 for (const permissions of [[WRITE], []]) {
  const { html: rendered, calls } = await renderPage({ permissions, drafts: [draft('30')] });
  assert.equal(endodonticsSection(rendered), null, `permissions ${JSON.stringify(permissions)}`);
  assert.doesNotMatch(rendered, /\/endodontics-drafts\//);
  assert.doesNotMatch(rendered, /id="new-endodontics-draft"/);
  assert.deepEqual({ contexts: calls.contexts, drafts: calls.drafts }, { contexts: 0, drafts: 0 });
 }
});

test('endodontics section stays hidden without a matching context and never reads the drafts list', async () => {
 const cases = [
  { name: 'empty discovery', contexts: { status: 'ok', items: [] } },
  { name: 'other subject and group pair', contexts: { status: 'ok', items: [{ subject_id: ids.otherSubject, academic_group_id: ids.group }] } },
  { name: 'forbidden discovery', contexts: { status: 'forbidden' } },
 ];
 for (const scenario of cases) {
  const { html: rendered, calls } = await renderPage({ contexts: scenario.contexts, drafts: [draft('30')] });
  assert.equal(endodonticsSection(rendered), null, scenario.name);
  assert.doesNotMatch(rendered, /id="new-endodontics-draft"/, scenario.name);
  assert.equal(calls.drafts, 0, scenario.name);
 }
});

test('list shows only this patient and origin subject/group drafts, in the order returned, with links and dates', async () => {
 const drafts = [
  draft('30'),
  draft('29', { patient_id: ids.otherPatient }),
  draft('28', { origin_group_id: ids.otherGroup }),
  draft('27', { origin_subject_id: ids.otherSubject }),
  draft('26', { updated_at: '2026-11-20T08:00:00.000Z' }),
 ];
 const { html: rendered, calls } = await renderPage({ drafts });
 const section = endodonticsSection(rendered);
 assert.ok(section, 'endodontics section is rendered');
 const links = [...section.matchAll(/href="\/endodontics-drafts\/(\d+)\?assignment_id=17"/g)].map((match) => match[1]);
 assert.deepEqual(links, ['30', '26']);
 assert.ok(section.indexOf('href="/endodontics-drafts/30?') < section.indexOf('href="/endodontics-drafts/26?'));
 assert.match(section, new RegExp(`creado ${dateText(draft('30').created_at).replaceAll('/', '\\/')}`));
 assert.match(section, new RegExp(`actualizado ${dateText('2026-11-20T08:00:00.000Z').replaceAll('/', '\\/')}`));
 // With an Endodontics context the Kinesiology fallback is off, so no Kinesiology list is read.
 assert.equal(calls.kinesiologyLists, 0);
 assert.doesNotMatch(rendered, /createKinesiologyEvaluation/);
});

test('history Endodontics links use only drafts scoped by the real assignment-entry producer', async () => {
 const scoped = await renderPage({ drafts: [draft('30')], historyItems: [{ kind: 'endodontics', id: '1', draft_id: '30', status: 'closed', finalized_at: iso }] });
 assert.ok(scoped.html.includes('LINKS/endodontics-drafts/30?assignment_id=17'));
 for (const unscopedDraft of [
  draft('31', { patient_id: ids.otherPatient }),
  draft('32', { origin_subject_id: ids.otherSubject }),
  draft('33', { origin_group_id: ids.otherGroup }),
 ]) {
  const result = await renderPage({ drafts: [unscopedDraft], historyItems: [{ kind: 'endodontics', id: '2', draft_id: unscopedDraft.id, status: 'closed', finalized_at: iso }] });
  assert.equal(result.html.includes(`/endodontics-drafts/${unscopedDraft.id}?assignment_id=17`), false);
 }
});

test('cap note is always shown, and an empty list uses neutral wording with no absolute claim', async () => {
 const empty = endodonticsSection((await renderPage({ drafts: [] })).html);
 assert.ok(empty, 'section rendered with an empty list');
 assert.match(empty, /Puede haber otros borradores que no aparecen aquí/);
 assert.match(empty, /No aparecen borradores de esta asignación en la lista reciente/);
 assert.doesNotMatch(empty, /\bno hay\b|ningún borrador|no tenés borradores|todavía no/i);

 const filled = endodonticsSection((await renderPage({ drafts: [draft('30')] })).html);
 assert.match(filled, /Puede haber otros borradores que no aparecen aquí/);
 assert.match(filled, /hasta 50/);
});

test('a failed draft list shows a safe message and keeps the create form for writers', async () => {
 const { html: rendered } = await renderPage({ drafts: new Error('backend internals SECRET-123') });
 const section = endodonticsSection(rendered);
 assert.ok(section, 'section still rendered');
 assert.match(section, /No se pudieron cargar los borradores de Endodoncia/);
 assert.doesNotMatch(section, /recarg/i, 'the failure copy must not point at a reload of a POST result');
 assert.doesNotMatch(rendered, /SECRET-123/);
 assert.match(section, /id="new-endodontics-draft"/);
});

test('an expired session on the draft list redirects to login like the other clinical lists', async () => {
 const { html: rendered } = await renderPage({ drafts: new FakeApiError(401) });
 assert.equal(rendered, `REDIRECT:/auth/login?returnTo=${encodeURIComponent(LIST_URL)}`);
});

test('create form exists only with the write grant and posts exactly assignment_id', async () => {
 const { html: writer } = await renderPage({ drafts: [] });
 const form = formDataFromHtml(writer, 'new-endodontics-draft');
 assert.deepEqual([...form.data.entries()], [['assignment_id', ASSIGNMENT_ID]]);
 assert.match(form.action, /_actions\/createEndodonticsDraft/);
 // The action URL keeps the list context so the POST render finds this assignment beyond the first default page.
 const actionQuery = new URL(form.action, 'https://fixture.invalid').searchParams;
 assert.equal(actionQuery.get('limit'), '50');
 assert.equal(actionQuery.get('offset'), '0');

 const { html: reader } = await renderPage({ permissions: [READ], drafts: [] });
 assert.ok(endodonticsSection(reader), 'read-only student still sees the list');
 assert.doesNotMatch(reader, /id="new-endodontics-draft"/);
});

test('a confirmed create on POST redirects with 303 to the new draft before any read, whichever assignment it names', async () => {
 const data = { success: true, id: '31', assignment_id: ASSIGNMENT_ID, patient_id: ids.patient, subject_id: ids.subject, academic_group_id: ids.group };
 const noReads = { assignmentLists: 0, contexts: 0, drafts: 0, kinesiologyLists: 0, oralLists: 0 };
 for (const contexts of [{ status: 'ok', items: [PAIR] }, { status: 'ok', items: [] }, new Error('discovery offline')]) {
  const result = await renderPage({ method: 'POST', url: `${LIST_URL}&extra=SECRET`, actionResults: { createEndodonticsDraft: { data } }, contexts });
  assert.equal(result.html, `REDIRECT:/endodontics-drafts/31?assignment_id=${ASSIGNMENT_ID}`);
  assert.equal(result.redirectStatus, 303);
  assert.deepEqual(result.calls, noReads);
 }
 // A success naming another assignment is still a trusted server result: it redirects to that draft, with no read.
 const otherAssignment = await renderPage({ method: 'POST', actionResults: { createEndodonticsDraft: { data: { ...data, assignment_id: '18' } } } });
 assert.equal(otherAssignment.html, 'REDIRECT:/endodontics-drafts/31?assignment_id=18');
 assert.equal(otherAssignment.redirectStatus, 303);
 assert.deepEqual(otherAssignment.calls, noReads);
 // A non-canonical id or assignment_id cannot be followed safely: it settles like an uncertain create, with no read.
 const consultation = `REDIRECT:/my-patients/${ASSIGNMENT_ID}?limit=50&offset=0&endodontics_create=uncertain`;
 for (const malformed of [{ id: '031' }, { id: 'x' }, { assignment_id: '031' }, { assignment_id: 'x' }]) {
  const result = await renderPage({ method: 'POST', actionResults: { createEndodonticsDraft: { data: { ...data, ...malformed } } } });
  assert.equal(result.html, consultation, JSON.stringify(malformed));
  assert.equal(result.redirectStatus, 303, JSON.stringify(malformed));
  assert.deepEqual(result.calls, noReads, JSON.stringify(malformed));
 }
 // A GET never acts on an action result.
 const get = await renderPage({ actionResults: { createEndodonticsDraft: { data } } });
 assert.doesNotMatch(get.html, /^REDIRECT:/);
});

test('uncertain create responds to POST with 303 to a consultation GET even if discovery would fail', async () => {
 const actionResults = { createEndodonticsDraft: { data: { success: false, outcome: 'uncertain', error: 'ENGLISH-INTERNAL' } } };
 const result = await renderPage({ method: 'POST', url: '/my-patients/17?limit=25&offset=25&date_from=2026-11-01&extra=SECRET',
  actionResults, contexts: new Error('discovery offline') });
 assert.equal(result.redirectStatus, 303);
 assert.equal(result.html, 'REDIRECT:/my-patients/17?limit=25&offset=25&date_from=2026-11-01&endodontics_create=uncertain');
 assert.deepEqual(result.calls, { assignmentLists: 0, contexts: 0, drafts: 0, kinesiologyLists: 0, oralLists: 0 });
});

test('the consultation GET and its reload show the recent list but no immediate Endodontics retry', async () => {
 const url = `${LIST_URL}&endodontics_create=uncertain`;
 for (const [drafts, expected] of [
  [[draft('30')], /href="\/endodontics-drafts\/30\?/],
  [[], /No aparecen borradores de esta asignación en la lista reciente/],
  [new Error('SECRET'), /No se pudieron cargar los borradores de Endodoncia/],
 ]) {
  const result = await renderPage({ url, drafts });
  assert.equal(result.redirectStatus, undefined);
  assert.equal(result.calls.drafts, 1);
  assert.match(result.html, /No pudimos confirmar si el borrador se creó/);
  assert.match(result.html, /Que no aparezca en la lista no confirma que no se haya creado/);
  assert.match(result.html, expected);
  assert.doesNotMatch(result.html, /id="new-endodontics-draft"|SECRET/);
 }
 const unavailable = await renderPage({ url, contexts: new Error('discovery offline') });
 assert.match(unavailable.html, /No pudimos confirmar si el borrador se creó/);
 assert.match(unavailable.html, /No se pudo consultar Endodoncia para esta asignatura/);
 assert.doesNotMatch(unavailable.html, /id="new-endodontics-draft"/);
});

test('the consultation notice appears only where Endodontics applies or could not be determined', async () => {
 const url = `${LIST_URL}&endodontics_create=uncertain`;
 for (const [name, scenario] of [
  ['no matching context', { contexts: { status: 'ok', items: [] } }],
  ['forbidden discovery', { contexts: { status: 'forbidden' } }],
  ['assignment not available', { assignments: [] }],
 ]) {
  const { html: rendered } = await renderPage({ url, ...scenario });
  assert.doesNotMatch(rendered, /No pudimos confirmar si el borrador se creó/, name);
  assert.doesNotMatch(rendered, /id="new-endodontics-draft"/, name);
 }
});

test('the consultation notice stays when the assignment itself could not be loaded, since Endodontics is then undetermined', async () => {
 const { html: rendered } = await renderPage({ url: `${LIST_URL}&endodontics_create=uncertain`, assignments: new Error('assignments offline') });
 assert.match(rendered, /No pudimos confirmar si el borrador se creó/);
 assert.match(rendered, /No se pudieron cargar las asignaciones y sus fichas/);
 assert.doesNotMatch(rendered, /id="new-endodontics-draft"|assignments offline/);
});

test('an uncertain create with invalid list parameters still leaves the POST response with 303 and safe defaults', async () => {
 const actionResults = { createEndodonticsDraft: { data: { success: false, outcome: 'uncertain', error: 'ENGLISH-INTERNAL' } } };
 const noReads = { assignmentLists: 0, contexts: 0, drafts: 0, kinesiologyLists: 0, oralLists: 0 };
 for (const [url, expected] of [
  ['/my-patients/17?limit=abc&offset=0', 'REDIRECT:/my-patients/17?limit=50&offset=0&endodontics_create=uncertain'],
  ['/my-patients/17?limit=25&offset=25&evaluation_id=abc', 'REDIRECT:/my-patients/17?limit=25&offset=25&endodontics_create=uncertain'],
 ]) {
  const result = await renderPage({ method: 'POST', url, actionResults });
  assert.equal(result.redirectStatus, 303, url);
  assert.equal(result.html, expected, url);
  assert.deepEqual(result.calls, noReads, url);
 }
});

test('the consultation marker does not change the Oral Surgery form or reveal Endodontics without its grant', async () => {
 const scenario = { permissions: ['oral-surgery-drafts:read', 'oral-surgery-drafts:write'], oralContexts: [PAIR] };
 const plain = await renderPage(scenario);
 const marked = await renderPage({ ...scenario, url: `${LIST_URL}&endodontics_create=uncertain` });
 assert.deepEqual(marked, plain);
 assert.match(marked.html, /Crear nuevo borrador de Cirugía Oral I/);
 assert.doesNotMatch(marked.html, /No pudimos confirmar si el borrador se creó/);
});

test('denied and rejected creates show safe Spanish messages without internal copy', async () => {
 const denied = endodonticsSection((await renderPage({
  actionResults: { createEndodonticsDraft: { data: { success: false, outcome: 'denied', error: 'You are not authorized' } } },
 })).html);
 assert.match(denied, /No tenés permiso para crear un borrador de Endodoncia en esta asignación/);
 assert.doesNotMatch(denied, /not authorized/);

 const rejected = endodonticsSection((await renderPage({
  actionResults: { createEndodonticsDraft: { data: { success: false, outcome: 'rejected', error: 'The draft could not be created' } } },
 })).html);
 assert.match(rejected, /No se pudo crear el borrador de Endodoncia para esta asignación/);
 assert.doesNotMatch(rejected, /could not be created/);
});

test('create guard resets on pageshow after back/forward cache restore', async () => {
 const source = await readFile(new URL(pagePath, root), 'utf8');
 const scripts = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]).filter((code) => code.includes('new-endodontics-draft'));
 assert.equal(scripts.length, 1, 'one page script guards the Endodontics create form');
 const js = ts.transpileModule(scripts[0], { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 } }).outputText;

 const button = { disabled: false, textContent: 'Crear nuevo borrador de Endodoncia' };
 const listeners = {};
 const form = {
  querySelector: (selector) => (selector === 'button[type="submit"]' ? button : null),
  addEventListener: (type, fn) => { listeners[type] = fn; },
 };
 const windowListeners = {};
 vm.runInNewContext(js, {
  document: { querySelectorAll: () => [], querySelector: (selector) => (selector === '#new-endodontics-draft' ? form : null) },
  window: { addEventListener: (type, fn) => { windowListeners[type] = fn; } },
 });
 listeners.submit();
 assert.equal(button.disabled, true);
 assert.equal(button.textContent, 'Creando borrador…');
 windowListeners.pageshow({ persisted: true });
 assert.equal(button.disabled, false);
 assert.equal(button.textContent, 'Crear nuevo borrador de Endodoncia');
});

test('Oral Surgery section of the page still renders as before alongside the Endodontics code path', async () => {
 const { html: rendered, calls } = await renderPage({
  permissions: ['oral-surgery-drafts:read', 'oral-surgery-drafts:write'],
  oralContexts: [PAIR],
  oralDrafts: [{ id: '41', version: '3', updated_at: iso, status: 'draft' }],
 });
 assert.equal(endodonticsSection(rendered), null);
 assert.match(rendered, /<h2[^>]*id="oral-drafts-title"[^>]*>Borradores de Cirugía Oral I<\/h2>/);
 assert.match(rendered, /href="\/oral-surgery-drafts\/41\?assignment_id=17&amp;/);
 assert.match(rendered, /Abrir borrador · versión 3 · actualizado /);
 assert.match(rendered, /Crear nuevo borrador de Cirugía Oral I/);
 const oralForm = formDataFromHtml(rendered, 'new-draft');
 const keys = [...oralForm.data.keys()];
 for (const key of ['patient_id', 'subject_id', 'academic_group_id', 'assignment_id', 'limit', 'offset']) assert.ok(keys.includes(key), key);
 assert.equal(oralForm.data.get('assignment_id'), ASSIGNMENT_ID);
 assert.equal(calls.oralLists, 1);
 assert.equal(calls.kinesiologyLists, 0);
});

test('an Endodontics discovery failure hides only Endodontics and the Kinesiology fallback and reads no drafts', async () => {
 const { html: rendered, calls } = await renderPage({ contexts: new Error('discovery offline'), drafts: [draft('30')] });
 assert.match(rendered, /No se pudo consultar Endodoncia para esta asignatura/);
 assert.doesNotMatch(rendered, /No se pudo determinar qué ficha clínica corresponde a esta asignatura/);
 assert.equal(endodonticsSection(rendered), null);
 assert.doesNotMatch(rendered, /id="new-endodontics-draft"|id="new-draft"/);
 assert.equal(calls.drafts, 0);
 assert.equal(calls.kinesiologyLists, 0);
});

test('an Endodontics discovery failure keeps the Oral Surgery section that worked before', async () => {
 const { html: rendered, calls } = await renderPage({
  permissions: [...READ_WRITE, 'oral-surgery-drafts:read', 'oral-surgery-drafts:write'],
  contexts: new Error('discovery offline'),
  oralContexts: [PAIR],
  oralDrafts: [{ id: '41', version: '3', updated_at: iso, status: 'draft' }],
 });
 assert.match(rendered, /<h2[^>]*id="oral-drafts-title"[^>]*>Borradores de Cirugía Oral I<\/h2>/);
 assert.match(rendered, /Crear nuevo borrador de Cirugía Oral I/);
 assert.match(rendered, /No se pudo consultar Endodoncia para esta asignatura/);
 assert.doesNotMatch(rendered, /No se pudo determinar qué ficha clínica corresponde a esta asignatura/);
 assert.equal(endodonticsSection(rendered), null);
 assert.equal(calls.oralLists, 1);
 assert.equal(calls.drafts, 0);
});
