import type { AstroCookies } from 'astro';
import { ApiError, apiFetch } from '../../shared/apiClient';
import { isUuidV4 } from './create-idempotency';
import { isCalendarDate, isInterventions, type EndodonticsAttendanceIntervention } from './attendance-input';
import { validDischargeDates } from './discharge-input';

export type { EndodonticsAttendanceIntervention } from './attendance-input';

export { ApiError };

export interface EndodonticsContextPair { subject_id: string; academic_group_id: string }
export type EndodonticsContextDiscovery = { status: 'ok'; items: EndodonticsContextPair[] } | { status: 'forbidden' };
export interface EndodonticsContext { patient_id: string; subject_id: string; academic_group_id: string }
export type EndodonticsContent = Record<string, unknown>;
export interface EndodonticsDraft {
 id: string;
 clinical_record_id: string;
 patient_id: string;
 author_id: string;
 origin_student_habilitation_id: string;
 origin_subject_id: string;
 origin_group_id: string;
 content: EndodonticsContent;
 status: 'draft';
 version: string;
 created_at: string;
 updated_at: string;
}

export interface EndodonticsTreatmentReport {
 draft_id: string;
 content: EndodonticsContent;
 version: string;
 status: 'draft' | 'closed';
 created_by: string;
 created_at: string;
 updated_at: string;
 closed_by: string | null;
 closed_at: string | null;
 teacher_habilitation_id: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ID = 9223372036854775807n;
const PAIR_KEYS = ['subject_id', 'academic_group_id'];
const DRAFT_KEYS = ['id', 'clinical_record_id', 'patient_id', 'author_id', 'origin_student_habilitation_id', 'origin_subject_id', 'origin_group_id', 'content', 'status', 'version', 'created_at', 'updated_at'];

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
 return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function uuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
function validId(value: unknown): value is string {
 return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}
function iso(value: unknown): value is string {
 return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));
}
/** Prototype chain length; compared by depth so values from another realm (such as a parsed response) are judged the same way. */
function prototypeDepth(value: object): number {
 let depth = 0;
 for (let proto = Object.getPrototypeOf(value); proto !== null; proto = Object.getPrototypeOf(proto)) depth += 1;
 return depth;
}
/** Whether any prototype defines `toJSON`, read from descriptors so an accessor is never invoked. */
function inheritsToJson(value: object): boolean {
 for (let proto = Object.getPrototypeOf(value); proto !== null; proto = Object.getPrototypeOf(proto)) {
  if (Object.getOwnPropertyDescriptor(proto, 'toJSON') !== undefined) return true;
 }
 return false;
}
/**
 * Own values of a plain JSON object or dense plain array, or null when serializing it would change or drop data:
 * built-ins and class instances (Date, Map, RegExp), an inherited `toJSON`, sparse or decorated arrays, accessors,
 * and hidden or symbol keys. Descriptors are read directly, so getters never run. An own `__proto__` key is plain
 * JSON data and serializes unchanged, so it is accepted.
 */
