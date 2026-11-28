import { createEndodonticsEditorContent, createEndodonticsEditorFieldDescriptors, replaceEndodonticsEditorContent, type EditorFieldDescriptor, type FieldEdit } from './editor-content.ts';

type FormResult = { ok: true; fields: Record<string, FieldEdit> } | { ok: false; error: string };
const invalid: FormResult = { ok: false, error: 'Diagnostic form fields are invalid.' };
const descriptors = createEndodonticsEditorFieldDescriptors();
const byPath = new Map(descriptors.map((field) => [field.path, field]));
const markerPrefix = '__field.';
type Input = { markers: Record<string, unknown>; values: Record<string, unknown> };

function plainRecord(value: unknown): value is Record<string, unknown> {
 if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
 const prototype = Object.getPrototypeOf(value);
 return prototype === Object.prototype || prototype === null;
}
function formDataEntries(data: FormData): Input | undefined {
 const markers: Record<string, unknown[]> = Object.create(null);
 const values: Record<string, unknown[]> = Object.create(null);
 for (const [name, value] of data.entries()) {
  if (typeof value !== 'string') return undefined;
  const target = name.startsWith(markerPrefix) ? markers : values;
  const key = name.startsWith(markerPrefix) ? name.slice(markerPrefix.length) : name;
  (target[key] ??= []).push(value);
 }
 const collapse = (source: Record<string, unknown[]>, repeated: (path: string) => boolean) => {
  const result: Record<string, unknown> = Object.create(null);
  for (const [path, entries] of Object.entries(source)) {
   if (entries.length > 1 && !repeated(path)) return undefined;
   result[path] = entries.length === 1 ? entries[0] : entries;
  }
  return result;
 };
 const markerValues = collapse(markers, () => false);
 const fieldValues = collapse(values, (path) => byPath.get(path)?.kind === 'list');
 return markerValues && fieldValues ? { markers: markerValues, values: fieldValues } : undefined;
}
function decodeFormValue(kind: string, value: unknown): unknown {
 if (kind === 'text' || kind === 'enum') return value;
 if (kind === 'list') return value === undefined ? [] : Array.isArray(value) ? value : [value];
 if (kind === 'answer') {
  if (value === undefined) return false;
  return value === 'true' ? true : value === 'false' ? false : value;
 }
 if (kind === 'integer') {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) return value;
  return Number(value);
 }
 return value;
}

/** Convert explicit typed markers or the documented native FormData wire to schema-validated edits. */
export function convertEndodonticsFormFields(input: unknown): FormResult {
 let source: Input;
 if (typeof FormData !== 'undefined' && input instanceof FormData) {
  const parsed = formDataEntries(input);
  if (!parsed) return invalid;
  source = parsed;
 } else if (plainRecord(input) && Object.keys(input).length === 2 && plainRecord(input.markers) && plainRecord(input.values)) {
  const markers: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(input.markers)) {
   if (!key.startsWith(markerPrefix) || !byPath.has(key.slice(markerPrefix.length))) return invalid;
   markers[key.slice(markerPrefix.length)] = value;
  }
  source = { markers, values: input.values };
 } else return invalid;
 const markers = source.markers;
 const values = source.values;
 for (const key of Object.keys(markers)) if (!byPath.has(key)) return invalid;
 for (const key of Object.keys(values)) if (!byPath.has(key)) return invalid;
 const edits: Record<string, FieldEdit> = {};
 for (const field of descriptors) {
  const hasMarker = Object.hasOwn(markers, field.path);
  const hasValue = Object.hasOwn(values, field.path);
  if (!hasMarker) { if (hasValue) return invalid; continue; }
  const marker = markers[field.path];
  if (marker === 'null') {
   if (!field.nullable || hasValue) return invalid;
   edits[field.path] = { state: 'set', value: null };
   continue;
  }
  if (marker !== 'set') return invalid;
  let value = hasValue ? values[field.path] : undefined;
  if (field.kind === 'list' && value === undefined) value = [];
  if (field.kind === 'answer' && value === undefined) value = false;
  if (typeof FormData !== 'undefined' && input instanceof FormData) value = decodeFormValue(field.kind, value);
  edits[field.path] = { state: 'set', value };
 }
 if (!replaceEndodonticsEditorContent({}, edits).ok) return invalid;
 return { ok: true, fields: edits };
}

