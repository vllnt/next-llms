# API Reference — @vllnt/next-llms

**Compatibility:** uses only Web-standard `Request`, `Response`, `URL` and
`Headers`. Checked with Next.js 16.4.6 App Router route handlers (Node.js and
Edge runtimes); other runtimes are not tested. Node `>=18`; CI runs the tests on
Node.js 24 only, so 18 to 23 are not tested. Zero runtime dependencies.

See [release channels](../README.md#compatibility) and
[errors and fixes](../README.md#errors-and-fixes). `generateLlmsFullText` from
early canary builds is not part of the stable API.

All exports are available from the package root (`"@vllnt/next-llms"`).

---

## `generateLlmsText(config)`

Render an `llms.txt` index manifest from a config object, following the
[llms.txt specification](https://llmstxt.org).

```ts
function generateLlmsText(config: LlmsConfig): string;
```

Output layout (blocks joined by a blank line; no trailing newline is added, but
a `details` that ends with one keeps it when no section follows it):

1. `# {title}` — required H1.
2. `> {summary}` — blockquote, when `summary` is set.
3. `{details}` — free-form markdown, when `details` is set.
4. One `## {section.title}` block per entry in `sections`, each followed by its
   `- [title](url): notes` link list (`: notes` omitted when absent).
5. A `## Optional` block, when `optional` is a non-empty array.

Escaping and validation: line breaks in titles, summary and notes collapse to a
space; `[`, `]` and `\` in link titles are backslash-escaped, also inside a code
span: a `]` left there could end the link text and start a reference definition,
so for link safety `` `arr[0]` `` shows as `` `arr\[0\]` `` (a code span shows
backslashes literally); a `#` run that ends the title or a section title, after
a space or as the whole title, gets a backslash (`Issue \#`), so Markdown does
not drop it as a heading's closing sequence; whitespace, `(`, `)`, `<`, `>` and
`\` in URLs are percent-encoded. A blank `title`, section title, link title or
link `url`, or a `url` using `javascript:`, `data:` or `vbscript:`, throws a
`TypeError`. So does a `url` that becomes one of those schemes once decoded: the
check decodes character references (`&colon;`, `&#58;`, `&#x3A;`) and
percent-escapes (`%3A`) layer by layer, as Markdown renderers do (a reference
needs its `;`), and after each layer also as a browser reads an `href` (a
numeric reference needs no `;`). It stops once the start of the URL fixes its
scheme (`/`, `?`, `#` or another scheme's `:`), and a `url` still changing after
8 layers throws too. Markdown links, images and autolinks (after `](` or `<`)
inside `title`, `summary`, section and link titles and `notes` get the same
check and throw `link in {field} must not ...`. So do reference definitions
(after `]:`) in a field that can hold one: the summary when it starts with `[`
(it is the only field written at the start of a line), or any field where a `[`
follows a `>`, since marked starts a new block after the `>` that closes an HTML
block left open by `details`, even mid-line (both also after whitespace, `>` or
list markers). In such a field every `]:` is checked, not only the one at the
start, so the summary `[New] Guides [beta]: JavaScript: basics` throws. Known
false positives, text that is not a link but still throws: a match inside a code
span or an unclosed link, a backslash-escaped link (`\[x](javascript:a)`), a `<`
followed by a tab (only a space after `<` is skipped), and a `](` with no `[`
before it. The rest of the text is not escaped. `details` is free-form markdown
and is emitted unchanged, without this check. Raw HTML in any field is passed
through unchecked: a scheme check cannot stop `<img src=x onerror=...>`, so
render the output with HTML disabled or sanitized.

### `LlmsConfig`

| Field      | Type             | Notes                                            |
| ---------- | ---------------- | ------------------------------------------------ |
| `title`    | `string`         | Required. Rendered as the `#` H1.                |
| `summary`  | `string?`        | Rendered as a `>` blockquote.                    |
| `details`  | `string?`        | Free-form markdown after the blockquote.         |
| `sections` | `LlmsSection[]?` | Named `## Section` link lists.                   |
| `optional` | `LlmsLink[]?`    | Links under the droppable `## Optional` section. |

### `LlmsSection`

`{ title: string; links: LlmsLink[] }` — one `## {title}` block and its links.
`title` is required; a section with an empty `links` array renders only its
heading.

### `LlmsLink`

`{ title: string; url: string; notes?: string }` — one `- [title](url): notes`
line. `title` and `url` are required; `: notes` is left out when `notes` is
empty.

### Example

```ts
import { generateLlmsText } from "@vllnt/next-llms";

export const text = generateLlmsText({
  title: "Acme Docs",
  summary: "Everything an agent needs to use Acme.",
  sections: [
    {
      title: "Docs",
      links: [{ title: "Quickstart", url: "/docs/quickstart.md" }],
    },
  ],
  optional: [{ title: "Changelog", url: "/changelog.md" }],
});
```

---

## `createMarkdownRoute(resolver, options?)`

Create a Next.js App Router route handler that serves a slug's markdown content.
Mount it at a catch-all route (`app/[...slug]/route.ts`). The handler is a pure
Web-standard `(request) => Promise<Response>` and imports nothing from `next`.

```ts
function createMarkdownRoute(
  resolver: MarkdownResolver,
  options?: MarkdownRouteOptions,
): (request: Request) => Promise<Response>;
```

### `MarkdownResolver`

`(slug: string[]) => string | null | Promise<string | null>`. The slug is the
full request path's non-empty segments: a trailing lowercase `.md` is removed
from the last raw segment, then each segment is URL-decoded (`/docs/intro%2Emd`
gives `["docs", "intro.md"]`). It includes any route prefix (`/md/docs/intro.md`
gives `["md", "docs", "intro"]`). Return a string for content or `null` for not
found.

### `MarkdownRouteOptions`

`{ cacheControl?: string }` — the `Cache-Control` value for `200` responses.
`cacheControl: ""` sends an empty `Cache-Control` header; it does not fall back
to the default.

### Behavior

| Request                      | Resolver returns | Response                                                                                    |
| ---------------------------- | ---------------- | ------------------------------------------------------------------------------------------- |
| `/docs/intro.md`             | `"# Intro…"`     | `200`, `Content-Type: text/markdown; charset=utf-8`, `Cache-Control`                        |
| `/docs/intro.md`             | `""`             | `200` with an empty body (empty string is content, not absence)                             |
| `/missing.md`                | `null`           | `404`, `Content-Type: text/plain; charset=utf-8`, body `Not Found`                          |
| `/missing.md`                | non-string       | `404`, same as `null`                                                                       |
| `/..%2Fsecret`, `/a%00b`     | not called       | `400`, `text/plain`, body `Bad Request`                                                     |
| `/docs/getting%20started.md` | —                | resolver receives `["docs", "getting started"]`                                             |
| `/`                          | —                | resolver receives `[]` (needs `app/[[...slug]]` in Next.js; `[...slug]` does not match `/`) |

A request is rejected with `400` (the resolver is not called) when the path has
malformed percent-encoding, a segment left empty by stripping `.md` (`/.md`,
`/docs/.md`), a segment that is `.` or `..` after stripping `.md` and decoding
(`/docs/...md`), or a decoded segment that contains `/`, `\` or a NUL byte. URL
parsing resolves plain `.` and `..` segments, including `%2E` forms, before the
handler runs (`/docs/../x` gives `["x"]`), so the resolver never receives them.
Empty segments from `//` are dropped, not rejected (`/docs//intro.md` gives
`["docs", "intro"]`; in Next.js the request first gets a `308` redirect to
`/docs/intro.md`). In Next.js, malformed percent-encoding (such as
`/docs/%E0.md`) gets Next's own `500` before the handler runs, so only the
segment checks are seen there. Every response carries
`X-Content-Type-Options: nosniff`. An invalid `cacheControl` value throws a
`TypeError` when the handler is created.

Default `Cache-Control`:
`public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800` — override
with `options.cacheControl`. For private or personalized responses, explicitly
use `{ cacheControl: "private, no-store" }`, and check the request in your own
`GET` before calling the handler: the resolver receives only the slug (see
[Common tasks](../README.md#common-tasks)). The public default is not suitable
for authenticated content.

### Example

```ts
// app/[...slug]/route.ts
import { createMarkdownRoute } from "@vllnt/next-llms";

const pages: Record<string, string> = { "docs/intro": "# Intro\n\nHello." };

export const GET = createMarkdownRoute(
  (slug) => pages[slug.join("/")] ?? null,
  { cacheControl: "public, max-age=60" },
);
```
