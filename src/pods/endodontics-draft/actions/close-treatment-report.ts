import type { AstroCookies } from 'astro';
import { ApiError, closeEndodonticsTreatmentReport } from '../api';
import { decodeJwt } from '../../../shared/jwt';
import { teacherGrant } from '../../teacher-clinical/api';
import { loadEndodonticsTeacherDetail } from '../teacher-detail';

const FIELDS = ['id', 'expected_version', 'expected_draft_version', 'irreversible_confirmed'];
const ID = /^[1-9]\d{0,18}$/;

export const ENDO_TREATMENT_REPORT_CLOSE_COPY = {
 session: 'Tu sesión venció. Iniciá sesión nuevamente.',
 denied: 'No tenés permiso para cerrar este informe en este contexto.',
 invalid: 'No se pudo verificar el informe para cerrarlo. Actualizá la página.',
 changed: 'El informe o el diagnóstico cambió o ya fue cerrado. Actualizá la página antes de continuar.',
 uncertain: 'No se pudo confirmar el cierre. Actualizá la página para consultar el estado; no repetimos el envío automáticamente.',
} as const;
type Outcome = keyof typeof ENDO_TREATMENT_REPORT_CLOSE_COPY;
export type EndodonticsTreatmentReportCloseResult = { success: true; id: string } | { success: false; outcome: Outcome; error: string };
const fail = (outcome: Outcome): EndodonticsTreatmentReportCloseResult => ({ success: false, outcome, error: ENDO_TREATMENT_REPORT_CLOSE_COPY[outcome] });
function validId(value: unknown): value is string { return typeof value === 'string' && ID.test(value) && BigInt(value) <= 9223372036854775807n; }
function roleIsExactTeacher(cookies: AstroCookies): boolean {
 const token = cookies.get('session')?.value;
 return !!token && decodeJwt(token)?.role === 'teacher';
}
function typedOutcome(error: unknown): Outcome {
 if (error instanceof ApiError && error.status === 401) return 'session';
 if (error instanceof ApiError && error.status === 403) return 'denied';
 if (error instanceof ApiError && error.status === 409) return 'changed';
 return 'uncertain';
}

/** One authorized contextual snapshot, then at most one close request with its exact report and draft versions. */
export async function handleCloseEndodonticsTreatmentReport(input: Record<string, unknown>, context: { cookies: AstroCookies }): Promise<EndodonticsTreatmentReportCloseResult> {
 if (!roleIsExactTeacher(context.cookies) || !teacherGrant(context.cookies, 'endodontics-treatment-reports:close')) return fail('denied');
 if (Object.keys(input).length !== FIELDS.length || FIELDS.some((key) => !Object.hasOwn(input, key)) || input.irreversible_confirmed !== 'on') return fail('invalid');
 const { id, expected_version: expectedVersion, expected_draft_version: expectedDraftVersion } = input;
 if (!validId(id) || !validId(expectedVersion) || !validId(expectedDraftVersion)) return fail('invalid');
 let snapshot;
 try { snapshot = await loadEndodonticsTeacherDetail(id, context.cookies); }
 catch (error) { return fail(typedOutcome(error)); }
 if (snapshot.status === 'denied' || snapshot.status === 'unavailable') return fail('denied');
 if (snapshot.status !== 'visible') return fail('uncertain');
 const { draft, report: reportState } = snapshot;
 if (draft.id !== id || reportState.status !== 'present') return fail('changed');
 const report = reportState.report;
 if (report.draft_id !== draft.id || report.created_by !== draft.author_id || report.status !== 'draft'
  || report.version !== expectedVersion || draft.version !== expectedDraftVersion) return fail('changed');
 try {
  const closed = await closeEndodonticsTreatmentReport(id, expectedVersion, expectedDraftVersion, context.cookies);
  if (closed.draft_id !== id || closed.status !== 'closed' || closed.created_by !== draft.author_id) return fail('uncertain');
  return { success: true, id };
 } catch (error) {
  return fail(typedOutcome(error));
 }
}
