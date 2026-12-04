import { createEndodonticsTreatmentReportFieldDescriptors } from './treatment-report-fields.ts';

type Edit = { state: 'set'; value: unknown };
type Result = { ok: true; content: Record<string, unknown>; changed: boolean } | { ok: false };
const descriptors = createEndodonticsTreatmentReportFieldDescriptors();
const directPaths = new Set(descriptors.filter((field) => ['text', 'integer', 'checkboxes'].includes(field.kind)).map((field) => field.path));
const accessRows = new Set(descriptors.find((field) => field.path === 'access_procedures')!.rows!.map((row) => row.value));
const accessColumns = new Set(descriptors.find((field) => field.path === 'access_procedures')!.columns!.map((column) => column.path));
const canalColumns = new Set(descriptors.find((field) => field.path === 'canal_measurements')!.columns!.map((column) => column.path));

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function ownCopy(value: Record<string, unknown>): Record<string, unknown> {
 const copy: Record<string, unknown> = {};
 for (const key of Object.keys(value)) Object.defineProperty(copy, key, { value: value[key], enumerable: true, configurable: true, writable: true });
 return copy;
}
function pathParts(path: string): string[] { return path.split('.'); }
function validIndex(text: string, max: number): number | undefined {
 if (!/^(0|[1-9][0-9]*)$/.test(text)) return undefined;
 const index = Number(text);
 return Number.isSafeInteger(index) && index < max ? index : undefined;
}
function setPath(root: Record<string, unknown>, parts: string[], value: unknown): boolean {
 let current = root;
 for (const key of parts.slice(0, -1)) {
  const present = Object.hasOwn(current, key);
  const existing = present ? current[key] : undefined;
  if (present && !record(existing)) return false;
  const child = present ? ownCopy(existing as Record<string, unknown>) : {};
  Object.defineProperty(current, key, { value: child, enumerable: true, configurable: true, writable: true });
  current = child;
 }
 Object.defineProperty(current, parts.at(-1)!, { value, enumerable: true, configurable: true, writable: true });
 return true;
}

/** Merge only decoded sparse native-form edits; absent fields and rows are never interpreted as deletion. */
export function mergeEndodonticsTreatmentReportEdits(content: unknown, edits: unknown, removals: unknown = []): Result {
 if (!record(content) || !record(edits) || !Array.isArray(removals) || removals.some((path) => typeof path !== 'string')) return { ok: false };
 const next = ownCopy(content);
 if ((Object.hasOwn(content, 'treated_teeth') && !Array.isArray(content.treated_teeth)) || (Object.hasOwn(content, 'canal_measurements') && !Array.isArray(content.canal_measurements))) return { ok: false };
 const storedTeeth = content.treated_teeth;
 const storedCanals = content.canal_measurements;
 const teeth = Array.isArray(storedTeeth) ? storedTeeth.slice() : [];
 const canals = Array.isArray(storedCanals) ? storedCanals.map((row) => record(row) ? ownCopy(row) : row) : [];
 if (Array.isArray(storedTeeth) && (storedTeeth.length > 8 || Array.from({ length: storedTeeth.length }, (_, i) => i).some((i) => !Object.hasOwn(storedTeeth, i)))) return { ok: false };
 if (Array.isArray(storedCanals) && (storedCanals.length > 64 || Array.from({ length: storedCanals.length }, (_, i) => i).some((i) => !Object.hasOwn(storedCanals, i) || !record(storedCanals[i])))) return { ok: false };
 const removeTeeth = new Set<number>(); const removeCanals = new Set<number>();
 for (const path of removals as string[]) {
  const toothRemoval = /^treated_teeth\.(0|[1-7])$/.exec(path);
  const canalRemoval = /^canal_measurements\.(0|[1-9][0-9]*)$/.exec(path);
  if (toothRemoval) {
   const index = validIndex(toothRemoval[1], 8)!;
   if (index >= teeth.length || removeTeeth.has(index)) return { ok: false };
   removeTeeth.add(index);
  } else if (canalRemoval) {
   const index = validIndex(canalRemoval[1], 64);
   if (index === undefined || index >= canals.length || removeCanals.has(index)) return { ok: false };
   removeCanals.add(index);
  } else return { ok: false };
 }
 for (const path of Object.keys(edits)) {
  const toothWrite = /^treated_teeth\.(\d+)$/.exec(path);
  const canalWrite = /^canal_measurements\.(\d+)\./.exec(path);
  if ((toothWrite && removeTeeth.has(Number(toothWrite[1]))) || (canalWrite && removeCanals.has(Number(canalWrite[1])))) return { ok: false };
 }
 for (const [path, edit] of Object.entries(edits)) {
  if (!record(edit) || edit.state !== 'set' || Object.keys(edit).length !== 2 || !Object.hasOwn(edit, 'value')) return { ok: false };
  const value = edit.value;
  const tooth = /^treated_teeth\.(0|[1-7])$/.exec(path);
  const canal = /^canal_measurements\.(0|[1-9][0-9]*)\.([a-z_.]+)$/.exec(path);
  const access = /^access_procedures\.([a-z_]+)\.([a-z_]+)$/.exec(path);
  if (tooth) {
   const index = validIndex(tooth[1], 8)!;
   if (typeof value !== 'string' || value.length === 0 || index > teeth.length) return { ok: false };
   if (index === teeth.length) teeth.push(value); else teeth[index] = value;
  } else if (canal) {
   const index = validIndex(canal[1], 64);
   if (index === undefined || !canalColumns.has(canal[2]) || (value !== null && typeof value !== 'string') || index > canals.length) return { ok: false };
   if (index === canals.length) canals.push({});
   const row = canals[index]; if (!record(row)) return { ok: false };
   if (!setPath(row, pathParts(canal[2]), value)) return { ok: false };
  } else if (access && accessRows.has(access[1]) && accessColumns.has(access[2])) {
   if (value !== null && typeof value !== 'string') return { ok: false };
   if (!setPath(next, ['access_procedures', access[1], access[2]], value)) return { ok: false };
  } else if (directPaths.has(path)) {
   if (value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean' && !Array.isArray(value)) return { ok: false };
   if (!setPath(next, pathParts(path), value)) return { ok: false };
  } else return { ok: false };
 }
 if (removeTeeth.size) {
  const remaining = teeth.filter((_, index) => !removeTeeth.has(index));
  Object.defineProperty(next, 'treated_teeth', { value: remaining, enumerable: true, configurable: true, writable: true });
 } else if (Object.keys(edits).some((path) => path.startsWith('treated_teeth.'))) Object.defineProperty(next, 'treated_teeth', { value: teeth, enumerable: true, configurable: true, writable: true });
 if (removeCanals.size) {
  const remaining = canals.filter((_, index) => !removeCanals.has(index));
  Object.defineProperty(next, 'canal_measurements', { value: remaining, enumerable: true, configurable: true, writable: true });
 } else if (Object.keys(edits).some((path) => path.startsWith('canal_measurements.'))) Object.defineProperty(next, 'canal_measurements', { value: canals, enumerable: true, configurable: true, writable: true });
 if (teeth.length > 8 || canals.length > 64) return { ok: false };
 return { ok: true, content: next, changed: Object.keys(edits).length > 0 || removeTeeth.size > 0 || removeCanals.size > 0 };
}
