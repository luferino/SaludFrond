import { defineMiddleware } from 'astro/middleware';
import { isTokenValid } from './shared/jwt';
import { loginRedirect } from './shared/loginReturnPath';
import { getSession } from './shared/session';

const PUBLIC_PATHS = ['/auth/login', '/auth/forgot-password', '/auth/reset-password'];

export const onRequest = defineMiddleware(async (context, next) => {
	const { pathname } = context.url;

	if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
		return next();
	}

	const token = getSession(context.cookies);

	if (token && isTokenValid(token)) {
		return next();
	}

	return context.redirect(await loginRedirect(context));
});
