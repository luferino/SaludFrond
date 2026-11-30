import { createEndodonticsTreatmentReportFieldDescriptors } from './treatment-report-fields.ts';

type Edit = { state: 'set'; value: unknown };
type FormResult = { ok: true; fields: Record<string, Edit> } | { ok: false; error: string };
type ParsedField = { kind: 'text' | 'integer' | 'checkboxes' | 'enum'; nullable: boolean; options?: readonly string[]; collection?: 'teeth' };
const invalid: FormResult = { ok: false, error: 'Treatment report form fields are invalid.' };
const descriptors = createEndodonticsTreatmentReportFieldDescriptors();
const direct = new Map<string, ParsedField>();
for (const field of descriptors) {
 if (field.kind === 'text' || field.kind === 'integer' || field.kind === 'checkboxes') {
  direct.set(field.path, { kind: field.kind, nullable: field.nullable === true, options: field.options });
 }
}
const accessRows = descriptors.find((field) => field.path === 'access_procedures')!.rows!.map((row) => row.value);
const accessColumns = descriptors.find((field) => field.path === 'access_procedures')!.columns!.map((column) => column.path);
const canalColumns = descriptors.find((field) => field.path === 'canal_measurements')!.columns!;
const canalLimit = descriptors.find((field) => field.path === 'canal_measurements')!.max!;
const toothLimit = descriptors.find((field) => field.path === 'treated_teeth')!.max!;
const textValid = (value: string): boolean => {
 if (value.includes('\0') || Array.from(value).length > 4000) return false;
 for (let index = 0; index < value.length; index++) {
  const code = value.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff) {
   const next = value.charCodeAt(++index);
   if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
  } else if (code >= 0xdc00 && code <= 0xdfff) return false;
 }
 return true;
};
function parseField(path: string): ParsedField | undefined {
 const known = direct.get(path);
 if (known) return known;
 const tooth = /^treated_teeth\.(0|[1-7])$/.exec(path);
 if (tooth) return { kind: 'text', nullable: false, collection: 'teeth' };
 const access = /^access_procedures\.([a-z_]+)\.([a-z_]+)$/.exec(path);
 if (access && accessRows.includes(access[1]) && accessColumns.includes(access[2])) return { kind: 'text', nullable: true };
 const canal = /^canal_measurements\.(0|[1-9][0-9]*)\.(.+)$/.exec(path);
 if (canal) {
  const index = Number(canal[1]);
  if (index >= canalLimit) return undefined;
  const column = canalColumns.find((item) => item.path === canal[2]);
  if (!column) return undefined;
  return { kind: column.kind === 'enum' ? 'enum' : 'text', nullable: true, options: column.options };
 }
 return undefined;
}
function plainFormData(value: unknown): value is FormData {
 return typeof FormData !== 'undefined' && value instanceof FormData;
}

/**
 * Convert native FormData to sparse, explicit edits. Only declared form names are accepted; absent markers are untouched,
 * while null, empty text, zero, checked boxes and repeated rows retain their distinct wire meaning. This is input decoding,
 * not clinical-content or permission authority; the backend must still validate the replacement and caller access.
 */
export function convertEndodonticsTreatmentReportFormData(input: unknown): FormResult {
 if (!plainFormData(input)) return invalid;
 const markers = new Map<string, string>();
 const values = new Map<string, string[]>();
 for (const [name, value] of input.entries()) {
  if (typeof value !== 'string') return invalid;
  if (name.startsWith('__field.')) {
   const path = name.slice('__field.'.length);
   if (markers.has(path) || !parseField(path) || (value !== 'set' && value !== 'null')) return invalid;
   markers.set(path, value);
  } else {
   if (!parseField(name)) return invalid;
   values.set(name, [...(values.get(name) ?? []), value]);
  }
 }
 for (const name of values.keys()) if (!markers.has(name)) return invalid;
 for (const [name, marker] of markers) {
  const field = parseField(name)!;
  const submitted = values.get(name) ?? [];
  if (marker === 'null') {
   if (!field.nullable || submitted.length !== 0) return invalid;
   continue;
  }
  if (field.kind === 'checkboxes') {
   if (submitted.some((item) => !field.options!.includes(item)) || new Set(submitted).size !== submitted.length) return invalid;
  } else if (field.kind === 'text' || field.kind === 'integer' || field.kind === 'enum') {
   if (submitted.length !== 1) return invalid;
   const value = submitted[0];
   if (!textValid(value)) return invalid;
   if (field.collection === 'teeth' && value === '') return invalid;
   if (field.kind === 'integer' && (!/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value)))) return invalid;
   if (field.kind === 'enum' && !field.options?.includes(value)) return invalid;
  }
 }
 const edits: Record<string, Edit> = {};
 for (const [name, marker] of markers) {
  if (marker === 'null') edits[name] = { state: 'set', value: null };
  else {
   const field = parseField(name)!;
   const submitted = values.get(name) ?? [];
   if (field.kind === 'checkboxes') edits[name] = { state: 'set', value: submitted };
   else if (field.kind === 'integer') edits[name] = { state: 'set', value: Number(submitted[0]) };
   else edits[name] = { state: 'set', value: submitted[0] };
  }
 }
 const teeth = new Set([...markers.keys()].flatMap((name) => /^treated_teeth\.(\d+)$/.exec(name)?.[1] ?? []));
 if (teeth.size > toothLimit) return invalid;
 const canals = new Set([...markers.keys()].flatMap((name) => /^canal_measurements\.(\d+)\./.exec(name)?.[1] ?? []));
 if (canals.size > canalLimit) return invalid;
 return { ok: true, fields: edits };
}
