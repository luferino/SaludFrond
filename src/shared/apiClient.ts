import type { AstroCookies } from 'astro';
import { getSession, clearSession } from './session';

interface ApiClientOptions {
	method?: string;
	body?: unknown;
	cookies: AstroCookies;
	/** Extra request headers. Authorization and Content-Type are owned by the client; a caller value for either is dropped. */
	headers?: Record<string, string>;
}

const CLIENT_OWNED_HEADERS = ['authorization', 'content-type'];

interface ErrorEnvelope {
	error?: {
		code?: unknown;
		message?: unknown;
	};
}

export class ApiError extends Error {
	status: number;
	code?: string;

	constructor(status: number, message: string, code?: string) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		if (code !== undefined) {
			this.code = code;
		}
	}
}

export async function apiFetch<T>(
	path: string,
	opts: ApiClientOptions,
): Promise<T> {
	const token = getSession(opts.cookies);
	const headers = requestHeaders(opts.headers, token);

	const baseUrl = import.meta.env.PUBLIC_API_URL as string;

	try {
		const response = await fetch(`${baseUrl}${path}`, {
			method: opts.method ?? 'GET',
			headers,
			body: opts.body ? JSON.stringify(opts.body) : undefined,
		});

		if (!response.ok) {
			if (response.status === 401) {
				clearSession(opts.cookies);
			}

			const envelope = await parseErrorEnvelope(response);
			throw new ApiError(
				response.status,
				envelope.message,
				response.status === 401 ? 'UNAUTHORIZED' : envelope.code,
			);
		}

		return (await response.json()) as T;
	} catch (error) {
		if (error instanceof ApiError) {
			throw error;
		}
		throw new Error('Service unavailable');
	}
}

interface ApiBinaryOptions {
	method?: string;
	/** Raw bytes sent as-is; never serialized. Omit for a GET. */
	body?: Uint8Array<ArrayBuffer>;
	/** Content-Type of `body`; defaults to application/octet-stream. */
	contentType?: string;
	cookies: AstroCookies;
}

/**
 * Binary transport with the same session, base URL, 401 clear and ApiError semantics as apiFetch.
 * Success returns the raw Response unparsed; the caller checks status and content type.
 * No headers option: the caller cannot supply or override Authorization.
 */
export async function apiFetchBinary(path: string, opts: ApiBinaryOptions): Promise<Response> {
	const token = getSession(opts.cookies);
	const headers: Record<string, string> = {};
	if (opts.body) {
		headers['Content-Type'] = opts.contentType ?? 'application/octet-stream';
	}
	if (token) {
		headers['Authorization'] = `Bearer ${token}`;
	}

	const baseUrl = import.meta.env.PUBLIC_API_URL as string;

	let response: Response;
	try {
		response = await fetch(`${baseUrl}${path}`, {
			method: opts.method ?? 'GET',
			headers,
			body: opts.body,
			redirect: 'error',
		});
	} catch {
		throw new Error('Service unavailable');
	}

	if (!response.ok) {
		if (response.status === 401) {
			clearSession(opts.cookies);
		}

		const envelope = await parseErrorEnvelope(response);
		throw new ApiError(
			response.status,
			envelope.message,
			response.status === 401 ? 'UNAUTHORIZED' : envelope.code,
		);
	}

	return response;
}

/** Caller headers first, then the client-owned ones, so a caller cannot replace Authorization or Content-Type in any letter case. */
function requestHeaders(extra: Record<string, string> | undefined, token: string | null): Record<string, string> {
	const headers: Record<string, string> = {};
	for (const [name, value] of Object.entries(extra ?? {})) {
		if (!CLIENT_OWNED_HEADERS.includes(name.toLowerCase())) {
			headers[name] = value;
		}
	}
	headers['Content-Type'] = 'application/json';
	if (token) {
		headers['Authorization'] = `Bearer ${token}`;
	}
	return headers;
}

async function parseErrorEnvelope(
	response: Response,
): Promise<{ code?: string; message: string }> {
	const fallback = { message: `HTTP ${response.status}` };

	try {
		const body = (await response.json()) as ErrorEnvelope;
		if (!body || typeof body !== 'object' || !body.error) {
			return fallback;
		}

		const result: { code?: string; message: string } = { ...fallback };
		if (typeof body.error.code === 'string') {
			result.code = body.error.code;
		}
		if (typeof body.error.message === 'string') {
			result.message = body.error.message;
		}
		return result;
	} catch {
		return fallback;
	}
}