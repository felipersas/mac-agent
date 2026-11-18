import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  type ChannelVersions,
  type Checkpoint,
  type CheckpointListOptions,
  type CheckpointMetadata,
  type CheckpointTuple,
  compareWritesSortKeys,
  copyCheckpoint,
  type PendingWrite,
  WRITES_IDX_MAP,
  writesSortKey,
} from "@langchain/langgraph-checkpoint";
import type { SqlDriver, SqlRow } from "./sql/driver.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS checkpoints (
  thread_id TEXT NOT NULL,
  checkpoint_ns TEXT NOT NULL DEFAULT '',
  checkpoint_id TEXT NOT NULL,
  parent_checkpoint_id TEXT,
  type TEXT,
  checkpoint BLOB,
  metadata BLOB,
  PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
);
CREATE TABLE IF NOT EXISTS writes (
  thread_id TEXT NOT NULL,
  checkpoint_ns TEXT NOT NULL DEFAULT '',
  checkpoint_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  task_path TEXT NOT NULL DEFAULT '',
  idx INTEGER NOT NULL,
  channel TEXT NOT NULL,
  type TEXT,
  value BLOB,
  PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
);`;

const COLUMNS =
  "thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, type, checkpoint, metadata";

function threadOf(config: RunnableConfig): { threadId: string; namespace: string } {
  const threadId = config.configurable?.thread_id;
  if (typeof threadId !== "string" || threadId === "") {
    throw new Error('Missing "thread_id" in config.configurable.');
  }
  return { threadId, namespace: String(config.configurable?.checkpoint_ns ?? "") };
}

/**
 * LangGraph checkpointer over `SqlDriver`, so it runs on `node:sqlite` and
 * `bun:sqlite` alike (ADR 0003). The schema and semantics follow the official
 * `@langchain/langgraph-checkpoint-sqlite` saver, which needs a native addon
 * the compiled sidecar cannot load.
 */
export class SqliteCheckpointer extends BaseCheckpointSaver {
  private readonly db: SqlDriver;

  constructor(db: SqlDriver) {
    super();
    this.db = db;
    db.exec(SCHEMA);
  }

  private async toTuple(row: SqlRow): Promise<CheckpointTuple> {
    const threadId = String(row.thread_id);
    const namespace = String(row.checkpoint_ns);
    const checkpointId = String(row.checkpoint_id);
    const type = String(row.type ?? "json");
    const writes = this.db
      .prepare(
        `SELECT task_id, task_path, idx, channel, type, value FROM writes
         WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`,
      )
      .all(threadId, namespace, checkpointId)
      .map((write) => ({
        write,
        key: writesSortKey(String(write.task_path), String(write.task_id), Number(write.idx)),
      }))
      .sort((a, b) => compareWritesSortKeys(a.key, b.key));
    const pendingWrites = await Promise.all(
      writes.map(
        async ({ write }) =>
          [
            String(write.task_id),
            String(write.channel),
            await this.serde.loadsTyped(String(write.type ?? "json"), write.value as Uint8Array),
          ] as [string, string, unknown],
      ),
    );
    const parent = row.parent_checkpoint_id;
    const configOf = (id: string): RunnableConfig => ({
      configurable: { thread_id: threadId, checkpoint_ns: namespace, checkpoint_id: id },
    });
    return {
      config: configOf(checkpointId),
      checkpoint: (await this.serde.loadsTyped(type, row.checkpoint as Uint8Array)) as Checkpoint,
      metadata: (await this.serde.loadsTyped(
        type,
        row.metadata as Uint8Array,
      )) as CheckpointMetadata,
      pendingWrites,
      ...(parent === null ? {} : { parentConfig: configOf(String(parent)) }),
    };
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const { threadId, namespace } = threadOf(config);
    const checkpointId = config.configurable?.checkpoint_id;
    const row =
      typeof checkpointId === "string"
        ? this.db
            .prepare(
              `SELECT ${COLUMNS} FROM checkpoints
               WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`,
            )
            .get(threadId, namespace, checkpointId)
        : this.db
            .prepare(
              `SELECT ${COLUMNS} FROM checkpoints WHERE thread_id = ? AND checkpoint_ns = ?
               ORDER BY checkpoint_id DESC LIMIT 1`,
            )
            .get(threadId, namespace);
    return row === undefined ? undefined : this.toTuple(row);
  }

  async *list(
    config: RunnableConfig,
    options?: CheckpointListOptions,
  ): AsyncGenerator<CheckpointTuple> {
    const { threadId, namespace } = threadOf(config);
    const before = options?.before?.configurable?.checkpoint_id;
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM checkpoints
         WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id < ?
         ORDER BY checkpoint_id DESC`,
      )
      // Checkpoint ids are UUIDv6 strings; "~" sorts after every one of them.
      .all(threadId, namespace, typeof before === "string" ? before : "~");
    const filter = Object.entries(options?.filter ?? {}).filter(([, v]) => v !== undefined);
    let remaining = options?.limit ?? Number.POSITIVE_INFINITY;
    for (const row of rows) {
      if (remaining <= 0) {
        return;
      }
      const tuple = await this.toTuple(row);
      const metadata = (tuple.metadata ?? {}) as Record<string, unknown>;
      if (filter.every(([key, value]) => JSON.stringify(metadata[key]) === JSON.stringify(value))) {
        remaining -= 1;
        yield tuple;
      }
    }
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    _newVersions: ChannelVersions,
  ): Promise<RunnableConfig> {
    const { threadId, namespace } = threadOf(config);
    const parent = config.configurable?.checkpoint_id;
    const [[type, body], [metadataType, metadataBody]] = await Promise.all([
      this.serde.dumpsTyped(copyCheckpoint(checkpoint)),
      this.serde.dumpsTyped(metadata),
    ]);
    if (type !== metadataType) {
      throw new Error("Checkpoint and metadata serialized to different types.");
    }
    this.db
      .prepare(`INSERT OR REPLACE INTO checkpoints (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(
        threadId,
        namespace,
        checkpoint.id,
        typeof parent === "string" ? parent : null,
        type,
        body,
        metadataBody,
      );
    return {
      configurable: { thread_id: threadId, checkpoint_ns: namespace, checkpoint_id: checkpoint.id },
    };
  }

  async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath?: string,
  ): Promise<void> {
    const { threadId, namespace } = threadOf(config);
    const checkpointId = config.configurable?.checkpoint_id;
    if (typeof checkpointId !== "string") {
      throw new Error('Missing "checkpoint_id" in config.configurable.');
    }
    // Special channels (errors, interrupts) overwrite; ordinary writes are kept once.
    const conflict = writes.every(([channel]) => channel in WRITES_IDX_MAP) ? "REPLACE" : "IGNORE";
    const rows = await Promise.all(
      writes.map(async ([channel, value], index) => {
        const [type, body] = await this.serde.dumpsTyped(value);
        return { channel, index: WRITES_IDX_MAP[channel] ?? index, type, body };
      }),
    );
    const statement = this.db.prepare(
      `INSERT OR ${conflict} INTO writes
       (thread_id, checkpoint_ns, checkpoint_id, task_id, task_path, idx, channel, type, value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      for (const row of rows) {
        statement.run(
          threadId,
          namespace,
          checkpointId,
          taskId,
          taskPath ?? "",
          row.index,
          row.channel,
          row.type,
          row.body,
        );
      }
    });
  }

  async deleteThread(threadId: string): Promise<void> {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM checkpoints WHERE thread_id = ?").run(threadId);
      this.db.prepare("DELETE FROM writes WHERE thread_id = ?").run(threadId);
    });
  }
}
