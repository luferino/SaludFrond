import type { APIRoute } from 'astro';
import { ApiError } from '../../../../../shared/apiClient';
import {
	CONSENT_ATTACHMENT_MAX_BYTES,
	getOralSurgeryConsentAttachment,
	uploadOralSurgeryConsentAttachment,
	validId,
} from '../../../../../pods/oral-surgery-draft/api';

/** Explicit same-origin download of a saved consent PDF. The backend decides who may read it; this route only forwards the session. */
export const prerender = false;

/** Backend statuses that keep their meaning; everything else is reported as 502 with a fixed message. */
const GET_REFUSALS: Partial<Record<number, string>> = {
	403: 'No tenés permiso para ver este documento.',
	404: 'El documento no está disponible.',
	409: 'El documento no está disponible en el estado actual.',
};
const POST_REFUSALS: Partial<Record<number, string>> = {
	400: 'El archivo debe ser un PDF válido.',
	401: 'Tu sesión venció. Iniciá sesión nuevamente.',
	403: 'No tenés permiso para realizar esta acción.',
	404: 'El documento no está disponible.',
	409: 'El documento no está disponible en el estado actual.',
	413: 'El archivo supera el máximo de 5 MiB.',
	415: 'El archivo debe ser un PDF.',
};
const ORIGIN_ERROR = 'La solicitud no es válida.';
const TYPE_ERROR = 'El archivo debe ser un PDF.';
const EMPTY_ERROR = 'El archivo está vacío.';
const INVALID_PDF_ERROR = 'El archivo debe ser un PDF válido.';
const SIZE_ERROR = 'El archivo supera el máximo de 5 MiB.';
const UPLOAD_UNCERTAIN = 'No se pudo confirmar el envío. Consultá el estado antes de volver a intentarlo.';

function refusal(status: number, message: string): Response {
	return new Response(message, {
		status,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff',
		},
	});
}

export const POST: APIRoute = async ({ params, cookies, request }) => {
	const origin = request.headers.get('origin');
	let sameOrigin = false;
	try {
		sameOrigin = !!origin && origin === new URL(request.url).origin;
	} catch { /* malformed request URL */ }
	if (!sameOrigin) return refusal(403, ORIGIN_ERROR);

	const { id, declarationId } = params;
	if (!validId(id) || !validId(declarationId)) {
		return refusal(400, 'Los identificadores del documento no son válidos.');
	}
	const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	if (mediaType !== 'application/pdf') return refusal(415, TYPE_ERROR);

	const reader = request.body?.getReader();
	if (!reader) return refusal(400, EMPTY_ERROR);
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.byteLength;
			if (size > CONSENT_ATTACHMENT_MAX_BYTES) {
				await reader.cancel();
				return refusal(413, SIZE_ERROR);
			}
			chunks.push(value);
		}
	} catch {
		return refusal(400, INVALID_PDF_ERROR);
	}
	if (size === 0) return refusal(400, EMPTY_ERROR);
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
		return refusal(400, INVALID_PDF_ERROR);
	}

	try {
		await uploadOralSurgeryConsentAttachment(id, declarationId, bytes, cookies);
		return new Response(null, { status: 201, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
	} catch (error) {
		if (error instanceof ApiError) {
			const message = POST_REFUSALS[error.status];
			if (message) return refusal(error.status, message);
		}
		return refusal(502, UPLOAD_UNCERTAIN);
	}
};

export const GET: APIRoute = async ({ params, cookies }) => {
	const { id, declarationId } = params;
	if (!validId(id) || !validId(declarationId)) {
		return refusal(400, 'Los identificadores del documento no son válidos.');
	}

	try {
		const bytes = await getOralSurgeryConsentAttachment(id, declarationId, cookies);
		return new Response(bytes, {
			status: 200,
			headers: {
				'Content-Type': 'application/pdf',
				'Content-Disposition': 'attachment; filename="signed-consent.pdf"',
				'Cache-Control': 'no-store',
				'X-Content-Type-Options': 'nosniff',
				'Referrer-Policy': 'no-referrer',
			},
		});
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) {
			const path = `/oral-surgery-drafts/${id}/consent/${declarationId}/attachment`;
			return new Response(null, {
				status: 303,
				headers: {
					Location: `/auth/login?returnTo=${encodeURIComponent(path)}`,
					'Cache-Control': 'no-store',
				},
			});
		}

		const refused = error instanceof ApiError ? GET_REFUSALS[error.status] : undefined;
		if (error instanceof ApiError && refused) {
			return refusal(error.status, refused);
		}

		return refusal(502, 'No se pudo obtener el documento. Intentalo de nuevo más tarde.');
	}
};
