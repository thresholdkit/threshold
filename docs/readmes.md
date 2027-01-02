# READMEs

Every package and app has its own `README.md`. Exempt: test fixtures that only look like packages.

## Keep it true

The PR that adds a package or app adds its README and links it from the list one level up (`apps/README.md` or `packages/README.md`).

A PR that changes exports, usage, commands, requirements, limits or frozen names updates the README in the same PR. Each README is true on its own branch of a stack.

## Content

- What it is for, and what it does and does not do yet.
- How to do the main tasks, with short examples from real code.
- In an example, here or in `docs/`, write a value that is used once where it is used. Name it only when it is used again, is what the example shows, is exported, or is a result to check with `ok`.
- How to run its tests, and related packages.
- Do not describe every type or list every export: a reader who needs a type reads it in the code.
- No milestones or task ids.
- The root README of `threshold` is for someone who sees the project for the first time, and fits on about two screens. Everything else has a page of its own in `docs/`, on one topic, listed in `docs/README.md`. It states pre-1.0 status plainly and has a roadmap section, with no "coming soon" stubs for unbuilt features.

## Links

A reference outside the package or app is a full URL. A reference within it is a relative path.
