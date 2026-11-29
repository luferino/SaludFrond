import type { AstroCookies } from 'astro';

/** 23 hours: inside the backend's 24-hour replay window, which is measured from the first keyed insertion. */
export const CREATE_KEY_MAX_AGE_SEC = 23 * 60 * 60;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createKeyCookieName(assignmentId: string): string {
 return `endodontics_create_key_${assignmentId}`;
}

export function isUuidV4(value: unknown): value is string {
 return typeof value === 'string' && UUID_V4.test(value);
}

/**
 * The Idempotency-Key for the next create on this assignment. A valid stored key is reused and its cookie keeps the
 * original expiry. Otherwise a new key is generated and stored before the caller sends the POST.
 */
export function resolveCreateKey(cookies: AstroCookies, assignmentId: string): string {
 const name = createKeyCookieName(assignmentId);
 const stored = cookies.get(name)?.value;
 if (isUuidV4(stored)) return stored;
 const key = crypto.randomUUID();
 cookies.set(name, key, {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure: import.meta.env.PROD,
  maxAge: CREATE_KEY_MAX_AGE_SEC,
 });
 return key;
}

/** Removes the key after a confirmed create or a definite rejection; uncertain outcomes keep it for the retry. */
export function clearCreateKey(cookies: AstroCookies, assignmentId: string): void {
 cookies.delete(createKeyCookieName(assignmentId), { path: '/' });
}
