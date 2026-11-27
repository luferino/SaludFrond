# Assignment report workbook generator

`buildAssignmentReportXlsx` creates a single-sheet XLSX from a date period, a total and aggregate rows (career, subject, group and assignment count). The caller supplies display labels or their identifier fallbacks. It does not fetch data or provide a download route.

The workbook keeps labels as literal text and counts as numeric cells. Invalid XML text and counts outside Excel’s exact integer range are rejected. An empty report retains the period, zero total and column headings.

Run `node --test tests/assignment-report-xlsx.test.mjs` with Node 24 and Python 3 on `PATH`. The synthetic tests use Python’s standard library to check ZIP integrity, workbook relationships and cell values. This is not an Excel desktop compatibility test.
