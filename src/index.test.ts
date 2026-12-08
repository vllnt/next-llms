import { describe, expect, it, vi } from "vitest";

import type {
  LlmsConfig,
  LlmsSection,
  MarkdownResolver,
  MarkdownRouteOptions,
} from "./index.js";
import { createMarkdownRoute, generateLlmsText } from "./index.js";

/** Seeded generator: the same inputs on every run. */
function randomIndex(seed: number): (size: number) => number {
  let state = seed;
  return (size) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % size;
  };
}

/** The line-break collapse from before the linear rewrite, kept as a reference. */
function collapseLikeOriginal(value: string): string {
  return value.replaceAll(/\s*[\n\r\u2028\u2029]+\s*/g, " ").trim();
}

function codeOf(character: string): number {
  return character.codePointAt(0) ?? 0;
}

function hex(character: string): string {
  return codeOf(character).toString(16);
}

describe("generateLlmsText", () => {
  it("renders a full manifest with summary, details, sections, and Optional", () => {
    const out = generateLlmsText({
      details: "Acme is a widget API.",
      optional: [{ title: "Changelog", url: "/changelog.md" }],
      sections: [
        {
          links: [
            {
              notes: "Start here",
              title: "Quickstart",
              url: "/docs/quickstart.md",
            },
            { title: "Reference", url: "/docs/reference.md" },
          ],
          title: "Docs",
        },
      ],
      summary: "Everything an agent needs to use Acme.",
      title: "Acme Docs",
    });

    expect(out).toBe(
      [
        "# Acme Docs",
        "> Everything an agent needs to use Acme.",
        "Acme is a widget API.",
        "## Docs\n\n- [Quickstart](/docs/quickstart.md): Start here\n- [Reference](/docs/reference.md)",
        "## Optional\n\n- [Changelog](/changelog.md)",
      ].join("\n\n"),
    );
  });

  it("renders a minimal manifest with only a title", () => {
    expect(generateLlmsText({ title: "Bare" })).toBe("# Bare");
  });

  it("renders a section heading with no links when the link list is empty", () => {
    expect(
      generateLlmsText({
        sections: [{ links: [], title: "Empty" }],
        title: "T",
      }),
    ).toBe("# T\n\n## Empty");
  });

  it("omits the Optional section when optional is an empty array", () => {
    expect(generateLlmsText({ optional: [], title: "T" })).toBe("# T");
  });

  it("collapses line breaks so values cannot inject headings or links", () => {
    const out = generateLlmsText({
      sections: [
        {
          links: [
            {
              notes: "ok\n- [evil](https://evil.test)",
              title: "A\nB",
              url: "/a.md",
            },
          ],
          title: "Docs\n## Fake",
        },
      ],
      summary: "line one\r\n# Heading",
      title: "Site\n## Injected",
    });

    expect(out).toBe(
      [
        "# Site ## Injected",
        "> line one # Heading",
        "## Docs ## Fake\n\n- [A B](/a.md): ok - [evil](https://evil.test)",
      ].join("\n\n"),
    );
  });

  // A heading's closing sequence (` #` at the end) is dropped by Markdown, and
  // `# #` is an empty H1; escaping the run's first `#` keeps the text.
  it.each([
    ["Issue #", String.raw`Issue \#`],
    ["Tips ##", String.raw`Tips \##`],
    ["#", String.raw`\#`],
    ["a #\t#", "a #\t\\#"],
  ])(
    "keeps the trailing # of the title and section title %j",
    (text, heading) => {
      expect(
        generateLlmsText({
          sections: [{ links: [], title: text }],
          title: text,
        }),
      ).toBe(`# ${heading}\n\n## ${heading}`);
    },
  );

  it.each(["C#", "#tag", "Issue #1", "a # b"])(
    "leaves the title %j, which has no closing sequence, unchanged",
    (text) => {
      expect(generateLlmsText({ title: text })).toBe(`# ${text}`);
    },
  );

  // Brackets and backslashes are escaped inside code spans too: a `]` left
  // as-is there can end the link text in some renderers, so the cost is that
  // `arr[0]` shows as `arr\[0\]`.
  it("escapes brackets and backslashes inside a code span in a link title", () => {
    expect(
      generateLlmsText({
        sections: [
          {
            links: [{ title: "Use `arr[0]` at `C:\\d`", url: "/a" }],
            title: "S",
          },
        ],
        title: "T",
      }),
    ).toBe(String.raw`# T

## S

- [Use ${"`"}arr\[0\]${"`"} at ${"`"}C:\\d${"`"}](/a)`);
  });

  // Review PoC: with `]` unescaped inside a code span, the link title
  // "`x]: javascript:...`" ends the link text and becomes a reference
  // definition, which a `[`x]` in the title or notes then links to
  // (commonmark and marked rendered href="javascript:alert(1)//...").
  // Escaped, the `]:` stays inside the link text.
  it.each<[string, LlmsConfig, string]>([
    [
      "the title",
      {
        sections: [
          {
            links: [{ title: "`x]: javascript:alert(1)//`", url: "/a" }],
            title: "S",
          },
        ],
        title: "Docs [`x]",
      },
      String.raw`# Docs [${"`"}x]

## S

- [${"`"}x\]: javascript:alert(1)//${"`"}](/a)`,
    ],
    [
      "notes",
      {
        sections: [
          {
            links: [
              { title: "`x]: &#106;avascript:alert(1)//`", url: "/a" },
              { notes: "see [`x]", title: "Guide", url: "/g" },
            ],
            title: "S",
          },
        ],
        title: "T",
      },
      String.raw`# T

## S

- [${"`"}x\]: &#106;avascript:alert(1)//${"`"}](/a)
- [Guide](/g): see [${"`"}x]`,
    ],
  ])(
    "keeps a code span in a link title from defining a reference used by %s",
    (_, config, expected) => {
      const out = generateLlmsText(config);
      expect(out).toBe(expected);
      // No `]` left unescaped before `:` in a link line, so no definition.
      expect(out).not.toMatch(/^- \[.*[^\\]\]:/m);
    },
  );

  it("still rejects an unsafe link written inside a code span in a link title", () => {
    expect(() =>
      generateLlmsText({
        sections: [
          {
            links: [{ title: "`x](javascript:alert(1))`", url: "/a" }],
            title: "S",
          },
        ],
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link in link title must not use a javascript:, data: or vbscript: scheme",
      ),
    );
  });

  it("escapes brackets in link titles and encodes unsafe URL characters", () => {
    const out = generateLlmsText({
      sections: [
        {
          links: [
            { title: String.raw`a]b[c\d`, url: "/x y/(z)<q>.md" },
            { title: "B", url: "/p%20q.md" },
            { title: "C", url: String.raw`/a\b.md` },
          ],
          title: "S",
        },
      ],
      title: "T",
    });

    expect(out).toBe(
      [
        "# T",
        String.raw`## S

- [a\]b\[c\\d](/x%20y/%28z%29%3Cq%3E.md)
- [B](/p%20q.md)
- [C](/a%5Cb.md)`,
      ].join("\n\n"),
    );
  });

  it.each([
    "javascript:alert(1)",
    " JaVa\tScript:alert(1)",
    "data:text/html,x",
    "vbscript:x",
    "\u0000javascript:alert(1)",
  ])("rejects the unsafe URL %j", (url) => {
    expect(() =>
      generateLlmsText({
        sections: [{ links: [{ title: "L", url }], title: "S" }],
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link url must not use a javascript:, data: or vbscript: scheme",
      ),
    );
  });

  // Markdown renderers decode character references in link destinations (some
  // renderers also decode percent-escapes, and a renderer may run more than
  // once), and a browser decodes references again in a raw href, where a
  // numeric one needs no ";". Each form below can turn into a live unsafe scheme.
  it.each([
    "javascript&colon;alert(1)",
    "&#106;avascript:alert(1)",
    "javascript&#58;alert(1)",
    "&#x6A;avascript:alert(1)",
    "&#X6a;avascript&#X3A;alert(1)",
    "javascript&#0000058;alert(1)",
    "javascript&#58alert(1)",
    "&#106&#97vascript:alert(1)",
    "java&Tab;script:alert(1)",
    "java&NewLine;script:alert(1)",
    "java&#9;script:alert(1)",
    "&#32;javascript:alert(1)",
    "javascript&amp;colon;alert(1)",
    "javascript&amp;#58;alert(1)",
    "javascript%3Aalert(1)",
    "%6Aavascript:alert(1)",
    "javascript%26colon;alert(1)",
    "javascript%2526%2358;alert(1)",
    "data&colon;text/html,x",
    "vbscript&#x3a;x",
    // A reference split by another one: the renderer decodes "&#54;" to "6",
    // then the browser reads "&#106;".
    "&#10&#54;;avascript:alert(1)",
    "&#11&#56;;bscript:x",
    "&#1&#48;&#54;;avascript:alert(1)",
    "&#10&#54;;avascript&#38;#58alert(1)",
    "&#10%36;avascript:alert(1)",
    // A browser treats this as a relative path, but a renderer that decodes
    // percent-escapes writes href="data:foo.md".
    "data%3Afoo.md",
  ])("rejects the encoded unsafe URL %j", (url) => {
    expect(() =>
      generateLlmsText({
        sections: [{ links: [{ title: "L", url }], title: "S" }],
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link url must not spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
      ),
    );
  });

  it("rejects a URL that still decodes after 8 passes and has no fixed scheme", () => {
    expect(() =>
      generateLlmsText({
        sections: [
          {
            links: [{ title: "L", url: "javascript%2525252525252525253A" }],
            title: "S",
          },
        ],
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link url must not nest character references or percent-escapes more than 8 levels deep",
      ),
    );
  });

  it("keeps URLs whose references or escapes do not form an unsafe scheme", () => {
    const urls = [
      "/a?x=1&y=2",
      "/a?x=1&amp;y=2",
      "/docs/javascript&colon;x.md",
      "https://example.com/?next=javascript%3Ax",
      "https://example.com/?q=%252525252525252525252541",
      "/p%2525q.md",
      "&#1114112;javascript:x",
    ];
    const out = generateLlmsText({
      sections: [
        { links: urls.map((url) => ({ title: "L", url })), title: "S" },
      ],
      title: "T",
    });

    expect(out).toBe(
      `# T\n\n## S\n\n${urls.map((url) => `- [L](${url})`).join("\n")}`,
    );
  });

  // A Markdown renderer turns links in notes into live links too: inline links
  // and images (`](`), autolinks (`<`), with backslash escapes and references
  // decoded in the destination.
  it.each([
    [
      "see [x](javascript:alert(1))",
      "use a javascript:, data: or vbscript: scheme",
    ],
    ["![x](data:text/html,x)", "use a javascript:, data: or vbscript: scheme"],
    ["[x]( <VBScript:x>)", "use a javascript:, data: or vbscript: scheme"],
    ["<javascript:alert(1)>", "use a javascript:, data: or vbscript: scheme"],
    // A "]" right before "(" must still start the next link.
    [
      "<[x](javascript:alert(1))",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "x<y [x](javascript:alert(1))",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[a](b[c](data:text/html,x)",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "<x]![i](javascript:alert(1))",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[x](<\u00A0javascript:x>)",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[x](< javascript:alert(1)>)",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      String.raw`[x](javascript\:alert(1))`,
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[a [b](javascript:x)](/ok.md)",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[ok](/ok.md) [x](\tjavascript:alert(1))",
      "use a javascript:, data: or vbscript: scheme",
    ],
    [
      "[x](&#10&#54;;avascript:alert(1))",
      "spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
    ],
    [
      "<javascript&colon;alert(1)>",
      "spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
    ],
    [
      "[x](javascript%3Aalert(1))",
      "spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
    ],
    [
      "[x](javascript%2525252525252525253A)",
      "nest character references or percent-escapes more than 8 levels deep",
    ],
  ])("rejects the unsafe link in notes %j", (notes, reason) => {
    expect(() =>
      generateLlmsText({
        sections: [
          { links: [{ notes, title: "L", url: "/l.md" }], title: "S" },
        ],
        title: "T",
      }),
    ).toThrow(new TypeError(`link in notes must not ${reason}`));
  });

  it("keeps notes text and safe links in notes unchanged", () => {
    const notes = [
      "Never use javascript:alert(1) or data: URLs",
      "See [docs](https://example.com/a_(b)) and <https://example.com>",
      "![logo](/logo.png) & *more* `code` a < b > c",
      "[x] (javascript:alert(1)) is not a link",
      "[x](/docs/javascript&colon;x.md)",
      "[ok]: https://example.com",
      "a < data: b, and a <b> tag",
    ];
    const out = generateLlmsText({
      sections: [
        {
          links: notes.map((note) => ({
            notes: note,
            title: "L",
            url: "/l.md",
          })),
          title: "S",
        },
      ],
      title: "T",
    });

    expect(out).toBe(
      `# T\n\n## S\n\n${notes.map((note) => `- [L](/l.md): ${note}`).join("\n")}`,
    );
  });

  // Titles and the summary are Markdown too: a link, image or autolink in them
  // is as live as one in notes.
  const FIELD_CONFIGS: [string, (text: string) => LlmsConfig][] = [
    ["title", (text) => ({ title: text })],
    ["summary", (text) => ({ summary: text, title: "T" })],
    [
      "section title",
      (text) => ({ sections: [{ links: [], title: text }], title: "T" }),
    ],
    [
      "link title",
      (text) => ({
        optional: [{ title: text, url: "/l.md" }],
        title: "T",
      }),
    ],
    [
      "notes",
      (text) => ({
        optional: [{ notes: text, title: "L", url: "/l.md" }],
        title: "T",
      }),
    ],
  ];

  it.each(
    FIELD_CONFIGS.flatMap(([field, config]) =>
      [
        [
          "<javascript:alert(1)>",
          "use a javascript:, data: or vbscript: scheme",
        ],
        [
          "see [x](data:text/html,x)",
          "use a javascript:, data: or vbscript: scheme",
        ],
        [
          "![x](&#10&#54;;avascript:alert(1))",
          "spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
        ],
        [
          "<javascript%2525252525252525253A>",
          "nest character references or percent-escapes more than 8 levels deep",
        ],
      ].map(([text = "", reason = ""]) => ({ config, field, reason, text })),
    ),
  )(
    "rejects the unsafe link in the $field $text",
    ({ config, field, reason, text }) => {
      expect(() => generateLlmsText(config(text))).toThrow(
        new TypeError(`link in ${field} must not ${reason}`),
      );
    },
  );

  it("keeps title, summary and section text and their safe links unchanged", () => {
    const text =
      "Use [docs](https://example.com) <https://example.com> a < data: b";
    expect(
      generateLlmsText({
        sections: [{ links: [], title: text }],
        summary: text,
        title: text,
      }),
    ).toBe(`# ${text}\n\n> ${text}\n\n## ${text}`);
  });

  it.each(["[ok]: https://example.com", "[ok]:\t</docs/a.md> see [x][ok]"])(
    "keeps the safe reference definition %j in every field",
    (text) => {
      expect(
        generateLlmsText({
          sections: [
            {
              links: [{ notes: text, title: text, url: "/l.md" }],
              title: text,
            },
          ],
          summary: text,
          title: text,
        }),
      ).toBe(
        `# ${text}\n\n> ${text}\n\n## ${text}\n\n- [${text.replaceAll(/[[\]]/g, String.raw`\$&`)}](/l.md): ${text}`,
      );
    },
  );

  // Markdown reads a reference definition only at the start of a line; in the
  // summary that is after `> `, and also after blockquote or list markers.
  it.each(
    FIELD_CONFIGS.flatMap(([field, config]) =>
      [
        "Guides [beta]: JavaScript: basics",
        "Two formats [CSV, JSON]: data: rows",
      ].map((text) => ({ config, field, text })),
    ),
  )(
    "keeps the $field $text, where ]: is not at the line start",
    ({ config, field, text }) => {
      expect(generateLlmsText(config(text))).toContain(
        field === "link title"
          ? text.replaceAll(/[[\]]/g, String.raw`\$&`)
          : text,
      );
    },
  );

  // A reference definition: `> [1]: ...` in the summary is a real one, and
  // `[x][1]` in any field then links to it.
  it.each([
    "[1]: javascript:alert(1)",
    "[1]:\tdata:text/html,x",
    "[1]: JAVASCRIPT:alert(1)",
    "[1]: <VBScript:x>",
    "> [1]: javascript:alert(1)",
    "- [1]: javascript:alert(1)",
    "1. [1]: javascript:alert(1)",
    "* > [1]: javascript:alert(1)",
    "- [ ] [1]: javascript:alert(1)",
    "[a\nb]: javascript:alert(1)",
    String.raw`[a\]b]: javascript:alert(1)`,
    '[1]: javascript:alert(1) "title"',
  ])(
    "rejects the reference definition %j at the summary line start",
    (summary) => {
      expect(() => generateLlmsText({ summary, title: "T" })).toThrow(
        new TypeError(
          "link in summary must not use a javascript:, data: or vbscript: scheme",
        ),
      );
    },
  );

  it("rejects an encoded reference definition in the summary", () => {
    expect(() =>
      generateLlmsText({
        summary: "[1]: javascript&colon;alert(1)",
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link in summary must not spell a javascript:, data: or vbscript: scheme with character references or percent-escapes",
      ),
    );
  });

  // The summary line is the one place a reference definition can sit: titles are
  // headings, link titles are escaped inside `[...]`, and notes follow
  // `- [title](url): `, so `]:` there is plain text.
  it.each(
    FIELD_CONFIGS.filter(([field]) => field !== "summary").flatMap(
      ([field, config]) =>
        [
          "[Beta]: JavaScript: basics",
          "[1]: javascript:alert(1)",
          "[1]:\tdata:text/html,x",
        ].map((text) => ({ config, field, text })),
    ),
  )("writes the $field $text as text", ({ config, field, text }) => {
    expect(generateLlmsText(config(text))).toContain(
      field === "link title"
        ? text.replaceAll(/[[\]]/g, String.raw`\$&`)
        : text,
    );
  });

  // marked starts a new block right after the `>` that closes an HTML block
  // (`<!X`, `<?`, `<![CDATA[`) left open by `details`, even mid-line, so a
  // later field can hold a reference definition there.
  it.each(
    [
      ["<!X", "x>"],
      ["<!DOCTYPE html", ">"],
      ["<?", "?>"],
      ["<?xml", "?>"],
      ["<![CDATA[", "]]>"],
      ["<!X", "</pre>"],
      ["<!X", "-->"],
    ].flatMap(([details = "", closer = ""]) =>
      (["section title", "notes"] as const).map((field) => ({
        details,
        field,
        text: `${closer}[1]: javascript:alert(1)`,
      })),
    ),
  )(
    "rejects the $field $text after details $details",
    ({ details, field, text }) => {
      const links =
        field === "notes" ? [{ notes: text, title: "L", url: "/l.md" }] : [];
      expect(() =>
        generateLlmsText({
          details,
          sections: [{ links, title: field === "notes" ? "S" : text }],
          summary: "see [y][1]",
          title: "T",
        }),
      ).toThrow(
        new TypeError(
          `link in ${field} must not use a javascript:, data: or vbscript: scheme`,
        ),
      );
    },
  );

  it("rejects a summary that opens and closes an HTML block before a definition", () => {
    expect(() =>
      generateLlmsText({
        summary: "<!X x>[1]: javascript:alert(1)",
        title: "T",
      }),
    ).toThrow(
      new TypeError(
        "link in summary must not use a javascript:, data: or vbscript: scheme",
      ),
    );
  });

  it.each([
    [">", `${">".repeat(100_000)}[`],
    ["1>", `${"1>".repeat(50_000)}a[`],
  ])(
    "checks a 100,000-character section title of %s in linear time",
    (_, title) => {
      const start = performance.now();
      generateLlmsText({ sections: [{ links: [], title }], title: "T" });
      expect(performance.now() - start).toBeLessThan(500);
    },
  );

  it.each([
    ["]: after [", `[${"]:".repeat(50_000)}`],
    ["](", "](".repeat(50_000)],
    ["]:%2 after [", `[${"]:%2".repeat(25_000)}`],
  ])("checks a 100,000-character field of %s in linear time", (_, summary) => {
    const start = performance.now();
    generateLlmsText({ summary, title: "T" });
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ["spaces", `a${" ".repeat(100_000)}b`],
    ["spaces and tabs", `a${" \t".repeat(50_000)}b`],
  ])(
    "keeps a 100,000-character run of %s without a line break, in linear time",
    (_, text) => {
      const start = performance.now();
      const out = generateLlmsText({ summary: text, title: text });
      expect(performance.now() - start).toBeLessThan(500);
      expect(out).toBe(`# ${text}\n\n> ${text}`);
    },
  );

  it("collapses whitespace around line breaks as the original pattern did", () => {
    const pick = randomIndex(20_261_201);
    const parts = [" ", "\t", "\n", "\r", "\u2028", "\u2029", "\u00A0", "a"];
    const texts = Array.from({ length: 5000 }, () =>
      Array.from(
        { length: pick(16) },
        () => parts[pick(parts.length)] ?? "",
      ).join(""),
    );
    expect(
      texts.map((text) =>
        generateLlmsText({ summary: `s${text}`, title: `t${text}` }),
      ),
    ).toEqual(
      texts.map(
        (text) =>
          `# ${collapseLikeOriginal(`t${text}`)}\n\n> ${collapseLikeOriginal(`s${text}`)}`,
      ),
    );
  });

  it("passes raw HTML through unchanged; renderers must disable or sanitize it", () => {
    const html = '<img src=x onerror="alert(1)">';
    expect(
      generateLlmsText({
        sections: [
          { links: [{ notes: html, title: "L", url: "/l.md" }], title: "S" },
        ],
        title: html,
      }),
    ).toBe(`# ${html}\n\n## S\n\n- [L](/l.md): ${html}`);
  });

  describe("randomized encodings (seeded)", () => {
    const pick = randomIndex(20_261_130);

    /** One layer a renderer decodes: references with ";" and percent-escapes. */
    function rendererLayer(text: string): string {
      return text.replaceAll(/[\s\S]/gu, (character) => {
        const forms = [
          character,
          character,
          `&#${String(codeOf(character))};`,
          `&#x${hex(character)};`,
          `%${hex(character).padStart(2, "0")}`,
          character === ":" ? "&colon;" : character,
          character === "&" ? "&amp;" : character,
        ];
        return forms[pick(forms.length)] ?? character;
      });
    }

    /** The innermost layer, which only the browser decodes: no ";" needed. */
    function browserLayer(scheme: string): string {
      const noise = ["", "", "", "&Tab;", "&#9;", "&NewLine;"];
      return scheme.replaceAll(/[\s\S]/gu, (character) => {
        const forms = [character, `&#${String(codeOf(character))}`];
        return `${noise[pick(noise.length)] ?? ""}${forms[pick(forms.length)] ?? character}`;
      });
    }

    const unsafe = Array.from({ length: 3000 }, (_, index) => {
      const [scheme = "", rest = ""] =
        [
          ["javascript:", "alert(1)"],
          ["data:", "text/html,x"],
          ["vbscript:", "x"],
        ][index % 3] ?? [];
      const layers = pick(4);
      const encoded = Array.from({ length: layers }).reduce<string>(
        (text) => rendererLayer(text),
        browserLayer(scheme),
      );
      return `${encoded}${rest}`;
    });

    it("rejects every unsafe scheme hidden under random layers", () => {
      const accepted = unsafe.filter((url) => {
        try {
          generateLlmsText({
            sections: [{ links: [{ title: "L", url }], title: "S" }],
            title: "T",
          });
          return true;
        } catch {
          return false;
        }
      });
      expect(accepted).toEqual([]);
    });

    it("keeps random safe URLs unchanged", () => {
      const characters = "ab09&#;%=?xX";
      const urls = Array.from({ length: 2000 }, (_, index) => {
        const tail = Array.from({ length: 12 }, () =>
          characters.charAt(pick(characters.length)),
        ).join("");
        return `${["docs", "/docs/", "https://example.com/"][index % 3] ?? ""}${tail}`;
      });
      const out = generateLlmsText({
        sections: [
          { links: urls.map((url) => ({ title: "L", url })), title: "S" },
        ],
        title: "T",
      });
      expect(out.split("\n").slice(4)).toEqual(
        urls.map((url) => `- [L](${url})`),
      );
    });
  });

  it("ends the output with details' trailing newline only when no section follows", () => {
    const link = { title: "L", url: "/l.md" };
    expect(generateLlmsText({ details: "Prose\n", title: "T" })).toBe(
      "# T\n\nProse\n",
    );
    expect(
      generateLlmsText({ details: "Prose\n", optional: [link], title: "T" }),
    ).toBe("# T\n\nProse\n\n\n## Optional\n\n- [L](/l.md)");
  });

  it("omits empty summary, details and notes, and whitespace-only notes", () => {
    expect(
      generateLlmsText({
        details: "",
        sections: [
          {
            links: [
              { notes: "", title: "A", url: "/a.md" },
              { notes: " \n\t ", title: "B", url: "/b.md" },
            ],
            title: "S",
          },
        ],
        summary: "",
        title: "T",
      }),
    ).toBe("# T\n\n## S\n\n- [A](/a.md)\n- [B](/b.md)");
  });

  it("renders a whitespace-only summary as an empty blockquote line", () => {
    expect(generateLlmsText({ summary: " \n ", title: "T" })).toBe("# T\n\n> ");
  });

  it("inserts details as-is, without escaping, even when only whitespace", () => {
    const raw = "## Raw\n- [x](javascript:alert(1))";
    expect(generateLlmsText({ details: raw, title: "T" })).toBe(
      `# T\n\n${raw}`,
    );
    expect(generateLlmsText({ details: "   ", title: "T" })).toBe("# T\n\n   ");
  });

  it.each([
    ["title must be a non-empty string", { title: 42 as unknown as string }],
    [
      "section title must be a non-empty string",
      {
        sections: [{ links: [], title: undefined as unknown as string }],
        title: "T",
      },
    ],
    [
      "link title must be a non-empty string",
      {
        // eslint-disable-next-line unicorn/no-null -- the test passes null the way an untyped JavaScript caller can
        optional: [{ title: null as unknown as string, url: "/l.md" }],
        title: "T",
      },
    ],
    [
      "link url must be a non-empty string",
      { optional: [{ title: "L", url: 7 as unknown as string }], title: "T" },
    ],
  ])("throws %j for a non-string value", (message, config) => {
    expect(() => generateLlmsText(config)).toThrow(new TypeError(message));
  });

  it("throws a TypeError for input that does not match the types", () => {
    expect(() =>
      generateLlmsText({
        sections: [{ title: "S" } as unknown as LlmsSection],
        title: "T",
      }),
    ).toThrow(
      new TypeError("Cannot read properties of undefined (reading 'map')"),
    );
    expect(() => generateLlmsText(undefined as unknown as LlmsConfig)).toThrow(
      TypeError,
    );
  });

  it("rejects blank titles and URLs", () => {
    const link = { title: "L", url: "/l.md" };
    expect(() => generateLlmsText({ title: "" })).toThrow(
      new TypeError("title must be a non-empty string"),
    );
    expect(() => generateLlmsText({ title: "  \n " })).toThrow(TypeError);
    expect(() =>
      generateLlmsText({ sections: [{ links: [], title: "" }], title: "T" }),
    ).toThrow(new TypeError("section title must be a non-empty string"));
    expect(() =>
      generateLlmsText({
        optional: [{ ...link, title: " " }],
        title: "T",
      }),
    ).toThrow(new TypeError("link title must be a non-empty string"));
    expect(() =>
      generateLlmsText({ optional: [{ ...link, url: "" }], title: "T" }),
    ).toThrow(new TypeError("link url must be a non-empty string"));
  });
});

describe("createMarkdownRoute", () => {
  it("returns 200 markdown with default cache headers when the resolver resolves", async () => {
    const handler = createMarkdownRoute(() => Promise.resolve("# Hello"));
    const response = await handler(
      new Request("https://site.test/docs/intro.md"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
    );
    expect(await response.text()).toBe("# Hello");
  });

  it("returns 404 plain text when the resolver returns null", async () => {
    // eslint-disable-next-line unicorn/no-null -- null is the resolver's documented not-found result
    const handler = createMarkdownRoute(() => null);
    const response = await handler(new Request("https://site.test/missing.md"));

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(await response.text()).toBe("Not Found");
  });

  it("honors a custom cacheControl option", async () => {
    const handler = createMarkdownRoute(() => "x", {
      cacheControl: "no-store",
    });
    const response = await handler(new Request("https://site.test/a.md"));

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("strips a trailing .md and passes the decoded slug to the resolver", async () => {
    let received: string[] = [];
    const handler = createMarkdownRoute((slug) => {
      received = slug;
      return "ok";
    });
    await handler(new Request("https://site.test/docs/getting%20started.md"));

    expect(received).toEqual(["docs", "getting started"]);
  });

  it("passes a slug without a .md suffix unchanged", async () => {
    let received: string[] = [];
    const handler = createMarkdownRoute((slug) => {
      received = slug;
      return "ok";
    });
    await handler(new Request("https://site.test/docs/intro"));

    expect(received).toEqual(["docs", "intro"]);
  });

  it("resolves an empty slug for the root path", async () => {
    let received: string[] = ["unset"];
    const handler = createMarkdownRoute((slug) => {
      received = slug;
      return "root";
    });
    await handler(new Request("https://site.test/"));

    expect(received).toEqual([]);
  });

  it("treats an empty string as content (200), not a 404", async () => {
    const handler = createMarkdownRoute(() => "");
    const response = await handler(new Request("https://site.test/empty.md"));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it.each([
    ["/docs//intro.md", ["docs", "intro"]],
    ["/docs/INTRO.MD", ["docs", "INTRO.MD"]],
    ["/docs/intro%2Emd", ["docs", "intro.md"]],
    ["/md/docs/intro.md", ["md", "docs", "intro"]],
    ["/docs/../x", ["x"]],
    ["/docs/%2E%2E/x", ["x"]],
  ])("passes the request path %s to the resolver as %j", async (path, slug) => {
    const resolver = vi.fn(() => "ok");
    await createMarkdownRoute(resolver)(
      new Request(`https://site.test${path}`),
    );

    expect(resolver).toHaveBeenCalledWith(slug);
  });

  it.each([
    "/..%2F..%2Fetc%2Fpasswd.md",
    "/..%2Fsecret",
    "/docs/..%2Fsecret.md",
    "/docs/%2e%2e%2fsecret",
    "/docs%5C..%5Csecret",
    "/a%00b",
    "/%E0%A4%A",
    "/docs/%E0.md",
    "/.md",
    "/docs/.md",
    "/docs/...md",
    "/docs/%2E%2E.md",
  ])("returns 400 without calling the resolver for %s", async (path) => {
    const resolver = vi.fn(() => "secret");
    const response = await createMarkdownRoute(resolver)(
      new Request(`https://site.test${path}`),
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Bad Request");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("returns 404 when the resolver returns a non-string value", async () => {
    const handler = createMarkdownRoute(() => undefined as unknown as string);
    const response = await handler(new Request("https://site.test/a.md"));

    expect(response.status).toBe(404);
  });

  it("sets nosniff on 200 and 404 responses", async () => {
    const ok = await createMarkdownRoute(() => "x")(
      new Request("https://site.test/a"),
    );
    // eslint-disable-next-line unicorn/no-null -- null is the resolver's documented not-found result
    const missing = await createMarkdownRoute(() => null)(
      new Request("https://site.test/a"),
    );

    expect(ok.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(missing.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("sends plain text with nosniff and no Cache-Control on 400 and 404", async () => {
    // eslint-disable-next-line unicorn/no-null -- null is the resolver's documented not-found result
    const handler = createMarkdownRoute(() => null);
    const responses = await Promise.all([
      handler(new Request("https://site.test/missing.md")),
      handler(new Request("https://site.test/docs/.md")),
    ]);

    expect(responses.map((response) => response.status)).toEqual([404, 400]);
    expect(
      responses.map((response) => [
        response.headers.get("Content-Type"),
        response.headers.get("X-Content-Type-Options"),
        response.headers.has("Cache-Control"),
      ]),
    ).toEqual([
      ["text/plain; charset=utf-8", "nosniff", false],
      ["text/plain; charset=utf-8", "nosniff", false],
    ]);
  });

  it("rejects with the resolver's error when the resolver rejects", async () => {
    const error = new Error("resolver failed");
    const handler = createMarkdownRoute(() => Promise.reject(error));

    await expect(handler(new Request("https://site.test/a.md"))).rejects.toBe(
      error,
    );
  });

  it("rejects with the resolver's error when the resolver throws synchronously", async () => {
    const error = new Error("resolver failed");
    const handler = createMarkdownRoute(() => {
      throw error;
    });

    await expect(handler(new Request("https://site.test/a.md"))).rejects.toBe(
      error,
    );
  });

  it("rejects on each request when the resolver is not a function", async () => {
    const handler = createMarkdownRoute(42 as unknown as MarkdownResolver);

    await expect(
      handler(new Request("https://site.test/a.md")),
    ).rejects.toThrow(new TypeError("resolver is not a function"));
  });

  it('sends an empty Cache-Control header for cacheControl: ""', async () => {
    const response = await createMarkdownRoute(() => "x", { cacheControl: "" })(
      new Request("https://site.test/a.md"),
    );

    expect(response.headers.has("Cache-Control")).toBe(true);
    expect(response.headers.get("Cache-Control")).toBe("");
  });

  it("trims leading and trailing whitespace from cacheControl", async () => {
    const response = await createMarkdownRoute(() => "x", {
      cacheControl: " no-store\r\n",
    })(new Request("https://site.test/a.md"));

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each([
    ["no-store\r\nX-Evil: 1", /is an invalid header value/],
    ["no-\u0000store", /is an invalid header value/],
    ["no-\u0100store", /ByteString/],
  ])(
    "rejects the invalid cacheControl value %j when the handler is created",
    (cacheControl, message) => {
      const create = (): unknown =>
        createMarkdownRoute(() => "x", { cacheControl });
      expect(create).toThrow(TypeError);
      expect(create).toThrow(message);
    },
  );

  it("throws a TypeError at creation when options is null", () => {
    expect(() =>
      // eslint-disable-next-line unicorn/no-null -- the test passes null the way an untyped JavaScript caller can
      createMarkdownRoute(() => "x", null as unknown as MarkdownRouteOptions),
    ).toThrow(
      new TypeError("Cannot read properties of null (reading 'cacheControl')"),
    );
  });
});
