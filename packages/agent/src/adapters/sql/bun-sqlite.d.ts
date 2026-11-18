/** The part of `bun:sqlite` the driver uses; Bun's own types are not installed. */
declare module "bun:sqlite" {
  type Value = string | number | bigint | Uint8Array | null;
  export class Statement {
    run(...params: Value[]): unknown;
    get(...params: Value[]): Record<string, Value> | null;
    all(...params: Value[]): Record<string, Value>[];
  }
  export class Database {
    constructor(
      path: string,
      options?: { readonly?: boolean; create?: boolean; readwrite?: boolean },
    );
    exec(sql: string): void;
    prepare(sql: string): Statement;
    close(): void;
  }
}
