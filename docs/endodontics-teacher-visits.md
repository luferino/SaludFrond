# Endodontics teacher visits, approval and discharge

This page covers the teacher side of dated attendance (visits), per-visit teacher approval, and the discharge (alta). It extends the read-only teacher route at `/teacher-clinical/endodontics/:id` described in `docs/endodontics-treatment-report.md`. The API routes are under `/endodontics-drafts/:id/treatment-report`:

- `GET .../attendance` lists the visits, ordered by ID, with no pagination.
- `POST .../attendance/:attendanceId/approve` records the teacher approval of one visit. It sends no body fields and no version.
- `GET .../discharge` reads the discharge. `404 endodontics treatment discharge was not found` means no discharge exists yet.
- `POST .../discharge` records the single discharge.

Approvals and discharge writes change no version. The report `expected_version` used by close is unaffected by them.

Writes are not automatically retried. An uncertain outcome requires reloading the page before another attempt.

## Visit list

The visit section is shown only when the report exists. A missing report hides the section entirely and no visit request is made.

When the report exists, the list is loaded on its own. A failed load, including an exact `404`, is shown as an error inside the visit section. A `404` is not an empty list: the contract uses it for "invisible draft or no report yet". An empty list shows neutral copy. The report stays visible when the visit load fails.

Each visit shows its session date in long form, for example `Sesión: 10 de febrero de 2026`, its interventions (tooth and treatment), and its approval state. Date-only values (`YYYY-MM-DD`) are formatted with `formatDateOnlyLong` (`src/shared/dateOnly.ts`) in `es-AR`, pinned to UTC, so the same value shows the same day as the student page and never shifts with the viewer's time zone. The approval timestamp keeps its own `Date` format.

- An approved visit shows `Visto bueno` and the approval time, formatted with `Date` in es-AR. The exact wire text of `approved_at` is UNKNOWN, so it is parsed and never compared as a string.
- A pending visit shows `Pendiente de visto bueno` while the report is a `draft`.
- A pending visit after the report is closed shows `Pendiente (informe cerrado)`. It has no approval control.

## Per-visit approval

A teacher approves each pending visit once, while the report is a `draft`. The approval form is rendered per pending visit only when all of these hold:

- the role is exactly `teacher` (`docente`, administrators, and other roles see no form), and
- the session grant includes `endodontics-treatment-reports:close`, and
- the report status is `draft`.

The form carries the draft ID and the attendance ID as hidden fields. It states that the approval is irreversible. The contract has no approval-specific confirmation field, so the action accepts no extra fields and the warning is shown as copy.

Approval is immutable. There is no edit, undo, or delete route, and the backend rejects any change. A visit can be approved at most once.

After a successful approval the route redirects to `?approved=<attendance id>`. The notice `Visto bueno registrado` is shown only when the freshly loaded list shows that visit as approved. A visit that is still pending, an unknown ID, a malformed ID, or a failed visit load shows no notice.

### Approval outcomes

The action maps each backend response to a fixed Spanish copy. Backend text is never shown:

| Backend response | Outcome | Copy meaning |
| --- | --- | --- |
| `201` | success | redirect with `?approved=<attendance id>` |
| `409 attendance already has teacher approval` | `approved` | already approved; reload to see its state |
| other `409` (`treatment report changed or is closed; reload before saving`) | `changed` | the report changed or closed; reload before continuing |
| `401` or `403` | `denied` | no permission to approve in this report |
| other `4xx` | `rejected` | the approval was not recorded; reload to see the visit state |
| anything else, including timeouts and `5xx` | `uncertain` | not confirmed; reload, no automatic resend |
| validation error before the handler | `input` | nothing was sent; reload |

The action reloads the teacher snapshot once before the write. If the report is no longer a `draft`, it returns `locked` without sending the request.

### Approve versus close race

The approval and the close can race. The backend guarantees one of two outcomes:

- If the approval commits before the close, it returns `201` and its `approved_at` is at or before `closed_at`. The visit is approved.
- If the approval arrives after the close, it returns `409 treatment report changed or is closed; reload before saving`. No approval row is created. The visit stays pending.

The close returns `200` in either case and is never a `500`. Pending visits do not block the close.

## Pending visits after close

Closing the report does not approve any visit and does not block on pending ones. A visit that is still pending after close stays pending. The teacher sees `Pendiente (informe cerrado)` with no approval control.

## Discharge

The discharge section is shown only when the report status is `closed`. Discharge is never automatic; closing never creates it.

The discharge read is loaded on its own. A failed read is shown as an error inside the discharge section and does not hide the visit list or the report. An exact `404` (`endodontics treatment discharge was not found`) means no discharge exists yet.

When a discharge exists it is read-only for everyone. The section shows:

- the discharge date in long form, for example `10 de marzo de 2026`,
- the return date in long form, for example `24 de marzo de 2026`, or `Sin retorno programado` when there is no planned return,
- the day count from `days_until_return`: `El retorno es el mismo día del alta.` for `0`, `Retorno a 1 día del alta.` for `1`, and `Retorno a N días del alta.` for `N`. No day count is shown when there is no return date.

When no discharge exists and the viewer is an exact `teacher` with the close grant, the form is shown. It has these fields:

- `discharge_date`: required, a real calendar date.
- `return_date`: optional, a real calendar date. A blank value means no planned return. It cannot be before `discharge_date`; the same day is allowed.

The form states that the discharge is a single irreversible registration. There is no edit or delete route.

When no discharge exists and the viewer cannot record one, the section shows `Todavía no hay alta registrada.`.

### Discharge outcomes

A discharge save redirects to `?discharge_saved=1`. The notice `Alta registrada.` is shown only when the discharge loads after that redirect. Failed submissions map to fixed copy:

| Backend response | Outcome | Meaning |
| --- | --- | --- |
| `201` | success | redirect with `?discharge_saved=1` |
| `409 treatment report must be closed before discharge` | `locked` | the report is not closed; reload |
| `409 treatment discharge already exists; reload before saving` | `exists` | a discharge already exists; reload to see it |
| other `409` | `changed` | the report changed; reload |
| `401` or `403` | `denied` | no permission |
| other `4xx` | `rejected` | not recorded; reload to see the report state |
| anything else | `uncertain` | not confirmed; reload, no automatic resend |
| date validation (before any request) | `input` | nothing was sent; correct the dates |

Invalid dates are rejected before any request: a missing discharge date, a malformed date, or a return date before the discharge date.

## No-retry rule

None of the writes is retried: approval, discharge, and close each send at most one request per submit. The attendance POST is not idempotent, so a retried visit creates a second visit. The discharge and approval endpoints reject a duplicate with `409`, but the page still does not resend. On any uncertain outcome the teacher reloads the page, and the page renders only what the fresh reads confirm.

## Known contract gaps

- The exact text of `teacher_approval.approved_at` is UNKNOWN. The page parses it with `Date` and displays it in es-AR.
- The exact body-parser message for malformed JSON is UNKNOWN. No copy depends on it.
