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

## Internal student detail read model and report lock signal

`loadEndodonticsStudentDetail(draftId, assignmentId, cookies)` is an internal read-model helper; it does not register an action or route. It explicitly requires a valid `estudiante` JWT and `endodontics-drafts:read` before requesting `GET /endodontics-drafts/:id`. The visible draft author must equal the JWT subject. It then independently resolves an active assignment from `/patient-assignments/mine` and a current subject/group pair from `/endodontics-subjects/mine`; the assignment patient, subject, and group must equal the draft patient and origin subject/group. It intentionally does not compare `origin_student_habilitation_id`, which may be stale after reassignment/reactivation.

The resulting internal model omits diagnostic content and fixes its diagnostic status to `draft`. A student with read permission but without write permission still gets the visible read-only model. Only a matching active assignment/context plus `endodontics-drafts:write` allows a report lock lookup for `GET /endodontics-drafts/:id/treatment-report`. The helper validates that the response is an object with the exact requested `draft_id` and status `draft` or `closed`, and returns only `open`, `closed`, or `unknown`; report contents are never returned or stored. A matched `closed` status is read-only. A 404 means absent and can signal `open` only after independently confirmed visibility and scope; with no confirmed scope it remains `unknown`. Malformed responses and other errors remain `unknown` and cannot produce an editable model. No write is retried.

## Standalone editor content codec (T7)

`src/pods/endodontics-draft/editor-content.ts` is a pure field schema/model and replacement codec, not UI or clinical logic. `createEndodonticsEditorContent` validates and copies the full JSON content and exposes editable known paths as `{ state: 'untouched' }`. `replaceEndodonticsEditorContent` applies only `{ state: 'set', value }` edits on those paths; omitted/untouched fields retain the original, including unknown valid data and `teacher_observations`. The latter is validated as nullable text but is deliberately absent from the editor field model and cannot be edited. Missing, null, false, zero, empty strings and empty lists remain distinct. Failures return a generic safe error without echoing input values.

Known fields follow the supplied backend validator: nullable text is at most 4000 Unicode code points with no NUL or lone surrogate; yes/no values are boolean or null; scalar enums, unique lists, and integer intensity use their exact enumerations/ranges. Present nested sections must be objects. There are no cross-field or clinical inference rules. Unknown original JSON properties are preserved, not exposed as editable controls. This codec does not register a route/action, access a backend, or perform a write.

Synthetic tests exercise invalid schema values, omission/falsy/null preservation, untouched noneditable observations, and the exact boundary cases. No report form or close action, admin/teacher user flow, browser/network integration, database access, or live-environment verification is included.

## Internal student versioned save (T8)

`handleSaveEndodonticsDraft` is an internal handler only; it is not registered as a public action or route. It rejects malformed, null, extra-key, non-decimal ID/version, and malformed edit-object input before reading. It obtains a single same-request authorized student snapshot through `loadEndodonticsStudentSnapshot`, which exposes draft content only after the existing read grant, author, active assignment, and current subject/group checks. The existing `loadEndodonticsStudentDetail` remains content-free. A read-only student can still load the authorized snapshot for future editor use, but saving requires write eligibility and an open report lock.

The save compares `expected_version` exactly with that snapshot, then applies T7's lossless codec and makes at most one PATCH. HTTP 409 is a conflict; known safe client rejections and uncertain transport/server/malformed-response outcomes remain distinct, and none are retried. The API transport confirms requested ID and a strictly newer decimal version; the handler additionally checks immutable author, patient, and all persisted origin fields against that same snapshot. Safe results expose only the draft ID/version or generic copy so a future UI can retain unsaved edits. Clinical values are not logged or echoed. Synthetic handler tests cover malformed input, preserved untouched/noneditable data, stale and locked snapshots, one-write behavior, conflict/rejection/uncertain outcomes, and mismatched post-write identity.
