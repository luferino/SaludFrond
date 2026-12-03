import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const pagePath = 'src/pages/assignment-report.astro';
const astroRequire = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = astroRequire('@astrojs/compiler');
const xlsx = await import('../src/pods/assignment-report/xlsx.ts');
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function transpile(source) {
	return ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

async function loadDownload() {
	const exports = {};
	const require = (name) => {
		if (name === './xlsx') return xlsx;
		throw new Error(`Unexpected import ${name}`);
	};
	new Function('exports', 'require', transpile(await readFile(new URL('src/pods/assignment-report/download.ts', root), 'utf8')))(exports, require);
	return exports;
}

const download = await loadDownload();

/** Render the real page with the real download pod and a synthetic report page state. */
async function render(query, pageState) {
	let code = (await transform(await readFile(new URL(pagePath, root), 'utf8'), { filename: pagePath })).code;
	const ast = ts.createSourceFile('assignment-report-render.ts', code, ts.ScriptTarget.Latest, true);
	const removals = ast.statements
		.filter((statement) => ts.isImportDeclaration(statement) || statement.getText(ast).startsWith('export const $$metadata'))
		.map((statement) => [statement.getFullStart(), statement.getEnd()]);
	for (const [start, end] of removals.reverse()) code = code.slice(0, start) + code.slice(end);
	const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
	async function html(value) {
		value = await value;
		if (value == null || value === false) return '';
		if (Array.isArray(value)) return (await Promise.all(value.map(html))).join('');
		return String(value);
	}
	const calls = [];
	const Astro = {
		cookies: {}, url: new URL(`https://fixture.invalid/assignment-report?${query}`),
		response: { headers: new Headers() }, redirect: (url) => ({ redirect: url }),
	};
	const mocks = {
		Layout: {}, Fragment: {}, ApiError: class extends Error {},
		loadAssignmentReportPage: async (params) => { calls.push(params.toString()); return pageState; },
		assignmentReportDownload: download.assignmentReportDownload,
		assignmentReportRows: download.assignmentReportRows,
		$$createAstro: () => ({}), $$createComponent: (component) => component,
		$$render: async (strings, ...values) => {
			let output = '';
			for (let i = 0; i < strings.length; i++) output += strings[i] + await html(values[i]);
			return output;
		},
		$$renderComponent: async (_result, _name, _component, _props, slots) => slots?.default ? slots.default() : '',
		$$addAttribute: (value, name) => value === false || value == null ? '' : value === true ? ` ${name}` : ` ${name}="${escape(value)}"`,
		$$maybeRenderHead: () => '', $$renderHead: () => '',
	};
	const exports = {};
	new Function('exports', ...Object.keys(mocks), transpile(code))(exports, ...Object.values(mocks));
	// Drop Astro's scoped-style classes so assertions read the authored markup.
	const rendered = (await html(exports.default({ createAstro: () => Astro }, {}, {})))
		.replace(/ class="astro-[a-z0-9]+"/g, '').replace(/ astro-[a-z0-9]+(?=")/g, '');
	return { html: rendered, calls, headers: Astro.response.headers };
}

const reader = String.raw`
import io, json, sys, zipfile, xml.etree.ElementTree as ET
s = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert z.testzip() is None
    data = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    assert not list(data.iter(s+'f'))
    def value(cell):
        if cell.attrib['t'] == 'inlineStr': return cell.find(s+'is/'+s+'t').text or ''
        assert cell.attrib['t'] == 'n'
        return int(cell.find(s+'v').text)
    print(json.dumps([[value(cell) for cell in row] for row in data.find(s+'sheetData')]))
`;

function downloadLink(html) {
	const links = [...html.matchAll(/<a class="report-download"[^>]*>[^<]*<\/a>/g)].map((match) => match[0]);
	assert.ok(links.length <= 1, 'at most one download link');
	return links[0];
}

function attribute(tag, name) {
	return tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1]?.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
}

function workbookRows(link) {
	const href = attribute(link, 'href');
	const prefix = `data:${xlsxType};base64,`;
	assert.ok(href.startsWith(prefix), href.slice(0, 80));
	const output = spawnSync('python', ['-B', '-c', reader], { input: Buffer.from(href.slice(prefix.length), 'base64'), encoding: 'utf8', timeout: 5000 });
	assert.ifError(output.error);
	assert.equal(output.status, 0, output.stderr);
	return JSON.parse(output.stdout);
}

function tableRows(html) {
	const body = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
	return [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((cell) => cell[1]));
}

const query = 'from=2025-01-01&to=2025-01-31';
const header = ['Carrera', 'Asignatura', 'Grupo académico', 'Asignaciones'];
const populated = {
	state: 'success',
	report: { total: 9, items: [
		{ career: 'Kinesiología', subject_id: 'subject-1', academic_group_id: 'group-1', assignment_count: 5 },
		{ career: '', subject_id: 'subject-unknown', academic_group_id: 'group-2', assignment_count: 4 },
	] },
	subjectNames: { 'subject-1': '=HYPERLINK("https://x.invalid","Niñez")' },
	groupNames: { 'group-1': '+A Mañana', 'group-2': '@Grupo Ñandú' },
};

test('a populated report offers one «Descargar Excel» download that matches the visible table', async () => {
	const { html, calls } = await render(query, populated);
	const link = downloadLink(html);
	assert.ok(link, 'download link is rendered');
	assert.match(link, />Descargar Excel<\/a>$/);
	assert.equal(attribute(link, 'download'), 'informe-asignaciones-2025-01-01-a-2025-01-31.xlsx');
	assert.equal(attribute(link, 'type'), xlsxType);
	assert.deepEqual(calls, [query]);
	const rows = [
		['Kinesiología', '=HYPERLINK("https://x.invalid","Niñez")', '+A Mañana', 5],
		['Carrera no disponible', 'subject-unknown', '@Grupo Ñandú', 4],
	];
	assert.deepEqual(workbookRows(link), [['Desde', '2025-01-01', 'Hasta', '2025-01-31'], ['Total', 9], header, ...rows]);
	assert.deepEqual(tableRows(html), rows.map((row) => row.map((value) => String(value)
		.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'))));
});

test('an empty report downloads the three-row workbook with the period, zero total and headings', async () => {
	const { html } = await render(query, { state: 'empty', report: { total: 0, items: [] } });
	assert.match(html, /No hay asignaciones para el período seleccionado\./);
	const link = downloadLink(html);
	assert.ok(link, 'download link is rendered for an empty result');
	assert.deepEqual(workbookRows(link), [['Desde', '2025-01-01', 'Hasta', '2025-01-31'], ['Total', 0], header]);
});

test('no download is offered while the report itself is not visible', async () => {
	for (const [params, state, message] of [
		[query, { state: 'denied' }, 'No tenés permiso para consultar este informe.'],
		['', { state: 'initial' }, 'Elegí las fechas para consultar el informe.'],
		['from=2025-02-30&to=2025-03-01', { state: 'invalid' }, 'Ingresá fechas válidas'],
		[query, { state: 'forbidden' }, 'No tenés permiso vigente para consultar este informe.'],
		[query, { state: 'error' }, 'No se pudo cargar el informe. Intentá nuevamente más tarde.'],
	]) {
		const { html } = await render(params, state);
		assert.ok(html.includes(message), `${state.state} message`);
		assert.equal(downloadLink(html), undefined, state.state);
		assert.doesNotMatch(html, /Descargar Excel|data:application/, state.state);
		assert.deepEqual(download.assignmentReportDownload(state, { from: '2025-01-01', to: '2025-01-31' }), { state: 'unavailable' });
	}
});

test('a report the generator cannot encode keeps the table and explains that the file is unavailable', async () => {
	const unencodable = { ...populated, groupNames: { ...populated.groupNames, 'group-1': 'Grupo\u0000' } };
	const { html } = await render(query, unencodable);
	assert.equal(downloadLink(html), undefined);
	assert.match(html, /<p role="status">No se pudo preparar el archivo Excel para este informe\.<\/p>/);
	assert.equal(tableRows(html).length, 2);
});

test('the existing report screen keeps its access gate, headers, form and table', async () => {
	const denied = await render(query, { state: 'denied' });
	assert.match(denied.html, /<p role="alert">No tenés permiso para consultar este informe\.<\/p>/);
	assert.doesNotMatch(denied.html, /<form|<table/);
	const { html, headers } = await render(query, populated);
	assert.equal(headers.get('Cache-Control'), 'no-store');
	assert.match(html, /<input id="from" name="from" type="date" required value="2025-01-01"/);
	assert.match(html, /<input id="to" name="to" type="date" required value="2025-01-31"/);
	assert.match(html, /Total de asignaciones: <strong>9<\/strong>/);
	assert.match(html, /<th scope="col">Carrera<\/th><th scope="col">Asignatura<\/th><th scope="col">Grupo académico<\/th><th scope="col">Asignaciones<\/th>/);
});
