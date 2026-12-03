import type { APIRoute } from 'astro';
import { ApiError } from '../../../../../shared/apiClient';
import { getOralSurgeryConsentAttachment, validId } from '../../../../../pods/oral-surgery-draft/api';

/** Explicit same-origin download of a saved consent PDF. The backend decides who may read it; this route only forwards the session. */
export const prerender = false;

/** Backend statuses that keep their meaning; everything else is reported as 502 with a fixed message. */
const REFUSALS: Partial<Record<number, string>> = {
	403: 'No tenés permiso para ver este documento.',
	404: 'El documento no está disponible.',
	409: 'El documento no está disponible en el estado actual.',
};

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

		const refused = error instanceof ApiError ? REFUSALS[error.status] : undefined;
		if (error instanceof ApiError && refused) {
			return refusal(error.status, refused);
		}

		return refusal(502, 'No se pudo obtener el documento. Intentalo de nuevo más tarde.');
	}
};
