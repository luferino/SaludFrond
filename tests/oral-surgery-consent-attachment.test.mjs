import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const CLIENT = 'src/shared/apiClient.ts';
const API = 'src/pods/oral-surgery-draft/api.ts';
const ENDPOINT = 'src/pages/oral-surgery-drafts/[id]/consent/[declarationId]/attachment.ts';
const DRAFT_ID = '9223372036854775807';
const DECLARATION_ID = '42';
const ATTACHMENT_PATH = `/oral-surgery-drafts/${DRAFT_ID}/consent/${DECLARATION_ID}/attachment`;
const MAX_BYTES = 5 * 1024 * 1024;
const PDF_TEXT = '%PDF-1.4\n% ficticio\n%%EOF';
const CONFIRMATION = 'El resultado no se pudo confirmar. Consultá el estado antes de volver a intentarlo.';
const ID_ERROR = 'El identificador del borrador o de la declaración no es válido.';
const EMPTY_ERROR = 'El archivo está vacío.';
const SIZE_ERROR = 'El archivo supera el máximo de 5 MiB.';
const PDF_ERROR = 'El archivo debe ser un PDF.';
const DOWNLOAD_ERROR = 'La respuesta del documento firmado no es válida.';
const BACKEND_SECRET = 'SECRET backend detail';

const plain = (value) => JSON.parse(JSON.stringify(value));
const bytesOf = (text) => new Uint8Array(Buffer.from(text, 'latin1'));
const sized = (size) => {
	const bytes = new Uint8Array(size);
	bytes.set(bytesOf('%PDF-'));
	return bytes;
};

/** Load a real module graph (entry plus its relative imports) with an isolated fetch; every request is recorded. */
async function load(entry, { responses = [], token = 'session-token' } = {}) {
	const requests = [];
	const deleted = [];
	const cookies = {
		get: (name) => (name === 'session' && token ? { value: token } : undefined),
		delete(name, options) { deleted.push([name, options]); },
		set() { throw new Error('unexpected cookie write'); },
	};
	const sandbox = vm.createContext({
		URL, Response, Headers, Error, TypeError, Uint8Array, ArrayBuffer, Date, BigInt, Set,
		fetch: async (url, init) => {
			requests.push({ url, method: init.method, headers: init.headers, body: init.body });
			const next = responses.shift();
			if (!next) throw new Error(`Unexpected request ${init.method} ${url}`);
			if (next.network) throw new TypeError('fetch failed');
			if (next.empty) return new Response(null, { status: next.status ?? 201 });
			if (next.raw !== undefined) return new Response(next.raw, { status: next.status ?? 200, headers: next.headers });
			return Response.json(next.body ?? {}, { status: next.status ?? 200 });
		},
	});
	// Create every module of the graph first, then link each one once against the complete map.
	const modules = new Map();
	async function create(href) {
		if (modules.has(href)) return;
		const code = await readFile(new URL(href), 'utf8');
		const output = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
		const mod = new vm.SourceTextModule(output, {
			context: sandbox,
			identifier: href,
			initializeImportMeta: (meta) => { meta.env = { PUBLIC_API_URL: 'https://backend.invalid', PROD: false }; },
		});
		modules.set(href, mod);
		for (const request of mod.moduleRequests) {
			if (request.specifier.startsWith('astro')) continue;
			await create(new URL(request.specifier.endsWith('.ts') ? request.specifier : `${request.specifier}.ts`, href).href);
		}
	}
	const entryHref = new URL(entry, root).href;
	await create(entryHref);
	for (const mod of modules.values()) {
		if (mod.status !== 'unlinked') continue;
		await mod.link((specifier, parent) => {
			if (specifier.startsWith('astro')) return new vm.SyntheticModule([], function () {}, { context: sandbox });
			const target = new URL(specifier.endsWith('.ts') ? specifier : `${specifier}.ts`, parent.identifier).href;
			if (!modules.has(target)) throw new Error(`unresolved import ${specifier} from ${parent.identifier}`);
			return modules.get(target);
		});
	}
	const mod = modules.get(entryHref);
	await mod.evaluate();
	return { ns: mod.namespace, cookies, requests, deleted };
}

/** Backend error envelope, the shape the real API returns. */
const envelope = (status, code, message) => ({ status, body: { error: { code, message } } });

