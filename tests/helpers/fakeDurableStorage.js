/**
 * In-memory stand-in for Durable Object storage, backed by node:sqlite, so
 * code written against ctx.storage.sql runs unchanged in unit tests.
 */
import { DatabaseSync } from "node:sqlite";

export function createFakeStorage() {
  const db = new DatabaseSync(":memory:");
  let depth = 0;
  let alarm = null;
  const storage = {
    sql: {
      get databaseSize() {
        return 4096;
      },
      exec(query, ...bindings) {
        let rows;
        if (bindings.length === 0 && /;\s*\S/.test(query.trim().replace(/;\s*$/, ""))) {
          db.exec(query);
          rows = [];
        } else {
          rows = db.prepare(query).all(...bindings).map((row) => ({ ...row }));
        }
        return { toArray: () => rows, one: () => rows[0] };
      },
    },
    transactionSync(fn) {
      const name = `sp${depth++}`;
      db.exec(`SAVEPOINT ${name}`);
      try {
        const result = fn();
        db.exec(`RELEASE ${name}`);
        return result;
      } catch (error) {
        db.exec(`ROLLBACK TO ${name}`);
        db.exec(`RELEASE ${name}`);
        throw error;
      } finally {
        depth--;
      }
    },
    async getCurrentBookmark() {
      return "bookmark-0001";
    },
    async setAlarm(at) {
      alarm = at;
    },
    async getAlarm() {
      return alarm;
    },
    get alarmAt() {
      return alarm;
    },
  };
  return storage;
}
