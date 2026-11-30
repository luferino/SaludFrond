import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

test('initial report values are captured before the editor controls are enabled', async () => {
 const source = await readFile(new URL(`../${adapterPath}`, import.meta.url), 'utf8');
 const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const editor = { disabled: true };
 const control = { get value() { assert.equal(editor.disabled, true); return 'guardado'; } };
 const form = { querySelectorAll: (selector) => selector === '[data-report-path]' ? [control] : [], addEventListener() {} };
 const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: (selector) => selector === '[data-report-edit-controls]' ? [editor] : [] };
 const exports = {};
 vm.runInNewContext(js, { exports });
 exports.initializeTreatmentReportForm(root);
 assert.equal(editor.disabled, false);
});

const adapterPath = 'src/pods/endodontics-draft/treatment-report-browser-form.ts';

async function loadAdapter() {
 const source = await readFile(new URL(`../${adapterPath}`, import.meta.url), 'utf8');
 const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}) });
 return { source, exports, js };
}

test('nested canal paths resolve saved obturation values through own properties', async () => {
 const { exports } = await loadAdapter();
 assert.equal(typeof exports.readTreatmentReportValue, 'function');
 const row = { obturation_cut: { option: 'apex_mm', apex_mm: 2 }, inherited: Object.create({ hidden: 'no' }) };
 assert.equal(exports.readTreatmentReportValue(row, 'obturation_cut.option'), 'apex_mm');
 assert.equal(exports.readTreatmentReportValue(row, 'obturation_cut.apex_mm'), 2);
 assert.equal(exports.readTreatmentReportValue(row, 'inherited.hidden'), undefined);
});

test('append availability honors original slot bound even after a row is marked for removal', async () => {
 const { source, exports } = await loadAdapter();
 assert.equal(exports.canAppendTreatmentReportRow(8, 0, 8), false);
 assert.equal(exports.canAppendTreatmentReportRow(7, 0, 8), true);
 assert.equal(exports.canAppendTreatmentReportRow(7, 1, 8), false);
 assert.match(source, /Guardá la eliminación antes de agregar otro elemento/);
});

test('enum and nullable integer blanking emits null, while untouched blanks and empty text remain distinct', async () => {
 const { js } = await loadAdapter();
 class Control { constructor(name, value, original, tagName, type = 'text') { this.name = name; this.value = value; this.tagName = tagName; this.type = type; this.disabled = false; this.dataset = { reportPath: name, reportKind: 'text', reportOriginal: JSON.stringify(original), reportNullable: 'true' }; } }
 for (const control of [
  new Control('canal_measurements.0.obturation_cut.option', 'apex_mm', { state: 'value', value: 'apex_mm' }, 'SELECT'),
  new Control('session_count', '2', { state: 'value', value: 2 }, 'INPUT', 'number'),
 ]) {
  const handlers = {};
  const form = { querySelectorAll: () => [control], addEventListener: (type, handler) => { handlers[type] = handler; } };
  const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: () => [] };
  const exports = {};
  vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Control });
  exports.initializeTreatmentReportForm(root);
  control.value = '';
  const data = new FormData();
  data.append(control.name, '');
  handlers.formdata({ formData: data });
  assert.deepEqual([...data.entries()], [[`__field.${control.name}`, 'null']]);
 }
});

test('pending nullable clears use control identity, cancel on edit, and do not use dashed dataset keys', async () => {
 const { js } = await loadAdapter();
 class Input { constructor() { this.name = 'access_procedures.access_cavity_preparation.high_speed_bur'; this.value = 'Fresa 1'; this.disabled = false; this.dataset = { reportPath: this.name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'value', value: 'Fresa 1' }) }; } }
 const control = new Input(); const handlers = {}; let clear;
 const button = { dataset: { clearPath: control.name }, addEventListener: (_type, handler) => { clear = handler; } };
 const form = { querySelectorAll: () => [control], addEventListener: (type, handler) => { handlers[type] = handler; } };
 const dataset = new Proxy({ editable: 'true' }, {
  set(target, key, value) { if (typeof key === 'string' && /-[a-z]/.test(key)) throw new SyntaxError(`invalid DOMStringMap property: ${key}`); target[key] = value; return true; },
  deleteProperty(target, key) { if (typeof key === 'string' && /-[a-z]/.test(key)) throw new SyntaxError(`invalid DOMStringMap property: ${key}`); return delete target[key]; },
 });
 const root = { dataset, closest: () => form, querySelectorAll: (selector) => selector === '[data-clear-path]' ? [button] : [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input });
 exports.initializeTreatmentReportForm(root);
 clear();
 control.value = 'Fresa corregida';
 handlers.input({ target: control });
 const data = new FormData(); data.append(control.name, control.value);
 handlers.formdata({ formData: data });
 assert.deepEqual([...data.entries()], [[`__field.${control.name}`, 'set'], [control.name, 'Fresa corregida']]);
});

