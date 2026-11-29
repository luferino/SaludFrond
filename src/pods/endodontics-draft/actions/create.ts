import type { AstroCookies } from 'astro';
import { ApiError } from '../../../shared/apiClient';
import { createEndodonticsDraft } from '../api';
import { clearCreateKey, resolveCreateKey } from '../create-idempotency';
import { resolveEndodonticsStudentContext } from '../student-context';

const INPUT_KEYS = ['assignment_id'];
/** The backend's exact 409 text for a reused key with a different payload. It is matched here and never shown. */
const IDEMPOTENCY_CONFLICT = 'Idempotency-Key was already used with a different request';

export const ENDO_CREATE_COPY = {
 input: 'The submitted assignment reference is invalid.',
 denied: 'You are not authorized to create an Endodontics draft in this context.',
 unavailable: 'The active assignment is not available.',
 rejected: 'The draft could not be created for this assignment.',
 uncertain: 'The draft creation could not be confirmed. Check the assignment before attempting another creation.',
 // Spanish on purpose: this text is shown as-is, unlike the English internal copy above.
 conflict: 'Ya se envió otra solicitud para esta creación. Recargá la página e intentá de nuevo.',
} as const;

export type EndodonticsCreateResult =
 | { success: true; id: string; assignment_id: string; patient_id: string; subject_id: string; academic_group_id: string }
 | { success: false; outcome: 'denied' | 'rejected' | 'uncertain'; error: string; reason?: 'idempotency_conflict' };

function knownRejection(error: unknown): boolean {
 return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}

function idempotencyConflict(error: unknown): boolean {
 return error instanceof ApiError && error.status === 409 && error.message === IDEMPOTENCY_CONFLICT;
}

/**
 * Creates exactly one empty draft for this explicit invocation and never retries a POST. The Idempotency-Key cookie is
 * kept for uncertain outcomes so the next create replays the same attempt; any 4xx clears it.
 */
export async function handleCreateEndodonticsDraft(input: Record<string, unknown>, context: { cookies: AstroCookies }): Promise<EndodonticsCreateResult> {
 if (Object.keys(input).length !== INPUT_KEYS.length || INPUT_KEYS.some((key) => !Object.hasOwn(input, key))) {
  return { success: false, outcome: 'rejected', error: ENDO_CREATE_COPY.input };
 }
 const resolved = await resolveEndodonticsStudentContext(input.assignment_id, context.cookies);
 if (resolved.status === 'denied') return { success: false, outcome: 'denied', error: ENDO_CREATE_COPY.denied };
 if (resolved.status === 'unavailable') return { success: false, outcome: 'rejected', error: ENDO_CREATE_COPY.unavailable };
 if (resolved.status === 'uncertain') return { success: false, outcome: 'uncertain', error: ENDO_CREATE_COPY.uncertain };
 const assignment = resolved.assignment;
 // Stored before the POST is sent, so a lost response leaves the key behind for the retry.
 const idempotencyKey = resolveCreateKey(context.cookies, assignment.id);
 try {
  const draft = await createEndodonticsDraft({
   patient_id: assignment.patient_id,
   subject_id: assignment.subject_id,
   academic_group_id: assignment.academic_group_id,
   content: {},
  }, context.cookies, { idempotencyKey });
  if (draft.author_id !== resolved.actorId) {
   return { success: false, outcome: 'uncertain', error: ENDO_CREATE_COPY.uncertain };
  }
  clearCreateKey(context.cookies, assignment.id);
  return {
   success: true,
   id: draft.id,
   assignment_id: assignment.id,
   patient_id: assignment.patient_id,
   subject_id: assignment.subject_id,
   academic_group_id: assignment.academic_group_id,
  };
 } catch (error) {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) clearCreateKey(context.cookies, assignment.id);
  if (knownRejection(error)) {
   if (idempotencyConflict(error)) return { success: false, outcome: 'rejected', error: ENDO_CREATE_COPY.conflict, reason: 'idempotency_conflict' };
   return { success: false, outcome: 'rejected', error: ENDO_CREATE_COPY.rejected };
  }
  return { success: false, outcome: 'uncertain', error: ENDO_CREATE_COPY.uncertain };
 }
}
