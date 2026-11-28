/** Standalone, non-clinical editor model and lossless replacement codec. */
export type FieldEdit<T = unknown> = { state: 'untouched' } | { state: 'set'; value: T };
export type EditorResult<T> = { ok: true; content: T; fields?: Record<string, FieldEdit> } | { ok: false; error: string };

export type EditorFieldDescriptor = Readonly<{
 path: string;
 kind: 'text' | 'answer' | 'enum' | 'list' | 'integer';
 nullable: boolean;
 options?: readonly string[];
 min?: number;
 max?: number;
 order: number;
 group: string;
}>;
type Rule = { nullable?: boolean } & (
 | { kind: 'text' }
 | { kind: 'answer' }
 | { kind: 'enum'; values: readonly string[] }
 | { kind: 'list'; values: readonly string[] }
 | { kind: 'integer'; min: number; max: number }
);
const text: Rule = { kind: 'text', nullable: true };
const answer: Rule = { kind: 'answer', nullable: true };
const list = (values: string[], nullable = false): Rule => ({ kind: 'list', values, nullable });
const enumeration = (values: string[]): Rule => ({ kind: 'enum', values, nullable: true });
const fields: Record<string, Rule> = Object.create(null);
const add = (prefix: string, names: string, rule: Rule) => { for (const name of names.split(' ')) fields[prefix ? `${prefix}.${name}` : name] = rule; };
const diagnosis = 'normal_pulp_prosthetic_aesthetic reversible_pulpitis_pulpal_wound reversible_pulpitis_inflammatory reversible_pulpitis_incipient irreversible_pulpitis_acute irreversible_pulpitis_acute_abscessed irreversible_pulpitis_chronic_ulcerated irreversible_pulpitis_hyperplastic mortified_pulp_necrosis mortified_pulp_gangrene acute_apical_periodontitis acute_dento_alveolar_abscess_initial acute_dento_alveolar_abscess_evolving acute_dento_alveolar_abscess_evolved chronic_abscess_fistula probable_cyst probable_granuloma chronic_process_exacerbation apical_scar prior_treatment_failure iatrogenesis other'.split(' ');
const plan = 'deep_caries_treatment indirect_pulp_protection direct_pulp_protection intentional_extirpation pulpotomy partial_biopulpectomy total_biopulpectomy necropulpectomy apexogenesis apexification retreatment paraendodontic_surgery clinical_control radiographic_control referral other'.split(' ');
const chamber = 'normal_wide narrow calcified calculus filled decayed absent destroyed'.split(' ');
const canals = 'normal_wide narrow internal_resorption external_resorption fully_filled partly_filled incomplete_rhizogenesis osteosclerosis'.split(' ');
const periapical = 'normal widened_ligament_space hypercementosis periapical_bone_resorption diffuse_rarefaction circumscribed_rarefaction condensing_osteitis'.split(' ');
add('', 'tooth_or_region diagnosis_other_text plan_other_text teacher_observations', text);
add('patient_history', 'current_treatment medication medication_allergy recent_hospitalization previous_operation cardiovascular hematologic neurologic respiratory gastrointestinal endocrine urinary musculoskeletal eye_ear_nose_throat social infectious', answer);
add('patient_history', 'responsible_physician physician_phone general_health current_treatment_reason medication_name_reason allergy_detail hospitalization_reason last_medical_exam blood_pressure operation_reason smoking_years cigarettes_per_day alcohol_type alcohol_amount_per_day other_habits drugs_type drug_dependency cardiovascular_detail hematologic_detail neurologic_detail respiratory_detail gastrointestinal_detail endocrine_detail urinary_detail musculoskeletal_detail eye_ear_nose_throat_detail social_detail infectious_detail', text);
add('complaint', 'prior_anesthesia_reaction treatment_trauma prior_endodontic_treatment dental_trauma', answer);
add('complaint', 'chief_complaint reason_for_treatment pain_location onset provoking_factor relieving_factor frequency time_since_onset expectations', text);
add('pain', 'location onset provoking_factor relieving_factor frequency time_since_onset', text);
fields['pain.intensity'] = { kind: 'integer', min: 0, max: 10, nullable: true };
fields['pain.distribution'] = enumeration(['localized', 'diffuse']);
fields['pain.trigger'] = enumeration(['provoked', 'spontaneous']);
fields['pain.duration'] = enumeration(['short', 'long']);
fields['pain.pattern'] = enumeration(['intermittent', 'continuous']);
add('examination', 'protective_material trauma periodontal_pocket coronal_palpation periapical_palpation coronal_percussion periapical_percussion vertical_mobility horizontal_mobility atm_pain mouth_opening_pain midline_deviation', answer);
add('examination', 'protective_material_type pocket_depth observations', text);
for (const [key, values] of Object.entries({ tooth_structure: 'intact decayed restored fractured', color: 'normal modified', caries_depth: 'shallow medium deep', restorative_material: 'amalgam resin other', hygiene: 'good regular poor', edema_evolution: 'evolving absent evolved' })) fields[`examination.${key}`] = enumeration(values.split(' '));
add('examination', 'edema', list(['local', 'diffuse', 'mucosal', 'cutaneous'], true));
add('examination', 'fistula', list(['intraoral', 'extraoral'], true));
add('examination', 'wear', list(['erosion', 'abrasion', 'attrition'], true));
add('vitality', 'cavity_test anesthesia_test', answer);
add('vitality', 'observations', text);
for (const key of ['cold', 'heat', 'electric']) fields[`vitality.${key}`] = list(['relief', 'stimulus']);
add('radiography', 'notes', text);
add('radiography', 'chamber', list(chamber));
add('radiography', 'canals', list(canals));
add('radiography', 'periapical', list(periapical));
fields.probable_diagnosis = list(diagnosis);
fields.proposed_plan = list(plan);
const editablePaths = Object.keys(fields).filter((path) => path !== 'teacher_observations');
const fieldDescriptors: readonly EditorFieldDescriptor[] = Object.freeze(editablePaths.map((path, order) => {
 const rule = fields[path];
 const descriptor: EditorFieldDescriptor = {
  path, kind: rule.kind, nullable: rule.nullable === true, order,
  group: path.includes('.') ? path.split('.')[0] : 'general',
  ...('values' in rule ? { options: Object.freeze([...rule.values]) } : {}),
  ...(rule.kind === 'integer' ? { min: rule.min, max: rule.max } : {}),
 };
 return Object.freeze(descriptor);
}));

