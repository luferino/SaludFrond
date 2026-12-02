import type { AstroCookies } from 'astro';
import {
 ApiError,
 getEndodonticsTreatmentDischarge,
 listEndodonticsTreatmentAttendance,
 type EndodonticsTreatmentAttendance,
 type EndodonticsTreatmentDischarge,
} from './api';
import { ENDO_ATTENDANCE_APPROVE_COPY } from './actions/approve-attendance';
import { ENDO_DISCHARGE_CREATE_COPY } from './actions/create-discharge';

// Teacher-side helpers for visits, per-visit approval and discharge (T3). Pure display decisions live here so the page stays a template.

/** One section's own load result: a failure stays inside that section (D4). */
export type TeacherSection<T> = { status: 'ok'; value: T } | { status: 'unavailable' };
/** The shape the page reads from `Astro.getActionResult`; backend text is never shown, only the fixed copy for an outcome. */
export type ActionResultLike = { data?: unknown; error?: unknown } | undefined;

const ID = /^[1-9]\d{0,18}$/;

export function isRecordId(value: unknown): value is string {
 return typeof value === 'string' && ID.test(value);
}

function unauthorized(error: unknown): boolean {
 return error instanceof ApiError && error.status === 401;
}

/** Visit list for one report. A 404 is a failure here, not an empty list (contract L7). Only an expired session escapes. */
export async function loadTeacherVisits(draftId: string, cookies: AstroCookies): Promise<TeacherSection<EndodonticsTreatmentAttendance[]>> {
 try {
  return { status: 'ok', value: await listEndodonticsTreatmentAttendance(draftId, cookies) };
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'unavailable' };
 }
}

/** Discharge read for a closed report. A missing discharge is `value: null`; any other failure is isolated to its section. */
export async function loadTeacherDischarge(draftId: string, cookies: AstroCookies): Promise<TeacherSection<EndodonticsTreatmentDischarge | null>> {
 try {
  return { status: 'ok', value: await getEndodonticsTreatmentDischarge(draftId, cookies) };
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'unavailable' };
 }
}

/** `approved_at` is shown through `Date` in es-AR; the exact wire text is UNKNOWN, so it is never string-compared (D4). */
export function approvedAtLabel(value: string): string {
 return new Date(value).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
}

/** The approved notice appears only when the URL names a visit that the freshly loaded list shows as approved (D3). */
export function approvedNoticeVisible(param: string | null, visits: TeacherSection<EndodonticsTreatmentAttendance[]> | undefined): boolean {
 return isRecordId(param) && visits?.status === 'ok' && visits.value.some((visit) => visit.id === param && visit.teacher_approval !== null);
}

/** The discharge notice appears only when the discharge actually loads after the save (D3). */
export function dischargeNoticeVisible(param: string | null, discharge: TeacherSection<EndodonticsTreatmentDischarge | null> | undefined): boolean {
 return param === '1' && discharge?.status === 'ok' && discharge.value !== null;
}

/** Day count copy; null exactly when there is no return date (the page shows the missing return on its own line). */
export function returnDaysCopy(discharge: EndodonticsTreatmentDischarge): string | null {
 const days = discharge.days_until_return;
 if (discharge.return_date === null || days === null) return null;
 if (days === 0) return 'El retorno es el mismo día del alta.';
 if (days === 1) return 'Retorno a 1 día del alta.';
 return `Retorno a ${days} días del alta.`;
}

/** Successful action id, or null. The action id is the visit id for approvals and the draft id for discharges. */
export function successId(result: ActionResultLike): string | null {
 const data = result?.data as { success?: unknown; id?: unknown } | undefined;
 return data?.success === true && isRecordId(data.id) ? data.id : null;
}

/**
 * Fixed copy for a failed action. A validation error (`error`) maps to the `input` copy, an unknown outcome to `uncertain`,
 * and the backend message is never used. Returns null when there is no failure.
 */
function failedActionCopy(result: ActionResultLike, copy: Record<string, string>): string | null {
 if (!result) return null;
 if (result.error) return copy.input;
 const data = result.data as { success?: unknown; outcome?: unknown } | undefined;
 if (!data || data.success !== false) return null;
 return typeof data.outcome === 'string' && Object.hasOwn(copy, data.outcome) ? copy[data.outcome] : copy.uncertain;
}

export function approveErrorCopy(result: ActionResultLike): string | null {
 return failedActionCopy(result, ENDO_ATTENDANCE_APPROVE_COPY);
}

export function dischargeErrorCopy(result: ActionResultLike): string | null {
 return failedActionCopy(result, ENDO_DISCHARGE_CREATE_COPY);
}
