import type { AstroCookies } from 'astro';
import { ApiError, createEndodonticsTreatmentAttendance, getEndodonticsTreatmentReport } from '../api';
import { decodeJwt } from '../../../shared/jwt';
import { parseAttendanceForm } from '../attendance-input';
import { loadEndodonticsStudentSnapshot } from '../student-detail';

/**
 * Form contract (accept: 'form', FormData handler):
 * - `id`: draft id; `assignment_id`: assignment id (both decimal id strings); `session_date`: YYYY-MM-DD.
 * - `interventions.<i>.tooth` and `interventions.<i>.treatment` for row index i (0..999, at most 64 rows).
 *   Rows where both cells are blank are ignored; a half-filled row is rejected before any request.
 */
export const ENDO_ATTENDANCE_CREATE_COPY = {
 input: 'Revisá la fecha y las intervenciones de la visita; no se envió nada.',
 denied: 'No tenés permiso para registrar visitas en este informe.',
 locked: 'El informe ya no está en borrador; no se pueden registrar más visitas.',
 rejected: 'No se pudo registrar la visita. Recargá la página para ver el estado del informe.',
 conflict: 'El informe cambió o se cerró en otra sesión. Recargá la página antes de registrar una visita.',
 uncertain: 'No se pudo confirmar el registro de la visita. No la vuelvas a enviar: recargá la lista de visitas para ver si quedó guardada.',
} as const;
type Outcome = keyof typeof ENDO_ATTENDANCE_CREATE_COPY;
export type EndodonticsAttendanceCreateResult = { success: true; id: string } | { success: false; outcome: Outcome; error: string };

function fail(outcome: Outcome): EndodonticsAttendanceCreateResult {
 return { success: false, outcome, error: ENDO_ATTENDANCE_CREATE_COPY[outcome] };
}
function studentCanWrite(cookies: AstroCookies): boolean {
 const token = cookies.get('session')?.value;
 const actor = token ? decodeJwt(token) : null;
 return !!actor && actor.role === 'estudiante' && Array.isArray(actor.permissions) && actor.permissions.includes('endodontics-drafts:write');
}
function knownRejection(error: unknown): boolean {
 return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}
function readOutcome(error: unknown): Outcome {
 if (error instanceof ApiError && [401, 403].includes(error.status)) return 'denied';
 return knownRejection(error) ? 'rejected' : 'uncertain';
}
function writeOutcome(error: unknown): Outcome {
 if (error instanceof ApiError && error.status === 409) return 'conflict';
 return readOutcome(error);
}

/**
 * One authorized snapshot, one report read that must show an existing `draft` report, then at most one POST.
 * The attendance POST is never retried; its outcome is uncertain on any failure that does not prove rejection.
 */
export async function handleCreateEndodonticsAttendance(form: unknown, context: { cookies: AstroCookies }): Promise<EndodonticsAttendanceCreateResult> {
 if (!studentCanWrite(context.cookies)) return fail('denied');
 const parsed = parseAttendanceForm(form);
 if (!parsed.ok) return fail('input');
 const { draftId, assignmentId, sessionDate, interventions } = parsed;

 const snapshot = await loadEndodonticsStudentSnapshot(draftId, assignmentId, context.cookies).catch(() => ({ status: 'uncertain' as const }));
 if (snapshot.status === 'denied') return fail('denied');
 if (snapshot.status !== 'visible') return fail(snapshot.status === 'unavailable' ? 'rejected' : 'uncertain');
 if (snapshot.draft.id !== draftId) return fail('uncertain');
 if (!snapshot.canEdit) return fail(snapshot.lock === 'closed' ? 'locked' : 'rejected');

 let report;
 try { report = await getEndodonticsTreatmentReport(draftId, context.cookies); }
 catch (error) { return fail(readOutcome(error)); }
 if (report && (report.draft_id !== draftId || report.created_by !== snapshot.draft.author_id)) return fail('uncertain');
 if (report?.status !== 'draft') return fail('locked');

 try {
  const created = await createEndodonticsTreatmentAttendance(draftId, { session_date: sessionDate, interventions }, context.cookies);
  return { success: true, id: created.id };
 } catch (error) {
  return fail(writeOutcome(error));
 }
}