// ---------------------------------------------------------------- apiClient: binary helper

test('apiFetchBinary POSTs the raw body with its content type and the session token, never as JSON', async () => {
	const h = await load(CLIENT, { responses: [{ empty: true, status: 201 }] });
	const bytes = bytesOf(PDF_TEXT);
	const response = await h.ns.apiFetchBinary('/x', { method: 'POST', body: bytes, contentType: 'application/pdf', cookies: h.cookies });
	assert.equal(response.status, 201);
	const [request] = h.requests;
	assert.equal(request.url, 'https://backend.invalid/x');
	assert.equal(request.method, 'POST');
	assert.deepEqual(plain(request.headers), { 'Content-Type': 'application/pdf', Authorization: 'Bearer session-token' });
	assert.strictEqual(request.body, bytes);
});

test('apiFetchBinary GET sends no body and no content type, and returns the raw response', async () => {
	const h = await load(CLIENT, { responses: [{ raw: PDF_TEXT, headers: { 'Content-Type': 'application/pdf' } }] });
	const response = await h.ns.apiFetchBinary('/x', { cookies: h.cookies });
	const [request] = h.requests;
	assert.equal(request.method, 'GET');
	assert.equal(request.body, undefined);
	assert.deepEqual(plain(request.headers), { Authorization: 'Bearer session-token' });
	assert.equal(response.headers.get('content-type'), 'application/pdf');
	assert.equal(await response.text(), PDF_TEXT);
});

test('apiFetchBinary sends no Authorization without a session and cannot be given one by the caller', async () => {
	const anonymous = await load(CLIENT, { token: null, responses: [{ empty: true, status: 201 }] });
	await anonymous.ns.apiFetchBinary('/x', { method: 'POST', body: bytesOf(PDF_TEXT), contentType: 'application/pdf', cookies: anonymous.cookies });
	assert.deepEqual(plain(anonymous.requests[0].headers), { 'Content-Type': 'application/pdf' });

	const hostile = await load(CLIENT, { responses: [{ empty: true, status: 201 }] });
	await hostile.ns.apiFetchBinary('/x', {
		method: 'POST', body: bytesOf(PDF_TEXT), contentType: 'application/pdf', cookies: hostile.cookies,
		headers: { Authorization: 'Bearer hostile', authorization: 'Bearer hostile' },
	});
	assert.deepEqual(plain(hostile.requests[0].headers), { 'Content-Type': 'application/pdf', Authorization: 'Bearer session-token' });
});

test('apiFetchBinary maps backend errors to ApiError with the envelope message and code', async () => {
	const cases = [
		[400, 'VALIDATION', 'bad request text'],
		[403, 'FORBIDDEN', 'forbidden text'],
		[404, 'NOT_FOUND', 'not found text'],
		[409, 'CONFLICT', 'conflict text'],
		[413, 'TOO_LARGE', 'too large text'],
		[415, 'UNSUPPORTED', 'unsupported text'],
	];
	for (const [status, code, message] of cases) {
		const h = await load(CLIENT, { responses: [envelope(status, code, message)] });
		await assert.rejects(
			h.ns.apiFetchBinary('/x', { method: 'POST', body: bytesOf(PDF_TEXT), contentType: 'application/pdf', cookies: h.cookies }),
			(error) => error instanceof h.ns.ApiError && error.status === status && error.code === code && error.message === message,
		);
		assert.deepEqual(h.deleted, [], `status ${status} must not clear the session`);
	}
});

test('apiFetchBinary clears the session on 401 and reports the UNAUTHORIZED code', async () => {
	const h = await load(CLIENT, { responses: [envelope(401, 'EXPIRED', 'expired text')] });
	await assert.rejects(
		h.ns.apiFetchBinary('/x', { cookies: h.cookies }),
		(error) => error instanceof h.ns.ApiError && error.status === 401 && error.code === 'UNAUTHORIZED',
	);
	assert.equal(h.deleted.length, 1);
	assert.equal(h.deleted[0][0], 'session');
});

test('apiFetchBinary reports network failures as Service unavailable, not as ApiError', async () => {
	const h = await load(CLIENT, { responses: [{ network: true }] });
	await assert.rejects(h.ns.apiFetchBinary('/x', { cookies: h.cookies }), (error) => !(error instanceof h.ns.ApiError) && error.message === 'Service unavailable');
});

