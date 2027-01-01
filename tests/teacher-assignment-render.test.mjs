import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const subject = '22222222-2222-4222-8222-222222222222';
const group = '33333333-3333-4333-8333-333333333333';
const patient = '11111111-1111-4111-8111-111111111111';

async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return String(value);
}

async function render(query, options = {}) {
 const path = 'src/pages/teacher-assignments.astro';
 let code = (await transform(await readFile(new URL(path, root), 'utf8'), { filename: path })).code;
 const ast = ts.createSourceFile('teacher-assignments.ts', code, ts.ScriptTarget.Latest, true);
 const removals = ast.statements.filter((statement) => ts.isImportDeclaration(statement)
  || statement.getText(ast).startsWith('export const $$metadata')).map((statement) => [statement.getFullStart(), statement.getEnd()]);
 for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);
 const page = (items, pagination) => ({ items, ...pagination });
 const contextItem = { subject_id: subject, subject_name: 'Subject', academic_group_id: group, academic_group_name: 'Group', academic_year: 2026, curriculum_semester: 1 };
 const requests = [];
 const Astro = { cookies: options.cookies ?? {},  url: new URL(`https://fixture.invalid/teacher-assignments?${query}`), response: { headers: new Headers() }, getActionResult: action => action === 'end' ? options.endResult : undefined, redirect: (url, status) => ({ redirect: url, status }) };
 const mocks = {
  actions: { createTeacherAssignment: 'create', endTeacherAssignment: 'end' }, Layout: {}, Fragment: (props) => props.children, ApiError: class ApiError extends Error { constructor(status) { super('error'); this.status = status; } },
  getSession: () => 'token', parseTeacherAssignmentPagination: (params) => ({ limit: Number(params.get('limit') ?? 50), offset: Number(params.get('offset') ?? 0) }), parseTeacherAssignmentFilters: (params) => ({ q: params.get('q')?.trim() ?? '' }),
  listTeacherContexts: async (pagination) => { requests.push('contexts'); return page(options.emptyContexts ? [] : [contextItem], pagination); },
  listTeacherStudents: async (pagination) => { requests.push('students'); return page(options.emptyStudents ? [] : [{ student_habilitation_id: patient, student_id: subject, nombres: 'Ana', apellidos: 'Pérez' }], pagination); },
  listAvailablePatients: async (pagination) => { requests.push('patients'); return page(options.emptyPatients ? [] : [{ patient_id: patient, nombres: 'Luis', apellidos: 'Díaz' }], pagination); },
  listTeacherPatients: async (pagination, cookies, filters) => {
   requests.push({ pagination, filters, authenticated: cookies === Astro.cookies });
   if (options.activeStatus) throw new mocks.ApiError(options.activeStatus);
   return page(options.active ?? [], pagination);
  },
  $$createAstro: () => ({}), $$createComponent: (component) => component,
  $$render: async (strings, ...values) => { let output = ''; for (let index = 0; index < strings.length; index++) output += strings[index] + await html(values[index]); return output; },
  $$renderComponent: async (_result, _name, _props, _slots, slots) => slots?.default ? slots.default() : '',
  $$addAttribute: (value, name) => value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${value}"`,
  $$maybeRenderHead: () => '', $$renderHead: () => '',
 };
 const exports = {};
 const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
 const rendered = await exports.default({ createAstro: () => Astro }, {}, {});
 if (rendered.redirect) return rendered;
 return { html: await html(rendered), requests };
}

const contextQuery = `context=${subject}:${group}&current_context=${subject}:${group}`;
const active = {
 id: '9223372036854775807', subject_id: subject, academic_group_id: group,
 patient_id: '44444444-4444-4444-8444-444444444444', nombres: 'María', apellidos: 'Ríos',
 student_habilitation_id: patient,
};

