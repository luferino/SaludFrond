# Endodontics treatment report

The treatment report is separate from the diagnostic draft. The API addresses one report by the diagnostic ID at `/endodontics-drafts/:id/treatment-report`.

- `GET` distinguishes an explicitly absent report from an unavailable or inaccessible diagnostic. The response uses `draft` while editable and `closed` after closure.
- `POST` creates the report. It does not use the diagnostic create idempotency key.
- `PATCH` replaces the complete content with the report's exact `expected_version`.
- `POST .../close` sends the exact `expected_version` and `expected_draft_version`. The backend closes the report and locks the diagnostic together.

Writes are not automatically retried. A conflict or an unconfirmed write requires reading the current report before another attempt.

## Student flow

On the existing `/endodontics-drafts/:id` page, the student sees the treatment report in a separate section from the diagnostic. The report is editable only when the same-context diagnostic is authorized, open, and the report is explicitly absent or still a draft. A closed report and any known report in a read-only diagnostic context are shown read-only. A report lookup failure leaves the diagnostic available but does not expose an editable report. A report whose creator differs from the diagnostic author is not shown.

The report form submits the diagnostic ID, assignment context, diagnostic version, and exact report version (`absent` when no report exists). A successful save returns to the same safe diagnostic route. On a conflict or uncertain save, review the stored report before trying again; the interface does not claim that unsaved edits were preserved.

## Teacher flow

The existing `/teacher-clinical/endodontics/:id` route keeps the diagnostic in a read-only section and loads the separate report only after the valid teacher read grant, diagnostic read, and exact discovered subject/group origin checks. It distinguishes an explicitly missing report from an unreadable, malformed, or mismatched report; report content is shown only when its creator matches the diagnostic author.

A backend-exact `teacher` with `endodontics-treatment-reports:close` sees the close form only for an open `draft` report in that validated context. The `docente` alias remains read-only, as do administrators and other roles. Closing requires the explicit irreversible confirmation, then the action repeats role, grant, origin, report-creator and exact report/diagnostic version checks before one non-retried close request. Closure locks both report and diagnostic and cannot be reopened or signed. After a confirmed action the route redirects; the displayed closed state always comes from the subsequent authorized GET, never from a query flag. On conflict or an ambiguous outcome, reload to inspect current state before taking further action.