test('apiFetch keeps its JSON request shape, parsed success body and 401 session clear', async () => {
	const ok = await load(CLIENT, { responses: [{ body: { ok: true } }] });
	const result = await ok.ns.apiFetch('/x', { method: 'POST', body: { a: 1 }, cookies: ok.cookies });
	assert.deepEqual(plain(result), { ok: true });
	assert.deepEqual(Object.keys(ok.requests[0].headers), ['Content-Type', 'Authorization']);
	assert.equal(ok.requests[0].body, JSON.stringify({ a: 1 }));

	const expired = await load(CLIENT, { responses: [envelope(401, 'EXPIRED', 'expired text')] });
	await assert.rejects(expired.ns.apiFetch('/x', { cookies: expired.cookies }), (error) => error.status === 401 && error.code === 'UNAUTHORIZED');
	assert.equal(expired.deleted[0][0], 'session');
});

// ---------------------------------------------------------------- pod api: upload

test('upload rejects invalid ids before any request', async () => {
	const h = await load(API);
	const bytes = bytesOf(PDF_TEXT);
	for (const [draftId, declarationId] of [['0', DECLARATION_ID], ['01', DECLARATION_ID], ['1.5', DECLARATION_ID], ['9223372036854775808', DECLARATION_ID], [DRAFT_ID, ''], [DRAFT_ID, '-1'], [DRAFT_ID, 'x']]) {
		await assert.rejects(h.ns.uploadOralSurgeryConsentAttachment(draftId, declarationId, bytes, h.cookies), { message: ID_ERROR });
	}
	assert.equal(h.requests.length, 0);
});

test('upload guards reject empty, oversized and non-PDF bytes before any request', async () => {
	const h = await load(API);
	const upload = (bytes) => h.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytes, h.cookies);
	await assert.rejects(upload(new Uint8Array(0)), { message: EMPTY_ERROR });
	await assert.rejects(upload(sized(MAX_BYTES + 1)), { message: SIZE_ERROR });
	for (const text of ['%PNG-1.4', '%PDF1.4', 'PDF-1.4', 'PK\u0003\u0004', '']) {
		await assert.rejects(upload(bytesOf(text)), { message: text === '' ? EMPTY_ERROR : PDF_ERROR });
	}
	assert.equal(h.requests.length, 0);
});

test('upload accepts exactly 5 MiB and sends the raw PDF bytes with application/pdf', async () => {
	const h = await load(API, { responses: [{ empty: true, status: 201 }] });
	const bytes = sized(MAX_BYTES);
	assert.equal(await h.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytes, h.cookies), undefined);
	const [request] = h.requests;
	assert.equal(request.method, 'POST');
	assert.equal(request.url, `https://backend.invalid${ATTACHMENT_PATH}`);
	assert.deepEqual(plain(request.headers), { 'Content-Type': 'application/pdf', Authorization: 'Bearer session-token' });
	assert.strictEqual(request.body, bytes);
});

test('upload succeeds on exactly 201, with or without a body', async () => {
	const empty = await load(API, { responses: [{ empty: true, status: 201 }] });
	await empty.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytesOf(PDF_TEXT), empty.cookies);
	const withBody = await load(API, { responses: [{ raw: 'created', status: 201 }] });
	await withBody.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytesOf(PDF_TEXT), withBody.cookies);
});

test('upload treats every other 2xx as an unconfirmed result', async () => {
	for (const status of [200, 202, 204]) {
		const h = await load(API, { responses: [{ empty: true, status }] });
		await assert.rejects(h.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytesOf(PDF_TEXT), h.cookies), { message: CONFIRMATION });
	}
});

test('upload maps each backend error status to ApiError, clearing the session only on 401', async () => {
	const cases = [
		[400, 'INVALID_PDF', 'bad pdf text'],
		[401, 'EXPIRED', 'expired text'],
		[403, 'FORBIDDEN', 'forbidden text'],
		[404, 'NOT_FOUND', 'not found text'],
		[409, 'CONFLICT', 'conflict text'],
		[413, 'TOO_LARGE', 'too large text'],
		[415, 'UNSUPPORTED', 'unsupported text'],
	];
	for (const [status, code, message] of cases) {
		const h = await load(API, { responses: [envelope(status, code, message)] });
		const expectedCode = status === 401 ? 'UNAUTHORIZED' : code;
		await assert.rejects(
			h.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytesOf(PDF_TEXT), h.cookies),
			(error) => error.name === 'ApiError' && error.status === status && error.code === expectedCode && error.message === message,
		);
		assert.equal(h.deleted.length, status === 401 ? 1 : 0, `session clear for ${status}`);
	}
});

