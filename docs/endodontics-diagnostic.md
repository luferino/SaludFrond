# Endodontics diagnostic transport

This pod is a transport boundary for diagnostic draft discovery and persistence. Backend authorization remains authoritative; this module does not infer permissions from draft status or implement role-specific UI.

## Contract

- `GET /endodontics-subjects/mine` has no query string and returns exactly `{ items: [{ subject_id, academic_group_id }] }`. An empty `items` array means no active contexts. A 403 is represented as `forbidden`; other typed API errors propagate.
- `GET /endodontics-drafts` has no query string or client filters and returns `{ items: DraftRow[] }`, capped at 50.
- `GET /endodontics-drafts/:id` returns one `DraftRow`.
- `POST /endodontics-drafts` sends `{ patient_id, subject_id, academic_group_id, content }` and receives a `DraftRow`.
- `PATCH /endodontics-drafts/:id` sends `{ expected_version, content }` as a complete content replacement. Version strings are never converted to numbers or retried; HTTP errors, including 409, remain typed `ApiError`s.

A `DraftRow` has the backend's exact metadata keys, decimal-string `id`, `clinical_record_id`, and `version`, UUID identity/context fields, `status: "draft"`, ISO timestamps, and an intact JSON-object `content`. This transport validates that content is JSON but intentionally does not impose the clinical field schema; exact clinical validation belongs to the editor slice.

This slice does not implement report or closure endpoints, editor actions/UI, database access, or live-environment verification. Tests exercise the shared API client with an isolated synthetic fetch.
