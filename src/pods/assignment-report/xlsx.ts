import { zipSync } from 'fflate';

export interface AssignmentReportWorkbook {
	from: string;
	to: string;
	total: number;
	items: readonly { career: string; subject: string; group: string; assignmentCount: number }[];
}

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const documentRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const header = '<?xml version="1.0" encoding="UTF-8"?>';

function escapeText(text: string): string {
	// Reject disallowed XML 1.0 characters, including unpaired UTF-16 surrogates.
	if (/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text)) {
		throw new RangeError('Text contains an invalid XML character');
	}
	// Preserve literal OOXML escape-looking text and carriage returns.
	return text.replace(/_x[\da-f]{4}_/gi, (token) => `_x005F_${token.slice(1)}`)
		.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
}

function cell(value: string | number, address: string): string {
	if (typeof value === 'string') {
		return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${escapeText(value)}</t></is></c>`;
	}
	// SpreadsheetML numbers are interpreted with Excel's 15-digit precision.
	if (!Number.isSafeInteger(value) || value < 0 || value > 999_999_999_999_999) {
		throw new RangeError('Assignment counts must be exact nonnegative Excel integers');
	}
	return `<c r="${address}" t="n"><v>${value}</v></c>`;
}

/** Generate a standalone workbook from already selected aggregate report fields. */
export function buildAssignmentReportXlsx(report: AssignmentReportWorkbook): Uint8Array {
	if (report.items.length > 1_048_573) throw new RangeError('Too many rows for one Excel worksheet');
	const rows = [
		['Desde', report.from, 'Hasta', report.to],
		['Total', report.total],
		['Carrera', 'Asignatura', 'Grupo académico', 'Asignaciones'],
		...report.items.map(({ career, subject, group, assignmentCount }) => [career, subject, group, assignmentCount]),
	].map((values, i) => `<row r="${i + 1}">${values.map((value, col) => cell(value, `${'ABCD'[col]}${i + 1}`)).join('')}</row>`).join('');
	const parts = {
		'[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
		'_rels/.rels': `<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${documentRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${documentRelationships}"><sheets><sheet name="Asignaciones" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${documentRelationships}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
		'xl/worksheets/sheet1.xml': `<worksheet xmlns="${spreadsheet}"><sheetData>${rows}</sheetData></worksheet>`,
	};
	const encoder = new TextEncoder();
	return zipSync(Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, encoder.encode(header + xml)])));
}
