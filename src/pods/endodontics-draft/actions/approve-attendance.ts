import type { AstroCookies } from 'astro';
import { ApiError, approveEndodonticsTreatmentAttendance } from '../api';
import { decodeJwt } from '../../../shared/jwt';
import { teacherGrant } from '../../teacher-clinical/api';
import { loadEndodonticsTeacherDetail } from '../teacher-detail';
import { validId } from '../attendance-input';

export const ENDO_ATTENDANCE_APPROVE_COPY = {
 input: 'No se pudo verificar la visita para aprobarla. Actualizá la página; no se envió nada.',
 denied: 'No tenés permiso para dar el visto bueno en este informe.',
 locked: 'El informe ya no está en borrador; el visto bueno ya no se puede registrar. Actualizá la página.',
 approved: 'Esta visita ya tiene visto bueno. Actualizá la página para ver su estado.',
 changed: 'El informe cambió o se cerró mientras aprobabas. Actualizá la página antes de continuar.',
 rejected: 'No se pudo registrar el visto bueno. Actualizá la página para ver el estado de la visita.',
 uncertain: 'No se pudo confirmar el visto bueno. Actualizá la página para consultar el estado; no repetimos el envío automáticamente.',
} as const;
type Outcome = keyof typeof ENDO_ATTENDANCE_APPROVE_COPY;
export type EndodonticsAttendanceApproveResult = { success: true; id: string } | { success: false; outcome: Outcome; error: string };

const FIELDS = ['id', 'attendance_id'];
const ALREADY_APPROVED = 'attendance already has teacher approval';

function fail(outcome: Outcome): EndodonticsAttendanceApproveResult {
 return { success: false, outcome, error: ENDO_ATTENDANCE_APPROVE_COPY[outcome] };
}
function roleIsExactTeacher(cookies: AstroCookies): boolean {
 const token = cookies.get('session')?.value;
 return !!token && decodeJwt(token)?.role === 'teacher';
}
function knownRejection(error: unknown): boolean {
 return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
}
function typedOutcome(error: unknown): Outcome {
 if (error instanceof ApiError && [401, 403].includes(error.status)) return 'denied';
 return knownRejection(error) ? 'rejected' : 'uncertain';
}

/**
 * Teacher approval of one visit. One authorized teacher-detail reload must show a `draft` report, then at most one POST.
 * The 409 `attendance already has teacher approval` message is its own outcome; every other 409 means the report changed.
 */
export async function handleApproveEndodonticsAttendance(input: Record<string, unknown>, context: { cookies: AstroCookies }): Promise<EndodonticsAttendanceApproveResult> {
 if (!roleIsExactTeacher(context.cookies) || !teacherGrant(context.cookies, 'endodontics-treatment-reports:close')) return fail('denied');
 if (Object.keys(input).length !== FIELDS.length || FIELDS.some((key) => !Object.hasOwn(input, key))) return fail('input');
 const { id, attendance_id: attendanceId } = input;
 if (!validId(id) || !validId(attendanceId)) return fail('input');

 let snapshot;
 try { snapshot = await loadEndodonticsTeacherDetail(id, context.cookies); }
 catch (error) { return fail(typedOutcome(error)); }
 if (snapshot.status === 'denied' || snapshot.status === 'unavailable') return fail('denied');
 if (snapshot.status !== 'visible') return fail('uncertain');
 const { draft, report: reportState } = snapshot;
 if (draft.id !== id) return fail('changed');
 if (reportState.status === 'missing') return fail('locked');
 if (reportState.status !== 'present') return fail('rejected');
 if (reportState.report.status !== 'draft') return fail('locked');

 try {
  const approval = await approveEndodonticsTreatmentAttendance(id, attendanceId, context.cookies);
  return { success: true, id: approval.id };
 } catch (error) {
  if (error instanceof ApiError && error.status === 409) {
   return fail(error.message === ALREADY_APPROVED ? 'approved' : 'changed');
  }
  return fail(typedOutcome(error));
 }
}