function jsonValues(value: object): unknown[] | null {
 const array = Array.isArray(value);
 if (prototypeDepth(value) > (array ? 2 : 1) || inheritsToJson(value)) return null;
 const values: unknown[] = [];
 for (const key of Reflect.ownKeys(value)) {
  if (array && key === 'length') continue;
  if (typeof key === 'symbol' || (array && key !== String(values.length))) return null;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
  values.push(descriptor.value);
 }
 return array && values.length !== (value as unknown[]).length ? null : values;
}
function isJson(value: unknown, seen = new Set<object>()): boolean {
 if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
 if (typeof value === 'number') return Number.isFinite(value);
 if (typeof value !== 'object' || seen.has(value)) return false;
 const values = jsonValues(value);
 if (values === null) return false;
 seen.add(value);
 const valid = values.every((item) => isJson(item, seen));
 seen.delete(value);
 return valid;
}
function validContent(value: unknown): value is EndodonticsContent {
 return record(value) && isJson(value);
}
function validPair(value: unknown): value is EndodonticsContextPair {
 return record(value) && exactKeys(value, PAIR_KEYS) && uuid(value.subject_id) && uuid(value.academic_group_id);
}
function validContext(value: EndodonticsContext): void {
 if (!uuid(value.patient_id) || !uuid(value.subject_id) || !uuid(value.academic_group_id)) throw new Error('Endodontics context is invalid.');
}
function isDraft(value: unknown): value is EndodonticsDraft {
 return record(value) && exactKeys(value, DRAFT_KEYS)
  && validId(value.id) && validId(value.clinical_record_id) && validId(value.version)
  && ['patient_id', 'author_id', 'origin_student_habilitation_id', 'origin_subject_id', 'origin_group_id'].every((key) => uuid(value[key]))
  && validContent(value.content) && value.status === 'draft' && iso(value.created_at) && iso(value.updated_at);
}
function checkedDraft(value: unknown, expected: { id?: string; context?: EndodonticsContext }): EndodonticsDraft {
 if (!isDraft(value)) throw new Error('Endodontics draft response is invalid.');
 if (expected.id !== undefined && value.id !== expected.id) throw new Error('Endodontics draft id does not match the request.');
 if (expected.context && (value.patient_id !== expected.context.patient_id || value.origin_subject_id !== expected.context.subject_id || value.origin_group_id !== expected.context.academic_group_id)) {
  throw new Error('Endodontics draft context does not match the request.');
 }
 return value;
}

/** Active subject/group pairs for which the caller has an Endodontics assignment. */
export async function listEndodonticsContexts(cookies: AstroCookies): Promise<EndodonticsContextDiscovery> {
 let response: unknown;
 try {
  response = await apiFetch<unknown>('/endodontics-subjects/mine', { cookies });
 } catch (error) {
  if (error instanceof ApiError && error.status === 403) return { status: 'forbidden' };
  throw error;
 }
 if (!record(response) || !exactKeys(response, ['items']) || !Array.isArray(response.items) || !response.items.every(validPair)) {
  throw new Error('Endodontics context response is invalid.');
 }
 const seen = new Set<string>();
 for (const item of response.items) {
  const key = `${item.subject_id.toLowerCase()}|${item.academic_group_id.toLowerCase()}`;
  if (seen.has(key)) throw new Error('Endodontics context response contains a duplicate pair.');
  seen.add(key);
 }
 return { status: 'ok', items: response.items };
}

/** The backend returns at most the latest 50 visible drafts; no query parameters are supported. */
export async function listEndodonticsDrafts(cookies: AstroCookies): Promise<EndodonticsDraft[]> {
 const response = await apiFetch<unknown>('/endodontics-drafts', { cookies });
 if (!record(response) || !exactKeys(response, ['items']) || !Array.isArray(response.items) || response.items.length > 50) {
  throw new Error('Endodontics drafts response is invalid.');
 }
 return response.items.map((item) => checkedDraft(item, {}));
}

export async function getEndodonticsDraft(id: string, cookies: AstroCookies): Promise<EndodonticsDraft> {
 if (!validId(id)) throw new Error('Endodontics draft id is invalid.');
 return checkedDraft(await apiFetch<unknown>(`/endodontics-drafts/${id}`, { cookies }), { id });
}

/**
 * `options.idempotencyKey` must be a UUID v4. A keyed POST sends it as `Idempotency-Key` through apiFetch and is never
 * retried here; the backend replays or conflicts on the key.
 */
export async function createEndodonticsDraft(input: EndodonticsContext & { content: unknown }, cookies: AstroCookies, options: { idempotencyKey?: string } = {}): Promise<EndodonticsDraft> {
 const context = { patient_id: input.patient_id, subject_id: input.subject_id, academic_group_id: input.academic_group_id };
 validContext(context);
 if (!validContent(input.content)) throw new Error('Endodontics content must be a JSON object.');
 const body = { ...context, content: input.content };
 const { idempotencyKey } = options;
 if (idempotencyKey !== undefined && !isUuidV4(idempotencyKey)) throw new Error('Endodontics idempotency key is invalid.');
 const result = await apiFetch<unknown>('/endodontics-drafts', idempotencyKey === undefined
  ? { method: 'POST', body, cookies }
  : { method: 'POST', body, cookies, headers: { 'Idempotency-Key': idempotencyKey } });
 return checkedDraft(result, { context });
}

