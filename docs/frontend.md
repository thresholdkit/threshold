# Frontend code

Stack: React, TanStack Router, Query, Table, Store and Form, Tailwind with Tailwind Variants, base-ui with shadcn/ui, Zod.

## Components and state

- React Compiler is on. Do not use `useMemo`, `useCallback` or `memo`.
- Before adding `useState` or `useEffect`, check that it is needed. `useReducer` suits complex related transitions; it does not replace every `useState`.
- `useEffect` is a last resort, for synchronizing with external systems. Prefer event handlers or reducer transitions, and derive values during render.
- State shared across components goes in focused `@tanstack/react-store` stores; local state stays local.
- No imperative loops, and no non-JSX data derivation with `.find()`, `.reduce()` or `.filter()` in component bodies.
- Move cryptic inline expressions into named helpers.
- Type components with `FC`, `PropsWithChildren` and the like. Route components use TanStack Router types.

## Data

- Raw `useQuery` and `useMutation` calls go in named hook files. A generated API hook used once is called directly.
- Use the types generated from OpenAPI.

## Routing

- Use `@tanstack/react-router`.
- Within the current route branch, prefer relative `to` paths so dynamic params are inherited. Give a typed `from`, or `Route.fullPath` inside a route component.
- Use absolute paths for root or cross-branch navigation, with destination params given explicitly.

## Text and styling

- User-facing strings live in `constants/i18n.ts`, never inline.
- Add shadcn components with `vp dlx shadcn@canary add ...`.
- Merge styles; avoid overrides.
- Prefer `size-N` to `w-N h-N` for squares.
