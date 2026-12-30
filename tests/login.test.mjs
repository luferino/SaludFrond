import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Isolated source harness: real frontmatter, fake Astro bindings, no server or backend.
// Astro frontmatter is executed; template wiring is checked, not browser-rendered.
const root = new URL('../', import.meta.url);
const source = (path) => readFile(new URL(path, root), 'utf8');
const pagePath = 'src/pages/auth/login.astro';
const formPath = 'src/pods/auth/components/LoginForm.astro';
const form = await source(formPath);

async function loadModule(path, options = {}, names) {
	const sandbox = vm.createContext({
		atob, crypto, setTimeout, clearTimeout, Date: options.Date ?? Date, Response, URL, URLSearchParams, token: options.token,
		Astro: {
			session: options.session,
			url: options.url ?? new URL('https://frontend.invalid/auth/login'),
			redirect: (location) => ({ location }),
			getActionResult: () => options.result,
		},
	});
	async function compile(code, identifier) {
		const output = ts.transpileModule(code, {
			compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
		}).outputText;
		const module = new vm.SourceTextModule(output, {
			context: sandbox, identifier, initializeImportMeta(meta) { meta.env = { PROD: false }; },
		});
		await module.link(async (specifier, parent) => {
			if (specifier === 'astro/middleware') {
				return new vm.SourceTextModule('export const defineMiddleware = handler => handler;', { context: sandbox });
			}
			if (specifier.endsWith('/shared/loginReturnPath')) {
				return new vm.SyntheticModule(Object.keys(returns), function () {
					for (const [name, value] of Object.entries(returns)) this.setExport(name, value);
				}, { context: sandbox });
			}
			if (specifier.endsWith('/shared/apiClient')) {
				return new vm.SourceTextModule(`export class ApiError { code = 'UNAUTHORIZED'; }
					export const apiFetch = async () => {
						if (!token) throw new ApiError();
						return { token };
					};`, { context: sandbox });
			}
			if (specifier === 'astro:actions') {
				return new vm.SourceTextModule('export const actions = { login: "login-action" };', { context: sandbox });
			}
			const url = new URL(`${specifier}.ts`, parent.identifier);
			return compile(await readFile(url, 'utf8'), url.href);
		});
		return module;
	}
	const code = await source(path);
	if (!names) {
		const module = await compile(code, new URL(path, root).href);
		await module.evaluate();
		return module.namespace;
	}
	const frontmatter = code.split('---')[1].replace(/^import .*\.astro';\r?$/gm, '')
		.replace('export const prerender', 'const prerender');
	const imports = frontmatter.match(/^import .*;\r?$/gm) ?? [];
	const wrapped = `${imports.join('\n')}\nexport async function render() {
		${frontmatter.replace(/^import .*;\r?$/gm, '')}
		return { ${names.join(', ')} }; }`;
	const module = await compile(wrapped, new URL(path, root).href);
	await module.evaluate();
	return module.namespace.render();
}

const evaluate = (path, names = [], options) => loadModule(path, options, names);
const jwt = (exp) => `header.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`;
const draft = '/hygiene-preventive-drafts/1';
const target = `${draft}?assignment_id=2&list_limit=50&list_offset=0`;
// Requests have distinct Astro bindings but share one Node module instance.
let now = Date.now();
const returns = await loadModule('src/shared/loginReturnPath.ts', { Date: { now: () => now } });
const { onRequest } = await loadModule('src/middleware.ts');
function guard(path, token, session) {
	return onRequest({
		session,
		url: new URL(path, 'https://frontend.invalid'),
		cookies: { get: () => token && { value: token } },
		redirect: (location) => location,
	}, () => 'next');
}

test('missing and expired sessions round-trip only the draft assignment and page through login', async () => {
	const token = jwt(Math.floor(Date.now() / 1000) + 3600);
	const { handleLogin } = await loadModule('src/pods/auth/actions/login.ts', { token });
	for (const returnTo of ['//evil.invalid', 'https://evil.invalid', '/path?next=https://evil.invalid']) {
		const result = await handleLogin({ returnTo }, { cookies: { set() {} } });
		assert.equal(result.returnTo, '/');
	}
	for (const session of [undefined, jwt(1)]) {
		const redirect = await guard(`${target}&_action=save&patient_id=123&list_student_id=456&saved=1&returnTo=https://evil.invalid`, session);
		assert.equal(redirect, `/auth/login?returnTo=${encodeURIComponent(target)}`);
		assert.equal(await guard(redirect, session), 'next');
		const url = new URL(redirect, 'https://frontend.invalid');
		const { returnTo } = await evaluate(formPath, ['returnTo'], { url });
		let issued;
		const cookies = { set: (_, value) => { issued = value; } };
		const data = await handleLogin({ username: 'student', password: 'fixture', returnTo }, { cookies });
		const { location } = await evaluate(pagePath, [], { result: { data } });
		assert.equal(location, target);
		assert.equal(await guard(location, issued), 'next');
	}
});

test('draft exception requires one positive BIGINT assignment and a matching route; pagination is bounded', async () => {
	const legacy = `${draft}/?assignment_id=9223372036854775807&limit=100&offset=10`;
	for (const [path, expected] of [
		[legacy, legacy],
		[`${target}&limit=99&offset=3`, target],
		[`${draft}?list_limit=50`, draft],
		[`${draft}?assignment_id=2&list_limit=0&list_offset=10`, `${draft}?assignment_id=2&list_offset=10`],
		[`${draft}?assignment_id=2&list_limit=101&list_offset=-1`, `${draft}?assignment_id=2`],
		[`${draft}?assignment_id=2&limit=1&limit=2&offset=9007199254740992`, `${draft}?assignment_id=2`],
		[`${draft}?assignment_id=2&assignment_id=3`, draft],
		[`${draft}?assignment_id=9223372036854775808`, draft],
		[`${draft}?assignment_id=0&limit=50`, draft],
		[`${draft}/other?assignment_id=2`, `${draft}/other`],
		['/hygiene-preventive-drafts/new?assignment_id=2', '/hygiene-preventive-drafts/new'],
		['/students?assignment_id=2&limit=50', '/students'],
	]) {
		assert.equal(await guard(path), `/auth/login?returnTo=${encodeURIComponent(expected)}`, path);
	}
});

const patient = 'a1b2c3d4-e5f6-4890-abcd-ef0123456789';
const filtered = `${target}&list_patient_id=${patient}`;
const resolveLogin = async (session, returnTo) => (await evaluate(pagePath, [], {
	session, result: { data: { success: true, returnTo } },
})).location;

test('filtered drafts use session-only, expiring, single-use references across the real login flow', async () => {
	const session = new Map();
	const url = new URL(await guard(`${filtered}&_action=save&saved=1&returnTo=/other`, undefined, session), 'https://frontend.invalid');
	const { returnTo } = await evaluate(formPath, ['returnTo'], { url });
	assert.match(returnTo, /^\/auth\/login\?draft_ref=[a-f0-9-]{36}$/);
	assert.equal(url.search, '?returnTo=' + encodeURIComponent(returnTo));
	const second = new URL(await guard(filtered.replace('id=2', 'id=3'), jwt(1), session), url).searchParams.get('returnTo');
	assert.notEqual(second, returnTo);
	const { handleLogin } = await loadModule('src/pods/auth/actions/login.ts', { token: jwt(2000000000) });
	const data = await handleLogin({ returnTo }, { cookies: { set() {} } });
	assert.equal(await resolveLogin(new Map(), data.returnTo), '/');
	assert.equal(await resolveLogin(session, data.returnTo + '&next=/other'), '/');
	assert.equal(await resolveLogin(session, data.returnTo), filtered);
	assert.equal(await resolveLogin(session, data.returnTo), '/');
	assert.equal(await resolveLogin(session, second), filtered.replace('id=2', 'id=3'));
	const stale = new URL(await guard(filtered, undefined, session), url).searchParams.get('returnTo');
	now += 600001;
	assert.equal(await resolveLogin(session, stale), '/');
});

test('session read failures drop private context without disrupting login', async (t) => {
	const session = new Map();
	const returnTo = new URL(await guard(filtered, undefined, session), 'https://frontend.invalid').searchParams.get('returnTo');
	session.get = async () => { throw new Error('store unavailable'); };
	const context = { session, cookies: { set() {} } };
	const action = 'src/pods/auth/actions/login.ts';
	await t.test('initial redirect', async () => {
		assert.equal(await guard(filtered, undefined, session), '/auth/login?returnTo=%2F');
	});
	await t.test('success redirects home', async () => {
		const { handleLogin } = await loadModule(action, { token: jwt(2000000000) });
		const data = await handleLogin({ returnTo }, context);
		assert.equal(await resolveLogin(session, data.returnTo), '/');
	});
	await t.test('rejection preserves error without retry', async () => {
		const { handleLogin } = await loadModule(action);
		const failure = await handleLogin({ returnTo }, context);
		assert.equal(failure.error, (await handleLogin({}, context)).error);
		assert.equal(failure.retry, undefined);
	});
});

test('failed POST without GET parameters redisplays only a draft reference and can retry', async () => {
	const session = new Map();
	const url = new URL(await guard(filtered, undefined, session), 'https://frontend.invalid');
	const { returnTo } = await evaluate(formPath, ['returnTo'], { url });
	const post = new URL('?_action=login', url);
	const { handleLogin } = await loadModule('src/pods/auth/actions/login.ts');
	const credentials = { username: 'student', password: 'invalid' };
	const cookies = { set() {} };
	const foreign = await handleLogin({ ...credentials, returnTo }, { cookies, session: new Map() });
	assert.equal(foreign.retry, undefined);
	for (const value of [target, returnTo + '&next=/other', '/auth/login?draft_ref=invalid', returnTo]) {
		const data = await handleLogin({ ...credentials, returnTo: value }, { cookies, session });
		assert.equal(data.success, false);
		const options = { session, url: post, result: { data } };
		assert.equal((await evaluate(pagePath, [], options)).location, undefined);
		const retry = await evaluate(formPath, ['returnTo'], options);
		if (value !== returnTo) {
			assert.equal(retry.returnTo, '/');
			continue;
		}
		assert.equal(retry.returnTo, returnTo);
		const accepted = await loadModule('src/pods/auth/actions/login.ts', { token: jwt(2000000000) });
		const success = await accepted.handleLogin({ ...credentials, password: 'fixture', ...retry }, { cookies, session });
		assert.equal((await evaluate(pagePath, [], { session, url: post, result: { data: success } })).location, filtered);
	}
});

for (const snapshots of [false, true]) {
	test(`concurrent filtered guards share first owner (${snapshots ? 'established session snapshots' : 'empty shared session'})`, async () => {
		const sessionID = crypto.randomUUID();
		const snapshot = () => Object.assign(new Map(), { sessionID });
		const first = snapshots ? snapshot() : new Map();
		const last = snapshots ? snapshot() : first;
		const other = filtered.replace('/1?', '/3?');
		const redirects = await Promise.all([guard(filtered, undefined, first), guard(other, undefined, last)]);
		const refs = redirects.map(path => new URL(path, 'https://frontend.invalid').searchParams.get('returnTo'));
		assert.notEqual(refs[0], refs[1]);
		assert.equal(await resolveLogin(last, refs[0]), filtered);
		assert.equal(await resolveLogin(last, refs[1]), other);
	});
}

test('independent session snapshots cannot double-consume or restore a reference', async () => {
	const session = new Map();
	const url = new URL(await guard(filtered, undefined, session), 'https://frontend.invalid');
	const ref = url.searchParams.get('returnTo');
	const stale = structuredClone(session);
	const restarted = await loadModule('src/shared/loginReturnPath.ts');
	assert.equal(await restarted.consumeLoginReturn(ref, session), '/');
	const results = await Promise.all([resolveLogin(structuredClone(session), ref), resolveLogin(structuredClone(session), ref)]);
	assert.deepEqual(results.sort(), ['/', filtered]);
	await guard(filtered, undefined, stale);
	assert.equal(await resolveLogin(stale, ref), '/');
	assert.ok(!JSON.stringify([...session]).includes(patient));
});

test('the newest eight filtered tabs retain valid filters independently of bad pagination', async () => {
	const session = new Map();
	const refs = [];
	const path = filtered.replace('list_limit=50', 'list_limit=101') + '&list_subject_id=' + patient;
	for (let n = 0; n < 9; n++) {
		refs.push(new URL(await guard(path, undefined, session), 'https://frontend.invalid').searchParams.get('returnTo'));
	}
	assert.equal(await resolveLogin(session, refs[0]), '/');
	assert.equal(await resolveLogin(session, refs[1]), path.replace('list_limit=101&', ''));
});

test('malformed filters are dropped together; unrelated routes never create draft references', async () => {
	const session = new Map();
	for (const extra of ['list_patient_id=' + patient, 'list_unknown=x', 'list_student_id=bad', 'list_subject_id[]=x']) {
		assert.equal(await guard(filtered + '&' + extra, undefined, session), '/auth/login?returnTo=' + encodeURIComponent(target));
	}
	assert.equal(await guard(filtered.replace(draft, '/students'), undefined, session), '/auth/login?returnTo=%2Fstudents');
	assert.equal(session.size, 0);
});

test('login form preserves exactly two required inputs, the hidden returnTo field, and the forgot-password link', () => {
	const inputs = [...form.matchAll(/<input\b[^>]*\/>/g)].map(([tag]) => tag);
	assert.deepEqual(inputs, [
		'<input type="hidden" name="returnTo" value={returnTo} />',
		'<input type="text" id="username" name="username" required autocomplete="username" />',
		'<input type="password" id="password" name="password" required autocomplete="current-password" />',
	]);
	assert.match(form, /<form method="POST" action=\{actions\.login\} use:form/);
	assert.equal(form.match(/<button\b/g)?.length, 1);
	assert.match(form, /<button type="submit">Iniciar Sesión<\/button>/);
	assert.match(form, /<a href="\/auth\/forgot-password" class="forgot-link">¿Olvidaste tu contraseña\?<\/a>/);
	assert.doesNotMatch(form, /<select|<textarea|<script|set:html/);
});

test('login hides the redundant access nav but keeps the brand and other public-page navigation', async () => {
	const layout = await source('src/layouts/Layout.astro');
	assert.match(layout, /currentPath !== '\/auth\/login' && \(\s*<nav class="account-nav" aria-label="Acceso">/);
	assert.match(layout, /class="brand" href=\{isLoggedIn \? '\/' : '\/auth\/login'\}/);
	assert.match(layout, /<a href="\/auth\/login">Iniciar Sesión<\/a>/);
});

test('login returnTo defaults to root and echoes the query string otherwise', async () => {
	for (const [search, expected] of [['', '/'], ['?returnTo=%2Fstudents', '/students']]) {
		const { returnTo } = await evaluate(formPath, ['returnTo'], {
			url: new URL(`https://frontend.invalid/auth/login${search}`),
		});
		assert.equal(returnTo, expected);
	}
});

test('login error paragraph renders only the framework message, keyed off result.error', async () => {
	for (const result of [undefined, { error: { message: 'Credenciales inválidas' } }]) {
		const { visible, message } = await evaluate(formPath, [
			'visible: Boolean(result?.error)', 'message: result?.error?.message',
		], { result });
		assert.equal(visible, Boolean(result));
		assert.equal(message, result?.error?.message);
	}
	assert.match(form, /\{result\?\.error && \(\s*<p class="error" role="alert">\{result\.error\.message\}<\/p>/);
});

test('login page keeps prerender disabled and redirects only when the action supplies returnTo', async () => {
	for (const result of [undefined, { error: { message: 'Credenciales inválidas' } }]) {
		const { prerender } = await evaluate(pagePath, ['prerender'], { result });
		assert.equal(prerender, false);
	}
	const { location } = await evaluate(pagePath, ['prerender'], { result: { data: { success: true, returnTo: '/students' } } });
	assert.equal(location, '/students');
});

test('login page adds an intro header matching the approved register/patients folder family', async () => {
	const page = await source(pagePath);
	assert.match(page, /<main aria-labelledby="login-title">/);
	assert.match(page, /<header class="intro">/);
	assert.match(page, /<p class="eyebrow">[^<]+<\/p>/);
	assert.match(page, /<h1 id="login-title">Iniciar Sesión<\/h1>/);
	assert.match(page, /<LoginForm\s*\/>/);
	assert.doesNotMatch(page, /<h1>Iniciar Sesión<\/h1>/);
});

test('login form uses design tokens and the shared folder shell instead of the old scaffold palette', () => {
	const styles = form.match(/<style>([\s\S]*?)<\/style>/)[1];
	assert.doesNotMatch(styles, /#2563eb|#1d4ed8|#d1d5db|#dc2626|#fef2f2|#6b7280/);
	const panel = styles.match(/\bform\s*\{([^}]+)\}/)[1];
	const tab = styles.match(/form::before\s*\{([^}]+)\}/)[1];
	assert.match(panel, /position: relative/);
	assert.match(panel, /background: var\(--paper\)/);
	assert.match(tab, /content: ''/);
	assert.match(tab, /pointer-events: none/);
	assert.match(styles, /input:focus-visible, button:focus-visible\s*\{[^}]*outline: 3px solid var\(--rust\)/);
	assert.match(styles, /button\s*\{[^}]*background: var\(--rust\)/);
	assert.doesNotMatch(styles, /max-width:\s*320px/);
	assert.doesNotMatch(form, /<style is:global|:global\(/);
});

test('login form aria wiring links the legend and required hint to the fieldset', () => {
	assert.match(form, /aria-labelledby="login-form-title"/);
	assert.match(form, /<legend id="login-form-title">/);
	assert.match(form, /aria-describedby="login-required-hint"/);
	assert.match(form, /id="login-required-hint">Todos los campos son obligatorios\./);
});

test('login visual sources use normalized text without trailing whitespace or encoding artifacts', async () => {
	// Built via fromCharCode, not a literal escape, so this file's own source never embeds
	// the BOM/replacement codepoints it is asserting against.
	const bom = new RegExp('^' + String.fromCharCode(0xfeff));
	const replacementChar = new RegExp(String.fromCharCode(0xfffd));
	for (const path of [pagePath, formPath, 'tests/login.test.mjs']) {
		const content = await source(path);
		assert.equal(content, content.replace(bom, '').replace(/\r\n/g, '\n').replace(/[\t ]+$/gm, '').trimEnd() + '\n');
		assert.doesNotMatch(content, replacementChar);
	}
});
