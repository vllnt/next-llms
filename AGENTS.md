# @vllnt/next-llms

AI discoverability for Next.js sites: generate an `llms.txt` manifest and serve
any page as raw markdown. First Type D (`@vllnt/next-*`) package in the vllnt
OSS fleet. It follows the `oss-packages` hub `AGENTS.md` universal package
contract.

## Agent instructions

`AGENTS.md` is the sole agent-instruction source for this repository. Do not add
`CLAUDE.md` or `.claude` content.

## Architecture

```
src/
├── index.ts          # public barrel — re-exports the API + types
├── types.ts          # public TypeScript types (no runtime code)
├── llms-text.ts      # generateLlmsText — the llms.txt index
└── markdown-route.ts # createMarkdownRoute — Web Response route handler
```

Pure TypeScript, zero runtime dependencies. The whole surface is two functions
over Web-standard `Request` / `Response` / `URL`.

## Ownership boundary

**Package owns:**

- The `llms.txt` markdown serialization (llmstxt.org shape).
- The route handler's request→slug decoding (trailing `.md` strip, URL-decode)
  and response shaping (status, `Content-Type`, `Cache-Control`, `404`).

**Consumer owns:**

- The manifest content (titles, summaries, section links) — passed in as config.
- The `MarkdownResolver` — where page content comes from (filesystem, CMS, DB),
  and authorizing/validating the slug before returning content.
- Where each route is mounted (`app/llms.txt/route.ts`,
  `app/[...slug]/route.ts`).

## Key design decisions

- **Zero runtime dependencies, runtime-agnostic.** The route handler returns a
  Web-standard `Response` and imports nothing from `next`, so it can run on any
  runtime with Web-standard `Request`/`Response` (only Node.js and the Next.js
  Node.js and Edge runtimes are checked). `next` is not even a peer dependency —
  the package is positioned for Next.js but coupled to nothing.
- **`null` is the not-found sentinel.** `MarkdownResolver` returns `string` for
  content (an empty string is still content → `200`) or `null` for "no page" →
  `404`. This is an explicit, type-level distinction and the public contract;
  internal helpers use `undefined`, and tests that return `null` from a resolver
  carry a reasoned `unicorn/no-null` disable.
- **Two pure functions, no shared state.** `generateLlmsText` is a deterministic
  string builder; `createMarkdownRoute` is a factory closing over the resolver +
  options. Nothing is global, so the package is trivially testable and
  tree-shakeable.
- **Semantic public-API ordering.** Public type members keep their documented
  order (`title` first). `src/types.ts` holds the only block disable of
  `perfectionist/sort-object-types`, with its reason; everything else follows
  the `nodejs` preset with no local overrides.
- **100% coverage is BLOCKING.** `vitest.config.mts` thresholds (statements,
  branches, functions, lines) are 100 over the three source files; CI runs
  `pnpm test:coverage`. Adding a source file to the coverage `include` without a
  test fails CI.

## Conventions

- Pure TS, ESM, NodeNext resolution — relative imports carry the `.js`
  extension.
- Explicit return types on every public function; no `any`.
- Runtime deps: none (the fleet dependency policy — official `@convex-dev/*` +
  `@vllnt/*` only — bites only if a dep is ever added; this package has none).
- Tests: `vitest` (node env), 100% coverage gate.
- README layout is shared by every `@vllnt` package and enforced by
  `src/documentation.test.ts`: section names and order, install and first
  example in the first 40 lines, tagged code blocks, resolving links, every
  export and error documented, the exact `## Links` section before `## License`,
  the vllnt footer and the `llms.txt` Ecosystem block. The README examples are
  type-checked and run against a fresh build.
- `.prettierrc.json` sets `proseWrap: preserve` for `README.md` only, so the
  one-line `## Links` bullets and vllnt footer stay exactly as written.

## Foundation

This package follows @vllnt/typescript and @vllnt/eslint-config strictly. Never
turn off a tsconfig flag, add a local rule override or ignore, or use an inline
eslint config to get green. A disable comment is for one line, names the rule
and gives a reason (`// eslint-disable-next-line <rule> -- <why>`). If a rule is
wrong, fix it in @vllnt/eslint-config. `pnpm lint` and `pnpm typecheck` pass
with zero warnings.

## Repository policy

- Match surrounding code and make the smallest coherent change.
- Keep public APIs typed, validate trust boundaries, and never commit secrets.
- Use a feature branch, signed no-reply commits, and the repository's required
  checks.
- Update affected documentation in the same commit and grep stale values.

## Docs sync

| Changed                                                                | Update in the same commit                     |
| ---------------------------------------------------------------------- | --------------------------------------------- |
| Public API (`generateLlmsText` / `createMarkdownRoute`, args, returns) | README API table, `docs/API.md`, `llms.txt`   |
| Config types / options (`LlmsConfig`, `MarkdownRouteOptions`)          | README, `docs/API.md`                         |
| Response behavior (status, headers, cache defaults)                    | `docs/API.md` behavior table, README          |
| Naming (package, repo, exports)                                        | README, `package.json`, `llms.txt`, this file |
| Version                                                                | `CHANGELOG.md` entry, version badge           |

Grep old values before committing (e.g. `git grep "<old-name>"` → must be
empty).
