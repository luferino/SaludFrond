import type { AstroCookies } from 'astro';
import { apiFetch } from '../../shared/apiClient';

export type OdontologyHistoryItem =
	| { kind: 'oral_surgery'; id: string; draft_id: string; status: 'closed'; finalized_at: string }
	| { kind: 'endodontics'; id: string; draft_id: string; status: 'closed' | 'discharged'; finalized_at: string }
	| { kind: 'hygiene_procedure'; id: string; draft_id: string; status: 'approved'; finalized_at: string };

export interface OdontologyHistoryPage {
	limit: number;
	offset: number;
}

const DEFAULT_PAGE: OdontologyHistoryPage = { limit: 50, offset: 0 };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL_ID_PATTERN = /^[1-9]\d*$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const ROW_KEYS = ['kind', 'id', 'draft_id', 'status', 'finalized_at'];

export function parseOdontologyHistoryPage(params: URLSearchParams): OdontologyHistoryPage {
	const limit = parseQueryInteger(params, 'history_limit', 1, 100, DEFAULT_PAGE.limit);
	const offset = parseQueryInteger(params, 'history_offset', 0, 2_147_483_647, DEFAULT_PAGE.offset);
	return { limit, offset };
}

export async function listOdontologyPatientHistory(
	patientId: string,
	cookies: AstroCookies,
	page: OdontologyHistoryPage = DEFAULT_PAGE,
): Promise<OdontologyHistoryItem[]> {
	if (typeof patientId !== 'string' || !UUID_PATTERN.test(patientId)) {
		throw new Error('El identificador de paciente no es válido');
	}
	validatePage(page);

	const query = new URLSearchParams({ limit: String(page.limit), offset: String(page.offset) });
	const response: unknown = await apiFetch<unknown>(
		`/odontology-patient-history/${patientId}?${query.toString()}`,
		{ cookies, method: 'GET' },
	);
	if (!isRecord(response) || !hasExactKeys(response, ['items']) || !Array.isArray(response.items) || response.items.length > page.limit) {
		throw new Error('La respuesta del historial odontológico no es válida');
	}
	if (!response.items.every(isOdontologyHistoryItem)) {
		throw new Error('La respuesta del historial odontológico no es válida');
	}
	return response.items;
}

function parseQueryInteger(params: URLSearchParams, key: string, min: number, max: number, fallback: number): number {
	const values = params.getAll(key);
	if (values.length === 0) return fallback;
	if (values.length !== 1 || !/^(0|[1-9]\d*)$/.test(values[0])) {
		throw new Error(`El parámetro ${key} no es válido`);
	}
	const value = Number(values[0]);
	if (!Number.isSafeInteger(value) || value < min || value > max) {
		throw new Error(`El parámetro ${key} no es válido`);
	}
	return value;
}

function validatePage(page: OdontologyHistoryPage): void {
	if (!isRecord(page) || !hasExactKeys(page, ['limit', 'offset']) ||
		!Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100 ||
		!Number.isInteger(page.offset) || page.offset < 0 || page.offset > 2_147_483_647) {
		throw new Error('La paginación del historial odontológico no es válida');
	}
}

function isOdontologyHistoryItem(value: unknown): value is OdontologyHistoryItem {
	if (!isRecord(value) || !hasExactKeys(value, ROW_KEYS) ||
		typeof value.id !== 'string' || !DECIMAL_ID_PATTERN.test(value.id) ||
		typeof value.draft_id !== 'string' || !DECIMAL_ID_PATTERN.test(value.draft_id) ||
		typeof value.finalized_at !== 'string' || !isIsoTimestamp(value.finalized_at)) {
		return false;
	}
	if (value.kind === 'oral_surgery') return value.status === 'closed';
	if (value.kind === 'endodontics') return value.status === 'closed' || value.status === 'discharged';
	if (value.kind === 'hygiene_procedure') return value.status === 'approved';
	return false;
}

function isIsoTimestamp(value: string): boolean {
	if (!ISO_TIMESTAMP_PATTERN.test(value)) return false;
	const wallClock = value.slice(0, 19);
	const date = Date.parse(`${wallClock}Z`);
	return Number.isFinite(Date.parse(value)) && Number.isFinite(date) && new Date(date).toISOString().startsWith(wallClock);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
	const keys = Object.keys(value);
	return keys.length === expected.length && expected.every((key) => Object.hasOwn(value, key));
}
