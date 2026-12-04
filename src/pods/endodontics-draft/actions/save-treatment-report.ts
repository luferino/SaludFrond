import type { AstroCookies } from 'astro';
import { ApiError, createEndodonticsTreatmentReport, getEndodonticsTreatmentReport, replaceEndodonticsTreatmentReport } from '../api';
import { convertEndodonticsTreatmentReportFormData } from '../treatment-report-form';
import { mergeEndodonticsTreatmentReportEdits } from '../treatment-report-replacement';
import { loadEndodonticsStudentSnapshot } from '../student-detail';

const MAX_ID = 9223372036854775807n;
const META = ['draft_id', 'assignment_id', 'expected_version', 'expected_report_version'];
export const ENDO_TREATMENT_REPORT_SAVE_COPY = {
 input: 'Los cambios del informe son inválidos.', denied: 'No tenés autorización para guardar este informe.',
 rejected: 'No se pudo guardar el informe; tus cambios fueron conservados.',
 conflict: 'El informe cambió o se cerró en otra sesión. Tus cambios fueron conservados; volvé a cargarlo antes de guardar.',
 uncertain: 'No se pudo confirmar el guardado. Revisá el informe antes de volver a intentar.',
} as const;
type Outcome = 'denied' | 'rejected' | 'conflict' | 'uncertain';
type Meta = { draft_id: string; assignment_id: string; expected_version: string; expected_report_version: string | 'absent' };
export type EndodonticsTreatmentReportSaveResult =
 | { success: true; draft_id: string; version: string; changed: boolean }
 | { success: false; outcome: Outcome; error: string };
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function validId(value: unknown): value is string { return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID; }
function parseMeta(form: unknown): { meta: Meta; fields: FormData; removals: string[] } | undefined {
 if (typeof FormData === 'undefined' || !(form instanceof FormData)) return undefined;
 const values: Record<string, string> = Object.create(null); const fields = new FormData();
 const removals: string[] = []; const seenRemovals = new Set<string>();
 for (const [key, value] of form.entries()) {
  if (typeof value !== 'string') return undefined;
  if (key.startsWith('__remove.')) {
   const path = key.slice('__remove.'.length);
   if (value !== '1' || seenRemovals.has(path) || !/^(?:treated_teeth\.(?:0|[1-7])|canal_measurements\.(?:0|[1-9][0-9]*))$/.test(path)) return undefined;
   seenRemovals.add(path); removals.push(path); continue;
  }
  if (!META.includes(key)) { fields.append(key, value); continue; }
  if (Object.hasOwn(values, key)) return undefined;
  values[key] = value;
 }
 const expectedReport = values.expected_report_version;
 if (!validId(values.draft_id) || !validId(values.assignment_id) || !validId(values.expected_version)
  || !(expectedReport === 'absent' || validId(expectedReport))) return undefined;
 return { meta: { draft_id: values.draft_id, assignment_id: values.assignment_id, expected_version: values.expected_version, expected_report_version: expectedReport }, fields, removals };
}
function failed(outcome: Outcome, error: string = ENDO_TREATMENT_REPORT_SAVE_COPY[outcome]): EndodonticsTreatmentReportSaveResult { return { success: false, outcome, error }; }
function knownRejection(error: unknown): boolean { return error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status); }

/** One authorized draft snapshot + same-request report GET + at most one exact-version POST/PATCH. */
export async function handleSaveEndodonticsTreatmentReport(form: unknown, context: { cookies: AstroCookies }): Promise<EndodonticsTreatmentReportSaveResult> {
 const parsed = parseMeta(form); if (!parsed) return failed('rejected', ENDO_TREATMENT_REPORT_SAVE_COPY.input);
 const { meta, fields, removals } = parsed;
 const snapshot = await loadEndodonticsStudentSnapshot(meta.draft_id, meta.assignment_id, context.cookies).catch(() => ({ status: 'uncertain' as const }));
 if (snapshot.status === 'denied') return failed('denied');
 if (snapshot.status !== 'visible') return failed(snapshot.status === 'unavailable' ? 'rejected' : 'uncertain');
 if (snapshot.draft.id !== meta.draft_id || snapshot.draft.version !== meta.expected_version) return failed('conflict');
 if (!snapshot.canEdit) return failed(snapshot.lock === 'closed' ? 'rejected' : snapshot.lock === 'unknown' ? 'uncertain' : 'denied');
 let current;
 try { current = await getEndodonticsTreatmentReport(meta.draft_id, context.cookies); }
 catch (error) { return failed(error instanceof ApiError && [401, 403].includes(error.status) ? 'denied' : knownRejection(error) ? 'rejected' : 'uncertain'); }
 if (current && (current.draft_id !== snapshot.draft.id || current.created_by !== snapshot.draft.author_id)) return failed('uncertain');
 if (current?.status === 'closed') return failed('rejected');
 if ((current === null) !== (meta.expected_report_version === 'absent')) return failed('conflict');
 if (current && current.version !== meta.expected_report_version) return failed('conflict');
 const converted = convertEndodonticsTreatmentReportFormData(fields);
 if (!converted.ok) return failed('rejected', ENDO_TREATMENT_REPORT_SAVE_COPY.input);
 const merged = mergeEndodonticsTreatmentReportEdits(current?.content ?? {}, converted.fields, removals);
 if (!merged.ok) return failed('rejected', ENDO_TREATMENT_REPORT_SAVE_COPY.input);
 if (!merged.changed && current) return { success: true, draft_id: meta.draft_id, version: current.version, changed: false };
 try {
  const saved = current
   ? await replaceEndodonticsTreatmentReport(meta.draft_id, meta.expected_report_version as string, merged.content, context.cookies)
   : await createEndodonticsTreatmentReport(meta.draft_id, merged.content, context.cookies);
  if (saved.draft_id !== snapshot.draft.id || saved.created_by !== snapshot.draft.author_id || saved.status !== 'draft'
   || (current ? BigInt(saved.version) <= BigInt(current.version) : saved.version !== '1')) return failed('uncertain');
  return { success: true, draft_id: saved.draft_id, version: saved.version, changed: true };
 } catch (error) {
  if (error instanceof ApiError && error.status === 409) return failed('conflict');
  if (error instanceof ApiError && [401, 403].includes(error.status)) return failed('denied');
  if (knownRejection(error)) return failed('rejected');
  return failed('uncertain');
 }
}
