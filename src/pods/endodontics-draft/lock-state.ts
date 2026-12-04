import type { AstroCookies } from 'astro';
import { ApiError, apiFetch } from '../../shared/apiClient';

type EndodonticsLockState = 'open' | 'closed' | 'unknown';

function isRecord(value: unknown): value is Record<string, unknown> {
 return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read the paired report only after the caller has independently confirmed draft visibility and write scope. */
export async function getEndodonticsLockState(draftId: string, cookies: AstroCookies, scopeConfirmed: boolean): Promise<EndodonticsLockState> {
 if (!scopeConfirmed || !/^[1-9]\d{0,18}$/.test(draftId) || BigInt(draftId) > 9223372036854775807n) return 'unknown';
 try {
  const report = await apiFetch<unknown>(`/endodontics-drafts/${draftId}/treatment-report`, { cookies });
  if (!isRecord(report) || report.draft_id !== draftId) return 'unknown';
  if (report.status === 'closed') return 'closed';
  if (report.status === 'draft') return 'open';
  return 'unknown';
 } catch (error) {
  // An absent report is an open signal only because the caller supplied confirmed visibility and scope.
  if (error instanceof ApiError && error.status === 404) return 'open';
  return 'unknown';
 }
}
