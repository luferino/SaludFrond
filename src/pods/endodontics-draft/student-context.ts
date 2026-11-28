import type { AstroCookies } from 'astro';
import { ApiError } from '../../shared/apiClient';
import { decodeJwt, isTokenValid } from '../../shared/jwt';
import { listAssignedPatients, type AssignedPatient } from '../patient-assignment/api';
import { listEndodonticsContexts } from './api';

const ASSIGNMENT_ID = /^[1-9]\d{0,18}$/;
const MAX_ID = 9223372036854775807n;
const PAGE_SIZE = 100;
const MAX_ASSIGNMENT_PAGES = 10;

export type StudentContextResult =
 | { status: 'confirmed'; assignment: AssignedPatient; actorId: string }
 | { status: 'denied' }
 | { status: 'unavailable' }
 | { status: 'uncertain' };

function studentActor(cookies: AstroCookies): { sub: string } | null {
 const token = cookies.get('session')?.value;
 if (!token || !isTokenValid(token)) return null;
 const actor = decodeJwt(token);
 return actor?.role === 'estudiante'
  && typeof actor.sub === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actor.sub)
  && Array.isArray(actor.permissions)
  && actor.permissions.every((permission) => typeof permission === 'string')
  && actor.permissions.includes('endodontics-drafts:write')
  ? { sub: actor.sub }
  : null;
}

/** Resolve an assignment from the authenticated student's active list and require a matching enabled context. */
export async function resolveEndodonticsStudentContext(assignmentId: unknown, cookies: AstroCookies): Promise<StudentContextResult> {
 const actor = studentActor(cookies);
 if (!actor) return { status: 'denied' };
 if (typeof assignmentId !== 'string' || !ASSIGNMENT_ID.test(assignmentId) || BigInt(assignmentId) > MAX_ID) {
  return { status: 'unavailable' };
 }
 try {
  const discovery = await listEndodonticsContexts(cookies);
  if (discovery.status !== 'ok' || discovery.items.length === 0) return { status: 'denied' };
  for (let pageIndex = 0; pageIndex < MAX_ASSIGNMENT_PAGES; pageIndex += 1) {
   const offset = pageIndex * PAGE_SIZE;
   const page = await listAssignedPatients({ limit: PAGE_SIZE, offset }, cookies);
   const assignment = page.items.find((item) => item.id === assignmentId);
   if (assignment) {
    return discovery.items.some((pair) => pair.subject_id === assignment.subject_id
     && pair.academic_group_id === assignment.academic_group_id)
     ? { status: 'confirmed', assignment, actorId: actor.sub }
     : { status: 'denied' };
   }
   if (page.items.length < PAGE_SIZE) return { status: 'unavailable' };
  }
  return { status: 'uncertain' };
 } catch (error) {
  if (error instanceof ApiError && error.status === 403) return { status: 'denied' };
  if (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) return { status: 'unavailable' };
  return { status: 'uncertain' };
 }
}
