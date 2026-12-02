import type { AstroCookies } from 'astro';
import { ApiError, createEndodonticsTreatmentDischarge } from '../api';
import { decodeJwt } from '../../../shared/jwt';
import { teacherGrant } from '../../teacher-clinical/api';
import { loadEndodonticsTeacherDetail } from '../teacher-detail';
import { validId } from '../attendance-input';
import { validDischargeDates } from '../discharge-input';

export const ENDO_DISCHARGE_CREATE_COPY = {
 input: 'Revisá las fechas del alta: la fecha de alta es obligatoria y el retorno, si lo cargás, no puede ser anterior al alta. No se envió nada.',
 denied: 'No tenés permiso para registrar el alta de este informe.',
 locked: 'El alta solo se puede registrar cuando el informe está cerrado. Actualizá la página.',
 exists: 'Ya existe un alta para este informe. Actualizá la página para verla.',
 changed: 'El informe cambió mientras registrabas el alta. Actualizá la página antes de continuar.',
 rejected: 'No se pudo registrar el alta. Actualizá la página para ver el estado del informe.',
 uncertain: 'No se pudo confirmar el alta. Actualizá la página para consultar el estado; no repetimos el envío automáticamente.',
} as const;
type Outcome = keyof typeof ENDO_DISCHARGE_CREATE_COPY;
export type EndodonticsDischargeCreateResult = { success: true; id: string } | { success: false; outcome: Outcome; error: string };

const ALLOWED = ['id', 'discharge_date', 'return_date'];
const REQUIRED = ['id', 'discharge_date'];
const ALREADY_EXISTS = 'treatment discharge already exists; reload before saving';

function fail(outcome: Outcome): EndodonticsDischargeCreateResult {
 return { success: false, outcome, error: ENDO_DISCHARGE_CREATE_COPY[outcome] };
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
 * Single immutable discharge. Requires an authorized teacher-detail reload showing a `closed` report; the blank return date
 * becomes null, and reversed or invalid dates are rejected before any POST. The POST is never retried.
 */
export async function handleCreateEndodonticsDischarge(input: Record<string, unknown>, context: { cookies: AstroCookies }): Promise<EndodonticsDischargeCreateResult> {
 if (!roleIsExactTeacher(context.cookies) || !teacherGrant(context.cookies, 'endodontics-treatment-reports:close')) return fail('denied');
 if (Object.keys(input).some((key) => !ALLOWED.includes(key)) || REQUIRED.some((key) => !Object.hasOwn(input, key))) return fail('input');
 const { id, discharge_date: dischargeDate, return_date: rawReturnDate } = input;
 if (!validId(id)) return fail('input');
 if (rawReturnDate !== undefined && typeof rawReturnDate !== 'string') return fail('input');
 const returnDate = rawReturnDate === undefined || rawReturnDate === '' ? null : rawReturnDate;
 if (!validDischargeDates(dischargeDate, returnDate)) return fail('input');

 let snapshot;
 try { snapshot = await loadEndodonticsTeacherDetail(id, context.cookies); }
 catch (error) { return fail(typedOutcome(error)); }
 if (snapshot.status === 'denied' || snapshot.status === 'unavailable') return fail('denied');
 if (snapshot.status !== 'visible') return fail('uncertain');
 const { draft, report: reportState } = snapshot;
 if (draft.id !== id) return fail('changed');
 if (reportState.status === 'missing') return fail('locked');
 if (reportState.status !== 'present') return fail('rejected');
 if (reportState.report.status !== 'closed') return fail('locked');

 try {
  await createEndodonticsTreatmentDischarge(id, { discharge_date: dischargeDate, return_date: returnDate }, context.cookies);
  return { success: true, id };
 } catch (error) {
  if (error instanceof ApiError && error.status === 409) {
   return fail(error.message === ALREADY_EXISTS ? 'exists' : 'changed');
  }
  return fail(typedOutcome(error));
 }
}
