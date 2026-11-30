import assert from 'node:assert/strict';
import test from 'node:test';
import {
 createEndodonticsTreatmentReportFieldDescriptors,
} from '../src/pods/endodontics-draft/treatment-report-fields.ts';
import { convertEndodonticsTreatmentReportFormData } from '../src/pods/endodontics-draft/treatment-report-form.ts';

const descriptor = (path) => createEndodonticsTreatmentReportFieldDescriptors().find((field) => field.path === path);
const form = (entries) => {
 const data = new FormData();
 for (const [name, value] of entries) data.append(name, value);
 return data;
};

test('T2 declarative fields cover report text, integer, checklist and repeatable-row schema', () => {
 const fields = createEndodonticsTreatmentReportFieldDescriptors();
 assert.ok(Object.isFrozen(fields));
 assert.ok(fields.every(Object.isFrozen));
 assert.deepEqual(descriptor('session_count'), { path: 'session_count', label: 'Número de sesiones', kind: 'integer', nullable: true, min: 0, max: Number.MAX_SAFE_INTEGER, group: 'general' });
 assert.equal(descriptor('treated_teeth').kind, 'repeatable-text');
 assert.equal(descriptor('technique_checklists.irrigants.selected').kind, 'checkboxes');
 assert.deepEqual(descriptor('technique_checklists.irrigants.selected').options, ['sodium_hypochlorite', 'detergent', 'edta', 'hydrogen_peroxide', 'chlorhexidine', 'lime_water']);
 assert.equal(descriptor('technique_checklists.irrigants.selected').choices[0].label, 'Hipoclorito de sodio');
 assert.deepEqual(descriptor('canal_measurements').columns.slice(0, 11).map((column) => column.path), [
  'tooth', 'canal', 'reference_point', 'real_tooth_length', 'real_working_length', 'apical_patency_instrument', 'initial_instrument', 'memory_instrument', 'final_instrument', 'main_gutta_percha', 'accessory_gutta_percha',
 ]);
 assert.deepEqual(descriptor('canal_measurements').columns[11].options, ['canal_entry', 'apex_mm']);
});

test('only the three API-supported irrigants have percentage controls', () => {
 const prefix = 'technique_checklists.irrigants.percentages.';
 for (const key of ['sodium_hypochlorite', 'edta', 'chlorhexidine']) {
  const path = `${prefix}${key}`;
  assert.equal(descriptor(path)?.kind, 'text');
  assert.deepEqual(convertEndodonticsTreatmentReportFormData(form([[`__field.${path}`, 'set'], [path, '2%']])),
   { ok: true, fields: { [path]: { state: 'set', value: '2%' } } });
 }
 for (const key of ['detergent', 'hydrogen_peroxide', 'lime_water']) {
  const path = `${prefix}${key}`;
  assert.equal(descriptor(path), undefined);
  assert.equal(convertEndodonticsTreatmentReportFormData(form([[`__field.${path}`, 'set'], [path, '2%']])).ok, false);
 }
});

test('T2 FormData conversion preserves untouched, null, empty text and zero distinctly', () => {
 const result = convertEndodonticsTreatmentReportFormData(form([
  ['__field.diagnosis', 'set'], ['diagnosis', ''],
  ['__field.treatment_plan', 'null'],
  ['__field.session_count', 'set'], ['session_count', '0'],
 ]));
 assert.deepEqual(result, { ok: true, fields: {
  diagnosis: { state: 'set', value: '' },
  treatment_plan: { state: 'set', value: null },
  session_count: { state: 'set', value: 0 },
 }});
});

test('T2 FormData conversion retains native repeated checkbox values and sparse repeated rows', () => {
 const result = convertEndodonticsTreatmentReportFormData(form([
  ['__field.technique_checklists.instrumentation_technique.selected', 'set'],
  ['technique_checklists.instrumentation_technique.selected', 'manual'],
  ['technique_checklists.instrumentation_technique.selected', 'hybrid'],
  ['__field.canal_measurements.0.tooth', 'set'], ['canal_measurements.0.tooth', '16'],
  ['__field.canal_measurements.0.real_working_length', 'set'], ['canal_measurements.0.real_working_length', '0'],
  ['__field.canal_measurements.1.canal', 'set'], ['canal_measurements.1.canal', 'MB1'],
 ]));
 assert.deepEqual(result, { ok: true, fields: {
  'technique_checklists.instrumentation_technique.selected': { state: 'set', value: ['manual', 'hybrid'] },
  'canal_measurements.0.tooth': { state: 'set', value: '16' },
  'canal_measurements.0.real_working_length': { state: 'set', value: '0' },
  'canal_measurements.1.canal': { state: 'set', value: 'MB1' },
 }});
});

test('T2 marked empty checklists clear explicitly while an entirely absent form leaves every field untouched', () => {
 assert.deepEqual(convertEndodonticsTreatmentReportFormData(form([
  ['__field.technique_checklists.irrigants.selected', 'set'],
 ])), { ok: true, fields: { 'technique_checklists.irrigants.selected': { state: 'set', value: [] } } });
 assert.deepEqual(convertEndodonticsTreatmentReportFormData(form([])), { ok: true, fields: {} });
});

test('T2 rejects malformed names, duplicate singleton controls, invalid integers and unknown checklist values', () => {
 const invalid = [
  [['__field.session_count', 'set'], ['session_count', '01']],
  [['__field.session_count', 'set'], ['session_count', '-1']],
  [['__field.session_count', 'set'], ['session_count', '9007199254740992']],
  [['__field.diagnosis', 'set'], ['diagnosis', 'a'], ['diagnosis', 'b']],
  [['__field.technique_checklists.instrumentation_technique.selected', 'set'], ['technique_checklists.instrumentation_technique.selected', 'unknown']],
  [['__field.canal_measurements.64.tooth', 'set'], ['canal_measurements.64.tooth', '16']],
  [['__field.treated_teeth.0', 'set'], ['treated_teeth.0', ''], ['__field.treated_teeth.8', 'set'], ['treated_teeth.8', '17']],
  [['__field.diagnosis', 'set'], ['diagnosis', '\u0000']],
  [['__field.__proto__', 'set'], ['__proto__', 'polluted']],
 ];
 for (const entries of invalid) assert.equal(convertEndodonticsTreatmentReportFormData(form(entries)).ok, false, JSON.stringify(entries));
});

test('T2 rejects invalid FormData structure rather than returning a partial destructive replacement', () => {
 assert.equal(convertEndodonticsTreatmentReportFormData(form([['diagnosis', 'unmarked']])).ok, false);
 assert.equal(convertEndodonticsTreatmentReportFormData(form([['__field.diagnosis', 'null'], ['diagnosis', 'conflict']])).ok, false);
 assert.equal(convertEndodonticsTreatmentReportFormData({ diagnosis: 'arbitrary client JSON' }).ok, false);
 assert.equal(convertEndodonticsTreatmentReportFormData(form([['__field.canal_measurements.0.tooth', 'set'], ['canal_measurements.1.tooth', '16']])).ok, false);
});
