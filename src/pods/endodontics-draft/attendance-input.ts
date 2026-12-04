/** Pure validation for dated attendance (visit) input, shared by the transport and the student action. */

export const INTERVENTION_LIMIT = 64;
const TEXT_LIMIT = 4000;
const MAX_ID = 9223372036854775807n;
/** Form rows are `interventions.<index>.tooth` and `interventions.<index>.treatment`; index is a decimal, at most 3 digits. */
const ROW_FIELD = /^interventions\.(0|[1-9]\d{0,2})\.(tooth|treatment)$/;

export interface EndodonticsAttendanceIntervention { tooth: string; treatment: string }

export type EndodonticsAttendanceFormParse =
 | { ok: true; draftId: string; assignmentId: string; sessionDate: string; interventions: EndodonticsAttendanceIntervention[] }
 | { ok: false };

export function validId(value: unknown): value is string {
 return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}

/** A real calendar date in `YYYY-MM-DD` form; year 0000 and impossible days such as 2026-02-30 are rejected. */
export function isCalendarDate(value: unknown): value is string {
 if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
 const [year, month, day] = value.split('-').map(Number);
 if (year < 1) return false;
 const date = new Date(0);
 date.setUTCFullYear(year, month - 1, day);
 return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Non-empty after trimming, at most 4000 code points, and free of NUL. */
export function isInterventionText(value: unknown): value is string {
 return typeof value === 'string' && value.trim() !== '' && [...value].length <= TEXT_LIMIT && !value.includes('\u0000');
}

export function isIntervention(value: unknown): value is EndodonticsAttendanceIntervention {
 if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
 const keys = Object.keys(value);
 return keys.length === 2 && Object.hasOwn(value, 'tooth') && Object.hasOwn(value, 'treatment')
  && isInterventionText((value as Record<string, unknown>).tooth) && isInterventionText((value as Record<string, unknown>).treatment);
}

export function isInterventions(value: unknown): value is EndodonticsAttendanceIntervention[] {
 return Array.isArray(value) && value.length >= 1 && value.length <= INTERVENTION_LIMIT && value.every(isIntervention);
}

/**
 * Parses the student attendance form. Blank rows (both cells empty after trimming) are ignored; a half-filled row,
 * a duplicate field, an unknown field, zero usable rows, or more than 64 rows is rejected. Cell text is trimmed.
 */
export function parseAttendanceForm(form: unknown): EndodonticsAttendanceFormParse {
 if (typeof FormData === 'undefined' || !(form instanceof FormData)) return { ok: false };
 const values = new Map<string, string>();
 for (const [key, value] of form.entries()) {
  if (typeof value !== 'string' || values.has(key)) return { ok: false };
  values.set(key, value);
 }
 for (const key of values.keys()) {
  if (!['id', 'assignment_id', 'session_date'].includes(key) && !ROW_FIELD.test(key)) return { ok: false };
 }
 const draftId = values.get('id');
 const assignmentId = values.get('assignment_id');
 const sessionDate = values.get('session_date');
 if (!validId(draftId) || !validId(assignmentId) || !isCalendarDate(sessionDate)) return { ok: false };

 const rows = new Map<number, { tooth?: string; treatment?: string }>();
 for (const [key, value] of values) {
  const match = ROW_FIELD.exec(key);
  if (!match) continue;
  const index = Number(match[1]);
  const row = rows.get(index) ?? {};
  row[match[2] as 'tooth' | 'treatment'] = value;
  rows.set(index, row);
 }
 if (rows.size > INTERVENTION_LIMIT) return { ok: false };

 const interventions: EndodonticsAttendanceIntervention[] = [];
 for (const index of [...rows.keys()].sort((a, b) => a - b)) {
  const row = rows.get(index) ?? {};
  if (row.tooth === undefined || row.treatment === undefined) return { ok: false };
  const tooth = row.tooth.trim();
  const treatment = row.treatment.trim();
  if (tooth === '' && treatment === '') continue;
  if (!isInterventionText(tooth) || !isInterventionText(treatment)) return { ok: false };
  interventions.push({ tooth, treatment });
 }
 if (interventions.length === 0) return { ok: false };
 return { ok: true, draftId, assignmentId, sessionDate, interventions };
}
