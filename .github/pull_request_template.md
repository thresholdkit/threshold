## Goal

<!-- One sentence: what this PR achieves. If it needs "and" twice, split the PR. -->

## Why

<!-- The problem or reason. Link related issues where useful. -->

## What changed

<!-- Short list of the changes, by area. Mention anything a reviewer should look at first. -->

-

## Components

<!-- Labels such as `component:engine` are added automatically from the changed paths by the label-by-component workflow. Do not add them by hand. -->

## Checks

- [ ] `vp check --fix` passes
- [ ] `vp run knip` is clean
- [ ] Tests added or updated where behaviour changed (`vp test`, `vp run test:integration` if touched)
- [ ] Database schema or migrations: agreed before this PR (or none changed)
- [ ] New dependencies: agreed before this PR (or none added)
- [ ] Package or app READMEs updated where affected

## Public repository

- [ ] Pre-push check from `docs/public-repository.md` done: no private names, secrets, internal URLs or plan contents in the diff, commits, branch name or PR text

## Stack

<!-- If part of a stack: position (for example "2 of 4") and what the next PR does. Otherwise delete this section. -->
