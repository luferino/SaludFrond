import { buildAssignmentReportXlsx } from './xlsx';
import type { AssignmentReportDates, AssignmentReportPageState } from './report';

export const ASSIGNMENT_REPORT_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** One report row with the same display labels the report table shows. */
export interface AssignmentReportRow { career: string; subject: string; group: string; assignmentCount: number }

export type AssignmentReportDownload =
	| { state: 'unavailable' }
	| { state: 'failed' }
	| { state: 'ready'; href: string; filename: string; type: string };

/** Display rows for a visible report; subject and group names fall back to their identifiers. */
export function assignmentReportRows(pageState: AssignmentReportPageState): AssignmentReportRow[] {
	if (pageState.state !== 'success') return [];
	return pageState.report.items.map((item) => ({
		career: item.career || 'Carrera no disponible',
		subject: pageState.subjectNames[item.subject_id] ?? item.subject_id,
		group: pageState.groupNames[item.academic_group_id] ?? item.academic_group_id,
		assignmentCount: item.assignment_count,
	}));
}

function base64(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary);
}

/**
 * Build the workbook from the report the page already loaded and validated.
 * Only a visible report (populated or empty) yields a download; labels the generator rejects yield `failed`.
 */
export function assignmentReportDownload(pageState: AssignmentReportPageState, dates: AssignmentReportDates): AssignmentReportDownload {
	if (pageState.state !== 'success' && pageState.state !== 'empty') return { state: 'unavailable' };
	let bytes: Uint8Array;
	try {
		bytes = buildAssignmentReportXlsx({ from: dates.from, to: dates.to, total: pageState.report.total, items: assignmentReportRows(pageState) });
	} catch (failure) {
		if (failure instanceof RangeError) return { state: 'failed' };
		throw failure;
	}
	return {
		state: 'ready',
		href: `data:${ASSIGNMENT_REPORT_XLSX_TYPE};base64,${base64(bytes)}`,
		filename: `informe-asignaciones-${dates.from}-a-${dates.to}.xlsx`,
		type: ASSIGNMENT_REPORT_XLSX_TYPE,
	};
}
