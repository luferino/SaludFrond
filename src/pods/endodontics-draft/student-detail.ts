import type { AstroCookies } from 'astro';
import { ApiError } from '../../shared/apiClient';
import { decodeJwt, isTokenValid } from '../../shared/jwt';
import { listAssignedPatients } from '../patient-assignment/api';
import { getEndodonticsDraft, listEndodonticsContexts, type EndodonticsDraft } from './api';
import { getEndodonticsLockState } from './lock-state';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ID = 9223372036854775807n;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export type EndodonticsStudentDraftReadModel = Omit<EndodonticsDraft, 'content'>;
export type EndodonticsStudentDetailResult =
 | { status: 'visible'; draft: EndodonticsStudentDraftReadModel; lock: 'open' | 'closed' | 'unknown'; canEdit: boolean }
 | { status: 'denied' | 'unavailable' | 'uncertain' };

type StudentActor = { id: string; canWrite: boolean };

function studentActor(cookies: AstroCookies): StudentActor | null {
 const token = cookies.get('session')?.value;
 if (!token || !isTokenValid(token)) return null;
 const actor = decodeJwt(token);
 if (!actor || actor.role !== 'estudiante' || typeof actor.sub !== 'string' || !UUID.test(actor.sub)
  || !Array.isArray(actor.permissions) || actor.permissions.some((permission) => typeof permission !== 'string')
  || !actor.permissions.includes('endodontics-drafts:read')) return null;
 return { id: actor.sub, canWrite: actor.permissions.includes('endodontics-drafts:write') };
}

function validId(value: unknown): value is string {
 return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_ID;
}

function unavailableFor(error: unknown): Exclude<EndodonticsStudentDetailResult['status'], 'visible'> {
 if (error instanceof ApiError && error.status === 403) return 'denied';
 if (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) return 'unavailable';
 return 'uncertain';
}

/** Return the authorized same-request snapshot; content is exposed only after all read-scope checks pass. */
export async function loadEndodonticsStudentSnapshot(draftId: string, assignmentId: string, cookies: AstroCookies): Promise<
 | { status: 'visible'; draft: EndodonticsDraft; lock: 'open' | 'closed' | 'unknown'; canEdit: boolean }
 | { status: 'denied' | 'unavailable' | 'uncertain' }
> {
 const actor = studentActor(cookies);
 if (!actor) return { status: 'denied' };
 if (!validId(draftId) || !validId(assignmentId)) return { status: 'unavailable' };

 let draft: EndodonticsDraft;
 try {
  draft = await getEndodonticsDraft(draftId, cookies);
 } catch (error) {
  return { status: unavailableFor(error) };
 }
 // Defense in depth: the transport already checks the id, but this helper must never expose another draft as the requested one.
 if (draft.id !== draftId) return { status: 'uncertain' };
 if (draft.author_id !== actor.id) return { status: 'denied' };

 try {
  const discovery = await listEndodonticsContexts(cookies);
  if (discovery.status !== 'ok' || discovery.items.length === 0) return { status: 'denied' };
  let assignment: Awaited<ReturnType<typeof listAssignedPatients>>['items'][number] | undefined;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
   const page = await listAssignedPatients({ limit: PAGE_SIZE, offset: pageIndex * PAGE_SIZE }, cookies);
   assignment = page.items.find((item) => item.id === assignmentId);
   if (assignment) break;
   if (page.items.length < PAGE_SIZE) return { status: 'unavailable' };
  }
  if (!assignment) return { status: 'uncertain' };
  const contextual = discovery.items.some((item) => item.subject_id === assignment!.subject_id && item.academic_group_id === assignment!.academic_group_id);
  if (!contextual || assignment.patient_id !== draft.patient_id || assignment.subject_id !== draft.origin_subject_id || assignment.academic_group_id !== draft.origin_group_id) {
   return { status: 'unavailable' };
  }

  // Read scope is independent of write permission; read-only callers still receive this authorized snapshot.
  const lock = actor.canWrite ? await getEndodonticsLockState(draft.id, cookies, true) : 'unknown';
  return { status: 'visible', draft, lock, canEdit: actor.canWrite && lock === 'open' };
 } catch (error) {
  return { status: unavailableFor(error) };
 }
}

/** Preserve the existing content-free student read model for current callers. */
export async function loadEndodonticsStudentDetail(draftId: string, assignmentId: string, cookies: AstroCookies): Promise<EndodonticsStudentDetailResult> {
 const snapshot = await loadEndodonticsStudentSnapshot(draftId, assignmentId, cookies);
 if (snapshot.status !== 'visible') return snapshot;
 const { content: _content, ...readModel } = snapshot.draft;
 return { status: 'visible', draft: { ...readModel, status: 'draft' }, lock: snapshot.lock, canEdit: snapshot.canEdit };
}
