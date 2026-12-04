import type { AstroCookies } from 'astro';
import { ApiError } from '../../shared/apiClient';
import { decodeJwt, isTokenValid } from '../../shared/jwt';
import { getEndodonticsDraft, getEndodonticsTreatmentReport, listEndodonticsContexts, type EndodonticsDraft, type EndodonticsTreatmentReport } from './api';

const MAX_ID = 9223372036854775807n;
// Existing aliases remain read-only; only the backend's exact role is eligible to close.
const TEACHER_ROLES = ['teacher', 'docente'];
export type EndodonticsTeacherReport = { status: 'present'; report: EndodonticsTreatmentReport } | { status: 'missing' } | { status: 'unavailable' };
export type EndodonticsTeacherDetail =
 | { status: 'visible'; draft: EndodonticsDraft; report: EndodonticsTeacherReport }
 | { status: 'denied' | 'unavailable' | 'uncertain' };

function teacherCanRead(cookies: AstroCookies): boolean {
 const token = cookies.get('session')?.value;
 if (!token || !isTokenValid(token)) return false;
 const actor = decodeJwt(token);
 return !!actor && TEACHER_ROLES.includes(String(actor.role).toLowerCase())
  && Array.isArray(actor.permissions) && actor.permissions.every((grant) => typeof grant === 'string')
  && actor.permissions.includes('endodontics-drafts:read');
}
function validId(value: string): boolean { return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID; }
function unauthorized(error: unknown): boolean { return error instanceof ApiError && error.status === 401; }
function failureFor(error: unknown): 'denied' | 'unavailable' | 'uncertain' {
 if (error instanceof ApiError && error.status === 403) return 'denied';
 if (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) return 'unavailable';
 return 'uncertain';
}

/** Read the complete report only after teacher, draft, and discovered origin checks have passed. */
async function readReport(draft: EndodonticsDraft, cookies: AstroCookies): Promise<EndodonticsTeacherReport> {
 try {
  const report = await getEndodonticsTreatmentReport(draft.id, cookies);
  if (report === null) return { status: 'missing' };
  if (report.draft_id !== draft.id || report.created_by !== draft.author_id) return { status: 'unavailable' };
  return { status: 'present', report };
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'unavailable' };
 }
}

/** A teacher sees report data only after role/grant, draft read, and exact discovered origin checks pass. */
export async function loadEndodonticsTeacherDetail(draftId: string, cookies: AstroCookies): Promise<EndodonticsTeacherDetail> {
 if (!teacherCanRead(cookies)) return { status: 'denied' };
 if (!validId(draftId)) return { status: 'unavailable' };
 let draft: EndodonticsDraft;
 try { draft = await getEndodonticsDraft(draftId, cookies); }
 catch (error) {
  if (unauthorized(error)) throw error;
  return { status: failureFor(error) };
 }
 let discovery: Awaited<ReturnType<typeof listEndodonticsContexts>>;
 try { discovery = await listEndodonticsContexts(cookies); }
 catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'uncertain' };
 }
 if (discovery.status !== 'ok') return { status: 'denied' };
 if (!discovery.items.some((pair) => pair.subject_id === draft.origin_subject_id && pair.academic_group_id === draft.origin_group_id)) return { status: 'unavailable' };
 return { status: 'visible', draft, report: await readReport(draft, cookies) };
}
