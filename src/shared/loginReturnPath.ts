import type { APIContext } from 'astro';
import { parseAssignmentListCoordinates } from '../pods/patient-assignment/list-coordinates';

const SESSION_KEY = 'hygieneDraftOwner';
const REFERENCE = '/auth/login?draft_ref=';
const TTL_SECONDS = 600;
const MAX_PER_OWNER = 8;
const MAX_PENDING = 1024;
type Session = APIContext['session'];
type PendingReturn = {
	identity: string | symbol;
	owner: string;
	expires: number;
	pathname: string;
	query: string;
	timer: ReturnType<typeof setTimeout>;
};

// Single Node instance: session snapshots carry only proof of ownership.
// Restarting the server invalidates every outstanding reference.
const pending = new Map<string, PendingReturn>();
const provisional = new WeakMap<NonNullable<Session>, symbol>();

function sessionIdentity(session: NonNullable<Session>) {
	if (session.sessionID) return session.sessionID;
	const identity = provisional.get(session) ?? Symbol();
	provisional.set(session, identity);
	return identity;
}

// Match the editor's positive BIGINT IDs without loading clinical API modules on every route.
function validDraftContextId(value: string): boolean {
	return /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= BigInt('9223372036854775807');
}

function draftQuery(pathname: string, searchParams: URLSearchParams) {
	const draft = /^\/hygiene-preventive-drafts\/(\d+)\/?$/.exec(pathname);
	if (!draft || !validDraftContextId(draft[1])) return;

	const assignments = searchParams.getAll('assignment_id');
	if (assignments.length !== 1 || !validDraftContextId(assignments[0])) return;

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
	// Invalid pagination is discarded independently. Validate the remaining carrier
	// as a unit, including duplicate, nested and unknown list_* fields.
	const carrier = new URLSearchParams(searchParams);
	carrier.delete(prefix + 'limit');
	carrier.delete(prefix + 'offset');
	try {
		const { filters } = parseAssignmentListCoordinates(carrier, true);
		for (const [key, value] of Object.entries(filters)) query.set('list_' + key, value);
		return { query, filtered: Object.keys(filters).length > 0 };
	} catch {
		return { query, filtered: false };
	}
}

function discard(ref: string) {
	const entry = pending.get(ref);
	if (entry) clearTimeout(entry.timer);
	pending.delete(ref);
}

async function remember(session: NonNullable<Session>, pathname: string, query: string) {
	let stored;
	try {
		stored = await session.get<string>(SESSION_KEY);
	} catch {
		return '/';
	}
	// After Astro loads the session, choose and publish one proof without yielding.
	// Other empty snapshots of that session can reuse it while a return is live.
	const identity = sessionIdentity(session);
	let owner = stored;
	for (const entry of pending.values()) {
		if (entry.identity === identity && entry.expires > Date.now()) {
			owner = entry.owner;
			break;
		}
	}
	owner ??= crypto.randomUUID();
	try { session.set(SESSION_KEY, owner, { ttl: TTL_SECONDS }); }
	catch { return '/'; }
	const owned: string[] = [];
	for (const [ref, entry] of pending) {
		if (entry.owner === owner) owned.push(ref);
	}
	if (owned.length >= MAX_PER_OWNER) discard(owned[0]);
	const oldest = pending.keys().next().value;
	if (pending.size >= MAX_PENDING && oldest) discard(oldest);

	const ref = REFERENCE + crypto.randomUUID();
	const timer = setTimeout(() => discard(ref), TTL_SECONDS * 1000);
	// Astro includes DOM timer types; only Node handles can release the event loop.
	const handle: unknown = timer;
	if (handle && typeof handle === 'object' && 'unref' in handle && typeof handle.unref === 'function') {
		handle.unref();
	}
	pending.set(ref, { identity: session.sessionID ?? identity, owner, pathname, query, expires: Date.now() + TTL_SECONDS * 1000, timer });
	return ref;
}

async function ownedReturn(ref: string, session: Session, consume: boolean) {
	if (!session || !ref.startsWith(REFERENCE)) return;
	let owner;
	try {
		owner = await session.get<string>(SESSION_KEY);
	} catch {
		return;
	}
	// No await between lookup and deletion: even stale snapshots can win only once.
	const entry = pending.get(ref);
	if (!entry || entry.owner !== owner || entry.expires <= Date.now()) return;
	if (consume) discard(ref);
	return entry;
}

export async function retryDraftReturn(ref: string | undefined, session: Session) {
	if (ref && await ownedReturn(ref, session, false)) return ref;
}

export async function loginRedirect({ url, session }: Pick<APIContext, 'url' | 'session'>): Promise<string> {
	const { pathname, searchParams } = url;
	const draft = draftQuery(pathname, searchParams);
	let target = pathname;
	if (draft?.filtered) {
		if (session) target = await remember(session, pathname, draft.query.toString());
	} else if (draft) {
		target += '?' + draft.query;
	}
	return '/auth/login?returnTo=' + encodeURIComponent(target);
}

// Called only after login succeeds. Never treat the reference as a destination.
export async function consumeLoginReturn(returnTo: string, session: Session): Promise<string> {
	if (!returnTo.startsWith(REFERENCE)) return returnTo;
	const entry = await ownedReturn(returnTo, session, true);
	if (!entry) return '/';
	const draft = draftQuery(entry.pathname, new URLSearchParams(entry.query));
	return draft?.filtered ? entry.pathname + '?' + draft.query : '/';
}
