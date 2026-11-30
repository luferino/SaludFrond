import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.resolve('astro/package.json'));
const { transform } = require('@astrojs/compiler');
const componentPath = 'src/components/clinical/EndodonticsTreatmentReportFields.astro';

test('treatment report fields component exposes the shared props and compiles', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 assert.match(source, /interface Props\s*\{\s*content:\s*Record<string, unknown>;\s*editable:\s*boolean;/s);
 assert.doesNotMatch(source, /(?:action|route|registry)/i);
 const result = await transform(source, { filename: componentPath });
 assert.equal(result.diagnostics.filter(({ severity }) => severity === 1).length, 0, JSON.stringify(result.diagnostics));
 for (const label of ['Información general', 'Dientes tratados', 'Procedimientos de acceso', 'Mediciones de conductos', 'Agregar diente', 'Agregar conducto', 'Quitar conducto']) assert.ok(source.includes(label), label);
 assert.match(source, /field\.label/);
 assert.match(source, /editable\s*\?\s*<>[\s\S]*?<fieldset[^>]*\bdisabled\b[^>]*\bdata-report-edit-controls\b/);
 assert.doesNotMatch(source, /column\.choices/);
});

test('access procedure editor renders nullable instrument-name text controls', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 const access = source.split('<h3>Procedimientos de acceso</h3>')[1].split('{fields.filter((field) => field.kind')[0];
 assert.match(access, /type="text"/);
 assert.doesNotMatch(access, /type="checkbox"|data-report-kind="boolean"/);
});

test('read-only report view contains recorded fields without form controls', async () => {
 const source = await readFile(new URL(`../${componentPath}`, import.meta.url), 'utf8');
 assert.match(source, /createEndodonticsTreatmentReportFieldDescriptors/);
 assert.match(source, /report-readonly/);
 assert.match(source, /editable\s*\?\s*<>[\s\S]*?: <div class="report-readonly">/);
 const readonlyBranch = source.split(': <div class="report-readonly">')[1];
 assert.doesNotMatch(readonlyBranch, /<input|<textarea|<select|<button|data-report-path/);
});