test('a removed cleared row cannot transfer its null intent to a reindexed surviving row', async () => {
 const { js } = await loadAdapter();
 class Input { constructor(index, value) { this.name = `canal_measurements.${index}.canal`; this.value = value; this.disabled = false; this.dataset = { reportPath: this.name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'value', value }) }; } }
 const removed = new Input(2, 'MB1');
 const survivor = new Input(3, 'MB2');
 const controls = [removed, survivor]; const handlers = {}; let clear;
 const button = { dataset: { clearPath: removed.name }, addEventListener: (_type, handler) => { clear = handler; } };
 const form = { querySelectorAll: () => controls, addEventListener: (type, handler) => { handlers[type] = handler; } };
 const dataset = new Proxy({ editable: 'true' }, {
  set(target, key, value) { if (typeof key === 'string' && /-[a-z]/.test(key)) throw new SyntaxError(); target[key] = value; return true; },
  deleteProperty(target, key) { if (typeof key === 'string' && /-[a-z]/.test(key)) throw new SyntaxError(); return delete target[key]; },
 });
 const root = { dataset, closest: () => form, querySelectorAll: (selector) => selector === '[data-clear-path]' ? [button] : [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input });
 exports.initializeTreatmentReportForm(root);
 clear();
 controls.splice(0, 1);
 survivor.name = 'canal_measurements.2.canal';
 survivor.dataset.reportPath = survivor.name;
 const data = new FormData(); data.append(survivor.name, survivor.value);
 handlers.formdata({ formData: data });
 assert.deepEqual([...data.entries()], []);
});

test('browser-normalized textarea and single-line defaults omit unchanged stored CRLF, CR, and consumed initial LF', async () => {
 const { js } = await loadAdapter();
 class Input {
  constructor(name, value, wireValue) {
   this.name = name; this.value = value; this.type = 'text'; this.tagName = 'INPUT'; this.disabled = false;
   this.dataset = { reportPath: name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'value', value: wireValue }) };
  }
 }
 class Textarea {
  constructor(name, domValue, wireValue) {
   this.name = name; this.value = domValue; this.defaultValue = domValue; this.tagName = 'TEXTAREA'; this.type = 'textarea'; this.disabled = false;
   this.dataset = { reportPath: name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'value', value: wireValue }) };
  }
 }
 const changed = new Input('diagnosis', 'before', 'before');
 const changedTextarea = new Textarea('radiography_notes', 'previo', 'previo');
 const controls = [
  changed,
  changedTextarea,
  new Textarea('treatment_plan', 'uno\ndos', 'uno\r\ndos'),
  new Textarea('observations', 'uno\ndos', 'uno\rdos'),
  // The HTML parser consumes the first LF in textarea content; defaultValue/value reflect the rendered DOM value.
  new Textarea('accidents', 'inicial', '\ninicial'),
  new Input('access_procedures.other.other', 'ab', 'a\r\nb'),
 ];
 const handlers = {};
 const form = { querySelectorAll: (selector) => selector.includes('data-report-path') ? controls : [], addEventListener: (type, handler) => { handlers[type] = handler; } };
 const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: () => [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input, HTMLTextAreaElement: Textarea });
 exports.initializeTreatmentReportForm(root);
 changed.value = 'edited';
 changedTextarea.value = 'editado\ntexto';
 const data = new FormData();
 data.append('diagnosis', 'edited');
 data.append('radiography_notes', 'editado\r\ntexto');
 data.append('treatment_plan', 'uno\r\ndos');
 data.append('observations', 'uno\r\ndos');
 data.append('accidents', 'inicial');
 data.append('access_procedures.other.other', 'ab');
 handlers.formdata({ formData: data });
 assert.deepEqual([...data.entries()], [
  ['__field.diagnosis', 'set'], ['diagnosis', 'edited'],
  ['__field.radiography_notes', 'set'], ['radiography_notes', 'editado\r\ntexto'],
 ]);
});

