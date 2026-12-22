# FCCU Audit

Degree audit, path to graduation and timetable planner for every bachelor's major at FCCU, 2023/24 to 2026/27 catalogs.

**[csaudit.vercel.app](https://csaudit.vercel.app)**

Paste your unofficial transcript from Empower (or drop the PDF) and it shows what you've completed and what's left. Then build a clash free timetable from the courses currently being offered, and get a notification when a full section opens.

The transcript stays in the browser. It's never uploaded, and it's forgotten when you close the tab. Seat alerts are the one part with a server: it keeps a random device id, the sections you watch and, if you turn notifications on, a push address. No name, no account.

![Overview](.github/screenshots/overview-tall.png)

## What it does

- **Overview**: credits earned and left, CGPA and major GPA against their minimums, and every requirement checked against your major's checklist for your batch. The major is worked out from your courses, or you pick it.
- **Path**: every semester from your first to graduation, with what's left placed in an order that keeps prerequisites straight. Move a course and the rest adjusts. The map shows what each course opens and what you can take next.
- **Degrees**: every major and minor against your transcript. See what switching would leave, where your credits would go, and which minor you're closest to. Works without a transcript too.
- **Planner**: search every section offered next term, see clashes as you pick, and check your credit load.
- **Suggested timetables**: set your start and finish times and days off. Keep sections you like, mark courses you'd only take if they fit, and pick a credit range. If nothing fits, it tells you why.
- **Share and export**: send a timetable as a link, add it to your calendar (.ics), or save it as an image.
- **GPA**: term-by-term history, the grades you'd need for a target CGPA, what retakes would do, and where this term's expected grades leave your CGPA.
- **Seat alerts**: watch a full section and get a notification when a seat opens, usually within two minutes. Watch a whole course to hear when a new section is added. Counts are checked every minute. Works without a transcript.
- **Transcript**: every course it read with its instructor, checked against the transcript's own totals, and editable.
- **Search** (Ctrl K): any course, screen or degree. A course opens with what it needs, what it opens and its sections.
- **Print for your advisor**: where you stand, what's left and the suggested path, on paper or as a PDF.

![Path: every semester to graduation, with what's left placed in order](.github/screenshots/path.png)

![Prerequisite map: what each course needs and what it opens](.github/screenshots/path-map.png)

![Degrees: what switching major would leave and where your credits would go](.github/screenshots/degrees.png)

![Planner](.github/screenshots/planner.png)

![Suggested timetables: add courses, find timetables, compare options and use one](.github/screenshots/suggest.gif)

![GPA: pick expected grades for this term and see the term GPA and CGPA move](.github/screenshots/gpa.gif)

<p align="center">
  <img src=".github/screenshots/phone-overview.png" width="160" alt="Overview on a phone">
  <img src=".github/screenshots/phone-path.png" width="160" alt="Path on a phone">
  <img src=".github/screenshots/phone-planner.png" width="160" alt="Planner on a phone">
  <img src=".github/screenshots/phone-seats.png" width="160" alt="Seat alerts on a phone">
  <img src=".github/screenshots/phone-gpa.png" width="160" alt="GPA on a phone">
</p>

## How it fits together

![Architecture: the browser app, Vercel, GitHub Actions, the Cloudflare Worker, FCCU Empower and the push services](.github/screenshots/architecture.svg)

## Running it

```sh
npm install
npm run dev
npm test
```

Seat alerts run on a Cloudflare Worker in `seats/` (free plan). The dev server sends `/api` to it on port 8787. Setup and the API are in [seats/README.md](seats/README.md).

## Data

| What | Where |
| --- | --- |
| Computer Science checklist per batch | `src/data/programs/` |
| Every other major and minor, one file each | `src/data/majors/` |
| General education per catalog, for the other majors | `src/data/ge.ts` |
| Course titles, credits and prerequisites per catalog year | `src/data/courses/` |
| Section list per term | `src/data/terms/` |
| Live seat counts for watched departments | the Worker's database (`seats/`) |
| Official PDFs | `public/docs/` |

Section lists come from FCCU's public course catalog. A GitHub Action (`.github/workflows/catalog.yml`) checks for changes every hour and commits when something changed. To run it locally:

```sh
pip install requests beautifulsoup4
python scripts/scrape.py           # newest term
python scripts/scrape.py 2027FA    # a specific term
```

Majors are transcribed from the Bachelor's Catalogs in `public/docs/`. Where a catalog contradicts itself, the file says so and the app shows the note. After changing a file in `src/data/majors/` (the format is in [its README](src/data/majors/README.md)), run:

```sh
npm run data:majors   # checks the files, then builds what the app loads
npm test              # follows every major's path to the end, in every year
```

To add a Computer Science batch, copy the closest file in `src/data/programs/`, update it and register it in `src/data/registry.ts`. `npm test` checks it against the catalog.

## Contributing

Found something wrong for your major or batch? [Open an issue](https://github.com/qs-1/csaudit/issues/new). See [CONTRIBUTING.md](CONTRIBUTING.md) for the rest.

## License

[MIT](LICENSE)