/** Read-only metadata derived from the codec schema; non-editable observations are omitted. */
export function createEndodonticsEditorFieldDescriptors(): readonly EditorFieldDescriptor[] { return fieldDescriptors; }

function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function safeJson(value: unknown, seen = new Set<object>()): boolean {
 if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
 if (typeof value === 'number') return Number.isFinite(value);
 if (typeof value !== 'object' || seen.has(value)) return false;
 seen.add(value);
 const valid = Array.isArray(value) ? value.every((item) => safeJson(item, seen)) : record(value) && Object.values(value).every((item) => safeJson(item, seen));
 seen.delete(value); return valid;
}
function validText(value: unknown): boolean {
 if (typeof value !== 'string' || value.includes('\0') || Array.from(value).length > 4000) return false;
 for (let i = 0; i < value.length; i++) {
  const n = value.charCodeAt(i);
  if (n >= 0xd800 && n <= 0xdbff) { const next = value.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) return false; }
  else if (n >= 0xdc00 && n <= 0xdfff) return false;
 }
 return true;
}
function valid(rule: Rule, value: unknown): boolean {
 if (value === null) return rule.nullable === true;
 if (rule.kind === 'text') return validText(value);
 if (rule.kind === 'answer') return typeof value === 'boolean';
 if (rule.kind === 'integer') return Number.isInteger(value) && (value as number) >= rule.min && (value as number) <= rule.max;
 if (rule.kind === 'enum') return typeof value === 'string' && rule.values.includes(value);
 return Array.isArray(value) && value.every((item) => typeof item === 'string' && rule.values.includes(item)) && new Set(value).size === value.length;
}
function clone(value: unknown): unknown { return Array.isArray(value) ? value.map(clone) : record(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value; }
function validContent(value: unknown): value is Record<string, unknown> {
 if (!record(value) || !safeJson(value)) return false;
 for (const [path, rule] of Object.entries(fields)) {
  const [section, key] = path.includes('.') ? path.split('.') : ['', path];
  const parent = section ? value[section] : value;
  if (!record(parent)) { if (section && Object.hasOwn(value, section)) return false; continue; }
  if (Object.hasOwn(parent, key) && !valid(rule, parent[key])) return false;
 }
 return true;
}
function error(): EditorResult<never> { return { ok: false, error: 'Diagnostic content or editor changes are invalid.' }; }

/** Validate and copy the full source object; field entries are explicitly untouched until set. */
export function createEndodonticsEditorContent(content: unknown): EditorResult<Record<string, unknown>> {
 if (!validContent(content)) return error();
 const edits: Record<string, FieldEdit> = Object.create(null);
 for (const path of editablePaths) edits[path] = { state: 'untouched' };
 return { ok: true, content: clone(content) as Record<string, unknown>, fields: edits };
}

/** Apply only explicitly set, schema-known editable paths to a validated complete replacement. */
export function replaceEndodonticsEditorContent(content: unknown, edits: unknown): EditorResult<Record<string, unknown>> {
 if (!validContent(content) || !record(edits) || !safeJson(edits)) return error();
 const next = clone(content) as Record<string, unknown>;
 for (const [path, edit] of Object.entries(edits)) {
  const rule = editablePaths.includes(path) ? fields[path] : undefined;
  if (!rule || !record(edit) || (edit.state !== 'untouched' && edit.state !== 'set')) return error();
  if (edit.state === 'untouched') { if (Object.keys(edit).length !== 1) return error(); continue; }
  if (Object.keys(edit).length !== 2 || !Object.hasOwn(edit, 'value') || !valid(rule, edit.value)) return error();
  const [section, key] = path.includes('.') ? path.split('.') : ['', path];
  if (section) {
   if (!Object.hasOwn(next, section)) next[section] = {};
   (next[section] as Record<string, unknown>)[key] = clone(edit.value);
  } else next[key] = clone(edit.value);
 }
 return validContent(next) ? { ok: true, content: next } : error();
}
