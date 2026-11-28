import type { AstroCookies } from 'astro';
import { ApiError, replaceEndodonticsDraft } from '../api';
import { replaceEndodonticsEditorContent } from '../editor-content';
import { loadEndodonticsStudentSnapshot } from '../student-detail';

const MAX_ID = 9223372036854775807n;
const INPUT_KEYS = ['draft_id', 'assignment_id', 'expected_version', 'edits'];

export const ENDO_SAVE_COPY = {
 input: 'The submitted draft changes are invalid.',
 denied: 'You are not authorized to save this Endodontics draft.',
 rejected: 'The draft could not be saved. Your edits have been retained.',
 conflict: 'This draft changed or was closed elsewhere. Your edits have been retained.',
 uncertain: 'The save could not be confirmed. Your edits have been retained; check the draft before trying again.',
} as const;

export type EndodonticsSaveResult =
 | { success: true; id: string; version: string }
 | { success: false; outcome: 'denied' | 'rejected' | 'conflict' | 'uncertain'; error: string };

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function validId(value: unknown): value is string {
 return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}
function validInput(value: unknown): value is { draft_id: string; assignment_id: string; expected_version: string; edits: Record<string, unknown> } {
 if (!record(value) || Object.keys(value).length !== INPUT_KEYS.length || INPUT_KEYS.some((key) => !Object.hasOwn(value, key))) return false;
 if (!validId(value.draft_id) || !validId(value.assignment_id) || !validId(value.expected_version) || !record(value.edits)) return false;
 return Object.values(value.edits).every((edit) => record(edit)
  && (edit.state === 'untouched' ? Object.keys(edit).length === 1
   : edit.state === 'set' && Object.keys(edit).length === 2 && Object.hasOwn(edit, 'value')));
}
function failure(outcome: 'denied' | 'rejected' | 'conflict' | 'uncertain'): EndodonticsSaveResult {
 return { success: false, outcome, error: ENDO_SAVE_COPY[outcome] };
}
function knownRejection(error: unknown): boolean {
 return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}

/** Save one authorized snapshot with one exact-version replacement; never retries an uncertain PATCH. */
export async function handleSaveEndodonticsDraft(input: unknown, context: { cookies: AstroCookies }): Promise<EndodonticsSaveResult> {
 if (!validInput(input)) return { success: false, outcome: 'rejected', error: ENDO_SAVE_COPY.input };
 let snapshot;
 try {
  snapshot = await loadEndodonticsStudentSnapshot(input.draft_id, input.assignment_id, context.cookies);
 } catch {
  return failure('uncertain');
 }
 if (snapshot.status === 'denied') return failure('denied');
 if (snapshot.status !== 'visible') return failure(snapshot.status === 'unavailable' ? 'rejected' : 'uncertain');
 if (snapshot.draft.id !== input.draft_id) return failure('uncertain');
 if (!snapshot.canEdit) return failure(snapshot.lock === 'closed' ? 'rejected' : snapshot.lock === 'unknown' ? 'uncertain' : 'denied');
 if (snapshot.draft.version !== input.expected_version) return failure('conflict');

 const replacement = replaceEndodonticsEditorContent(snapshot.draft.content, input.edits);
 if (!replacement.ok) return { success: false, outcome: 'rejected', error: ENDO_SAVE_COPY.input };
 try {
  const saved = await replaceEndodonticsDraft(input.draft_id, input.expected_version, replacement.content, context.cookies);
  if (saved.id !== snapshot.draft.id || BigInt(saved.version) <= BigInt(snapshot.draft.version)
   || saved.author_id !== snapshot.draft.author_id || saved.patient_id !== snapshot.draft.patient_id
   || saved.origin_student_habilitation_id !== snapshot.draft.origin_student_habilitation_id
   || saved.origin_subject_id !== snapshot.draft.origin_subject_id || saved.origin_group_id !== snapshot.draft.origin_group_id) {
   return failure('uncertain');
  }
  return { success: true, id: saved.id, version: saved.version };
 } catch (error) {
  if (error instanceof ApiError && error.status === 409) return failure('conflict');
  if (error instanceof ApiError && error.status === 403) return failure('denied');
  if (knownRejection(error)) return failure('rejected');
  return failure('uncertain');
 }
}