/** Complete replacement guarded by the exact version string; conflicts propagate unchanged and are never retried. */
export async function replaceEndodonticsDraft(id: string, expectedVersion: string, content: unknown, cookies: AstroCookies): Promise<EndodonticsDraft> {
 if (!validId(id) || !validId(expectedVersion)) throw new Error('Endodontics draft id or version is invalid.');
 if (!validContent(content)) throw new Error('Endodontics content must be a JSON object.');
 const result = checkedDraft(await apiFetch<unknown>(`/endodontics-drafts/${id}`, {
  method: 'PATCH', body: { expected_version: expectedVersion, content }, cookies,
 }), { id });
 if (BigInt(result.version) <= BigInt(expectedVersion)) throw new Error('Endodontics replacement could not be confirmed.');
 return result;
}

function treatmentReportPath(id: string): string {
 if (!validId(id)) throw new Error('Endodontics draft id is invalid.');
 return `/endodontics-drafts/${id}/treatment-report`;
}

function checkedTreatmentReport(value: unknown, id: string): EndodonticsTreatmentReport {
 if (!record(value) || value.draft_id !== id || !validId(value.version) || !validContent(value.content)
  || !uuid(value.created_by) || !iso(value.created_at) || !iso(value.updated_at)
  || !(value.status === 'draft'
   ? value.closed_by === null && value.closed_at === null && value.teacher_habilitation_id === null
   : value.status === 'closed' && uuid(value.closed_by) && iso(value.closed_at) && uuid(value.teacher_habilitation_id))) {
  throw new Error('Endodontics treatment report response is invalid.');
 }
 return value as unknown as EndodonticsTreatmentReport;
}

export async function getEndodonticsTreatmentReport(id: string, cookies: AstroCookies): Promise<EndodonticsTreatmentReport | null> {
 const path = treatmentReportPath(id);
 try {
  return checkedTreatmentReport(await apiFetch<unknown>(path, { cookies }), id);
 } catch (error) {
  if (error instanceof ApiError && error.status === 404 && error.code === 'NOT_FOUND'
   && error.message === 'endodontics treatment report was not found') return null;
  throw error;
 }
}

export async function createEndodonticsTreatmentReport(id: string, content: unknown, cookies: AstroCookies): Promise<EndodonticsTreatmentReport> {
 const path = treatmentReportPath(id);
 if (!validContent(content)) throw new Error('Endodontics content must be a JSON object.');
 const result = checkedTreatmentReport(await apiFetch<unknown>(path, { method: 'POST', body: { content }, cookies }), id);
 if (result.status !== 'draft' || result.version !== '1') throw new Error('Endodontics treatment report creation could not be confirmed.');
 return result;
}

/** Full replacement; an ambiguous response is not retried. */
export async function replaceEndodonticsTreatmentReport(id: string, expectedVersion: string, content: unknown, cookies: AstroCookies): Promise<EndodonticsTreatmentReport> {
 const path = treatmentReportPath(id);
 if (!validId(expectedVersion)) throw new Error('Endodontics treatment report version is invalid.');
 if (!validContent(content)) throw new Error('Endodontics content must be a JSON object.');
 const result = checkedTreatmentReport(await apiFetch<unknown>(path, {
  method: 'PATCH', body: { expected_version: expectedVersion, content }, cookies,
 }), id);
 if (result.status !== 'draft' || BigInt(result.version) <= BigInt(expectedVersion)) throw new Error('Endodontics treatment report replacement could not be confirmed.');
 return result;
}

export async function closeEndodonticsTreatmentReport(id: string, expectedVersion: string, expectedDraftVersion: string, cookies: AstroCookies): Promise<EndodonticsTreatmentReport> {
 const path = treatmentReportPath(id);
 if (!validId(expectedVersion) || !validId(expectedDraftVersion)) throw new Error('Endodontics treatment report or draft version is invalid.');
 const result = checkedTreatmentReport(await apiFetch<unknown>(`${path}/close`, {
  method: 'POST', body: { expected_version: expectedVersion, expected_draft_version: expectedDraftVersion }, cookies,
 }), id);
 if (result.status !== 'closed' || BigInt(result.version) <= BigInt(expectedVersion)) throw new Error('Endodontics treatment report closure could not be confirmed.');
 return result;
}

