/**
 * In-memory stand-in for the key-value side of Durable Object storage
 * (get, put, delete, list, deleteAll and alarms). Values are copied on the way
 * in and out, as the real storage does.
 */
export function createFakeKv() {
  const map = new Map();
  let alarm = null;
  const copy = (value) => (value === undefined ? undefined : structuredClone(value));
  return {
    map,
    async get(key) {
      return copy(map.get(key));
    },
    async put(key, value) {
      map.set(key, copy(value));
    },
    async delete(keys) {
      let count = 0;
      for (const key of Array.isArray(keys) ? keys : [keys]) if (map.delete(key)) count += 1;
      return Array.isArray(keys) ? count : count > 0;
    },
    async list({ prefix = "", reverse = false, limit = Infinity } = {}) {
      let keys = [...map.keys()].filter((key) => key.startsWith(prefix)).sort();
      if (reverse) keys.reverse();
      keys = keys.slice(0, limit);
      return new Map(keys.map((key) => [key, copy(map.get(key))]));
    },
    async deleteAll() {
      map.clear();
    },
    async setAlarm(at) {
      alarm = at;
    },
    async getAlarm() {
      return alarm;
    },
    async deleteAlarm() {
      alarm = null;
    },
    get alarmAt() {
      return alarm;
    },
  };
}
