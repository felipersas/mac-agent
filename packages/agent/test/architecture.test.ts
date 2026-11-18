import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

/** Every `from "..."` specifier of a file. */
function imports(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/from "([^"]+)"/g)].map((match) => match[1] ?? "");
}

/** Files under `layer/` that import something matching `forbidden`. */
function violations(layer: string, forbidden: RegExp): string[] {
  return sources(join(SRC, layer)).flatMap((file) =>
    imports(file)
      .filter((specifier) => forbidden.test(specifier))
      .map((specifier) => `${relative(SRC, file)} -> ${specifier}`),
  );
}

/**
 * The layering of the agent, as rules that fail the build when broken:
 *
 *   domain  <-  tools  <-  llm  <-  graphs  <-  server / agent.ts / main.ts
 *      ^----------- ports -----------^            (adapters implement ports)
 */
describe("architecture", () => {
  it("domain is pure: no LangChain, no adapters, no graphs", () => {
    expect(violations("domain", /@langchain|\/adapters\/|\/graphs\/|\/llm\/|\/server\//)).toEqual(
      [],
    );
  });

  it("tools know nothing about models or graphs", () => {
    expect(violations("tools", /@langchain|\/adapters\/|\/graphs\/|\/llm\/|\/server\//)).toEqual(
      [],
    );
  });

  it("the llm layer does not depend on graphs, adapters or the server", () => {
    expect(violations("llm", /@langchain\/langgraph|\/adapters\/|\/graphs\/|\/server\//)).toEqual(
      [],
    );
  });

  it("graphs reach the outside world only through ports", () => {
    expect(
      violations("graphs", /\/adapters\/|\/server\/|node:fs|node:child_process|sqlite/),
    ).toEqual([]);
  });

  it("graphs do not import each other, only the shared runtime", () => {
    const cross = ["chat", "investigation", "report"].flatMap((graph) =>
      violations(
        join("graphs", graph),
        new RegExp(
          `/graphs/(?!${graph}|runtime)|\\.\\./(?!runtime|\\.\\./)(chat|investigation|report)/`,
        ),
      ),
    );
    expect(cross).toEqual([]);
  });

  it("prompts are plain text builders", () => {
    expect(violations("prompts", /@langchain|\/adapters\/|\/graphs\/|\/llm\//)).toEqual([]);
  });
});
