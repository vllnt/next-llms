import type { LlmsConfig, LlmsLink, LlmsSection } from "./types.js";

const UNSAFE_URL_SCHEME = /^(?:javascript|data|vbscript):/i;
/** UTF-16 code units U+0000 to U+0020 (controls and space), which browsers ignore inside a URL scheme. */
const SCHEME_NOISE = /[^\u0021-\uFFFF]/g;
/**
 * Encoded characters that a Markdown renderer, an HTML parser or a URL decoder
 * may turn back into characters: decimal and hex character references (the
 * `;` is optional in HTML), the only named references that decode to a
 * character that can change a scheme (`&colon;`, `&Tab;`, `&NewLine;`), plus
 * `&amp;` for double encoding, and percent-escapes.
 */
const ENCODED_CHARACTER =
  /&#\d+;?|&#x[\da-f]+;?|&(?:amp|colon|newline|tab);|%[\da-f]{2}/gi;
const NAMED_REFERENCES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&colon;": ":",
  "&newline;": "\n",
  "&tab;": "\t",
};
/** No real URL is encoded this many times over; a URL that still changes on the last pass is rejected. */
const MAX_DECODE_PASSES = 8;
/** U+10FFFF; a larger character reference decodes to U+FFFD. */
const MAX_CODE_POINT = 1_114_111;
const LINE_BREAKS = /\s*[\n\r\u2028\u2029]+\s*/g;

/** Decode one ENCODED_CHARACTER match. */
function decodeCharacter(encoded: string): string {
  if (encoded.startsWith("%")) {
    return String.fromCodePoint(Number.parseInt(encoded.slice(1), 16));
  }
  if (!encoded.startsWith("&#")) {
    // The pattern matches only names that NAMED_REFERENCES lists.
    return String(NAMED_REFERENCES[encoded.toLowerCase()]);
  }
  const hex = /^&#x/i.test(encoded);
  // parseInt stops at the optional trailing ";".
  const code = Number.parseInt(encoded.slice(hex ? 3 : 2), hex ? 16 : 10);
  return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : "\uFFFD";
}

/**
 * Whether a URL starts with an unsafe scheme once every layer of character
 * references and percent-escapes is decoded and scheme noise is removed.
 */
function hasUnsafeScheme(url: string, passesLeft = MAX_DECODE_PASSES): boolean {
  const decoded = url.replaceAll(ENCODED_CHARACTER, decodeCharacter);
  if (decoded === url) {
    return UNSAFE_URL_SCHEME.test(url.replaceAll(SCHEME_NOISE, ""));
  }
  return passesLeft <= 1 || hasUnsafeScheme(decoded, passesLeft - 1);
}

/** Percent-encode one character that would end a Markdown link destination. */
function encodeUrlCharacter(character: string): string {
  if (character === "(") return "%28";
  if (character === ")") return "%29";
  return encodeURIComponent(character);
}

/** Collapse line breaks so a value cannot start a new Markdown block. */
function singleLine(value: string): string {
  return value.replaceAll(LINE_BREAKS, " ").trim();
}

/** Single-line value that must be a non-blank string. */
function requiredLine(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return singleLine(value);
}

function renderUrl(url: unknown): string {
  const text = requiredLine(url, "link url");
  if (hasUnsafeScheme(text)) {
    throw new TypeError(
      "link url must not use a javascript:, data: or vbscript: scheme",
    );
  }
  return text.replaceAll(/[\s()<>\\]/g, encodeUrlCharacter);
}

function renderLink(link: LlmsLink): string {
  const title = requiredLine(link.title, "link title").replaceAll(
    /[[\\\]]/g,
    String.raw`\$&`,
  );
  const base = `- [${title}](${renderUrl(link.url)})`;
  const notes = link.notes ? singleLine(link.notes) : "";
  return notes ? `${base}: ${notes}` : base;
}

function renderSection(section: LlmsSection): string {
  const heading = `## ${requiredLine(section.title, "section title")}`;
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
 * character references (`&colon;`, `&#58;`) or percent-escapes (`%3A`). Line breaks inside titles,
 * summaries and notes are collapsed to spaces, `[`, `]` and `\` in link titles
 * are backslash-escaped, and whitespace, `(`, `)`, `<`, `>` and `\` in URLs
 * are percent-encoded, so values cannot inject Markdown structure.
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
    `# ${requiredLine(config.title, "title")}`,
    ...(config.summary ? [`> ${singleLine(config.summary)}`] : []),
    ...(config.details ? [config.details] : []),
    ...(config.sections ?? []).map(renderSection),
    ...(config.optional && config.optional.length > 0
      ? [renderSection({ links: config.optional, title: "Optional" })]
      : []),
  ].join("\n\n");
}
