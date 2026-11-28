import assert from 'node:assert/strict';
import test from 'node:test';
import { createEndodonticsEditorFieldDescriptors } from '../src/pods/endodontics-draft/editor-content.ts';
import { convertEndodonticsFormFields } from '../src/pods/endodontics-draft/editor-form.ts';

test('field descriptors expose safe readonly schema metadata in stable grouped order', () => {
 const fields = createEndodonticsEditorFieldDescriptors();
 assert.ok(Object.isFrozen(fields));
 assert.ok(fields.every(Object.isFrozen));
 assert.equal(fields.some((field) => field.path === 'teacher_observations'), false);
 assert.deepEqual(fields.find((field) => field.path === 'pain.intensity'), {
  path: 'pain.intensity', kind: 'integer', nullable: true, min: 0, max: 10, order: fields.findIndex((field) => field.path === 'pain.intensity'), group: 'pain',
 });
 assert.deepEqual(fields.find((field) => field.path === 'vitality.cold').options, ['relief', 'stimulus']);
 assert.equal(fields.find((field) => field.path === 'vitality.cold').group, 'vitality');
});

test('typed field markers distinguish omission, null, false, zero, empty text and empty list', () => {
 const result = convertEndodonticsFormFields({
  markers: { '__field.pain.intensity': 'set', '__field.pain.location': 'null', '__field.examination.trauma': 'set', '__field.tooth_or_region': 'set', '__field.probable_diagnosis': 'set' },
  values: { 'pain.intensity': 0, 'examination.trauma': false, 'tooth_or_region': '', 'probable_diagnosis': [] },
 });
 assert.deepEqual(result, { ok: true, fields: {
  'pain.intensity': { state: 'set', value: 0 }, 'pain.location': { state: 'set', value: null },
  'examination.trauma': { state: 'set', value: false }, 'tooth_or_region': { state: 'set', value: '' },
  'probable_diagnosis': { state: 'set', value: [] },
 }});
});

test('native FormData wire preserves omitted fields and decodes scalar and repeated list values', () => {
 const data = new FormData();
 data.append('__field.pain.intensity', 'set'); data.append('pain.intensity', '0');
 data.append('__field.pain.location', 'null');
 data.append('__field.examination.trauma', 'set');
 data.append('__field.tooth_or_region', 'set'); data.append('tooth_or_region', '');
 data.append('__field.probable_diagnosis', 'set');
 data.append('__field.vitality.cold', 'set'); data.append('vitality.cold', 'relief'); data.append('vitality.cold', 'stimulus');
 const result = convertEndodonticsFormFields(data);
 assert.deepEqual(result, { ok: true, fields: {
  'pain.intensity': { state: 'set', value: 0 }, 'pain.location': { state: 'set', value: null },
  'examination.trauma': { state: 'set', value: false }, 'tooth_or_region': { state: 'set', value: '' },
  'probable_diagnosis': { state: 'set', value: [] }, 'vitality.cold': { state: 'set', value: ['relief', 'stimulus'] },
 }});
});

test('rejects hostile names, duplicate singleton, malformed markers/values and arrays on scalar fields', () => {
 const invalid = [
  { markers: { '__field.__proto__': 'set' }, values: {} },
  { markers: { '__field.teacher_observations': 'set' }, values: { teacher_observations: 'x' } },
  { markers: { '__field.pain.location': 'set' }, values: { 'pain.location': ['a', 'b'] } },
  { markers: { '__field.pain.intensity': 'set' }, values: { 'pain.intensity': '01' } },
  { markers: { '__field.pain.intensity': 'set', '__field.pain.location': 'set' }, values: { 'pain.intensity': 1 } },
  { markers: { '__field.pain.location': 'set' }, values: {} },
  { markers: { '__field.pain.location': 'null' }, values: { 'pain.location': 'unexpected' } },
 ];
 for (const input of invalid) assert.equal(convertEndodonticsFormFields(input).ok, false);
 const duplicate = new FormData(); duplicate.append('__field.pain.location', 'set'); duplicate.append('pain.location', 'a'); duplicate.append('pain.location', 'b');
 assert.equal(convertEndodonticsFormFields(duplicate).ok, false);
});