/* ---- Dated attendance (visits), per-visit teacher approval, and discharge (contract sections 1-5) ---- */

export interface EndodonticsTeacherApproval { approved_by: string; approved_at: string; teacher_habilitation_id: string }
export interface EndodonticsTreatmentAttendance {
 id: string;
 draft_id: string;
 session_date: string;
 interventions: EndodonticsAttendanceIntervention[];
 teacher_approval: EndodonticsTeacherApproval | null;
}
export interface EndodonticsAttendanceApproval {
 id: string;
 draft_id: string;
 approved_by: string;
 approved_at: string;
 teacher_habilitation_id: string;
}
export interface EndodonticsTreatmentDischarge {
 draft_id: string;
 discharge_date: string;
 return_date: string | null;
 created_by: string;
 created_at: string;
 teacher_habilitation_id: string;
 days_until_return: number | null;
}

const VISIT_KEYS = ['id', 'draft_id', 'session_date', 'interventions', 'teacher_approval'];
const TEACHER_APPROVAL_KEYS = ['approved_by', 'approved_at', 'teacher_habilitation_id'];
const CREATED_VISIT_KEYS = ['id', 'draft_id', 'session_date', 'interventions'];
const APPROVAL_KEYS = ['id', 'draft_id', 'approved_by', 'approved_at', 'teacher_habilitation_id'];
const DISCHARGE_KEYS = ['draft_id', 'discharge_date', 'return_date', 'created_by', 'created_at', 'teacher_habilitation_id', 'days_until_return'];
const INVALID_VISIT = 'Endodontics attendance response is invalid.';
const INVALID_DISCHARGE = 'Endodontics discharge response is invalid.';

/** The contract leaves the exact `approved_at` text UNKNOWN: any non-empty string that Date parses. It is never string-compared. */
function parsedTimestamp(value: unknown): value is string {
 return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value));
}
function sameInterventions(actual: unknown, expected: EndodonticsAttendanceIntervention[]): boolean {
 return isInterventions(actual) && actual.length === expected.length
  && actual.every((row, index) => row.tooth === expected[index].tooth && row.treatment === expected[index].treatment);
}
function checkedVisit(value: unknown, draftId: string): EndodonticsTreatmentAttendance {
 if (!record(value) || !exactKeys(value, VISIT_KEYS) || !validId(value.id) || value.draft_id !== draftId
  || !isCalendarDate(value.session_date) || !isInterventions(value.interventions)) {
  throw new Error(INVALID_VISIT);
 }
 const approval = value.teacher_approval;
 if (approval !== null && !(record(approval) && exactKeys(approval, TEACHER_APPROVAL_KEYS)
  && uuid(approval.approved_by) && parsedTimestamp(approval.approved_at) && uuid(approval.teacher_habilitation_id))) {
  throw new Error(INVALID_VISIT);
 }
 return value as unknown as EndodonticsTreatmentAttendance;
}
function checkedDischarge(value: unknown, draftId: string): EndodonticsTreatmentDischarge {
 if (!record(value) || !exactKeys(value, DISCHARGE_KEYS)) throw new Error(INVALID_DISCHARGE);
 const { draft_id, discharge_date, return_date, days_until_return, created_by, created_at, teacher_habilitation_id } = value;
 const datesValid = (return_date === null || typeof return_date === 'string') && validDischargeDates(discharge_date, return_date);
 // Day count is computed on read: null exactly when there is no return date, otherwise a whole number of days.
 const daysValid = return_date === null ? days_until_return === null : Number.isInteger(days_until_return) && (days_until_return as number) >= 0;
 if (draft_id !== draftId || !datesValid || !daysValid || !uuid(created_by) || !iso(created_at) || !uuid(teacher_habilitation_id)) {
  throw new Error(INVALID_DISCHARGE);
 }
 return {
  draft_id: draftId, discharge_date: discharge_date as string, return_date: return_date as string | null, created_by, created_at,
  teacher_habilitation_id, days_until_return: days_until_return as number | null,
 };
}

