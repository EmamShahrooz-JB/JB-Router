// `open` launches the user's browser from a desktop process. On Workers the
// dashboard opens OAuth pages itself (window.open), so this is a no-op.
export default async function open(_target: string): Promise<null> {
  return null;
}
export const apps = {};
