# Reception assignment-status list

The read-only assignment list appears on `/reception/availability` after a reception user selects a currently granted career. Choose an assignment context (subject and academic group), then use **Sin asignar** (default), **Ya asignados**, or **Todos**. The list shows patient name, assignment status, and a link to the existing availability detail; it does not reveal group/student assignment details or clinical/document data.

Use the list pager to keep the selected context and status. Browsing to another context page clears the prior context selection; select a context again to load its list. The assignment-status API is a scoped GET requiring career, subject ID, and academic group ID. It returns a paginated envelope (default limit 50, offset 0; maximum limit 100 and offset 10,000) with only patient ID, names, and assignment status. This list is informational and does not create or change assignments.

A mock-backed rendered regression test covers the native filter form, context/list paging, detail link, neutral row copy, and role redirect. It does not replace live frontend/backend QA.
