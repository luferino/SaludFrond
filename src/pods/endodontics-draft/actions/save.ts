import type { AstroCookies } from 'astro';
import { ApiError, replaceEndodonticsDraft } from '../api';
import { replaceEndodonticsEditorContent } from '../editor-content';
import { diffEndodonticsNativeForm } from '../editor-form';
import { loadEndodonticsStudentSnapshot } from '../student-detail';

const MAX_ID = 9223372036854775807n;
const INPUT_KEYS = ['draft_id', 'assignment_id', 'expected_version', 'edits'];
// The only native-form entries that identify the draft; they are removed before the diff, and every other name is diffed.
const META_KEYS = ['draft_id', 'assignment_id', 'expected_version'];

export const ENDO_SAVE_COPY = {
 input: 'The submitted draft changes are invalid.',
 denied: 'You are not authorized to save this Endodontics draft.',
 rejected: 'The draft could not be saved. Your edits have been retained.',
 conflict: 'This draft changed or was closed elsewhere. Your edits have been retained.',
 uncertain: 'The save could not be confirmed. Your edits have been retained; check the draft before trying again.',
} as const;

type Outcome = 'denied' | 'rejected' | 'conflict' | 'uncertain';
type Meta = { draft_id: string; assignment_id: string; expected_version: string };
type Plan = { ok: true; content: Record<string, unknown>; changed: boolean } | { ok: false };

export type EndodonticsSaveResult =
 | { success: true; id: string; assignment_id: string; version: string; changed: boolean }
 | { success: false; outcome: Outcome; error: string; submitted?: Record<string, unknown> };

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validId(value: unknown): value is string {
 return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}
function validInput(value: unknown): value is Meta & { edits: Record<string, unknown> } {
 if (!record(value) || Object.keys(value).length !== INPUT_KEYS.length || INPUT_KEYS.some((key) => !Object.hasOwn(value, key))) return false;
 if (!validId(value.draft_id) || !validId(value.assignment_id) || !validId(value.expected_version) || !record(value.edits)) return false;
 return Object.values(value.edits).every((edit) => record(edit)
  && (edit.state === 'untouched' ? Object.keys(edit).length === 1
   : edit.state === 'set' && Object.keys(edit).length === 2 && Object.hasOwn(edit, 'value')));
}
function failure(outcome: Outcome, submitted?: Record<string, unknown>, error: string = ENDO_SAVE_COPY[outcome]): EndodonticsSaveResult {
 return submitted === undefined ? { success: false, outcome, error } : { success: false, outcome, error, submitted };
}
function knownRejection(error: unknown): boolean {
 return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}

/** Native form entries split into draft meta (exactly one of each allowlisted key) and the remaining entries to diff. */
function nativeMeta(form: unknown): { meta: Meta; fields: FormData } | undefined {
 if (typeof FormData === 'undefined' || !(form instanceof FormData)) return undefined;
 const meta: Record<string, string> = Object.create(null);
 const fields = new FormData();
 for (const [name, value] of form.entries()) {
  if (typeof value !== 'string') return undefined;
  if (!META_KEYS.includes(name)) { fields.append(name, value); continue; }
  if (Object.hasOwn(meta, name)) return undefined;
  meta[name] = value;
 }
 const draftId = meta.draft_id;
 const assignmentId = meta.assignment_id;
 const expectedVersion = meta.expected_version;
 if (!validId(draftId) || !validId(assignmentId) || !validId(expectedVersion)) return undefined;
 return { meta: { draft_id: draftId, assignment_id: assignmentId, expected_version: expectedVersion }, fields };
}

/** The values the student submitted, as diagnostic content; empty controls stay absent. Used only to show the unsaved copy. */
function submittedContent(fields: FormData): Record<string, unknown> | undefined {
 const diff = diffEndodonticsNativeForm({}, fields);
 if (!diff.ok) return undefined;
 const replacement = replaceEndodonticsEditorContent({}, diff.fields);
 return replacement.ok ? replacement.content : undefined;
}