test('upload reports network failures as Service unavailable', async () => {
	const h = await load(API, { responses: [{ network: true }] });
	await assert.rejects(h.ns.uploadOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, bytesOf(PDF_TEXT), h.cookies), { message: 'Service unavailable' });
});

// ---------------------------------------------------------------- pod api: download

test('download rejects invalid ids before any request', async () => {
	const h = await load(API);
	await assert.rejects(h.ns.getOralSurgeryConsentAttachment('0', DECLARATION_ID, h.cookies), { message: ID_ERROR });
	await assert.rejects(h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, '01', h.cookies), { message: ID_ERROR });
	assert.equal(h.requests.length, 0);
});

test('download returns the bytes for 200 with an application/pdf media type, parameters allowed', async () => {
	for (const contentType of ['application/pdf', 'application/pdf; charset=binary']) {
		const h = await load(API, { responses: [{ raw: bytesOf(PDF_TEXT), headers: { 'Content-Type': contentType } }] });
		const bytes = await h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, h.cookies);
		assert.equal(Buffer.from(bytes).toString('latin1'), PDF_TEXT);
		const [request] = h.requests;
		assert.equal(request.method, 'GET');
		assert.equal(request.url, `https://backend.invalid${ATTACHMENT_PATH}`);
		assert.equal(request.body, undefined);
		assert.deepEqual(plain(request.headers), { Authorization: 'Bearer session-token' });
	}
});

test('download refuses any 200 that is not application/pdf, without passing its body through', async () => {
	for (const contentType of ['text/html; charset=utf-8', 'application/octet-stream', 'application/json']) {
		const h = await load(API, { responses: [{ raw: '<html>leak</html>', headers: { 'Content-Type': contentType } }] });
		await assert.rejects(h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, h.cookies), (error) => {
			assert.equal(error.message, DOWNLOAD_ERROR);
			assert.ok(!String(error.message).includes('leak'));
			return true;
		});
	}
});

test('download refuses every non-200 2xx even when the body is a PDF', async () => {
	for (const status of [201, 206]) {
		const h = await load(API, { responses: [{ raw: bytesOf(PDF_TEXT), status, headers: { 'Content-Type': 'application/pdf' } }] });
		await assert.rejects(h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, h.cookies), { message: DOWNLOAD_ERROR });
	}
	const empty = await load(API, { responses: [{ empty: true, status: 204 }] });
	await assert.rejects(empty.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, empty.cookies), { message: DOWNLOAD_ERROR });
});

test('download maps each backend error status to ApiError, clearing the session only on 401', async () => {
	const cases = [
		[400, 'INVALID', 'bad text'],
		[401, 'EXPIRED', 'expired text'],
		[403, 'FORBIDDEN', 'forbidden text'],
		[404, 'NOT_FOUND', 'not found text'],
		[409, 'CONFLICT', 'conflict text'],
		[413, 'TOO_LARGE', 'too large text'],
		[415, 'UNSUPPORTED', 'unsupported text'],
		[500, 'INTERNAL', 'internal text'],
	];
	for (const [status, code, message] of cases) {
		const h = await load(API, { responses: [envelope(status, code, message)] });
		const expectedCode = status === 401 ? 'UNAUTHORIZED' : code;
		await assert.rejects(
			h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, h.cookies),
			(error) => error.name === 'ApiError' && error.status === status && error.code === expectedCode && error.message === message,
		);
		assert.equal(h.deleted.length, status === 401 ? 1 : 0, `session clear for ${status}`);
	}
});

test('download reports network failures as Service unavailable', async () => {
	const h = await load(API, { responses: [{ network: true }] });
	await assert.rejects(h.ns.getOralSurgeryConsentAttachment(DRAFT_ID, DECLARATION_ID, h.cookies), { message: 'Service unavailable' });
});

// ---------------------------------------------------------------- same-origin endpoint

