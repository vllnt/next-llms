/**
 * A single link entry in an `llms.txt` section — rendered as
 * `- [title](url): notes`.
 */
export type LlmsLink = {
  /** Human-readable link text. */
  title: string;
  /** Absolute or root-relative URL. */
  url: string;
  /** Optional one-line description shown after the link. */
  // eslint-disable-next-line perfectionist/sort-object-types -- published type: members keep their documented order (title first); reordering would change the emitted .d.ts
  notes?: string;
};

/**
 * A named H2 section of an `llms.txt` manifest (e.g. `## Docs`) and its links.
 */
export type LlmsSection = {
  /** Section heading, rendered as `## {title}`. */
  title: string;
  /** Links listed under the section. */
  // eslint-disable-next-line perfectionist/sort-object-types -- published type: members keep their documented order (title first); reordering would change the emitted .d.ts
  links: LlmsLink[];
};

/* eslint-disable perfectionist/sort-object-types -- published type: members keep their documented order (title first) and reordering would change the emitted .d.ts; one-line disables cannot work here because the rule re-sorts the members around a disabled one (fix pending in @vllnt/eslint-config: partitionByComment) */
/**
 * Input for {@link generateLlmsText} — the `llms.txt` index manifest.
 *
 * @see https://llmstxt.org
 */
export type LlmsConfig = {
  /** Site/project name, rendered as the `# {title}` H1. */
  title: string;
  /** One-line summary, rendered as a `> {summary}` blockquote. */
  summary?: string;
  /** Free-form markdown shown after the blockquote, before the sections. */
  details?: string;
  /** Named link-list sections (`## Docs`, `## Examples`, …). */
  sections?: LlmsSection[];
  /**
   * Links placed under the special `## Optional` section. Agents may skip this
   * section when a shorter context helps, per the llms.txt spec.
   */
  optional?: LlmsLink[];
};
/* eslint-enable perfectionist/sort-object-types */

/**
 * Maps a route slug to its markdown content, or `null` if there is no page for
 * the slug. The slug is the non-empty path segments, including any route
 * prefix, with a trailing lowercase `.md` removed from the last raw segment,
 * then each segment URL-decoded.
 */
export type MarkdownResolver = (
  slug: string[],
  // eslint-disable-next-line perfectionist/sort-union-types -- published type: reordering the union would change the emitted .d.ts
) => string | null | Promise<string | null>;

/**
 * Options for {@link createMarkdownRoute}.
 */
export type MarkdownRouteOptions = {
  /**
   * `Cache-Control` header value for resolved (200) responses.
   *
   * @defaultValue `"public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800"`
   */
  cacheControl?: string;
};
