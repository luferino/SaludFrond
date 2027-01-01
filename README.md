# Astro Starter Kit: Basics

```sh
pnpm create astro@latest -- --template basics
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
│   └── favicon.svg
├── src
│   ├── assets
│   │   └── astro.svg
│   ├── components
│   │   └── Welcome.astro
│   ├── layouts
│   │   └── Layout.astro
│   └── pages
│       └── index.astro
└── package.json
```

To learn more about the folder structure of an Astro project, refer to [our guide on project structure](https://docs.astro.build/en/basics/project-structure/).

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `pnpm install`             | Installs dependencies                            |
| `pnpm dev`             | Starts local dev server at `localhost:4321`      |
| `pnpm build`           | Build your production site to `./dist/`          |
| `pnpm preview`         | Preview your build locally, before deploying     |
| `pnpm astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `pnpm astro -- --help` | Get help using the Astro CLI                     |

## Listing and search integration

- [Patient registry and Reception](docs/patient-listing-search.md): administrator registry and live-career-scoped Reception search, with bounded pagination.
- [Students and teachers](docs/person-listing-search.md): paginated name/code searches alongside existing registration forms.
- [Subjects and groups](docs/catalog-listing-search.md): name-only search retaining career and pagination context. Creating a group requires a career from the catalog. A matching career filter preselects it; an empty or unavailable catalog disables creation without blocking the list.
- [Assignments](docs/assignment-listing-search.md): scoped UUID filters, eligible-student name search, and validated list-state navigation; final independent verification is tracked in the feature task document.
- [Patient-context clinical filters](docs/contextual-clinical-filters.md): GET-only status/date filters for kinesiology lists, date filters for Oral Surgery lists, and an evaluation-id filter for evolutions.

These integrations target the local backend `feat/patient-list-search` worktree, not an assumed deployment. Patient-context clinical filters are implemented and committed locally. Local synthetic tests and compiled HTML checks do not establish live-backend, PostgreSQL, or real-browser behavior.

## Patient availability and assignment workflows

- [Administrative patient availability](docs/patient-availability.md): `/patient-availability`, exact-document lookup, linked academic context, availability history and withdrawal. Withdrawing availability does not end existing assignments or clinical access; enabling again creates a new period.
- [Teacher assignment creation](docs/teacher-assignment-creation.md): `/teacher-assignments`, named context-scoped selectors and explicit creation using the student's habilitation identifier. Backend authorization is authoritative; navigation permissions are presentation hints only.

- Kinesiology: [create and save a draft](docs/kinesiology-drafts.md), [submit the saved version or resubmit after corrections](docs/kinesiology-submission.md), or [amend a validated evaluation](docs/kinesiology-amendments.md). **Fichas enviadas** excludes drafts from other contexts.
- [Teacher clinical access and paper consent](docs/teacher-clinical-access-consent.md): discover current assignments at `/teacher-clinical`, record consent and review the latest pending version in its origin context. Other contexts expose read-only snapshots.
- Endodontics: [open or create a diagnostic draft](docs/endodontics-diagnostic.md) from an assignment, [record treatment and visits](docs/endodontics-treatment-report.md), then [review visits, close the report and record discharge](docs/endodontics-teacher-visits.md) as an authorized teacher.
- [Oral Surgery I](docs/oral-surgery.md): subject discovery through `GET /oral-surgery-subjects/mine`, student drafts at `/oral-surgery-drafts/[id]` with version-checked full-content saves and the signed-paper consent declaration (not an electronic signature), and version-bound teacher authorization at `/teacher-clinical/oral-surgery/[id]`.
- [Hygiene and Preventive Dentistry II](docs/hygiene-preventive.md): administrator subject enabling at `/hygiene-preventive-subjects`, discovery through `GET /hygiene-preventive-subjects/mine` (both Odontology forms side by side when a context has both), student drafts at `/hygiene-preventive-drafts/[id]` with medical history, FDI odontogram and caries indices, and read-only teacher and administrator views.

Validation uses isolated synthetic fixtures; a successful local build does not establish live backend availability.

## Reception workflows

- [Reception accounts and career grants](docs/reception.md): admins search or create accounts at `/reception-accounts` and can grant an existing student the additional Reception role. Each career requires its own grant.
- [Reception patients](docs/reception.md#reception-patients): search and page through the selected career, link an existing patient, register a new one or edit contact details.
- [Availability](docs/reception.md#availability): look up a patient by document or browse [assignment status by subject and group](docs/reception-assignment-status.md). Reception can enable and withdraw availability, not assign students.

Run public regression tests with `node --experimental-vm-modules --test tests/*.test.mjs`, then `pnpm astro check` and `pnpm build`.

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
