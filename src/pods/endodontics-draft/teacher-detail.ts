import type { AstroCookies } from 'astro';
import { ApiError, apiFetch } from '../../shared/apiClient';
import { decodeJwt, isTokenValid } from '../../shared/jwt';
import { getEndodonticsDraft, listEndodonticsContexts, type EndodonticsDraft } from './api';

const MAX_ID = 9223372036854775807n;
// Same teacher role names as the page-level grant helper in teacher-clinical/api.ts.
const TEACHER_ROLES = ['teacher', 'docente'];

/** Closure signal from the paired report. Only an exact `draft` or `closed` answer counts; everything else is `unknown`. */
export type EndodonticsTeacherClosure = 'draft' | 'closed' | 'unknown';
/** Content is present only in `visible`, which requires every read-scope check to pass. */
export type EndodonticsTeacherDetail =
 | { status: 'visible'; draft: EndodonticsDraft; closure: EndodonticsTeacherClosure }
 | { status: 'denied' | 'unavailable' | 'uncertain' };

function teacherCanRead(cookies: AstroCookies): boolean {
 const token = cookies.get('session')?.value;
 if (!token || !isTokenValid(token)) return false;
 const actor = decodeJwt(token);
 return !!actor && TEACHER_ROLES.includes(String(actor.role).toLowerCase())
  && Array.isArray(actor.permissions) && actor.permissions.every((grant) => typeof grant === 'string')
  && actor.permissions.includes('endodontics-drafts:read');
}

function validId(value: string): boolean {
 return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}

function unauthorized(error: unknown): boolean {
 return error instanceof ApiError && error.status === 401;
}

/** A 403 is denied, other client errors are unavailable, and everything else (server, network, malformed) is uncertain. */
function failureFor(error: unknown): 'denied' | 'unavailable' | 'uncertain' {
 if (error instanceof ApiError && error.status === 403) return 'denied';
 if (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) return 'unavailable';
 return 'uncertain';
}

function record(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Closure state for an already visible draft. Unlike the student lock read, a 404 is not an open signal here:
 * absence is ambiguous for this view, so anything other than an exact `draft` or `closed` answer stays `unknown`.
 */
async function readClosure(draftId: string, cookies: AstroCookies): Promise<EndodonticsTeacherClosure> {
 try {
  const report = await apiFetch<unknown>(`/endodontics-drafts/${draftId}/treatment-report`, { cookies });
  if (!record(report) || report.draft_id !== draftId) return 'unknown';
  if (report.status === 'closed') return 'closed';
  if (report.status === 'draft') return 'draft';
  return 'unknown';
 } catch (error) {
  if (unauthorized(error)) throw error;
  return 'unknown';
 }
}

/**
 * Read-only detail for a contextual teacher. The caller needs a valid teacher session with `endodontics-drafts:read`,
 * the draft must be returned by `GET /endodontics-drafts/:id`, and its origin subject and group must exactly match one
 * of the teacher's own discovered pairs. A 401 propagates so the page can redirect to login; every other non-visible
 * outcome exposes no draft content.
 */
export async function loadEndodonticsTeacherDetail(draftId: string, cookies: AstroCookies): Promise<EndodonticsTeacherDetail> {
 if (!teacherCanRead(cookies)) return { status: 'denied' };
 if (!validId(draftId)) return { status: 'unavailable' };

 let draft: EndodonticsDraft;
 try {
  draft = await getEndodonticsDraft(draftId, cookies);
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: failureFor(error) };
 }

 let discovery: Awaited<ReturnType<typeof listEndodonticsContexts>>;
 try {
  discovery = await listEndodonticsContexts(cookies);
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'uncertain' };
 }
 if (discovery.status !== 'ok') return { status: 'denied' };
 const contextual = discovery.items.some((pair) => pair.subject_id === draft.origin_subject_id && pair.academic_group_id === draft.origin_group_id);
 if (!contextual) return { status: 'unavailable' };

 return { status: 'visible', draft, closure: await readClosure(draft.id, cookies) };
}
