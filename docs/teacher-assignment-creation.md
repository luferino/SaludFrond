# Teacher assignment creation

The authenticated `/teacher-assignments` page creates a direct patient assignment for a currently active teacher context. The context list is sourced only from `GET /patient-assignment-options/contexts`; selecting a context enables the named, paginated student-habilitation and available-patient selectors. The available-patient selector requests `GET /patient-availabilities` with `assignable=true`, so the backend omits patients that already have an active assignment in the selected subject (any group). Empty and denied selector responses are shown explicitly; the page does not substitute global catalogs.

The creation action submits exactly `patient_id`, `student_habilitation_id`, `subject_id`, and `academic_group_id`. The student selector value is the habilitation UUID, not the student's profile UUID. Backend authorization remains authoritative. A destination-availability conflict and an existing active subject-assignment conflict have separate messages; neither is retried automatically. Clinical operations are outside this page's scope.

## Active assignments

After selecting a verified context, see **Asignaciones activas** below the creation form. The list requests `GET /patient-assignments` for that subject and group, independently of the student search. Each entry shows the patient's name and assignment number. A student's name appears only when exactly one habilitation on the current student results page matches the assignment. Search or page through students to resolve a missing name.

The list uses independent `active_limit` and `active_offset` coordinates. A response containing a different subject or group is rejected. Denied or failed list requests do not disable creation.

## End an assignment

Open **Finalizar asignación** for the matching patient and assignment number. Enter the reason, check the confirmation naming the patient and current student, then submit. The form is unavailable if the current student cannot be identified uniquely.

The server rechecks the context, habilitation and active assignment before sending only the trimmed `end_reason` to `POST /patient-assignments/:id/end`. SaludBack decides write access. A conflict requires reviewing the refreshed list. If the result is uncertain, verify the current state before attempting another submission. The page never retries the write; it redirects to a GET with a one-time status notice, not the reason.

## Reassign a patient

Choose **Reasignar paciente** on an identified assignment. Select the same group or another enabled group of the same subject, then expand a different student's name. Check the patient, both student IDs and both groups before confirming, especially when names match. Drafts do not transfer.

Destination groups and students have independent pages of 50. A page may have no eligible options; continue to the next page if available. The source search does not filter destinations.

The server rechecks both contexts, both habilitations and the active source before one JSON `POST /patient-assignments/:id/reassign`. SaludBack checks availability and active periods in the transaction. The page returns to the source list. If the result is uncertain, verify both groups before submitting again.

## Navigation

All selector pages use `limit` 1–100 and `offset` 0–10000, defaulting to 50/0. Navigation preserves each selector's page coordinates for the same context; choosing another context resets dependent selector pages. Successful native submissions redirect to a clean GET to prevent refresh resubmission. The page response is marked `Cache-Control: no-store`. Synthetic page/adapter/action tests cover request contracts; no live HTTP or database verification is implied.
