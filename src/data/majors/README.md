# Majors and minors

One file per major, transcribed from the "Requirements for ... Major" section of each Bachelor's Catalog
(`public/docs/catalogue-<year>.pdf`). `src/data/compose.ts` joins a major with that year's general education
(`src/data/ge.ts`) into the same checklist shape the audit reads. Computer Science isn't here: it has its own
checklists in `../programs`, because its general education is different.

```jsonc
{
  "id": "chem",                // lowercase slug, same as the file name
  "program": "Chemistry",
  "short": "Chemistry",        // up to about 16 characters, for tight places
  "depts": ["CHEM"],           // departments whose courses count towards the major GPA
  "years": {
    "2026-27": {
      "degree": "BS Chemistry", // as that catalog names it ("BS (Hons) ...", "BA (Hons) ...")
      "page": 99,               // printed page number where the requirements start
      "total": 124,             // total credits for graduation
      "minMajor": 2.0,          // required major CGPA
      "stated": { "core": 42, "elective": 12, "major": 54 }, // the catalog's own totals, copied, never computed. Leave out what it doesn't state
      "core": ["CHEM 250", "CHEM 311/ENVR 311", { "code": "CHEM 498", "credits": 3 }],
      "electives": [
        { "id": "elec", "label": "Chemistry electives", "slot": "Chemistry elective", "credits": 12, "depts": ["CHEM"] },
        { "id": "upper", "label": "...", "slot": "...", "need": 6, "each": 3, "depts": ["ECON"], "courses": ["ECON 303/ENVR 306"], "minLevel": 300 }
      ],
      "also": [{ "label": "400-level chemistry courses", "need": 3, "depts": ["CHEM"], "minLevel": 400 }],
      "variants": [],
      "ge": { "drop": [], "add": [] },
      "notes": [],
      "minors": [
        { "id": "chem-minor", "label": "Chemistry", "page": 100, "stated": { "core": 12, "elective": 6, "major": 18 }, "minGpa": 2.0, "core": [], "electives": [], "notes": [] }
      ]
    }
  }
}
```

## Rules

- **Core**: courses every student in the major has to take. A string is a code. `/` joins cross-listed or alternative
  codes (any one of them counts); put the major's own department first. Use the object form only to give credits
  explicitly, when they differ from that year's `../courses/<year>.json` or that file doesn't have the course. `title`
  names a course the catalog never describes.
- **Electives**: each has either `credits` (a total to reach, for mixed 3 and 4 credit courses) or `need` courses of
  `each` credits. What may fill it: any course from `depts`, or, when `courses` is given, only the listed ones.
  When the catalog lists courses *and* says "or any other course offered by the department", use `depts` alone.
  `minLevel` is the lowest course number that counts (200 means 200 and above).
  "8 electives, at least 6 at the 300 or 400 level" becomes two entries: `need: 6, minLevel: 300` and `need: 2`.
- **Also**: conditions that don't add credits of their own because they overlap with the rest.
- **Variants**: specializations. `{ "id", "label", "stated", "core", "electives", "also" }`. The variant's `core` is
  added to the major's `core`; its `electives`, when given, replace the major's. `"plain": true` on the year means
  the major can also be taken without a specialization.
- **ge**: differences from the common general education for that year, as the major's section states them. `drop` takes
  course codes or a group (`"hum"`), `add` takes courses, and `allow` lets a group count courses it normally wouldn't
  (`{ "soc": ["EDUC 130"] }`). `"ownGe": true` on the year means the major lists its general education itself (Pharmacy).
- **notes**: short plain sentences for things the format can't hold (a recommendation isn't one). No guesses.
- Leave a year out if that catalog doesn't offer the major. If a year's text contradicts itself (stated totals that
  don't add up), transcribe the lists as printed and add `"known": ["one sentence on the mismatch"]`.

`node scripts/check-majors.mjs [id ...]` checks files against the course data and the stated totals.
`npm run data:majors` does that and then builds `../years/` and `../majors-index.json`, which is what the app loads. Commit both.
