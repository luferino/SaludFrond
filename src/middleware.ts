import { defineMiddleware } from 'astro/middleware';
import { isTokenValid } from './shared/jwt';
import { getSession } from './shared/session';

const PUBLIC_PATHS = ['/auth/login', '/auth/forgot-password', '/auth/reset-password'];

// Match the editor's positive BIGINT IDs without loading clinical API modules on every route.
function validDraftContextId(value: string): boolean {
	return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt('9223372036854775807');
}

function loginReturnPath({ pathname, searchParams }: URL): string {
	const draft = /^\/hygiene-preventive-drafts\/(\d+)\/?$/.exec(pathname);
	if (!draft || !validDraftContextId(draft[1])) return pathname;

	const assignments = searchParams.getAll('assignment_id');
	if (assignments.length !== 1 || !validDraftContextId(assignments[0])) return pathname;

	const query = new URLSearchParams({ assignment_id: assignments[0] });
	// As in parseAssignmentListCoordinates, a list carrier supersedes legacy pagination.
	const prefix = [...searchParams.keys()].some((key) => key.startsWith('list_')) ? 'list_' : '';
	for (const [name, min, max] of [['limit', 1, 100], ['offset', 0, Number.MAX_SAFE_INTEGER]] as const) {
		const key = prefix + name;
		const values = searchParams.getAll(key);
		if (values.length !== 1 || !/^\d+$/.test(values[0])) continue;
		const value = Number(values[0]);
		if (value >= min && value <= max) query.set(key, String(value));
	}
	return `${pathname}?${query}`;
}

export const onRequest = defineMiddleware(async (context, next) => {
	const { pathname } = context.url;

	if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
		return next();
	}

	const token = getSession(context.cookies);

	if (token && isTokenValid(token)) {
		return next();
	}

	const returnTo = encodeURIComponent(loginReturnPath(context.url));
	return context.redirect(`/auth/login?returnTo=${returnTo}`);
});
