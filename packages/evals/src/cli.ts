import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AGENT_VERSION, type ModelPort, ScriptedChatModel } from "@mac-agent/agent/eval-kit";
import { buildChatModel } from "@mac-agent/agent/langchain-model";
import type { ProviderSettings } from "@mac-agent/shared";
import { gradeRun } from "./graders.ts";
import { type RecordingMode, RecordingStore, recordingModelPort } from "./recording-model.ts";
import {
  buildResult,
  compare,
  comparisonMarkdown,
  type EvalResult,
  type RunRow,
  rowOf,
  toMarkdown,
} from "./report.ts";
import { GRAPHS, runSuite } from "./runner.ts";
import { loadSuite } from "./scenario.ts";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_MODEL = "claude-haiku-5-5";
const MODES: readonly RecordingMode[] = ["replay", "record", "live"];
const CONCURRENCY = 4;

const usd = (value: number) => `$${value.toFixed(4)}`;

function recordingsFile(suite: string): string {
  return join(PACKAGE_DIR, "recordings", suite, "replies.jsonl");
}

async function compareCommand(files: readonly string[]): Promise<void> {
  const [beforeFile, afterFile] = files;
  if (beforeFile === undefined || afterFile === undefined) {
    throw new Error("usage: pnpm eval compare <before.json> <after.json>");
  }
  const load = (file: string) => JSON.parse(readFileSync(file, "utf8")) as EvalResult;
  const before = load(beforeFile);
  const after = load(afterFile);
  console.log(comparisonMarkdown(before, after));
  if (compare(before, after).regressions > 0) {
    process.exitCode = 1;
  }
}

async function runCommand(argv: readonly string[]): Promise<void> {
  const { values } = parseArgs({
    args: [...argv],
    allowPositionals: false,
    options: {
      suite: { type: "string", default: "chat" },
      mode: { type: "string", default: "replay" },
      trials: { type: "string", default: "1" },
      model: { type: "string", default: DEFAULT_MODEL },
    },
  });
  const mode = MODES.find((candidate) => candidate === values.mode);
  if (mode === undefined) {
    throw new Error(`unknown mode "${values.mode}"; use one of ${MODES.join(", ")}`);
  }
  const trials = Number(values.trials);
  if (!Number.isInteger(trials) || trials < 1) {
    throw new Error(`--trials must be a whole number of at least 1, got "${values.trials}"`);
  }
  const graph = GRAPHS[values.suite];
  if (graph === undefined) {
    throw new Error(`unknown suite "${values.suite}"; known: ${Object.keys(GRAPHS).join(", ")}`);
  }
  const suite = values.suite;
  const modelName = values.model;
  const file = recordingsFile(suite);
  const scenarios = loadSuite(join(PACKAGE_DIR, "scenarios", suite));

  let modelFor: ModelPort;
  let store: RecordingStore | undefined;
  if (mode === "replay") {
    if (!existsSync(file)) {
      throw new Error(
        `No recordings for suite "${suite}" (expected ${file}).\n` +
          "Record them once with an Anthropic key, then replay runs offline:\n" +
          `  ANTHROPIC_API_KEY=<key> pnpm eval --mode record --suite ${suite}\n` +
          "  pnpm eval",
      );
    }
    store = new RecordingStore(file, "replay");
    // Replay never reaches this placeholder: a missing reply fails as stale first.
    const offline = {
      get: () => ({ model: new ScriptedChatModel([]), provider: "anthropic", name: modelName }),
    };
    modelFor = recordingModelPort(offline, store);
  } else {
    const key = process.env.ANTHROPIC_API_KEY;
    if (key === undefined || key === "") {
      throw new Error(
        `--mode ${mode} calls the Anthropic API and needs ANTHROPIC_API_KEY set. ` +
          "Without it, use the default replay mode.",
      );
    }
    const settings: ProviderSettings = {
      provider: "anthropic",
      baseUrl: null,
      models: { fast: modelName, reasoning: modelName },
    };
    const model = buildChatModel(settings, modelName, key);
    const port: ModelPort = { get: () => ({ model, provider: "anthropic", name: modelName }) };
    if (mode === "record") {
      store = new RecordingStore(file, "record");
      modelFor = recordingModelPort(port, store);
    } else {
      modelFor = port;
    }
  }

  const records = await runSuite({
    scenarios,
    graph,
    trials,
    concurrency: CONCURRENCY,
    modelFor: () => modelFor,
  });
  const rows: RunRow[] = records.map((record) =>
    rowOf(record, gradeRun(record.scenario, { answer: record.output.answer, apps: record.apps })),
  );

  if (mode === "record" && store !== undefined && store.size > 0) {
    store.save();
    console.log(`Recorded ${store.size} replies to ${file}`);
  }
  const result = buildResult(
    {
      agentVersion: AGENT_VERSION,
      model: modelName,
      mode,
      date: new Date().toISOString().slice(0, 10),
      suite,
      trials,
    },
    rows,
  );
  const resultsDir = join(PACKAGE_DIR, "results");
  mkdirSync(resultsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  writeFileSync(join(resultsDir, `${stamp}.json`), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(join(resultsDir, "latest.md"), toMarkdown(result));
  console.log(toMarkdown(result));

  if (mode === "record") {
    const { aggregate } = result;
    console.log(
      `Record pass: ${aggregate.runs} runs, ${aggregate.totalTokens} tokens, ` +
        `estimated cost ${aggregate.totalCostUsd === null ? "n/a" : usd(aggregate.totalCostUsd)}`,
    );
  }
  if (result.aggregate.errors > 0) {
    console.error(`${result.aggregate.errors} run(s) failed; see the "error" field in the JSON.`);
    process.exitCode = 1;
  }
}

async function main(argv: readonly string[]): Promise<void> {
  if (argv[0] === "compare") {
    await compareCommand(argv.slice(1));
    return;
  }
  await runCommand(argv);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
