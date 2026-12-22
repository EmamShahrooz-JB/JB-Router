// Terminal UI helpers are meaningless inside a Worker; keep the interface so the
// shared OAuth service classes load, but do nothing.
const noop = () => {};
export function spinner() {
  const s = { start: () => s, stop: () => s, succeed: () => s, fail: () => s, info: () => s, warn: () => s, text: "" };
  return s;
}
export const log = { info: noop, success: noop, error: noop, warn: noop };
export default { spinner, log };
