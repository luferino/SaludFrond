# Assignment report workbook generator

`buildAssignmentReportXlsx` creates a single-sheet XLSX from a date period, a total and aggregate rows (career, subject, group and assignment count). The caller supplies display labels or their identifier fallbacks. It does not fetch data or provide a download route.

The workbook keeps labels as literal text and counts as numeric cells. Invalid XML text and counts outside Excel’s exact integer range are rejected. An empty report retains the period, zero total and column headings.

The ZIP container is written with the runtime dependency `fflate`, pinned to exactly `0.8.3` in `package.json` (`"fflate": "0.8.3"`, no version range) and locked with its integrity hash in `pnpm-lock.yaml`.

## Download from the report screen

The administrative report page `/assignment-report` shows a «Descargar Excel» link right below the total whenever the report itself is visible, that is, for an admin with `assignment-reports:read` after a valid period has loaded. `assignmentReportDownload` in `src/pods/assignment-report/download.ts` builds the workbook during the page render from the report the page already fetched and validated. It does not make another request, add a route or change permissions. The link is a `data:` URL with the `download` attribute, named `informe-asignaciones-<from>-a-<to>.xlsx`.

- **Rows:** the workbook rows use the same display labels as the table (`assignmentReportRows`). Missing careers read «Carrera no disponible», and unresolved subject or group names fall back to their identifiers. Only aggregate fields are exported, with no personal data.
- **Empty result:** the link is still shown and downloads the three-row workbook (period, `Total 0` and column headings).
- **No report visible:** no link is rendered while the report is not visible, which covers no permission, no period chosen yet, invalid dates, a 403 from the backend and a load error.
- **Loading:** the page is rendered on the server once the data has loaded, so there is no separate loading state.
- **Generation failure:** if the generator rejects a label (for example an invalid XML character), the table stays visible, no link is rendered and the page shows «No se pudo preparar el archivo Excel para este informe.».

## Tests

Run `node --test tests/assignment-report-xlsx.test.mjs tests/assignment-report-download.test.mjs` with Node 24 and Python 3 on `PATH`. The synthetic tests use Python’s standard library to check ZIP integrity, workbook relationships and cell values. The download tests render the real page through the Astro compiler and read the downloaded workbook. This is not an Excel desktop compatibility test.
