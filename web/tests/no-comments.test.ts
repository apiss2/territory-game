import { describe, expect, it } from "vitest";
import { findComments } from "../../scripts/check-no-comments.mjs";

describe("check-no-comments", () => {
  it("allows URL strings and regex literals in TS/JS", () => {
    expect(
      findComments(
        "a.ts",
        'const u = "http://localhost:8000";\nconst t = `http://127.0.0.1:${p}/x`;\nconst r = /a\\/\\/b/;\n',
      ),
    ).toEqual([]);
    expect(findComments("a.ts", "const x = 1; // c\n/* d */\n")).toEqual([1, 2]);
  });

  it("detects comments in Rust, CSS, HTML, and shell", () => {
    expect(findComments("a.rs", 'let s = "// not a comment"; let r = r#"/* nope */"#;\n')).toEqual([]);
    expect(findComments("a.rs", "// c\n/* outer /* inner */ outer */\n")).toEqual([1, 2]);
    expect(findComments("a.css", 'body { content: "/* ok */"; } /* ng */\n')).toEqual([1]);
    expect(findComments("a.html", "<div>ok</div><!-- ng -->\n")).toEqual([1]);
    expect(findComments("a.sh", '#!/usr/bin/env bash\necho "#ok"\necho hi # ng\n')).toEqual([3]);
    expect(findComments("a.txt", "// ignored")).toEqual([]);
  });
});
