import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { buildAssignmentReportXlsx } from '../src/pods/assignment-report/xlsx.ts';

const reader = String.raw`
import io, json, sys, zipfile, xml.etree.ElementTree as ET
s = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
r = '{http://schemas.openxmlformats.org/package/2006/relationships}'
a = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
c = '{http://schemas.openxmlformats.org/package/2006/content-types}'
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert z.testzip() is None
    assert set(z.namelist()) == {'[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml'}
    def xml(path): return ET.fromstring(z.read(path))
    assert {e.attrib['PartName'] for e in xml('[Content_Types].xml').findall(c+'Override')} == {'/xl/workbook.xml', '/xl/worksheets/sheet1.xml'}
    root, = xml('_rels/.rels').findall(r+'Relationship')
    assert root.attrib['Type'].endswith('/officeDocument') and root.attrib['Target'] == 'xl/workbook.xml'
    sheet, = xml('xl/workbook.xml').findall(s+'sheets/'+s+'sheet')
    link, = xml('xl/_rels/workbook.xml.rels').findall(r+'Relationship')
    assert sheet.attrib[a+'id'] == link.attrib['Id']
    assert link.attrib['Type'].endswith('/worksheet') and link.attrib['Target'] == 'worksheets/sheet1.xml'
    data = xml('xl/worksheets/sheet1.xml')
    assert not list(data.iter(s+'f'))
    def value(cell):
        if cell.attrib['t'] == 'inlineStr': return cell.find(s+'is/'+s+'t').text or ''
        assert cell.attrib['t'] == 'n'
        return int(cell.find(s+'v').text)
    print(json.dumps([[value(cell) for cell in row] for row in data.find(s+'sheetData')]))
`;

function readRows(report) {
	const output = spawnSync('python', ['-B', '-c', reader], { input: buildAssignmentReportXlsx(report), encoding: 'utf8', timeout: 5000 });
	assert.ifError(output.error);
	assert.equal(output.status, 0, output.stderr);
	return JSON.parse(output.stdout);
}

const header = ['Carrera', 'Asignatura', 'Grupo académico', 'Asignaciones'];
const period = { from: '2026-01-01', to: '2026-01-31' };

test('independent reader verifies one workbook sheet with aggregate integers and literal Unicode text', () => {
	const subject = '=SUM(1,2) & <Niñez> "𐍈"';
	assert.deepEqual(readRows({ ...period, total: 12, items: [{ career: ' Kinesiología ', subject, group: '+A', assignmentCount: 12 }] }), [
		['Desde', period.from, 'Hasta', period.to], ['Total', 12], header, [' Kinesiología ', subject, '+A', 12],
	]);
});

test('an empty report retains its dates, zero total and column headings', () => {
	assert.deepEqual(readRows({ ...period, total: 0, items: [] }), [
		['Desde', period.from, 'Hasta', period.to], ['Total', 0], header,
	]);
});

test('invalid counts and XML characters are rejected instead of emitting misleading workbooks', () => {
	assert.throws(() => buildAssignmentReportXlsx({ ...period, total: -1, items: [] }), RangeError);
	const item = { career: 'Synthetic', subject: 'Subject', group: 'Group', assignmentCount: 1 };
	assert.throws(() => buildAssignmentReportXlsx({ ...period, total: 1, items: [{ ...item, assignmentCount: 1.5 }] }), RangeError);
	assert.throws(() => buildAssignmentReportXlsx({ ...period, total: 1, items: [{ ...item, subject: 'Bad\u0000' }] }), RangeError);
});
