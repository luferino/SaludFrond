import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const root = new URL('../', import.meta.url);
async function render(props) {
 const path = 'src/components/clinical/OdontologyPatientHistory.astro';
 const result = await transform(await readFile(new URL(path, root), 'utf8'), { filename: path });
 const ast = ts.createSourceFile('component.ts', result.code, ts.ScriptTarget.Latest, true);
 let code = result.code;
 const removals = ast.statements.filter((s) => ts.isImportDeclaration(s) || s.getText(ast).startsWith('export const $$metadata')).map((s) => [s.getFullStart(), s.getEnd()]);
 for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);
 const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports = {};
 const html = async (value) => { value = await value; if (value == null || value === false) return ''; if (Array.isArray(value)) return (await Promise.all(value.map(html))).join(''); return String(value); };
 const mocks = {
  $$createAstro: () => ({ props }), $$createComponent: (component) => component, $$render: async (strings, ...values) => { let out = ''; for (let i = 0; i < strings.length; i++) out += strings[i] + await html(values[i]); return out; },
  $$addAttribute: (value, name) => value == null || value === false ? '' : ` ${name}="${value}"`, $$maybeRenderHead: () => '', $$renderHead: () => '',
 };
 new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
 return html(exports.default({ createAstro: () => ({ props }) }, {}, {}));
}

const date = '2026-11-18T12:00:00.000Z';
test('timeline preserves every response row, date, kind/state label and only supplied exact-draft links', async () => {
 const items = [
  { kind: 'endodontics', id: '1', draft_id: '15', status: 'closed', finalized_at: date },
  { kind: 'oral_surgery', id: '6', draft_id: '15', status: 'closed', finalized_at: date },
  { kind: 'endodontics', id: '2', draft_id: '16', status: 'discharged', finalized_at: date },
  { kind: 'oral_surgery', id: '3', draft_id: '17', status: 'closed', finalized_at: date },
  { kind: 'hygiene_procedure', id: '4', draft_id: '18', status: 'approved', finalized_at: date },
  { kind: 'hygiene_procedure', id: '5', draft_id: '18', status: 'approved', finalized_at: date },
 ];
 const html = await render({ items, state: 'ready', links: { 'endodontics:15': '/endodontics-drafts/15?assignment_id=7', 'hygiene_procedure:18': '/hygiene-preventive-drafts/18?assignment_id=7' }, previousHref: '/my-patients/7?history_offset=0', nextHref: '/my-patients/7?history_offset=50' });
 assert.equal((html.match(/<li>/g) ?? []).length, 6, 'same-draft procedures and cross-kind collisions remain distinct rows');
 assert.equal((html.match(new RegExp(`datetime="${date}"`, 'g')) ?? []).length, 6);
 for (const label of ['Endodoncia · Informe cerrado · Sin alta', 'Endodoncia · Informe cerrado · Alta registrada', 'Cirugía Oral I · Informe operatorio cerrado', 'Higiene II · Procedimiento aprobado']) assert.ok(html.includes(label), label);
 assert.match(html, /href="\/endodontics-drafts\/15\?assignment_id=7"/);
 assert.match(html, /href="\/hygiene-preventive-drafts\/18\?assignment_id=7"/);
 assert.equal((html.match(/href="\/endodontics-drafts\/15\?assignment_id=7"/g) ?? []).length, 1, 'the Endodontics link cannot leak to the Oral Surgery row with the same draft ID');
 assert.equal((html.match(/href="\/hygiene-preventive-drafts\/18\?assignment_id=7"/g) ?? []).length, 2, 'same-kind Hygiene procedures share the authorized draft link');
 assert.doesNotMatch(html, /href="\/endodontics-drafts\/(?:16|17|18)/);
 assert.match(html, /Paginación del historial de Odontología/);
});

test('empty, invalid, denied and service error states have distinct neutral copy', async () => {
 for (const [state, expected] of [['empty', 'no hay registros finalizados visibles'], ['invalid', 'parámetros del historial no son válidos'], ['forbidden', 'permiso para consultar'], ['error', 'No se pudo cargar el historial']]) {
  const html = await render({ items: [], state });
  assert.ok(html.toLowerCase().includes(expected.toLowerCase()), state);
 }
});
