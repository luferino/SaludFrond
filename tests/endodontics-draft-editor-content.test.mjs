import assert from 'node:assert/strict';
import test from 'node:test';
import { createEndodonticsEditorContent, replaceEndodonticsEditorContent } from '../src/pods/endodontics-draft/editor-content.ts';

const original = {
 tooth_or_region: '', teacher_observations: null, untouched_extension: { keep: false, count: 0 },
 pain: { intensity: 0, location: null, distribution: 'diffuse', extension: ['keep'] },
 examination: { trauma: false, edema: [], private_extension: '' },
 vitality: { cold: [], cavity_test: null }, radiography: { chamber: [], notes: '' },
 probable_diagnosis: [], proposed_plan: [],
};

test('editor model exposes only editable known fields and retains original complete content', () => {
 const model = createEndodonticsEditorContent(original);
 assert.equal(model.ok, true);
 assert.deepEqual(model.content, original);
 assert.equal(model.fields['teacher_observations'], undefined);
 assert.deepEqual(model.fields['pain.intensity'], { state: 'untouched' });
 assert.deepEqual(model.fields['tooth_or_region'], { state: 'untouched' });
});

test('complete replacement changes only explicitly set allowed fields and preserves absence and falsy values', () => {
 const result = replaceEndodonticsEditorContent(original, {
  'pain.intensity': { state: 'set', value: 0 },
  'pain.location': { state: 'set', value: '' },
  'examination.trauma': { state: 'set', value: false },
  'vitality.cold': { state: 'set', value: [] },
  'tooth_or_region': { state: 'set', value: null },
  'pain.distribution': { state: 'untouched' },
 });
 assert.equal(result.ok, true);
 assert.deepEqual(result.content, { ...original, tooth_or_region: null,
  pain: { ...original.pain, intensity: 0, location: '' },
  examination: original.examination, vitality: original.vitality,
 });
 assert.equal(Object.hasOwn(result.content.pain, 'not_present'), false);
 assert.equal(result.content.teacher_observations, null);
 assert.deepEqual(result.content.untouched_extension, { keep: false, count: 0 });
});

test('validates known schemas and rejects unknown edit paths and malformed content safely', () => {
 for (const invalid of [
  { 'pain.intensity': { state: 'set', value: 11 } },
  { 'pain.distribution': { state: 'set', value: 'local' } },
  { 'examination.edema': { state: 'set', value: ['local', 'local'] } },
  { 'vitality.cold': { state: 'set', value: null } },
  { 'tooth_or_region': { state: 'set', value: '\u0000' } },
  { 'pain.typo': { state: 'set', value: '' } },
  { 'teacher_observations': { state: 'set', value: 'edit' } },
  { 'pain.intensity': { state: 'set', value: undefined } },
 ]) {
  const result = replaceEndodonticsEditorContent(original, invalid);
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.equal(JSON.stringify(result).includes('teacher_observations'), false);
 }
 for (const invalidContent of [null, [], { pain: [] }, { pain: { intensity: '0' } }]) {
  const result = createEndodonticsEditorContent(invalidContent);
  assert.equal(result.ok, false);
 }
});

test('covers nested answer, enum, list nullability, and exact accepted field families', () => {
 const valid = {
  patient_history: { cardiovascular: null, physician_phone: '', infectious_detail: 'ok' },
  complaint: { dental_trauma: false, expectations: '' },
  pain: { trigger: 'spontaneous', duration: 'short', pattern: 'continuous', distribution: 'localized' },
  examination: { trauma: null, tooth_structure: 'fractured', edema: ['mucosal'], fistula: null, wear: ['attrition'], edema_evolution: 'evolved' },
  vitality: { anesthesia_test: false, heat: ['stimulus', 'relief'] },
  radiography: { chamber: ['normal_wide'], canals: ['incomplete_rhizogenesis'], periapical: ['condensing_osteitis'] },
 };
 assert.equal(createEndodonticsEditorContent(valid).ok, true);
 for (const bad of [
  { patient_history: { cardiovascular: 'yes' } }, { examination: { edema: ['local', 'local'] } },
  { vitality: { cold: null } }, { radiography: { canals: null } }, { pain: { intensity: 1.5 } },
  { examination: null }, { pain: { location: '\ud800' } },
 ]) assert.equal(createEndodonticsEditorContent(bad).ok, false);
});

test('covers exact backend lists and text Unicode code-point limit', () => {
 const accepted = createEndodonticsEditorContent({ pain: { intensity: null }, probable_diagnosis: ['other'], proposed_plan: ['other'], examination: { edema: null } });
 assert.equal(accepted.ok, true);
 assert.equal(replaceEndodonticsEditorContent({}, { diagnosis_other_text: { state: 'set', value: '😀'.repeat(4000) } }).ok, true);
 assert.equal(replaceEndodonticsEditorContent({}, { diagnosis_other_text: { state: 'set', value: '😀'.repeat(4001) } }).ok, false);
 for (const [path, value] of [['probable_diagnosis', ['other', 'other']], ['proposed_plan', ['unlisted']], ['examination.edema', ['local', 'bogus']], ['pain.duration', 'shorter']]) {
  assert.equal(replaceEndodonticsEditorContent({}, { [path]: { state: 'set', value } }).ok, false, path);
 }
});
