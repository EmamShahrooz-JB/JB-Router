// Browser stand-in for node:os. A few shared modules (provider registry,
// header builders) import it at module scope; none of the values matter in
// the dashboard, they only need to exist.
export const platform = () => "linux";
export const arch = () => "x64";
export const hostname = () => "browser";
export const homedir = () => "/";
export const tmpdir = () => "/tmp";
export const release = () => "";
export const type = () => "Browser";
export const userInfo = () => ({ username: "user" });
export const cpus = () => [];
export const totalmem = () => 0;
export const freemem = () => 0;
export const networkInterfaces = () => ({});
export const EOL = "\n";
export default { platform, arch, hostname, homedir, tmpdir, release, type, userInfo, cpus, totalmem, freemem, networkInterfaces, EOL };
