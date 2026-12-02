import type { LlmsConfig, LlmsLink, LlmsSection } from "./types.js";

const UNSAFE_URL_SCHEME = /^(?:javascript|data|vbscript):/i;
/** UTF-16 code units U+0000 to U+0020 (controls and space), which browsers ignore inside a URL scheme. */
const SCHEME_NOISE = /[^\u0021-\uFFFF]/g;
/**
 * What a Markdown renderer or a URL decoder may turn back into characters, one
 * layer per pass: decimal and hex character references with their `;` (as
 * Markdown requires), the only named references that decode to a character
 * that can change a scheme (`&colon;`, `&Tab;`, `&NewLine;`), `&amp;` for
 * double encoding, and percent-escapes.
 */
const RENDERER_ESCAPE =
  /&#\d+;|&#x[\da-f]+;|&(?:amp|colon|newline|tab);|%[\da-f]{2}/gi;
/**
 * What a browser decodes once when it reads an `href` attribute: the same
 * references, where a numeric one needs no `;`.
 */
const ATTRIBUTE_REFERENCE =
  /&#\d+;?|&#x[\da-f]+;?|&(?:amp|colon|newline|tab);/gi;
/** Text before the first possible escape; decoding never changes it. */
const BEFORE_FIRST_ESCAPE = /[%&][\s\S]*$/u;
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&colon;": ":",
  "&newline;": "\n",
  "&tab;": "\t",
};
/** No real URL nests escapes this deep; one that still changes after this many passes is rejected. */
const MAX_DECODE_PASSES = 8;
/** U+10FFFF; a larger character reference decodes to U+FFFD. */
const MAX_CODE_POINT = 1_114_111;
/** A run of whitespace, and a line break that may be inside it. */
const WHITESPACE_RUN = /\s+/g;
const LINE_BREAK = /[\n\r\u2028\u2029]/;
/**
 * A link destination inside a text field: after `](` (inline link or image),
 * also with a `<...>` destination, or after a `<` that is not followed by a
 * space (autolink), up to the next `(`, `)`, `<`, `>` or `]`. A destination
 * stops at `]` so that `]` can start the next match and each character is read
 * once; a literal `]` cannot be part of a URL scheme, so the scheme check sees
 * all it needs.
 */
const LINK_DESTINATION = /(?:\]\(\s*<?\s*|<(?! ))([^()<>\]]*)/g;
/** LINK_DESTINATION, plus a destination after `]:` (reference definition). */
const LINK_OR_DEFINITION_DESTINATION = /(?:\][(:]\s*<?\s*|<(?! ))([^()<>\]]*)/g;
/**
 * A summary that can begin a reference definition: a `[` at the start, after
 * only whitespace and blockquote or list markers. Markdown reads a definition
 * only at the start of a line, so `> [1]: url` creates one for the whole
 * document while `Guides [beta]: basics` is plain text. The summary is the only
 * field written at the start of a line (titles follow `#`, link titles sit
 * inside `[...]` and notes follow `- [title](url): `); RUN_BEFORE_BRACKET
 * covers a block that a renderer starts mid-line.
 */
