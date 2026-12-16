# Conventions for averages.api

How code in this repo is written. New code follows these; old code is brought in line a file at a time, never in a
big rewrite. `npm run lint` checks the parts a tool can check (report only: it never changes files).

## Files
- One area per file, camelCase names (`askUsage.ts`, `canvaFolders.ts`).
- Routes for an area go in `<area>Routes.ts` (as `submitRoutes.ts`, `extrasRoutes.ts`, `billingRoutes.ts`), mounted
  from `index.ts`. New routes don't go straight into `index.ts`.
- Durable Objects (stores) say so in their name: `<thing>Store.ts`, or a name ending in what they keep
  (`EmailList`, `AskUsage`). Every store opens in the US jurisdiction except on localhost.
- Every file starts with a comment saying what it does, in plain words.
- Small helpers used by more than one file live in `src/util.ts`. Before writing `readJson`, `isLocalRequest`,
  `nowS`, `asArray` or `extOf` again, import them.

## Routes
- Paths are lowercase, split with `/` or `-` (`/ai/usage`, `/media/photo/share`). Params are camelCase (`:fileId`).
- Data routes answer with the data. Action routes answer `{ ok: true, ... }`.
- Errors answer `{ error: "<code>" }` with the right status. Codes are `snake_case` and stable, because the app reads
  them (`plus_required`, `school_not_available`, `key_signin_closed`). Don't send sentences as codes; put any
  human text in a separate `message` field.
  - Exception: `reviewSandbox.ts` answers the way Schoology does, Schoology's wording included.
- Every route has a rate-limit rule in `rateLimit.ts` (or is listed there as not limited), and a feature switch in
  `flags.ts` if it belongs to a switchable feature. Remove both when a route goes away.

## Data
- Student data never leaves a US Durable Object, and nothing stores grades, questions, answers or message text
  unless the feature needs it and the privacy policy says so.
- Logs carry event names, timing and counts, never student text.

## Code style
- TypeScript, `strict` on. `any` is allowed at Schoology/third-party boundaries only.
- `const` unless it's reassigned. Double quotes, 2-space indent, semicolons.
- No comments with people's names, quotes from chats or dated "X said" notes. Integration names are fine.
- Test data uses made-up people (Sam Rivera, Ava Moreno).

## Tests
- Every file in `test/*.test.ts` runs on its own (`npm test` runs them all and prints one total;
  `npm test -- ask canva` runs only files whose name contains those words).
- Each test file ends by printing `N passed, M failed` and exits non-zero when anything failed.
- A new route gets a test that calls it through `worker.fetch`, with Schoology and other services faked.
- `npx tsc --noEmit -p .` must be clean before shipping.
