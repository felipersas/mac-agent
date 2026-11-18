/**
 * Fails when a raw hex color (#rgb, #rrggbb, with or without alpha) appears in
 * the UI source. Colors live in styles/tokens.css only; everything else uses
 * Tailwind token utilities or CSS variables.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const DIRECTORIES = ["features", "app", "components"].map((name) =>
  join(ROOT, "apps/desktop/src", name),
);
const EXTENSIONS = /\.(?:tsx?|css)$/;
const HEX_COLOR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])/gi;

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* sourceFiles(path);
    } else if (EXTENSIONS.test(entry.name)) {
      yield path;
    }
  }
}

const violations: string[] = [];
for (const directory of DIRECTORIES) {
  for (const file of sourceFiles(directory)) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((text, index) => {
        for (const match of text.matchAll(HEX_COLOR)) {
          violations.push(`${relative(ROOT, file)}:${index + 1}: ${match[0]}`);
        }
      });
  }
}

if (violations.length > 0) {
  console.error("Raw hex colors are not allowed here; use a token (see styles/tokens.css):");
  for (const violation of violations) {
    console.error(`  ${violation}`);
  }
  process.exit(1);
}
console.log("No raw hex colors under apps/desktop/src/{features,app,components}.");
