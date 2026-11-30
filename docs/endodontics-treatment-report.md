# Endodontics treatment report

The treatment report is separate from the diagnostic draft. The API addresses one report by the diagnostic ID at `/endodontics-drafts/:id/treatment-report`.

- `GET` distinguishes an explicitly absent report from an unavailable or inaccessible diagnostic. The response uses `draft` while editable and `closed` after closure.
- `POST` creates the report. It does not use the diagnostic create idempotency key.
- `PATCH` replaces the complete content with the report's exact `expected_version`.
- `POST .../close` sends the exact `expected_version` and `expected_draft_version`. The backend closes the report and locks the diagnostic together.

Writes are not automatically retried. A conflict or an unconfirmed write requires reading the current report before another attempt.
