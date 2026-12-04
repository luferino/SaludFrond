import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const componentPath = 'src/components/clinical/EndodonticsTreatmentReportFields.astro';

// Real component compiled from source: the descriptors and value reader are loaded from their TypeScript sources.
const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return String(value);
}
const shims = {
 $$createAstro: () => ({}), $$createComponent: (component) => component,
 $$render: async (strings, ...values) => { let out = ''; for (let i = 0; i < strings.length; i++) out += strings[i] + await html(values[i]); return out; },
 $$renderComponent: async (_result, _name, component, props, slots) => (typeof component === 'function' ? component({ createAstro: () => ({}) }, props, slots) : slots?.default?.() ?? ''),
 $$addAttribute: (value, name) => (value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${esc(value)}"`),
 $$spreadAttributes: (attributes) => Object.entries(attributes ?? {}).map(([name, value]) => (value == null || value === false ? '' : ` ${name}="${esc(value)}"`)).join(''),
 $$maybeRenderHead: () => '', $$renderHead: () => '', $$unescapeHTML: (value) => value, $$Fragment: null, Fragment: null,
};
async function compileComponent(path, mocks) {
 const result = await transform(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'), { filename: path });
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
async function loadTs(path) {
 const code = ts.transpileModule(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports = {};
 new Function('exports', code)(exports);
 return exports;
}
async function renderComponent(props) {
 const fields = await loadTs('src/pods/endodontics-draft/treatment-report-fields.ts');
 const browser = await loadTs('src/pods/endodontics-draft/treatment-report-browser-form.ts');
 const Component = await compileComponent(componentPath, {
  ...shims,
  createEndodonticsTreatmentReportFieldDescriptors: fields.createEndodonticsTreatmentReportFieldDescriptors,
  readTreatmentReportValue: browser.readTreatmentReportValue,
 });
 return Component({ createAstro: () => ({ props }) }, props, {});
}

test('treatment report fields component exposes the shared props and compiles', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 assert.match(source, /interface Props\s*\{\s*content:\s*Record<string, unknown>;\s*editable:\s*boolean;/s);
 assert.doesNotMatch(source, /(?:action|route|registry)/i);
 const result = await transform(source, { filename: componentPath });
 assert.equal(result.diagnostics.filter(({ severity }) => severity === 1).length, 0, JSON.stringify(result.diagnostics));
 for (const label of ['Información general', 'Dientes tratados', 'Procedimientos de acceso', 'Mediciones de conductos', 'Agregar diente', 'Agregar conducto', 'Quitar conducto']) assert.ok(source.includes(label), label);
 assert.match(source, /field\.label/);
 assert.match(source, /editable\s*\?\s*<>[\s\S]*?<fieldset[^>]*\bdisabled\b[^>]*\bdata-report-edit-controls\b/);
 assert.doesNotMatch(source, /column\.choices/);
});

test('S4 readOnlyPaths renders the listed integer field as read-only text with no input, name or clear button, and leaves other fields editable', async () => {
 const page = await renderComponent({ content: { session_count: 2, diagnosis: 'Pulpitis' }, editable: true, readOnlyPaths: ['session_count'] });
 assert.equal(/name="session_count"/.test(page), false);
 assert.equal(/aria-label="Borrar Número de sesiones"/.test(page), false);
 assert.match(page, /data-readonly-path="session_count"[\s\S]{0,400}?>2</);
 assert.match(page, /name="diagnosis"/);
});

test('S4 without readOnlyPaths the editable rendering is unchanged: session_count stays an editable input with its clear button', async () => {
 const content = { session_count: 2, diagnosis: 'Pulpitis' };
 const omitted = await renderComponent({ content, editable: true });
 const empty = await renderComponent({ content, editable: true, readOnlyPaths: [] });
 assert.equal(empty, omitted);
 assert.match(omitted, /<input[^>]*name="session_count"[^>]*value="2"/);
 assert.ok(omitted.includes('aria-label="Borrar Número de sesiones"'));
 assert.equal(omitted.includes('data-readonly-path'), false);
});

test('access procedure editor renders nullable instrument-name text controls', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 const access = source.split('<h3>Procedimientos de acceso</h3>')[1].split('{fields.filter((field) => field.kind')[0];
 assert.match(access, /type="text"/);
 assert.doesNotMatch(access, /type="checkbox"|data-report-kind="boolean"/);
});

test('read-only report view contains recorded fields without form controls', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 assert.match(source, /createEndodonticsTreatmentReportFieldDescriptors/);
 assert.match(source, /report-readonly/);
 assert.match(source, /editable\s*\?\s*<>[\s\S]*?: <div class="report-readonly">/);
 const readonlyBranch = source.split(': <div class="report-readonly">')[1];
 assert.doesNotMatch(readonlyBranch, /<input|<textarea|<select|<button|data-report-path/);
});
