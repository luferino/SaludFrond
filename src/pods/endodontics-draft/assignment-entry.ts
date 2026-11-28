import type { AstroCookies } from 'astro';
import { ApiError } from '../../shared/apiClient';
import { listEndodonticsContexts, listEndodonticsDrafts, type EndodonticsContextPair, type EndodonticsDraft } from './api';

/** Assignment fields needed to match Endodontics contexts and drafts. */
export interface EndodonticsEntryAssignment { id: string; patient_id: string; subject_id: string; academic_group_id: string }
/** Presentation grants decoded from the session; the backend enforces every request. */
export interface EndodonticsEntryGrant { canRead: boolean; canWrite: boolean }
export interface EndodonticsDraftLink { id: string; created_at: string; updated_at: string }
export type EndodonticsVisibleEntry = { status: 'visible'; canCreate: boolean; drafts: EndodonticsDraftLink[]; listError: boolean };
/** `hidden`: no read grant or no matching context. `unavailable`: context discovery failed, so the page cannot tell which form applies. */
export type EndodonticsAssignmentEntry = { status: 'hidden' | 'unavailable' } | EndodonticsVisibleEntry;

export type EndodonticsCreateOutcome = 'denied' | 'rejected' | 'uncertain';

/** Spanish copy for the create handler outcomes; the handler's own English copy is never shown. */
export function endodonticsCreateFailureMessage(outcome: EndodonticsCreateOutcome): string {
 if (outcome === 'denied') return 'No tenés permiso para crear un borrador de Endodoncia en esta asignación.';
 if (outcome === 'rejected') return 'No se pudo crear el borrador de Endodoncia para esta asignación.';
 return 'No pudimos confirmar si el borrador se creó. Cada creación agrega un borrador nuevo: antes de crear otro, abrí la lista con el enlace de abajo y revisá si aparece.';
}

/** Exact subject and group match, as the student-context and student-detail resolvers already require. */
export function matchesEndodonticsContext(items: readonly EndodonticsContextPair[], subjectId: string, academicGroupId: string): boolean {
 return items.some((item) => item.subject_id === subjectId && item.academic_group_id === academicGroupId);
}

/** Drafts for this patient and origin subject/group, in the order the backend returned them (ID descending). */
export function endodonticsDraftsForAssignment(drafts: readonly EndodonticsDraft[], assignment: EndodonticsEntryAssignment): EndodonticsDraftLink[] {
 return drafts
  .filter((draft) => draft.patient_id === assignment.patient_id
   && draft.origin_subject_id === assignment.subject_id
   && draft.origin_group_id === assignment.academic_group_id)
  .map((draft) => ({ id: draft.id, created_at: draft.created_at, updated_at: draft.updated_at }));
}

function unauthorized(error: unknown): boolean {
 return error instanceof ApiError && error.status === 401;
}

/**
 * Entry state for one assignment. Discovery runs first: without a matching context the list is never requested.
 * A 401 propagates so the page can redirect to login. A failed list is reported as `listError`; it never hides `canCreate`.
 */
export async function loadEndodonticsAssignmentEntry(assignment: EndodonticsEntryAssignment, grant: EndodonticsEntryGrant, cookies: AstroCookies): Promise<EndodonticsAssignmentEntry> {
 if (!grant.canRead) return { status: 'hidden' };
 let discovery: Awaited<ReturnType<typeof listEndodonticsContexts>>;
 try {
  discovery = await listEndodonticsContexts(cookies);
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'unavailable' };
 }
 if (discovery.status !== 'ok' || !matchesEndodonticsContext(discovery.items, assignment.subject_id, assignment.academic_group_id)) {
  return { status: 'hidden' };
 }
 try {
  const drafts = await listEndodonticsDrafts(cookies);
  return { status: 'visible', canCreate: grant.canWrite, drafts: endodonticsDraftsForAssignment(drafts, assignment), listError: false };
 } catch (error) {
  if (unauthorized(error)) throw error;
  return { status: 'visible', canCreate: grant.canWrite, drafts: [], listError: true };
 }
}