/**
 * Shared save core: one authorized snapshot, the exact version check, the caller's plan computed against that same snapshot
 * content, and at most one versioned PATCH. An uncertain PATCH is never retried.
 */
async function saveFromSnapshot(meta: Meta, cookies: AstroCookies, plan: (content: Record<string, unknown>) => Plan, submitted?: Record<string, unknown>): Promise<EndodonticsSaveResult> {
 let snapshot;
 try {
  snapshot = await loadEndodonticsStudentSnapshot(meta.draft_id, meta.assignment_id, cookies);
 } catch {
  return failure('uncertain', submitted);
 }
 if (snapshot.status === 'denied') return failure('denied');
 if (snapshot.status !== 'visible') return failure(snapshot.status === 'unavailable' ? 'rejected' : 'uncertain', submitted);
 if (snapshot.draft.id !== meta.draft_id) return failure('uncertain', submitted);
 if (!snapshot.canEdit) return failure(snapshot.lock === 'closed' ? 'rejected' : snapshot.lock === 'unknown' ? 'uncertain' : 'denied', submitted);
 if (snapshot.draft.version !== meta.expected_version) return failure('conflict', submitted);

 const planned = plan(snapshot.draft.content);
 if (!planned.ok) return failure('rejected', submitted, ENDO_SAVE_COPY.input);
 if (!planned.changed) return { success: true, id: snapshot.draft.id, assignment_id: meta.assignment_id, version: snapshot.draft.version, changed: false };
 try {
  const saved = await replaceEndodonticsDraft(meta.draft_id, meta.expected_version, planned.content, cookies);
  if (saved.id !== snapshot.draft.id || BigInt(saved.version) <= BigInt(snapshot.draft.version)
   || saved.author_id !== snapshot.draft.author_id || saved.patient_id !== snapshot.draft.patient_id
   || saved.origin_student_habilitation_id !== snapshot.draft.origin_student_habilitation_id
   || saved.origin_subject_id !== snapshot.draft.origin_subject_id || saved.origin_group_id !== snapshot.draft.origin_group_id) {
   return failure('uncertain', submitted);
  }
  return { success: true, id: saved.id, assignment_id: meta.assignment_id, version: saved.version, changed: true };
 } catch (error) {
  if (error instanceof ApiError && error.status === 409) return failure('conflict', submitted);
  if (error instanceof ApiError && error.status === 403) return failure('denied');
  if (knownRejection(error)) return failure('rejected', submitted);
  return failure('uncertain', submitted);
 }
}

/** Save one authorized snapshot with one exact-version replacement; never retries an uncertain PATCH. */
export async function handleSaveEndodonticsDraft(input: unknown, context: { cookies: AstroCookies }): Promise<EndodonticsSaveResult> {
 if (!validInput(input)) return failure('rejected', undefined, ENDO_SAVE_COPY.input);
 const edits = input.edits;
 return saveFromSnapshot(input, context.cookies, (content) => {
  const replacement = replaceEndodonticsEditorContent(content, edits);
  if (!replacement.ok) return { ok: false };
  return { ok: true, content: replacement.content, changed: Object.values(edits).some((edit) => record(edit) && edit.state === 'set') };
 });
}

/**
 * Raw native-form save (the registered action): the diff is computed against the same snapshot the version and PATCH use.
 * Only the draft meta fields are stripped; any other unknown, duplicate or missing control rejects before a write.
 */
export async function handleSaveEndodonticsNativeForm(form: unknown, context: { cookies: AstroCookies }): Promise<EndodonticsSaveResult> {
 const parsed = nativeMeta(form);
 if (!parsed) return failure('rejected', undefined, ENDO_SAVE_COPY.input);
 return saveFromSnapshot(parsed.meta, context.cookies, (content) => {
  const diff = diffEndodonticsNativeForm(content, parsed.fields);
  if (!diff.ok) return { ok: false };
  const replacement = replaceEndodonticsEditorContent(content, diff.fields);
  if (!replacement.ok) return { ok: false };
  return { ok: true, content: replacement.content, changed: Object.keys(diff.fields).length > 0 };
 }, submittedContent(parsed.fields));
}
