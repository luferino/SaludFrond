import { createEndodonticsEditorFieldDescriptors, replaceEndodonticsEditorContent, type FieldEdit } from './editor-content.ts';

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
