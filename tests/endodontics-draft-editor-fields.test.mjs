import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import { createEndodonticsEditorContent, createEndodonticsEditorFieldDescriptors, replaceEndodonticsEditorContent } from '../src/pods/endodontics-draft/editor-content.ts';
import { diffEndodonticsNativeForm, ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION } from '../src/pods/endodontics-draft/editor-form.ts';

// Synthetic Astro-compiler harness for the T10 fields component plus a browser-style submit simulator. Only synthetic
// fixtures are used; nothing here renders a page, touches the network or storage, or reads real clinical data.
const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const root = new URL('../', import.meta.url);
const componentPath = 'src/components/clinical/EndodonticsDiagnosticFields.astro';
const descriptors = createEndodonticsEditorFieldDescriptors();
const paths = descriptors.map((field) => field.path);
const diff = (content, data) => diffEndodonticsNativeForm(content, data);
const sample = {
 tooth_or_region: '16',
 diagnosis_other_text: null,
 probable_diagnosis: [],
 patient_history: { medication: false, cardiovascular: null, general_health: '' },
 pain: { intensity: 0, location: null, distribution: 'localized' },
 examination: { trauma: false, edema: null, wear: ['erosion'], color: 'normal' },
 vitality: { cold: [], heat: ['stimulus'] },
 radiography: { canals: ['narrow'] },
 teacher_observations: 'Observación del docente',
 legacy_note: 'unknown but valid',
};

