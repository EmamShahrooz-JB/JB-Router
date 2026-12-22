# Updates, rollback and Version Management

JB-Router can update itself from the dashboard. It never does so on its own: an update is installed only after the signed-in owner presses **Update now** and enters the dashboard password again.

## What you see

- **A dialog after sign-in** when a newer release exists. It shows the version, the release notes, and two buttons: **Update now** and **Not now**.
- **Version Management** in the sidebar: the installed version, the latest release, every stored version with a **Roll back** button, a report for every update and rollback, data snapshots, and the audit log.

**Not now** closes the dialog and changes nothing. The reminder returns after 24 hours, and the update stays available under Version Management.

Rolling back to an older version postpones the dialog in the same way, so the newer release is not offered again the moment you leave it.

## One-time setup

Checking for updates works out of the box. Installing them needs permission to publish to your Cloudflare account, which you grant with a token.

1. In the Cloudflare dashboard open **My Profile → API Tokens → Create Token → Custom token**. Give it one permission, **Account → Workers Scripts → Edit**, and limit **Account Resources** to your account. Nothing else is needed.
2. Store it as a secret and tell the Worker which account it lives in:

   ```bash
   npx wrangler secret put CLOUDFLARE_DEPLOY_TOKEN
   ```

   Add your account ID to `wrangler.local.json` (see [DEPLOYMENT.md](DEPLOYMENT.md)) or set it in the Cloudflare dashboard under **Settings → Variables and Secrets**:

   ```json
   { "vars": { "CLOUDFLARE_ACCOUNT_ID": "<your 32-character account id>" } }
   ```

3. Deploy once with `npm run deploy`. From then on updates can be installed from the dashboard.

If you renamed the Worker, also set `CLOUDFLARE_SCRIPT_NAME`. Version Management lists whatever is still missing.

## What an update does

| Step | What happens | If it fails |
|---|---|---|
| Download | The manifest, its signature and the bundle are fetched from the GitHub release. | Nothing is changed. |
| Verify | The Ed25519 signature is checked against the key built into your installation, then the SHA-256 of the bundle and of every file. The release must belong to this project and be newer than what is installed. | Nothing is changed. |
| Compatibility | The release is compared with your Worker: bindings, Durable Object migration, database schema. | Nothing is changed. |
| Snapshot | Settings and data are exported inside the database, and a point-in-time bookmark is recorded. | Nothing is changed. |
| Upload | Files are sent to Cloudflare as a new version that is not live yet. Secrets and variables are inherited; values you changed are kept. | Nothing is changed. |
| Publish | Cloudflare switches traffic to the new version. | The previous version stays live. |
| Health and service check | The new version checks itself: version, database, your data, secrets, the API, the dashboard, the public address. | The previous version is published again automatically. |
| Report | The result is stored and shown. | — |

Your data is not touched by an update. It lives in the Durable Object, not in the code.

### Automatic rollback

There are two independent safety nets.

- **The new version checks itself.** After three failed attempts it publishes the previous version again, then confirms that version is healthy.
- **The edge watchdog.** If the new version is too broken to check itself, the outer Worker notices errors, probes the application three times, and publishes the previous version. It only acts on a version that the updater published between 75 seconds and 30 minutes ago.

If the new version never starts within 4 minutes, that also counts as a failure.

### What the report contains

Previous and new version, start, end and duration, every step with its time, the result of each health and service check, what was fixed, added and changed, known issues, the number of changed files by area, and how many secrets and variables were kept. On failure it names the step, gives the exact error, and says whether the previous version was restored. Reports are kept under **Version Management → Updates and rollbacks**.

## Rolling back

Choose a version under **Version history** and press **Roll back**. JB-Router explains what it will do before asking for your password:

| Situation | What happens |
|---|---|
| Secrets and variables are the same in both versions | Traffic is switched back to the stored version. |
| They differ, and that version is a signed release | The release is published again with your **current** secrets and variables. |
| They differ, and no signed release matches | The stored version returns together with the secrets and variables it had. You must tick a box to accept that. |

A rollback is checked the same way as an update. If the older version fails its checks, the version you came from is published again.

Rollback is refused across a Durable Object migration, because Cloudflare cannot undo one.

Cloudflare keeps a limited number of recent versions. A version that is no longer stored can still be restored when it is a signed release.

### Restoring data

Code rollbacks never change your data. Restoring data is a separate action under **Data snapshots**: it returns the whole database to the moment before the chosen update. Everything saved after that moment is discarded, so you have to type `RESTORE` and enter your password. The five most recent snapshots are kept; Cloudflare can restore to a point within the last 30 days.

## Security

- **Only signed releases are installed.** The public key is compiled into your installation (`jb.config.json` → `releaseKeys`). The private key exists only as a GitHub Actions environment secret that can be read by a release build for a `v*` tag. Someone who could alter the files on GitHub, or the traffic to it, still could not produce a release your installation accepts.
- **Every file is checked.** The signed manifest lists the SHA-256 of the bundle and of each file inside it.
- **No downgrades or replays.** A release must be newer than the installed version, and its version must match the tag it was downloaded from.
- **Only the owner.** Installing, rolling back and restoring need a valid session and the password again. Wrong passwords count toward the same lockout as the sign-in page.
- **The token stays inside the Worker.** It is a Cloudflare secret. It is never sent to the browser, never written to the database, and never appears in logs, reports or the audit log.
- **Everything is recorded.** The audit log notes who approved, postponed or was refused, from which address, and what happened. It cannot be edited from the dashboard.

A broader token than **Workers Scripts → Edit** works but is not needed. If the token leaks, revoke it in the Cloudflare dashboard and set a new one.

## Turning it off

- Remove the `CLOUDFLARE_DEPLOY_TOKEN` secret to keep the notification but disable installing from the dashboard.
- Set `UPDATE_CHECK_REPO=off` to stop looking for updates.

You can always update from source instead: pull the new code and run `npm run deploy`.

## Publishing a release (maintainers)

1. Set the new version in `package.json` and add a `## <version>` section to `CHANGELOG.md`. The headings `### Added`, `### Fixed`, `### Changed`, `### Security` and `### Known issues` become the lists shown to users.
2. Merge to `main`, then tag that commit: `git tag v<version> && git push origin v<version>`.
3. The **Release** workflow tests, builds, packs, signs, verifies and publishes three files: `jb-router-manifest.json`, `jb-router-manifest.json.sig` and `jb-router-bundle.bin.gz`.

To check a packed release locally: `npm run build && npm run release:pack && npm run release:verify` (verification needs the `.sig` file from the release).

### Rotating the release key

1. `node scripts/release/keygen.mjs <new-key-id>` prints a public entry and a private key.
2. Add the public entry to `releaseKeys` in `jb.config.json`, **next to** the old one, and publish a release signed with the old key. Installations that update to it now trust both.
3. Replace the `RELEASE_SIGNING_KEY` secret of the `release` environment with the new private key.
4. After users have had time to update, remove the old entry.

A fork that publishes its own releases must generate its own key, pin it, and set `repository` in `jb.config.json` to its own repository.

## Limits

- An update that needs a new Durable Object migration or a new kind of binding cannot be installed from the dashboard. The compatibility step says so and nothing is changed; deploy that release with `npm run deploy`.
- While the versions switch, the dashboard can pause for a few seconds. API requests in flight are finished by the version that received them.
- New commits on `main` are shown for information. Only published, signed releases can be installed.
