import { describe, it, expect, beforeEach } from "vitest";
import { createDurableSqliteAdapter } from "@/lib/db/driver.js";

/** Minimal stand-in for Durable Object storage that records which instance was used. */
function fakeStorage(name, log) {
  return {
    sql: {
      databaseSize: 4096,
      exec(query) {
        log.push(`${name}:${query}`);
        return { toArray: () => [{ changes: 1, id: 7, name }], one: () => ({ changes: 1, id: 7 }) };
      },
    },
    transactionSync(fn) {
      log.push(`${name}:tx`);
      return fn();
    },
  };
}

describe("Durable Object SQLite adapter", () => {
  let log;
  beforeEach(() => {
    log = [];
  });

  it("maps run/get/all onto sql.exec", () => {
    const adapter = createDurableSqliteAdapter(fakeStorage("a", log));
    expect(adapter.run("INSERT INTO t VALUES (?)", [1])).toEqual({ changes: 1, lastInsertRowid: 7 });
    expect(adapter.get("SELECT 1")).toMatchObject({ name: "a" });
    expect(adapter.all("SELECT 1")).toHaveLength(1);
    expect(adapter.sizeBytes).toBe(4096);
  });

  it("uses the storage of the current object after the Durable Object is re-created", () => {
    // Regression: a cached adapter must not keep the storage handle of an
    // evicted Durable Object ("Cannot perform I/O on behalf of a different
    // Durable Object").
    let current = fakeStorage("first", log);
    const adapter = createDurableSqliteAdapter(() => current);
    adapter.exec("SELECT 1");
    current = fakeStorage("second", log);
    adapter.exec("SELECT 2");
    adapter.transaction(() => adapter.get("SELECT 3"));
    expect(log).toEqual(["first:SELECT 1", "second:SELECT 2", "second:tx", "second:SELECT 3"]);
  });
});