const DEFINITION_LINE_START = /^[\s>*+\-\d.)]*\[/;
/**
 * A run of whitespace and blockquote or list markers right before a `[`, read
 * from its first character (the lookahead capture is not re-entered), so the
 * scan is linear. When the run holds a `>`, a definition can start there:
 * marked starts a new block right after the `>` that closes an HTML block
 * (`<!X`, `<?`, `<![CDATA[`) left open earlier, even mid-line.
 */
const RUN_BEFORE_BRACKET = /(?<![\s>*+\-\d.)])(?=([\s>*+\-\d.)]+))\1\[/g;
/** A backslash escape, which a Markdown renderer removes in a link destination. */
const BACKSLASH_ESCAPE = /\\([!-/:-@[-`{-~])/g;
/** What a link title escapes: `[` and `]`, which could end the link text, and `\`. */
const LINK_TITLE_SPECIAL = /[[\\\]]/g;
/** A run of backticks; a code span opens and closes with runs of the same length. */
const BACKTICK_RUN = /`+/g;
/**
 * An ATX heading's closing sequence: `#`s at the end, after a space or tab or
 * as the whole text. Markdown drops it from the heading text.
 */
const CLOSING_SEQUENCE = /(^|[\t ])(#+)$/;

/** Decode one RENDERER_ESCAPE or ATTRIBUTE_REFERENCE match. */
function decodeCharacter(encoded: string): string {
  if (encoded.startsWith("%")) {
    return String.fromCodePoint(Number.parseInt(encoded.slice(1), 16));
  }
  if (!encoded.startsWith("&#")) {
    // The patterns match only names that NAMED_REFERENCES lists.
    return String(NAMED_REFERENCES[encoded.toLowerCase()]);
  }
  const hex = /^&#x/i.test(encoded);
  // parseInt stops at the optional trailing ";".
  const code = Number.parseInt(encoded.slice(hex ? 3 : 2), hex ? 16 : 10);
  return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : "\uFFFD";
}

function startsWithUnsafeScheme(text: string): boolean {
  return UNSAFE_URL_SCHEME.test(text.replaceAll(SCHEME_NOISE, ""));
}

/**
 * Whether the scheme is already fixed: the text before the first escape holds
 * `:`, `/`, `?` or `#`, and decoding never changes that text.
 */
function schemeIsSettled(text: string): boolean {
  return /[#/:?]/u.test(
    text.replace(BEFORE_FIRST_ESCAPE, "").replaceAll(SCHEME_NOISE, ""),
  );
}

/**
 * Why a URL that does not start with an unsafe scheme could still become one:
 * `"encoded"` when some number of renderer passes, followed by the browser's
 * attribute decoding, gives an unsafe scheme; `"too-deep"` when the text still
 * changes after MAX_DECODE_PASSES passes; undefined when it is safe.
 */
function encodedSchemeProblem(
  text: string,
  passesLeft = MAX_DECODE_PASSES,
): "encoded" | "too-deep" | undefined {
  if (
    startsWithUnsafeScheme(
      text.replaceAll(ATTRIBUTE_REFERENCE, decodeCharacter),
    )
  ) {
    return "encoded";
  }
  if (schemeIsSettled(text)) return undefined;
  const decoded = text.replaceAll(RENDERER_ESCAPE, decodeCharacter);
  if (decoded === text) return undefined;
  return passesLeft > 0
    ? encodedSchemeProblem(decoded, passesLeft - 1)
    : "too-deep";
}

/** Percent-encode one character that would end a Markdown link destination. */
function encodeUrlCharacter(character: string): string {
  if (character === "(") return "%28";
  if (character === ")") return "%29";
  return encodeURIComponent(character);
}

/**
 * Collapse each whitespace run that holds a line break to one space, so a
 * value cannot start a new Markdown block. Matching whole runs reads each
 * character once.
 */
function singleLine(value: string): string {
  return value
    .replaceAll(WHITESPACE_RUN, (run) => (LINE_BREAK.test(run) ? " " : run))
    .trim();
}

/** Single-line value that must be a non-blank string. */
function requiredLine(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return singleLine(value);
}

/** Throw when `url` is, or decodes to, a `javascript:`, `data:` or `vbscript:` URL. */
function assertSafeScheme(url: string, label: string): void {
  if (startsWithUnsafeScheme(url)) {
    throw new TypeError(
      `${label} must not use a javascript:, data: or vbscript: scheme`,
    );
  }
  const problem = encodedSchemeProblem(url);
  if (problem === "encoded") {
    throw new TypeError(
      `${label} must not spell a javascript:, data: or vbscript: scheme with character references or percent-escapes`,
    );
  }
  if (problem === "too-deep") {
    throw new TypeError(
      `${label} must not nest character references or percent-escapes more than 8 levels deep`,
    );
  }
}

function renderUrl(url: unknown): string {
  const text = requiredLine(url, "link url");
  assertSafeScheme(text, "link url");
  return text.replaceAll(/[\s()<>\\]/g, encodeUrlCharacter);
}

/**
 * Whether `text` can hold a reference definition: after a `>` that may close
 * an HTML block, or, when `text` starts a line (the summary), at its start.
 */
function canHoldDefinition(text: string, startsLine: boolean): boolean {
  return (
    (startsLine && DEFINITION_LINE_START.test(text)) ||
    [...text.matchAll(RUN_BEFORE_BRACKET)].some(([, run = ""]) =>
      run.includes(">"),
    )
  );
}

/**
 * Return single-line `text` after checking each Markdown link, image,
 * autolink or reference definition that can start in it like a link url;
 * `label` names the field in the error, and `startsLine` is true for the
 * summary, the only field written at the start of a line.
 */
function checkLinks(text: string, label: string, startsLine = false): string {
  const pattern = canHoldDefinition(text, startsLine)
    ? LINK_OR_DEFINITION_DESTINATION
    : LINK_DESTINATION;
  // Check every match; the first unsafe one throws.
  Array.from(text.matchAll(pattern), ([, destination = ""]) => {
    assertSafeScheme(destination.replaceAll(BACKSLASH_ESCAPE, "$1"), label);
  });
  return text;
}

/**
 * Heading text that keeps a trailing `#` run: escaping its first `#` (`Issue \\#`)
 * stops Markdown from reading the run as a closing sequence.
 */
function headingText(text: string): string {
  return text.replace(CLOSING_SEQUENCE, String.raw`$1\$2`);
}

function escapeLinkTitleText(text: string): string {
  return text.replaceAll(LINK_TITLE_SPECIAL, String.raw`\$&`);
}

/**
 * For each backtick run (given by its length), the index of the run that closes
 * it: the next run of the same length, if any.
 */
function closingRuns(lengths: readonly number[]): (number | undefined)[] {
  const nextOfLength = new Map<number, number>();
  return lengths
    .map((length, index) => ({ index, length }))
    .reverse()
    .map(({ index, length }) => {
      const partner = nextOfLength.get(length);
      nextOfLength.set(length, index);
      return partner;
    })
    .reverse();
}

/**
 * Backslash-escape `[`, `]` and `\` in a link title, except inside a code span
 * between single backticks with no other backtick in it (`` `arr[0]` ``): a
 * renderer shows a backslash there literally, and a bracket there cannot end
 * the link text. Runs pair as CommonMark pairs them, each with the next run of
 * the same length; every backslash outside a span is escaped, so none escapes a
 * backtick. A title with `<` is escaped everywhere, because an autolink or HTML
 * tag takes precedence over a code span.
 */
function escapeLinkTitle(title: string): string {
  if (title.includes("<")) return escapeLinkTitleText(title);
  const runs = Array.from(title.matchAll(BACKTICK_RUN), (match) => ({
    end: match.index + match[0].length,
    length: match[0].length,
    start: match.index,
  }));
  const partners = closingRuns(runs.map(({ length }) => length));
  const { escaped, from } = runs.reduce(
    (scan, open, index) => {
      const partner = partners[index];
      // A run inside a span, or one that closes nothing, is plain text.
      if (index < scan.next || partner === undefined) return scan;
      const close = runs[partner];
      if (!close || partner !== index + 1 || open.length !== 1) {
        return { ...scan, next: partner + 1 };
      }
      return {
        escaped: `${scan.escaped}${escapeLinkTitleText(title.slice(scan.from, open.start))}${title.slice(open.start, close.end)}`,
        from: close.end,
        next: partner + 1,
      };
    },
    { escaped: "", from: 0, next: 0 },
  );
  return escaped + escapeLinkTitleText(title.slice(from));
}

function renderLink(link: LlmsLink): string {
  const title = escapeLinkTitle(
    checkLinks(requiredLine(link.title, "link title"), "link in link title"),
  );
  const base = `- [${title}](${renderUrl(link.url)})`;
  const notes = link.notes
    ? checkLinks(singleLine(link.notes), "link in notes")
    : "";
  return notes ? `${base}: ${notes}` : base;
}

function renderSection(section: LlmsSection): string {
  const heading = `## ${headingText(
    checkLinks(
      requiredLine(section.title, "section title"),
      "link in section title",
    ),
  )}`;
  const links = section.links.map(renderLink).join("\n");
  return links ? `${heading}\n\n${links}` : heading;
}

/**
 * Generate an `llms.txt` index manifest from a config, following the llms.txt
 * specification: an `# {title}` H1, a `> {summary}` blockquote, optional free
 * prose, `## {section}` link lists, and a droppable `## Optional` section.
 *
 * @param config - The manifest content.
 * @returns The `llms.txt` file contents. No trailing newline is added; a
 * `details` value that ends with one keeps it when no section (from `sections`
 * or `optional`) follows it.
 * @throws {TypeError} When a title or link URL is blank, or a URL uses a
 * `javascript:`, `data:` or `vbscript:` scheme, also when written with
 * character references (`&colon;`, `&#58;`) or percent-escapes (`%3A`), or
 * nested more than 8 levels deep. The same applies to a Markdown link, image
 * or autolink inside the title, summary, a section or link title, or notes,
 * and to a reference definition that starts the summary or follows a `>`
 * (which can close an HTML block); `details` and raw HTML are not checked.
 * Line breaks inside titles, summaries and notes are collapsed to spaces, `[`,
 * `]` and `\` in link titles are backslash-escaped outside single-backtick code
 * spans, a trailing `#` run in a title or section title is backslash-escaped so
 * it stays heading text, and whitespace, `(`, `)`,
 * `<`, `>` and `\` in URLs are percent-encoded, so values cannot inject
 * Markdown structure.
 * @see https://llmstxt.org
 *
 * @example
 * ```ts
 * generateLlmsText({
 *   title: "Acme Docs",
 *   summary: "Everything an agent needs to use Acme.",
 *   sections: [
 *     { title: "Docs", links: [{ title: "Quickstart", url: "/docs/quickstart.md" }] },
 *   ],
 * });
 * ```
 */
export function generateLlmsText(config: LlmsConfig): string {
  return [
    `# ${headingText(checkLinks(requiredLine(config.title, "title"), "link in title"))}`,
    ...(config.summary
      ? [`> ${checkLinks(singleLine(config.summary), "link in summary", true)}`]
      : []),
    ...(config.details ? [config.details] : []),
    ...(config.sections ?? []).map(renderSection),
    ...(config.optional && config.optional.length > 0
      ? [renderSection({ links: config.optional, title: "Optional" })]
      : []),
  ].join("\n\n");
}
