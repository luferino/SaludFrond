import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const pagePath = 'src/pages/reception/availability.astro';
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const ids = {
  patient: '11111111-1111-4111-8111-111111111111',
  subject: '33333333-3333-4333-8333-333333333333',
  group: '44444444-4444-4444-8444-444444444444',
  nextSubject: '55555555-5555-4555-8555-555555555555',
  nextGroup: '66666666-6666-4666-8666-666666666666',
};
const contexts = [
  { career: 'kinesiology', subject_id: ids.subject, academic_group_id: ids.group, subject_name: 'Anatomía', academic_group_name: 'Grupo A' },
  { career: 'kinesiology', subject_id: ids.nextSubject, academic_group_id: ids.nextGroup, subject_name: 'Fisiología', academic_group_name: 'Grupo B' },
];

async function html(value) {
  value = await value;
  if (value == null || value === false) return '';
  if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
  return String(value);
}

async function render(query, role = 'reception') {
  let code = (await transform(await readFile(new URL(pagePath, root), 'utf8'), { filename: pagePath })).code;
  const ast = ts.createSourceFile('reception-availability-render.ts', code, ts.ScriptTarget.Latest, true);
  const removals = ast.statements
    .filter((statement) => ts.isImportDeclaration(statement) || statement.getText(ast).startsWith('export const $$metadata'))
    .map((statement) => [statement.getFullStart(), statement.getEnd()]);
  for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);

  const params = new URLSearchParams(query);
  const patientId = params.get('patient_id');
  const context = contexts.find((item) => `${item.subject_id}:${item.academic_group_id}` === params.get('assignment_context'));
  const assignmentOffset = Number(params.get('assignment_offset') ?? 0);
  const state = {
    kind: 'ready', careers: ['kinesiology'], career: 'kinesiology', patientId, patientError: null,
    contexts, contextsPage: { limit: 50, offset: Number(params.get('contexts_offset') ?? 0) },
    contextsNavigation: { previousOffset: params.has('contexts_offset') ? 0 : null, nextOffset: 50 }, contextsError: null,
    assignment: {
      context: context ? `${context.subject_id}:${context.academic_group_id}` : null,
      status: params.get('assignment_status') ?? 'unassigned', page: { limit: 50, offset: assignmentOffset },
      items: context ? [{ patient_id: ids.patient, nombres: 'Ana', apellidos: 'Pérez', assignment_status: 'assigned' }] : [],
      navigation: { previousOffset: assignmentOffset > 0 ? assignmentOffset - 50 : null, nextOffset: assignmentOffset === 0 ? 50 : null }, error: null,
    },
    history: [], historyPage: { limit: 50, offset: 0 }, historyNavigation: { previousOffset: null, nextOffset: null }, historyError: null, queryError: null,
  };
  const Astro = {
    cookies: {}, url: new URL(`https://fixture.invalid/reception/availability?${query}`), response: { headers: new Headers() },
    getActionResult: () => undefined,
    redirect: (url) => `redirect:${url}`,
  };
  const mocks = {
    actions: { searchReceptionAvailabilityPatient: 'search', enableReceptionAvailability: 'enable', withdrawReceptionAvailability: 'withdraw' },
    Layout: {}, Fragment: (props) => props.children, isInputError: () => false, RECEPTION_CAREER_LABELS: { kinesiology: 'Kinesiología' },
    receptionActionUrl: (_url, action) => action,
    activityLabels: () => ({ subject: 'Anatomía', group: 'Grupo A' }),
    assignmentContextKey: (item) => `${item.subject_id}:${item.academic_group_id}`,
    loadReceptionAvailabilityState: async () => state,
    resolveReceptionAvailabilityAccess: () => role === 'reception' ? 'ok' : 'home',
    resultForCareer: (result) => result,
    getSession: () => 'synthetic-token',
    $$createAstro: () => ({}), $$createComponent: (component) => component,
    $$render: async (strings, ...values) => { let output = ''; for (let i = 0; i < strings.length; i++) output += strings[i] + await html(values[i]); return output; },
    $$renderComponent: async (_result, _name, _component, _props, slots) => slots?.default ? slots.default() : '',
    $$addAttribute: (value, name) => value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${String(value)}"`,
    $$maybeRenderHead: () => '', $$renderHead: () => '',
  };
  const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
  const rendered = await html(exports.default({ createAstro: () => Astro }, {}, {}));
  return { html: rendered, state };
}

function assignmentForm(output) { return output.match(/<form id="assignment-filters"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? ''; }
function hidden(form) { return [...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"[^>]*>/g)].map((m) => [m[1], m[2]]); }
function linkQuery(output, text) {
  const link = [...output.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].find((m) => m[2] === text);
  return link ? new URL(link[1], 'https://fixture.invalid').searchParams : null;
}

test('rendered assignment controls retain scope, context paging clears stale selection, details remain neutral, and role gate holds', async () => {
  const query = new URLSearchParams({ career: 'kinesiology', contexts_offset: '0', assignment_context: `${ids.subject}:${ids.group}`, assignment_status: 'all', assignment_limit: '50', assignment_offset: '0' }).toString();
  const { html: output } = await render(query);
  const form = assignmentForm(output);
  assert.ok(form, 'assignment filter form is rendered');
  assert.match(form, /<option value="all" selected[^>]*>Todos<\/option>/);
  assert.match(form, />Sin asignar<\/option>/);
  assert.match(form, />Ya asignados<\/option>/);
  const defaultView = await render(`career=kinesiology&assignment_context=${ids.subject}%3A${ids.group}`);
  assert.match(assignmentForm(defaultView.html), /<option value="unassigned" selected[^>]*>Sin asignar<\/option>/);
  assert.deepEqual(hidden(form), [
    ['career', 'kinesiology'], ['contexts_limit', '50'], ['contexts_offset', '0'], ['assignment_limit', '50'], ['history_limit', '50'], ['history_offset', '0'],
  ]);
  assert.match(output, /Ya asignada en esta materia/);
  const assignmentSection = output.match(/<section class="panel"[^>]*aria-labelledby="assignment-title"[\s\S]*?<\/section>/)?.[0] ?? '';
  assert.doesNotMatch(assignmentSection, /documento|student_id|grupo asignado/i);
  const pager = linkQuery(output, 'Siguiente');
  assert.equal(pager?.get('assignment_context'), `${ids.subject}:${ids.group}`);
  assert.equal(pager?.get('assignment_status'), 'all');
  assert.equal(pager?.get('assignment_offset'), '50');
  const details = linkQuery(output, 'Ver disponibilidad');
  assert.equal(details?.get('career'), 'kinesiology');
  assert.equal(details?.get('patient_id'), ids.patient);
  assert.equal(details?.get('assignment_context'), `${ids.subject}:${ids.group}`);
  const detailView = await render(details.toString());
  assert.match(detailView.html, /id="patient-title"/);
  assert.match(detailView.html, /Historial de disponibilidad/);

  const contextNext = linkQuery(output, 'Más contextos');
  assert.equal(contextNext?.get('contexts_offset'), '50');
  assert.equal(contextNext?.has('assignment_context'), false, 'changing contexts clears the previous selection');
  assert.equal((await render(query, 'student')).html, 'redirect:/');
});