// Compiler output runs with synthetic runtime helpers. Text is escaped, attributes are pre-rendered Raw fragments, and nested
// template results are not escaped twice.
class Raw { constructor(value) { this.value = value; } toString() { return this.value; } }
const escapeText = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapeAttr = (value) => escapeText(value).replaceAll('"', '&quot;');
async function html(value) {
 value = await value;
 if (value == null || value === false) return '';
 if (value instanceof Raw) return value.value;
 if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
 return escapeText(value);
}
const helpers = {
 $$createAstro: () => ({}), $$createComponent: (component) => component,
 $$render: async (strings, ...values) => {
  let output = '';
  for (let index = 0; index < strings.length; index++) output += strings[index] + await html(values[index]);
  return new Raw(output);
 },
 $$addAttribute: (value, name) => new Raw(value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${escapeAttr(value)}"`),
 $$maybeRenderHead: () => '', $$renderHead: () => '', Fragment: null,
};

let compiled;
async function component() {
 compiled ??= (async () => {
  const code = (await transform(await readFile(new URL(componentPath, root), 'utf8'), { filename: componentPath })).code;
  const ast = ts.createSourceFile('component.ts', code, ts.ScriptTarget.Latest, true);
  const removals = ast.statements.filter((s) => ts.isImportDeclaration(s) || s.getText(ast).startsWith('export const $$metadata')).map((s) => [s.getFullStart(), s.getEnd()]);
  let stripped = code;
  for (const [start, end] of removals.reverse()) stripped = stripped.slice(0, start) + stripped.slice(end);
  const output = ts.transpileModule(stripped, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const mocks = { ...helpers, createEndodonticsEditorFieldDescriptors, ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION };
  new Function('exports', ...Object.keys(mocks), output)(exports, ...Object.values(mocks));
  return exports.default;
 })();
 return compiled;
}
async function render(props = {}) {
 const Component = await component();
 return String(await Component({ createAstro: () => ({ props }) }, props, {}));
}

// Markup parsing for compiler-executed HTML.
const decode = (value) => value.replace(/&(amp|lt|gt|quot|#39);/g, (entity) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[entity]);
function attributes(tag) {
 const out = {};
 for (const [, name, value] of tag.replace(/^<\w+/, '').matchAll(/([\w:.-]+)(?:="([^"]*)")?/g)) out[name] = value === undefined ? true : decode(value);
 return out;
}
const TOKEN = /<fieldset\b[^>]*>|<\/fieldset>|<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/g;
function controls(markup) {
 const found = [];
 const disabled = [];
 for (const [token] of markup.matchAll(TOKEN)) {
  if (token.startsWith('<fieldset')) { disabled.push(disabled.at(-1) === true || attributes(token).disabled === true); continue; }
  if (token === '</fieldset>') { disabled.pop(); continue; }
  const open = token.slice(0, token.indexOf('>') + 1);
  const attrs = attributes(open);
  if (attrs.name === undefined) continue;
  const base = { name: attrs.name, id: attrs.id, attrs, disabled: disabled.at(-1) === true || attrs.disabled === true };
  if (token.startsWith('<textarea')) {
   // An HTML parser drops one leading newline directly after <textarea>; the simulator follows that rule.
   const text = decode(token.slice(open.length, token.length - '</textarea>'.length)).replace(/^\r?\n/, '');
   found.push({ ...base, tag: 'textarea', text });
  } else if (token.startsWith('<input')) found.push({ ...base, tag: 'input', type: attrs.type ?? 'text', value: attrs.value ?? (attrs.type === 'checkbox' ? 'on' : ''), checked: attrs.checked === true });
  else {
   const options = [...token.matchAll(/<option\b[^>]*>[\s\S]*?<\/option>/g)].map(([option]) => {
    const start = option.indexOf('>') + 1;
    const optionAttrs = attributes(option.slice(0, start));
    const text = decode(option.slice(start, option.length - '</option>'.length));
    return { value: optionAttrs.value ?? text, text, selected: optionAttrs.selected === true };
   });
   found.push({ ...base, tag: 'select', multiple: attrs.multiple === true, options });
  }
 }
 return found;
}
function labelText(markup, id) {
 const match = [...markup.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label>/g)].find(([, raw]) => attributes(`<label ${raw}>`).for === id);
 return match ? decode(match[2].replace(/<[^>]*>/g, '')).trim() : '';
}

// Browser-style successful controls: disabled controls, unchecked radios and checkboxes are omitted; a textarea sends CRLF
// line breaks; a single select sends its selected option (or the first, as browsers do); a multi-select sends each selected option.
function submit(markup, changes = {}) {
 const list = controls(markup);
 for (const [name, value] of Object.entries(changes)) {
  const owned = list.filter((control) => control.name === name);
  assert.ok(owned.length > 0, `rendered control for ${name}`);
  const first = owned[0];
  if (first.tag === 'textarea') first.text = String(value);
  else if (first.tag === 'select') for (const option of first.options) option.selected = option.value === value;
  else if (first.type === 'radio') for (const radio of owned) radio.checked = radio.value === value;
  else if (first.type === 'checkbox') for (const box of owned) box.checked = value.includes(box.value);
  else first.value = String(value);
 }
 const data = new FormData();
 for (const control of list) {
  if (control.disabled) continue;
  if (control.tag === 'textarea') data.append(control.name, control.text.replaceAll(/\r?\n/g, '\r\n'));
  else if (control.tag === 'select') {
   if (control.multiple) { for (const option of control.options) if (option.selected) data.append(control.name, option.value); }
   else {
    const chosen = control.options.find((option) => option.selected) ?? control.options[0];
    if (chosen) data.append(control.name, chosen.value);
   }
  } else if (control.type === 'radio' || control.type === 'checkbox') { if (control.checked) data.append(control.name, control.value); }
  else data.append(control.name, control.value);
 }
 return data;
}
const formFrom = (entries) => { const data = new FormData(); for (const [name, value] of entries) data.append(name, value); return data; };
const entriesOf = (data) => [...data.entries()];
const valueControls = (markup) => controls(markup).filter((control) => control.name !== ENDODONTICS_FORM_MARKER);

test('[S1][S4] renders exactly the descriptor paths with native controls and a single hidden form marker', async () => {
 const markup = await render({ content: sample });
 const names = valueControls(markup).map((control) => control.name);
 assert.deepEqual([...new Set(names)].sort(), [...paths].sort());
 assert.equal(names.includes('teacher_observations'), false);
 assert.equal(names.some((name) => name.startsWith('__field.')), false);
 assert.deepEqual(controls(markup).filter((control) => control.name === ENDODONTICS_FORM_MARKER).map((control) => [control.type, control.value]), [['hidden', ENDODONTICS_FORM_VERSION]]);
 assert.doesNotMatch(markup, /<form\b|<button\b|action=/);
 assert.doesNotMatch([...new Set(names)].join(' '), /consent|attendance|discharge|signature|close|report/i);
});

test('[S1][S4] the component is presentation only: no action, network, storage or logging', async () => {
 const source = await readFile(new URL(componentPath, root), 'utf8');
 assert.doesNotMatch(source, /<form\b|<button\b|action=|astro:actions|\bfetch\(|localStorage|sessionStorage|document\.cookie|console\./);
});

test('[S1] every control has a Spanish visible name and every option shows readable text rather than the raw value', async () => {
 const markup = await render({ content: sample });
 for (const control of valueControls(markup)) {
  const name = labelText(markup, control.id);
  assert.ok(name.length > 0, `visible name for ${control.id}`);
  assert.notEqual(name, control.name);
 }
 for (const control of valueControls(markup).filter((item) => item.tag === 'select')) {
  for (const option of control.options.filter((item) => item.value !== '')) assert.notEqual(option.text, option.value, `${control.name} option text`);
 }
});

test('[S1] control kinds match the descriptors: textarea, number, select, three radios, checkboxes per option', async () => {
 const markup = await render({ content: sample });
 const byName = (name) => valueControls(markup).filter((control) => control.name === name);
 for (const field of descriptors) {
  const owned = byName(field.path);
  if (field.kind === 'text') assert.deepEqual(owned.map((c) => c.tag), ['textarea']);
  else if (field.kind === 'integer') assert.deepEqual([owned[0].type, owned[0].attrs.min, owned[0].attrs.max], ['number', '0', '10']);
  else if (field.kind === 'enum') assert.deepEqual(owned[0].options.map((o) => o.value), ['', ...field.options]);
  else if (field.kind === 'answer') assert.deepEqual(owned.map((c) => [c.type, c.value]), [['radio', 'true'], ['radio', 'false'], ['radio', 'null']]);
  else assert.deepEqual(owned.map((c) => [c.type, c.value]), field.options.map((option) => ['checkbox', option]));
 }
});

test('[S1][S2] rendered state differentiates absent, null, false, zero, empty text and empty list, including radios', async () => {
 const markup = await render({ content: sample });
 for (const state of ['Sin dato registrado', 'Nulo', 'Vacío', 'Lista vacía', 'Valor actual: 0', 'Valor actual: No']) assert.match(markup, new RegExp(state));
 const trauma = valueControls(markup).filter((c) => c.name === 'examination.trauma');
 assert.deepEqual(trauma.map((c) => [c.value, c.checked]), [['true', false], ['false', true], ['null', false]]);
 const location = valueControls(markup).find((c) => c.name === 'pain.location');
 assert.equal(location.text, '');
 assert.equal(valueControls(markup).find((c) => c.name === 'pain.frequency').text, '', 'absent text renders as an empty control');
 const absentAnswer = await render({ content: {} });
 assert.deepEqual(valueControls(absentAnswer).filter((c) => c.name === 'examination.trauma').map((c) => c.checked), [false, false, false]);
});

test('[S2] an unchanged native submission sends no edits for sample and empty content', async () => {
 for (const content of [sample, {}]) assert.deepEqual(diff(content, submit(await render({ content }))), { ok: true, fields: {} });
});

test('[S1] untouched multi-line text round-trips through CRLF submission without a false edit', async () => {
 const content = { pain: { location: '\nlínea 1\nlínea 2' } };
 assert.deepEqual(diff(content, submit(await render({ content }))), { ok: true, fields: {} });
});

test('[S1] typing into a field yields a set edit with no extra control', async () => {
 const content = { pain: { location: null } };
 const result = diff(content, submit(await render({ content }), { 'pain.location': 'Dolor sordo' }));
 assert.deepEqual(result, { ok: true, fields: { 'pain.location': { state: 'set', value: 'Dolor sordo' } } });
});

test('[S1] an answer chosen as Sin responder sets null from false and from absent; untouched absent stays absent', async () => {
 const fromFalse = diff(sample, submit(await render({ content: sample }), { 'examination.trauma': 'null' }));
 assert.deepEqual(fromFalse, { ok: true, fields: { 'examination.trauma': { state: 'set', value: null } } });
 const fromAbsent = diff({}, submit(await render({ content: {} }), { 'examination.trauma': 'null' }));
 assert.deepEqual(fromAbsent, { ok: true, fields: { 'examination.trauma': { state: 'set', value: null } } });
 assert.deepEqual(diff({ examination: { trauma: null } }, submit(await render({ content: { examination: { trauma: null } } }))), { ok: true, fields: {} });
 assert.deepEqual(diff({}, submit(await render({ content: {} }))), { ok: true, fields: {} });
 assert.deepEqual(diff({ examination: { trauma: true } }, submit(await render({ content: { examination: { trauma: true } } }), { 'examination.trauma': 'false' })), { ok: true, fields: { 'examination.trauma': { state: 'set', value: false } } });
});

test('[S1] zero and empty integer: 0 is a value, empty clears to null, and absent or null stay untouched when left empty', async () => {
 const five = { pain: { intensity: 5 } };
 assert.deepEqual(diff(five, submit(await render({ content: five }), { 'pain.intensity': '0' })), { ok: true, fields: { 'pain.intensity': { state: 'set', value: 0 } } });
 assert.deepEqual(diff(five, submit(await render({ content: five }), { 'pain.intensity': '' })), { ok: true, fields: { 'pain.intensity': { state: 'set', value: null } } });
 assert.deepEqual(diff({ pain: { intensity: null } }, submit(await render({ content: { pain: { intensity: null } } }))), { ok: true, fields: {} });
 assert.deepEqual(diff({}, submit(await render({ content: {} }))), { ok: true, fields: {} });
 assert.deepEqual(diff(sample, submit(await render({ content: sample }))), { ok: true, fields: {} }, 'zero stays zero when untouched');
});

test('[S1] empty text: absent, null and empty stay untouched; clearing non-empty text sets null', async () => {
 const filled = { pain: { location: 'antes' } };
 assert.deepEqual(diff(filled, submit(await render({ content: filled }), { 'pain.location': '' })), { ok: true, fields: { 'pain.location': { state: 'set', value: null } } });
 assert.deepEqual(diff({ pain: { location: '' } }, submit(await render({ content: { pain: { location: '' } } }))), { ok: true, fields: {} });
 assert.deepEqual(diff({}, submit(await render({ content: {} }))), { ok: true, fields: {} });
});

test('[S1] an enum set value chosen as Sin elegir sets null, while absent and null remain untouched', async () => {
 assert.deepEqual(diff(sample, submit(await render({ content: sample }), { 'examination.color': '' })), { ok: true, fields: { 'examination.color': { state: 'set', value: null } } });
 assert.deepEqual(diff(sample, submit(await render({ content: sample }), { 'examination.color': 'modified' })), { ok: true, fields: { 'examination.color': { state: 'set', value: 'modified' } } });
 assert.deepEqual(diff({}, submit(await render({ content: {} }))), { ok: true, fields: {} });
});

test('[S1] emptied list sets [] from non-empty; an untouched empty or null list stays absent-equivalent and untouched', async () => {
 assert.deepEqual(diff(sample, submit(await render({ content: sample }), { 'examination.wear': [] })), { ok: true, fields: { 'examination.wear': { state: 'set', value: [] } } });
 assert.deepEqual(diff(sample, submit(await render({ content: sample }), { 'vitality.cold': ['relief'] })), { ok: true, fields: { 'vitality.cold': { state: 'set', value: ['relief'] } } });
 assert.deepEqual(diff({ examination: { edema: null } }, submit(await render({ content: { examination: { edema: null } } }))), { ok: true, fields: {} });
 assert.deepEqual(diff({ examination: { edema: null } }, submit(await render({ content: { examination: { edema: null } } }), { 'examination.edema': [] })), { ok: true, fields: {} });
 assert.deepEqual(diff({}, submit(await render({ content: {} }), { 'examination.edema': ['local'] })), { ok: true, fields: { 'examination.edema': { state: 'set', value: ['local'] } } });
});

test('[S1] hostile or missing controls are rejected instead of read as a clear', async () => {
 const clean = submit(await render({ content: sample }));
 assert.equal(diff(sample, formFrom(entriesOf(clean).filter(([name]) => name !== ENDODONTICS_FORM_MARKER))).ok, false, 'missing marker');
 assert.equal(diff(sample, formFrom(entriesOf(clean).map(([name, value]) => name === ENDODONTICS_FORM_MARKER ? [name, 'other'] : [name, value]))).ok, false, 'wrong marker');
 assert.equal(diff(sample, formFrom([...entriesOf(clean), ['teacher_observations', 'x']])).ok, false, 'teacher observations');
 assert.equal(diff(sample, formFrom([...entriesOf(clean), ['__field.pain.location', 'set']])).ok, false, 'legacy mode marker');
 assert.equal(diff(sample, formFrom([...entriesOf(clean), ['pain.unknown', 'x']])).ok, false, 'unknown name');
 assert.equal(diff(sample, formFrom([...entriesOf(clean), ['pain.location', 'duplicate']])).ok, false, 'duplicate singleton');
 for (const missing of ['pain.location', 'pain.intensity', 'examination.color']) assert.equal(diff(sample, formFrom(entriesOf(clean).filter(([name]) => name !== missing))).ok, false, `missing ${missing}`);
 assert.equal(diff(sample, formFrom(entriesOf(clean).map(([name, value]) => name === 'pain.intensity' ? [name, '01'] : [name, value]))).ok, false, 'leading zero');
 assert.equal(diff(sample, formFrom(entriesOf(clean).map(([name, value]) => name === 'pain.intensity' ? [name, '11'] : [name, value]))).ok, false, 'out of range');
 assert.equal(diff(sample, formFrom(entriesOf(clean).map(([name, value]) => name === 'pain.intensity' ? [name, '-1'] : [name, value]))).ok, false, 'negative');
 assert.equal(diff(sample, formFrom(entriesOf(clean).map(([name, value]) => name === 'examination.color' ? [name, 'bogus'] : [name, value]))).ok, false, 'enum outside options');
 assert.equal(diff({}, formFrom([[ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION], ['examination.trauma', 'maybe']])).ok, false, 'answer outside values');
 assert.equal(diff({}, formFrom([[ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION], ['examination.wear', 'bogus']])).ok, false, 'list outside options');
 assert.equal(diff({}, formFrom([[ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION], ['examination.wear', 'erosion'], ['examination.wear', 'erosion']])).ok, false, 'duplicate list value');
 assert.equal(diff({}, formFrom([[ENDODONTICS_FORM_MARKER, ENDODONTICS_FORM_VERSION], ['examination.trauma', 'true'], ['examination.trauma', 'false']])).ok, false, 'duplicate answer');
 assert.equal(diff({ pain: { intensity: 42 } }, clean).ok, false, 'invalid snapshot');
 assert.equal(diff(sample, 'not form data').ok, false, 'non form data');
});

test('[S1][S2] a read-only render disables every control, so a disabled submission submits nothing and is rejected', async () => {
 const markup = await render({ content: sample, editable: false });
 assert.equal(/\sdisabled/.test(markup.match(/<fieldset\b[^>]*>/)[0]), true);
 const data = submit(markup, { 'pain.location': 'intento' });
 assert.deepEqual(entriesOf(data), []);
 assert.equal(diff(sample, data).ok, false);
});

test('[S1][S2] replacing with the diff keeps teacher observations, unknown keys and untouched values', async () => {
 const edits = diff(sample, submit(await render({ content: sample }), { 'pain.intensity': '0', 'examination.trauma': 'true' }));
 assert.equal(edits.ok, true);
 const next = replaceEndodonticsEditorContent(sample, edits.fields);
 assert.equal(next.ok, true);
 assert.equal(next.content.teacher_observations, sample.teacher_observations);
 assert.equal(next.content.legacy_note, sample.legacy_note);
 assert.equal(next.content.pain.location, null);
 assert.equal(next.content.examination.trauma, true);
 assert.deepEqual(next.content.examination.wear, ['erosion']);
 assert.equal(createEndodonticsEditorContent(sample).ok, true);
});
