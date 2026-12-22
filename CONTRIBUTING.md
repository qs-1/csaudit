# Contributing

Thanks for helping. Anything that makes the app more correct for FCCU students is welcome.

## Quick start

```sh
npm install
npm run dev     # http://localhost:5173
npm test        # run before opening a pull request
```

## Good first contributions

- **A wrong requirement or credit count.** Open an issue with your major, batch and what the official checklist says, or fix it yourself: `src/data/majors/` (then `npm run data:majors`), or `src/data/programs/` for Computer Science.
- **A transcript that doesn't read properly.** Open an issue describing what went wrong. Don't attach your real transcript; remove your name and ID first.
- **A new catalog year.** Add the year to each file in `src/data/majors/` and its general education to `src/data/ge.ts`. For Computer Science, copy the nearest file in `src/data/programs/`, update it, and add it to `src/data/registry.ts`. The tests check it against the catalog.

## Pull requests

- Keep each one to a single change.
- Run `npm test` and make sure it passes.
- For UI changes, add a screenshot showing desktop and phone.

Section lists update on their own every few hours, so you don't need to touch `src/data/terms/`.