test('editable browser adapter emits only changed paths and preserves untouched empty, zero, arrays, and CRLF', async () => {
 const { js } = await loadAdapter();
 class Input { constructor(name, value, original, kind = 'text', checked = false) { this.name = name; this.value = value; this.type = kind === 'checkboxes' ? 'checkbox' : 'text'; this.checked = checked; this.disabled = false; this.dataset = { reportPath: name, reportKind: kind, reportOriginal: JSON.stringify(original) }; } }
 const controls = [
  new Input('diagnosis', 'original', { state: 'value', value: 'original' }),
  new Input('treatment_plan', '', { state: 'value', value: '' }),
  new Input('accidents', 'accidente previo', { state: 'value', value: 'accidente previo' }),
  new Input('session_count', '0', { state: 'value', value: 0 }),
  new Input('observations', 'línea 1\r\nlínea 2', { state: 'value', value: 'línea 1\r\nlínea 2' }),
  new Input('technique_checklists.irrigants.selected', 'edta', { state: 'value', value: ['edta'] }, 'checkboxes', true),
  new Input('technique_checklists.irrigants.selected', 'sodium_hypochlorite', { state: 'value', value: ['edta'] }, 'checkboxes', false),
 ];
 const handlers = {};
 const form = { querySelectorAll: (selector) => selector.includes('data-report-path') ? controls : [], addEventListener: (type, handler) => { handlers[type] = handler; } };
 const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: () => [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input });
 exports.initializeTreatmentReportForm(root);
 controls[0].value = 'changed';
 controls[2].value = '';
 const data = new FormData();
 for (const control of controls) { if (control.type !== 'checkbox' || control.checked) data.append(control.name, control.value); }
 handlers.formdata({ formData: data });
 assert.deepEqual([...data.entries()], [
  ['__field.diagnosis', 'set'], ['diagnosis', 'changed'],
  ['__field.accidents', 'set'], ['accidents', ''],
 ]);
});

test('sparse markers for two appended canal rows are emitted in increasing index order', async () => {
 const { js } = await loadAdapter();
 class Input { constructor(name, value) { this.name = name; this.value = value; this.disabled = false; this.type = 'text'; this.dataset = { reportPath: name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'missing' }) }; } }
 const controls = [
  new Input('canal_measurements.4.canal', ''),
  new Input('canal_measurements.4.tooth', ''),
  new Input('canal_measurements.3.canal', ''),
  new Input('canal_measurements.3.tooth', ''),
 ];
 const handlers = {};
 const form = { querySelectorAll: (selector) => selector.includes('data-report-path') ? controls : [], addEventListener: (type, handler) => { handlers[type] = handler; } };
 const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: () => [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input });
 exports.initializeTreatmentReportForm(root);
 controls[0].value = 'MB2'; controls[1].value = '16';
 controls[2].value = 'MB1'; controls[3].value = '16';
 const data = new FormData();
 for (const control of controls) data.append(control.name, control.value);
 handlers.formdata({ formData: data });
 const markerIndices = [...data.keys()].filter((name) => name.startsWith('__field.canal_measurements.'))
  .map((name) => Number(name.match(/canal_measurements\.(\d+)/)[1]));
 assert.deepEqual(markerIndices, [3, 3, 4, 4]);
});

test('nullable clear emits a null marker and no native value', async () => {
 const { js } = await loadAdapter();
 class Input { constructor() { this.name = 'treatment_plan'; this.value = 'texto'; this.disabled = false; this.dataset = { reportPath: this.name, reportKind: 'text', reportOriginal: JSON.stringify({ state: 'value', value: 'texto' }) }; } }
 const control = new Input(); const handlers = {}; let clear;
 const form = { querySelectorAll: () => [control], addEventListener: (type, handler) => { handlers[type] = handler; } };
 const root = { dataset: { editable: 'true' }, closest: () => form, querySelectorAll: (selector) => selector === '[data-clear-path]' ? [{ dataset: { clearPath: 'treatment_plan' }, addEventListener: (_type, handler) => { clear = handler; } }] : [] };
 const exports = {};
 vm.runInNewContext(js, { exports, require: () => ({}), HTMLInputElement: Input });
 exports.initializeTreatmentReportForm(root);
 clear();
 const data = new FormData(); data.append('treatment_plan', '');
 handlers.formdata({ formData: data });
 assert.deepEqual([...data.entries()], [['__field.treatment_plan', 'null']]);
});
