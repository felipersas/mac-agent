import { describe, it } from "vitest";
import { SQL_CONTRACT } from "./contract.ts";
import { openNodeDatabase } from "./node-driver.ts";

describe("node:sqlite driver", () => {
  for (const [name, check] of Object.entries(SQL_CONTRACT)) {
    it(name, () => {
      const db = openNodeDatabase(":memory:");
      try {
        check(db);
      } finally {
        db.close();
      }
    });
  }
});