const ctx = (h, params = { id: DRAFT_ID, declarationId: DECLARATION_ID }, request = new Request(`https://app.invalid${ATTACHMENT_PATH}`)) => ({ params, cookies: h.cookies, request });
const text = async (response) => response.text();
const postRequest = (body = bytesOf(PDF_TEXT), headers = { Origin: 'https://app.invalid', 'Content-Type': 'application/pdf' }) => new Request(`https://app.invalid${ATTACHMENT_PATH}`, { method: 'POST', headers, body });

test('the attachment route is dynamic and exposes GET and POST', async () => {
	const h = await load(ENDPOINT);
	assert.equal(h.ns.prerender, false);
	assert.equal(typeof h.ns.GET, 'function');
	assert.equal(typeof h.ns.POST, 'function');
});

test('a successful download returns the PDF with the exact security and disposition headers', async () => {
	const h = await load(ENDPOINT, { responses: [{ raw: bytesOf(PDF_TEXT), headers: { 'Content-Type': 'application/pdf' } }] });
	const response = await h.ns.GET(ctx(h));
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('content-type'), 'application/pdf');
	assert.equal(response.headers.get('content-disposition'), 'attachment; filename="signed-consent.pdf"');
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
	assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
	assert.equal(Buffer.from(await response.arrayBuffer()).toString('latin1'), PDF_TEXT);
	assert.equal(h.requests[0].url, `https://backend.invalid${ATTACHMENT_PATH}`);
	assert.deepEqual(plain(h.requests[0].headers), { Authorization: 'Bearer session-token' });
});

test('POST requires a same-origin Origin before body consumption or backend access', async () => {
	for (const origin of ['https://foreign.invalid', null, 'not an origin']) {
		const h = await load(ENDPOINT);
		const request = postRequest(bytesOf(PDF_TEXT), { ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/pdf' });
		const response = await h.ns.POST(ctx(h, undefined, request));
		assert.equal(response.status, 403);
		assert.equal(request.bodyUsed, false, 'foreign or missing Origin must be rejected before reading the body');
		assert.equal(response.headers.get('cache-control'), 'no-store');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(h.requests.length, 0);
	}
});

test('POST rejects invalid ids, media types, empty and invalid PDFs before forwarding', async () => {
	const invalid = [
		[{ id: '0', declarationId: DECLARATION_ID }, postRequest(), 400],
		[undefined, postRequest(bytesOf(PDF_TEXT), { Origin: 'https://app.invalid', 'Content-Type': 'application/json' }), 415],
		[undefined, postRequest(new Uint8Array(0)), 400],
		[undefined, postRequest(bytesOf('%PNG-1.4')), 400],
	];
	for (const [params, request, status] of invalid) {
		const h = await load(ENDPOINT);
		const response = await h.ns.POST(ctx(h, params, request));
		assert.equal(response.status, status);
		assert.equal(response.headers.get('cache-control'), 'no-store');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(h.requests.length, 0);
	}
});

test('POST enforces the streamed 5 MiB limit and cancels an overflowing body', async () => {
	let cancelled = false;
	const stream = new ReadableStream({
		start(controller) { controller.enqueue(sized(MAX_BYTES + 1)); },
		cancel() { cancelled = true; },
	});
	const request = new Request(`https://app.invalid${ATTACHMENT_PATH}`, { method: 'POST', headers: { Origin: 'https://app.invalid', 'Content-Type': 'application/pdf' }, body: stream, duplex: 'half' });
	const h = await load(ENDPOINT);
	const response = await h.ns.POST(ctx(h, undefined, request));
	assert.equal(response.status, 413);
	assert.equal(cancelled, true);
	assert.equal(h.requests.length, 0);
});

test('POST forwards a valid PDF once as raw bytes and accepts only 201 empty', async () => {
	const exactLimitPdf = sized(MAX_BYTES);
	const h = await load(ENDPOINT, { responses: [{ empty: true, status: 201 }] });
	const response = await h.ns.POST(ctx(h, undefined, postRequest(exactLimitPdf)));
	assert.equal(response.status, 201);
	assert.equal(await text(response), '');
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
	assert.deepEqual(plain(h.requests[0].headers), { 'Content-Type': 'application/pdf', Authorization: 'Bearer session-token' });
	assert.equal(h.requests[0].method, 'POST');
	assert.equal(h.requests[0].body.byteLength, MAX_BYTES);
	assert.equal(Buffer.from(h.requests[0].body).subarray(0, 5).toString('latin1'), '%PDF-');
});

test('POST preserves expected refusal statuses and maps unexpected or network outcomes to safe 502', async () => {
	for (const status of [400, 401, 403, 404, 409, 413, 415]) {
		const h = await load(ENDPOINT, { responses: [envelope(status, 'CODE', BACKEND_SECRET)] });
		const response = await h.ns.POST(ctx(h, undefined, postRequest()));
		assert.equal(response.status, status);
		assert.ok(!(await text(response)).includes(BACKEND_SECRET));
		assert.equal(response.headers.get('cache-control'), 'no-store');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
	}
	for (const outcome of [envelope(500, 'INTERNAL', BACKEND_SECRET), { network: true }, { empty: true, status: 200 }]) {
		const h = await load(ENDPOINT, { responses: [outcome] });
		const response = await h.ns.POST(ctx(h, undefined, postRequest()));
		assert.equal(response.status, 502);
		assert.ok(!(await text(response)).includes(BACKEND_SECRET));
	}
});

test('invalid ids answer 400 in Spanish plain text without calling the backend', async () => {
	const h = await load(ENDPOINT);
	for (const params of [
		{ id: '0', declarationId: DECLARATION_ID },
		{ id: DRAFT_ID, declarationId: '01' },
		{ id: 'abc', declarationId: DECLARATION_ID },
		{ id: '9223372036854775808', declarationId: DECLARATION_ID },
		{ id: undefined, declarationId: DECLARATION_ID },
	]) {
		const response = await h.ns.GET(ctx(h, params));
		assert.equal(response.status, 400);
		assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
		assert.equal(response.headers.get('cache-control'), 'no-store');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
		assert.equal(await text(response), 'Los identificadores del documento no son válidos.');
	}
	assert.equal(h.requests.length, 0);
});

test('a backend 401 redirects with 303 to login returning to the attachment path and clears the session', async () => {
	const h = await load(ENDPOINT, { responses: [envelope(401, 'EXPIRED', BACKEND_SECRET)] });
	const response = await h.ns.GET(ctx(h));
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), `/auth/login?returnTo=${encodeURIComponent(ATTACHMENT_PATH)}`);
	assert.equal(h.deleted[0][0], 'session');
	assert.ok(!(await text(response)).includes(BACKEND_SECRET));
});