/** Visit list for one report (GET section 2), ordered by the server; no pagination. */
export async function listEndodonticsTreatmentAttendance(id: string, cookies: AstroCookies): Promise<EndodonticsTreatmentAttendance[]> {
 const path = treatmentReportPath(id);
 const response = await apiFetch<unknown>(`${path}/attendance`, { cookies });
 if (!record(response) || !exactKeys(response, ['items']) || !Array.isArray(response.items)) throw new Error(INVALID_VISIT);
 return response.items.map((item: unknown) => checkedVisit(item, id));
}

/**
 * Creates one visit (POST section 1). The contract is not idempotent and sends no version: the request is never retried here,
 * and a failure leaves the outcome uncertain for the caller to resolve by reloading the list.
 */
export async function createEndodonticsTreatmentAttendance(id: string, input: { session_date: string; interventions: EndodonticsAttendanceIntervention[] }, cookies: AstroCookies): Promise<EndodonticsTreatmentAttendance> {
 const path = treatmentReportPath(id);
 if (!isCalendarDate(input.session_date) || !isInterventions(input.interventions)) throw new Error('Endodontics attendance input is invalid.');
 const sessionDate = input.session_date;
 const interventions = input.interventions;
 const result = await apiFetch<unknown>(`${path}/attendance`, { method: 'POST', body: { session_date: sessionDate, interventions }, cookies });
 if (!record(result) || !exactKeys(result, CREATED_VISIT_KEYS) || !validId(result.id) || result.draft_id !== id
  || result.session_date !== sessionDate || !sameInterventions(result.interventions, interventions)) {
  throw new Error('Endodontics attendance creation could not be confirmed.');
 }
 return { id: result.id, draft_id: id, session_date: sessionDate, interventions, teacher_approval: null };
}

/** Teacher approval of one visit (POST section 3). The body is an empty object; no version is sent and nothing is retried. */
export async function approveEndodonticsTreatmentAttendance(id: string, attendanceId: string, cookies: AstroCookies): Promise<EndodonticsAttendanceApproval> {
 const path = treatmentReportPath(id);
 if (!validId(attendanceId)) throw new Error('Endodontics attendance id is invalid.');
 const result = await apiFetch<unknown>(`${path}/attendance/${attendanceId}/approve`, { method: 'POST', body: {}, cookies });
 if (!record(result) || !exactKeys(result, APPROVAL_KEYS) || result.id !== attendanceId || result.draft_id !== id
  || !uuid(result.approved_by) || !iso(result.approved_at) || !uuid(result.teacher_habilitation_id)) {
  throw new Error('Endodontics attendance approval could not be confirmed.');
 }
 return { id: attendanceId, draft_id: id, approved_by: result.approved_by, approved_at: result.approved_at, teacher_habilitation_id: result.teacher_habilitation_id };
}

/** Discharge read (GET section 4). Returns null only for the exact not-found message: no discharge exists yet. */
export async function getEndodonticsTreatmentDischarge(id: string, cookies: AstroCookies): Promise<EndodonticsTreatmentDischarge | null> {
 const path = treatmentReportPath(id);
 try {
  return checkedDischarge(await apiFetch<unknown>(`${path}/discharge`, { cookies }), id);
 } catch (error) {
  if (error instanceof ApiError && error.status === 404 && error.code === 'NOT_FOUND'
   && error.message === 'endodontics treatment discharge was not found') return null;
  throw error;
 }
}

/** Single discharge write (POST section 5). A blank return date is sent as null; dates are validated before any request. */
export async function createEndodonticsTreatmentDischarge(id: string, input: { discharge_date: string; return_date: string | null }, cookies: AstroCookies): Promise<EndodonticsTreatmentDischarge> {
 const path = treatmentReportPath(id);
 const dischargeDate = input.discharge_date;
 const returnDate = input.return_date;
 if (!validDischargeDates(dischargeDate, returnDate)) throw new Error('Endodontics discharge dates are invalid.');
 const result = checkedDischarge(await apiFetch<unknown>(`${path}/discharge`, {
  method: 'POST', body: { discharge_date: dischargeDate, return_date: returnDate }, cookies,
 }), id);
 if (result.discharge_date !== dischargeDate || result.return_date !== returnDate) throw new Error('Endodontics discharge creation could not be confirmed.');
 return result;
}
