# Endodontics diagnostic transport and student create boundary

The API pod validates transport DTOs. The student context resolver and create handler are internal implementation modules; no Astro action is registered by this slice. Backend authorization remains authoritative.

## Transport contract

- `GET /endodontics-subjects/mine` has no query string and returns exactly `{ items: [{ subject_id, academic_group_id }] }`. An empty `items` array means no active contexts. A 403 is represented as `forbidden`; other typed API errors propagate.
- `GET /endodontics-drafts` has no query string or client filters and returns `{ items: DraftRow[] }`, capped at 50.
- `GET /endodontics-drafts/:id` returns one `DraftRow`.
- `POST /endodontics-drafts` sends `{ patient_id, subject_id, academic_group_id, content }` and receives a `DraftRow`.
- `PATCH /endodontics-drafts/:id` sends `{ expected_version, content }` as a complete content replacement. Version strings are never converted to numbers or retried; HTTP errors, including 409, remain typed `ApiError`s.

A `DraftRow` has the backend's exact metadata keys, decimal-string `id`, `clinical_record_id`, and `version`, UUID identity/context fields, `status: "draft"`, ISO timestamps, and an intact JSON-object `content`. This transport validates that content is JSON but intentionally does not impose the clinical field schema; exact clinical validation belongs to the editor slice.

## Student assignment context and create

- The resolver requires an unexpired, valid session token, decoded role `estudiante`, and the exact `endodontics-drafts:write` grant. It resolves the submitted decimal assignment id only from the authenticated caller's `/patient-assignments/mine` active rows. Scanning is capped at 10 pages of 100; hitting the cap returns an uncertain result, never a claim that the assignment is absent.
- Creation also requires an exact subject/group match in `GET /endodontics-subjects/mine`. A forbidden or empty discovery result never means an allowed context. Patient, subject, and group sent to POST come exclusively from the confirmed assignment, not submitted form fields.
- Each explicit handler invocation sends exactly one `POST /endodontics-drafts` with `content: {}`. The response transport validates its DTO and matches patient/subject/group to the confirmed assignment; the handler additionally requires response `author_id` to match the canonical JWT `sub`. An author mismatch is uncertain because the POST may have succeeded. The handler returns the created id and assignment context for a future contextual redirect.
- Invalid/unauthorized/known API rejections are failures. A transport error, server failure, or malformed/mismatched POST response is uncertain; no automatic retry is performed because each accepted POST creates another draft.

This slice does not register an action or add UI, edit handlers, teacher/admin/report flows, browser/network integration, database access, or live-environment verification.
