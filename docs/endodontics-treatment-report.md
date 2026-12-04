# Endodontics treatment report

The treatment report is separate from the diagnostic draft. The API addresses one report by the diagnostic ID at `/endodontics-drafts/:id/treatment-report`.

- `GET` distinguishes an explicitly absent report from an unavailable or inaccessible diagnostic. The response uses `draft` while editable and `closed` after closure.
- `POST` creates the report. It does not use the diagnostic create idempotency key.
- `PATCH` replaces the complete content with the report's exact `expected_version`.
- `POST .../close` sends the exact `expected_version` and `expected_draft_version`. The backend closes the report and locks the diagnostic together.
- `GET .../attendance` lists the dated visits of the report, ordered by id, as `{ items }`. A `404` means "no report yet or not visible"; it is an error, never an empty list.
- `POST .../attendance` records one visit: `session_date` (`YYYY-MM-DD`) and 1–64 interventions, each with exactly `tooth` and `treatment`. It sends no version and increases the report version by one. It requires a `draft` report.
- `GET .../discharge` returns the discharge, with `days_until_return` computed on read. The exact `404` message means no discharge exists yet.
- `POST .../attendance/:attendanceId/approve` (teacher only) records the per-visit teacher approval. The student flow never calls it.
- `POST .../discharge` (teacher only) records the single discharge after the report is closed. The student flow never calls it.

Writes are not automatically retried. A conflict or an unconfirmed write requires reading the current report before another attempt.

## Student flow

On the existing `/endodontics-drafts/:id` page, the student sees the treatment report in a separate section from the diagnostic. The report is editable only when the same-context diagnostic is authorized, open, and the report is explicitly absent or still a draft. A closed report and any known report in a read-only diagnostic context are shown read-only. A report lookup failure leaves the diagnostic available but does not expose an editable report. A report whose creator differs from the diagnostic author is not shown.

The report form submits the diagnostic ID, assignment context, diagnostic version, and exact report version (`absent` when no report exists). A successful save returns to the same safe diagnostic route. On a conflict or uncertain save, review the stored report before trying again; the interface does not claim that unsaved edits were preserved.

### Visits

When the report exists, a **Visitas** section lists every visit with its date, its interventions (tooth and treatment), and its approval state: "Visto bueno del docente" with the approval time formatted for `es-AR`, or "Pendiente de visto bueno". An empty list shows a short empty state. The section does not load when there is no report.

While the report is a `draft` and the student can edit, the section also shows the add-visit form: a required date and one intervention row. The server renders one row; a small script adds and removes rows up to 64 and rejects a half-filled row before any request. Without JavaScript, the single row still submits. A successful save redirects back with `visit_saved=<attendance id>`, and the confirmation appears only when that visit is in the freshly loaded list.

A visit save increases the report version, so the report form is rendered from the reloaded report and carries the new `expected_report_version` before any later save.

### No retry for visits

A visit `POST` is never retried, because the contract does not make it idempotent and a retry would create a second visit. On an uncertain outcome the form is hidden and the message asks the student to reload the visit list to see whether the visit was saved. A conflict also hides the form, and a known rejection keeps it with a fixed message.

### Session count

Once a visit exists, `session_count` is shown read-only in the report form with its effective value from the report content. It has no input, no clear button, and is not sent by the form. A report save keeps the stored value, because the replacement starts from the stored content. If the visit list cannot be loaded, the field stays editable as before.

### Discharge

When the report is `closed`, a read-only **Alta** section shows the discharge date, the return date or "Sin retorno programado", and the interval between them: "Retorno el mismo día" for zero days, "1 día entre el alta y el retorno", or "N días entre el alta y el retorno". Before the teacher records a discharge, the section shows "Todavía no hay alta registrada.". A discharge load failure is shown inside this section only.

The teacher's approval and discharge flow is described in [endodontics-teacher-visits.md](endodontics-teacher-visits.md).

## Teacher flow

The existing `/teacher-clinical/endodontics/:id` route keeps the diagnostic in a read-only section and loads the separate report only after the valid teacher read grant, diagnostic read, and exact discovered subject/group origin checks. It distinguishes an explicitly missing report from an unreadable, malformed, or mismatched report; report content is shown only when its creator matches the diagnostic author.

A backend-exact `teacher` with `endodontics-treatment-reports:close` sees the close form only for an open `draft` report in that validated context. The `docente` alias remains read-only, as do administrators and other roles. Closing requires the explicit irreversible confirmation, then the action repeats role, grant, origin, report-creator and exact report/diagnostic version checks before one non-retried close request. Closure locks both report and diagnostic and cannot be reopened or signed. After a confirmed action the route redirects; the displayed closed state always comes from the subsequent authorized GET, never from a query flag. On conflict or an ambiguous outcome, reload to inspect current state before taking further action.
