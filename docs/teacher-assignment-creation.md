# Teacher assignment creation

The authenticated `/teacher-assignments` page creates a direct patient assignment for a currently active teacher context. The context list is sourced only from `GET /patient-assignment-options/contexts`; selecting a context enables the named, paginated student-habilitation and available-patient selectors. The available-patient selector requests `GET /patient-availabilities` with `assignable=true`, so the backend omits patients that already have an active assignment in the selected subject (any group). Empty and denied selector responses are shown explicitly; the page does not substitute global catalogs.

The native POST action submits exactly `patient_id`, `student_habilitation_id`, `subject_id`, and `academic_group_id`. The student selector value is the habilitation UUID, not the student's profile UUID. Backend authorization remains authoritative. A destination-availability conflict and an existing active subject-assignment conflict have separate messages; neither is retried automatically. Ending, reassignment, and clinical operations are outside this page's scope.

## Active assignments

After selecting a verified context, see **Asignaciones activas** below the creation form. The read-only list requests `GET /patient-assignments` for that subject and group, independently of the student search. Each entry shows the patient's name and assignment number. A student's name appears only when exactly one habilitation on the current student results page matches the assignment. Search or page through students to resolve a missing name.

The list uses independent `active_limit` and `active_offset` coordinates. A response containing a different subject or group is rejected. Denied or failed list requests do not disable creation.

## Navigation

All selector pages use `limit` 1–100 and `offset` 0–10000, defaulting to 50/0. Navigation preserves each selector's page coordinates for the same context; choosing another context resets dependent selector pages. Successful native submissions redirect to a clean GET to prevent refresh resubmission. The page response is marked `Cache-Control: no-store`. Synthetic page/adapter/action tests cover request contracts; no live HTTP or database verification is implied.
