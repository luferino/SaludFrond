import type { AstroCookies } from 'astro';
import { apiFetch, ApiError } from '../../shared/apiClient';
import { academicPaginationQuery } from '../../shared/academic-api';
import type { AcademicPage, AcademicPagination } from '../../shared/academic-api';

export interface GroupSummary {
	id: string;
	academic_year: number;
	curriculum_semester: number;
	name: string;
}

export interface CreatedGroup extends GroupSummary {
	created_by: string | null;
	created_at: string;
}

export type GroupListResult =
	| { state: 'success'; page: AcademicPage<GroupSummary> }
	| { state: 'denied' }
	| { state: 'failed' };

const MAX_INT32 = 2_147_483_647;

function isPositiveInt32(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_INT32;
}

function isGroupSummary(value: unknown): value is GroupSummary {
	if (!value || typeof value !== 'object') return false;
	const group = value as Record<string, unknown>;
	return typeof group.id === 'string' && group.id.length > 0
		&& isPositiveInt32(group.academic_year)
		&& isPositiveInt32(group.curriculum_semester)
		&& typeof group.name === 'string' && group.name.trim().length > 0;
}

/** Fetches one backend-authoritative page of academic groups. */
export async function listGroups(
	pagination: AcademicPagination,
	cookies: AstroCookies,
	q?: string,
	careerId?: string,
): Promise<GroupListResult> {
	const term = q?.trim() ?? '';
	if (term.length > 100) return { state: 'failed' };
	try {
		const query = new URLSearchParams(academicPaginationQuery(pagination).slice(1));
		if (careerId) query.set('career_id', careerId);
		if (term) query.set('q', term);
		const page = await apiFetch<AcademicPage<GroupSummary>>(`/groups?${query}`, { cookies });
		if (!page || !Array.isArray(page.items)
			|| page.limit !== pagination.limit || page.offset !== pagination.offset
			|| !page.items.every(isGroupSummary)) {
			return { state: 'failed' };
		}
		return { state: 'success', page };
	} catch (error) {
		if (error instanceof ApiError && error.status === 403) return { state: 'denied' };
		if (error instanceof ApiError && error.status === 401) throw error;
		return { state: 'failed' };
	}
}

/** Creates one group; authorization and creator attribution remain backend-owned. */
export async function createGroup(
	input: { career_id: string; academic_year: number; curriculum_semester: number; name: string },
	cookies: AstroCookies,
): Promise<CreatedGroup> {
	return apiFetch<CreatedGroup>('/groups', {
		method: 'POST',
		body: input,
		cookies,
	});
}