/** Hidden form marker that identifies the native diagnostic form version; its absence means the form is not ours. */
export const ENDODONTICS_FORM_MARKER = '__form';
export const ENDODONTICS_FORM_VERSION = 'endodontics-diagnostic-v1';
const ANSWER_VALUES = ['true', 'false', 'null'];
const INTEGER_TEXT = /^(0|[1-9][0-9]*)$/;
const lf = (value: string): string => value.replaceAll('\r\n', '\n');

function originalAt(content: Record<string, unknown>, path: string): unknown {
 const parts = path.split('.');
 const key = parts.pop() as string;
 const parent = parts.length ? content[parts[0]] : content;
 if (typeof parent !== 'object' || parent === null || Array.isArray(parent) || !Object.hasOwn(parent, key)) return undefined;
 return (parent as Record<string, unknown>)[key];
}

type Decision = { ok: false } | { ok: true; edit?: FieldEdit };
/** Compare one control's submitted value with what it rendered for the snapshot; emit an edit only when they differ. */
function decide(field: EditorFieldDescriptor, original: unknown, submitted: string[]): Decision {
 const keep: Decision = { ok: true };
 const set = (value: unknown): Decision => ({ ok: true, edit: { state: 'set', value } });
 if ((field.kind === 'text' || field.kind === 'integer' || field.kind === 'enum') && submitted.length !== 1) return { ok: false };
 if (field.kind === 'text') {
  const next = lf(submitted[0]);
  const rendered = typeof original === 'string' ? lf(original) : '';
  if (next === rendered) return keep;
  return set(next === '' ? null : next);
 }
 if (field.kind === 'integer') {
  const text = submitted[0];
  const rendered = typeof original === 'number' ? String(original) : '';
  if (text === rendered) return keep;
  if (text === '') return set(null);
  if (!INTEGER_TEXT.test(text)) return { ok: false };
  return set(Number(text));
 }
 if (field.kind === 'enum') {
  const text = submitted[0];
  if (text !== '' && !(field.options ?? []).includes(text)) return { ok: false };
  const rendered = typeof original === 'string' ? original : '';
  if (text === rendered) return keep;
  return set(text === '' ? null : text);
 }
 if (field.kind === 'answer') {
  if (submitted.length === 0) return keep;
  if (submitted.length !== 1 || !ANSWER_VALUES.includes(submitted[0])) return { ok: false };
  const rendered = original === true ? 'true' : original === false ? 'false' : original === null ? 'null' : '';
  if (submitted[0] === rendered) return keep;
  return set(submitted[0] === 'true' ? true : submitted[0] === 'false' ? false : null);
 }
 const options = field.options ?? [];
 if (new Set(submitted).size !== submitted.length || submitted.some((item) => !options.includes(item))) return { ok: false };
 const rendered = Array.isArray(original) ? original : [];
 const same = rendered.length === submitted.length && rendered.every((item) => submitted.includes(item as string));
 if (same) return keep;
 return set(options.filter((option) => submitted.includes(option)));
}

/**
 * Pure native diff: compares each submitted control with the authorized snapshot the form was rendered from and returns only
 * the changed fields as explicit FieldEdits. Missing marker, unknown or duplicate names, missing text/integer/enum controls and
 * values outside declared options fail safely; the result is validated through the replacement codec.
 */
export function diffEndodonticsNativeForm(snapshotContent: unknown, formData: unknown): FormResult {
 const snapshot = createEndodonticsEditorContent(snapshotContent);
 if (!snapshot.ok || typeof FormData === 'undefined' || !(formData instanceof FormData)) return invalid;
 const submitted = new Map<string, string[]>();
 let markers = 0;
 for (const [name, value] of formData.entries()) {
  if (typeof value !== 'string') return invalid;
  if (name === ENDODONTICS_FORM_MARKER) {
   if (value !== ENDODONTICS_FORM_VERSION) return invalid;
   markers++;
   continue;
  }
  if (!byPath.has(name)) return invalid;
  submitted.set(name, [...(submitted.get(name) ?? []), value]);
 }
 if (markers !== 1) return invalid;
 const edits: Record<string, FieldEdit> = {};
 for (const field of descriptors) {
  const decision = decide(field, originalAt(snapshot.content, field.path), submitted.get(field.path) ?? []);
  if (!decision.ok) return invalid;
  if (decision.edit) edits[field.path] = decision.edit;
 }
 return replaceEndodonticsEditorContent(snapshot.content, edits).ok ? { ok: true, fields: edits } : invalid;
}
