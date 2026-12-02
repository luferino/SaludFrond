/**
 * Long-form Spanish date for a date-only `YYYY-MM-DD` value, e.g. `10 de febrero de 2026`.
 * UTC is pinned on purpose: the value has no time zone, so formatting it in the viewer's zone could show the previous day.
 */
export function formatDateOnlyLong(value: string): string {
	return new Date(value).toLocaleDateString('es-AR', { timeZone: 'UTC', dateStyle: 'long' });
}