test('active assignments use only the verified context and identify patient, assignment and matched student', async () => {
 const result = await render(`${contextQuery}&q=Ana&active_limit=1&active_offset=2&patient_offset=50`, { active: [active] });
 assert.deepEqual(result.requests.at(-1), {
  pagination: { limit: 1, offset: 2 }, authenticated: true,
  filters: { subject_id: subject, academic_group_id: group },
 });
 const section = result.html.split('Asignaciones activas')[1]?.split('</section>')[0] ?? '';
 assert.match(section, /María Ríos/);
 assert.match(section, /#9223372036854775807/);
 assert.match(section, /Ana Pérez/);
 assert.match(section, /active_offset=3/);
 assert.match(section, /patient_offset=50/);
 const form = section.match(/<form method="POST" action="end"[\s\S]*?<\/form>/)?.[0] ?? '';
 assert.match(form, /name="end_reason" required/);
 assert.match(form, /type="checkbox" name="confirm" value="end" required/);
 assert.match(form, /María Ríos[\s\S]*Ana Pérez/);
 assert.match(form, /Finalizar asignación/);
});

test('end uses 303 after success and uncertainty without exposing the reason or replaying', async () => {
 for (const outcome of ['ended','uncertain']) {
  const data = { outcome, context:subject+':'+group, limit:5, offset:0, active_offset:10, active_limit:10,
   patient_limit:50, patient_offset:0, student_limit:50, student_offset:50, q:'Ana Pérez', end_reason:'Privado' };
  const values = new Map();
  const cookies = { set:(k,v) => values.set(k,{value:v}), get:k => values.get(k), delete:k => values.delete(k) };
  const result = await render('', {endResult:{data}, cookies});
  assert.equal(result.status,303);
  assert.doesNotMatch(result.redirect,/Privado|end_reason/);
  const url = new URL(result.redirect,'https://fixture.invalid');
  assert.equal(url.searchParams.get('context'),data.context);
  assert.equal(url.searchParams.get('active_offset'),'10');
  assert.equal(url.searchParams.get('q'),'Ana Pérez');
  assert.equal(url.searchParams.get('student_offset'),'50');
  const refreshed = await render(url.search.slice(1), {cookies});
  assert.equal(values.size,0);
  assert.match(refreshed.html,outcome==='ended' ? /finalizada correctamente/ : /No se pudo confirmar/);
 }
});

test('expired end never forwards the student filter or reason to login', async () => {
 const data = { outcome:'expired', context:subject+':'+group, q:'Ana', end_reason:'Privado' };
 const result = await render('', {endResult:{data}});
 assert.equal(result.status,303);
 assert.match(result.redirect,/^\/auth\/login\?returnTo=/);
 assert.doesNotMatch(decodeURIComponent(result.redirect),/Ana|Privado|end_reason|[?&]q=/);
});

test('unverified context skips assignments and a context change resets their page', async () => {
 const unverified = await render(`context=${subject}:${patient}`, { active: [active] });
 assert.deepEqual(unverified.requests, ['contexts']);
 assert.doesNotMatch(unverified.html, /Asignaciones activas/);
 const changed = await render(`context=${subject}:${group}&current_context=${subject}:${patient}&active_offset=50`);
 assert.deepEqual(changed.requests.at(-1).pagination, { limit: 50, offset: 0 });
});

test('student profile IDs do not substitute for habilitations; empty pages allow going back', async () => {
 const result = await render(contextQuery, { active: [{ ...active, student_habilitation_id: subject }] });
 const section = result.html.split('Asignaciones activas')[1];
 assert.match(section, /Nombre no disponible/);
 assert.doesNotMatch(section, /Ana Pérez|action="end"/);
 const empty = await render(contextQuery + '&active_offset=50');
 assert.match(empty.html, /No hay asignaciones activas[\s\S]*active_offset=0[^>]*>Anterior</);
});

test('denied or mismatched results never expose patients or disable creation', async () => {
 for (const [options, message] of [
  [{ activeStatus: 403 }, /No tenés permiso/],
  [{ active: [active, { ...active, academic_group_id: patient }] }, /No se pudieron cargar/],
  [{ active: [{ ...active, subject_id: patient }] }, /No se pudieron cargar/],
 ]) {
  const result = await render(contextQuery, options);
  assert.match(result.html, message);
  assert.doesNotMatch(result.html, /María Ríos/);
  assert.match(result.html, /<button type="submit"(?![^>]*disabled)[^>]*>Crear asignación/);
 }
});

test('compiled teacher page renders bounded Previous navigation for empty selector pages', async () => {
 for (const [query, empty, label] of [
  ['offset=50', { emptyContexts: true }, 'Paginación de contextos'],
  [`${contextQuery}&student_offset=50`, { emptyStudents: true }, 'Paginación de estudiantes'],
  [`${contextQuery}&patient_offset=50`, { emptyPatients: true }, 'Paginación de pacientes'],
 ]) {
  const { html } = await render(query, empty);
  const nav = html.match(new RegExp(`<nav aria-label="${label}"[^>]*>([\\s\\S]*?)</nav>`))?.[1] ?? '';
  assert.match(nav, />Anterior</, `${label} must render Previous for a successful empty page at offset 50`);
  assert.doesNotMatch(nav, />Siguiente</, `${label} must not render Next for an empty page`);
  assert.match(html, /No hay (?:contextos docentes activos disponibles|estudiantes habilitados en este contexto|pacientes disponibles en este contexto)\./);
 }
});

test('compiled teacher page omits Previous at offset zero and never enables empty create', async () => {
 for (const [query, empty, label] of [
  ['offset=0', { emptyContexts: true }, 'Paginación de contextos'],
  [`${contextQuery}&student_offset=0`, { emptyStudents: true }, 'Paginación de estudiantes'],
  [`${contextQuery}&patient_offset=0`, { emptyPatients: true }, 'Paginación de pacientes'],
 ]) {
  const { html } = await render(query, empty);
  const nav = html.match(new RegExp(`<nav aria-label="${label}"[^>]*>([\\s\\S]*?)</nav>`))?.[1] ?? '';
  assert.doesNotMatch(nav, />Anterior</);
  assert.doesNotMatch(nav, />Siguiente</);
  assert.match(html, /No hay (?:contextos docentes activos disponibles|estudiantes habilitados en este contexto|pacientes disponibles en este contexto)\./);
  if (!empty.emptyContexts) assert.match(html, /<button type="submit" disabled[^>]*>Crear asignación<\/button>/);
  assert.equal(html.includes('name="patient_id"') && html.includes('name="student_habilitation_id"'), false);
 }
});