test('backend 403, 404 and 409 keep their status with a fixed Spanish message, never the backend text', async () => {
	const cases = [
		[403, 'No tenés permiso para ver este documento.'],
		[404, 'El documento no está disponible.'],
		[409, 'El documento no está disponible en el estado actual.'],
	];
	for (const [status, message] of cases) {
		const h = await load(ENDPOINT, { responses: [envelope(status, 'CODE', BACKEND_SECRET)] });
		const response = await h.ns.GET(ctx(h));
		assert.equal(response.status, status);
		assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
		assert.equal(response.headers.get('cache-control'), 'no-store');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
		const body = await text(response);
		assert.equal(body, message);
		assert.ok(!body.includes(BACKEND_SECRET));
		assert.equal(h.requests.length, 1, 'the endpoint forwards exactly one backend request');
		assert.equal(h.deleted.length, 0);
	}
});

test('other backend errors and network failures answer 502 without echoing anything', async () => {
	for (const response of [envelope(400, 'X', BACKEND_SECRET), envelope(413, 'X', BACKEND_SECRET), envelope(415, 'X', BACKEND_SECRET), envelope(500, 'X', BACKEND_SECRET), { network: true }, { raw: '<html>not a pdf</html>', headers: { 'Content-Type': 'text/html' } }]) {
		const h = await load(ENDPOINT, { responses: [response] });
		const result = await h.ns.GET(ctx(h));
		assert.equal(result.status, 502);
		assert.equal(result.headers.get('content-type'), 'text/plain; charset=utf-8');
		assert.equal(result.headers.get('cache-control'), 'no-store');
		assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
		const body = await text(result);
		assert.equal(body, 'No se pudo obtener el documento. Intentalo de nuevo más tarde.');
		assert.ok(!body.includes(BACKEND_SECRET) && !body.includes('html'));
	}
});
