# Modellvisaren — standing instructions

## Release after every push (the same rule as Koordinatverktyget)

Every push to `main` that changes the app is followed, in the same turn and without asking, by a release:

```powershell
.\packaging\new_release.ps1
```

It runs the viewer's tests and the updater check, bumps `version.txt`, tags, builds, signs, publishes on
`byggstyrning/Modellvisaren` (private), mirrors the zip and the signed package to the update channel
(`VilhelmH-git/Modellvisaren-releases`, PUBLIC since 2026-11-11 at the user's word, private 2026-10-21 to then —
what the installed apps ask for their next version, openly, and through the GitHub App where refused) (README, *Releasing*; docs/BESLUT.md 7 and 8). Installed apps update from the
channel, so a change that is pushed but not released has not reached anyone.

- **What counts as changing the app:** anything under `app/`, `viewer/` or `packaging/`, and `version.txt`. A
  push that only touches docs (`README.md`, `THIRD-PARTY-NOTICES.md`, `docs/`), `tools/` or `.claude/` does not
  release.
- **The release's own `chore: version` commit and push do not trigger another release.**
- **Every release spends a version number**, and two builds with the same version cannot both be installed
  (`0x80073CFB`). Several commits that belong together are pushed together and released once.
- **The tree must be clean**, on `main` and not behind origin; the script refuses otherwise. `git pull` first
  on whichever machine releases.
- **It needs the signing key**: the `CN=Modellvisaren` certificate with its private key in
  `Cert:\CurrentUser\My`. Run `.\packaging\new_release.ps1 -DryRun` first; if it reports no key, stop and say
  so plainly.
- **Where the key is:** ONE key, created on the machine named `MSI` on 2026-10-01, thumbprint
  `FC27BE3FDCC144500F116CBF4F869EAAAFA05F51` (valid to 2031-10-01). A further machine gets it as a `.pfx` (Export-PfxCertificate there,
  Import-PfxCertificate into `Cert:\CurrentUser\My` here); the user types the password — a session never
  does — and the `.pfx` is deleted afterwards, never committed, never shared. **Copied to
  `DATOR` on 2026-10-23** (AES256 `.pfx` through personal OneDrive, deleted after the import), so either machine
  can release; 1.0.12 was cut on DATOR.
- **Never pass `-NewCertificate` or `-CreateCertificate` on your own.** `-CreateCertificate` was for the first
  release only (`-Version 1.0.0 -CreateCertificate`). A new key makes every recipient import a new certificate
  with admin rights and breaks the in-app update.
- **The only key in a package is the GitHub App's.** The channel is public (2026-11-11), so every package on it -
  and the App's read-only key inside each - can be downloaded by anyone (docs/BESLUT.md 7). The app asks openly, then through
  the GitHub App "Byggstyrning Releases" (`app/Services/GitHubApp.cs`), whose read-only credentials the csproj
  embeds from `%USERPROFILE%\keys\boomerhubb-github-app.json`. The release refuses to run without that file and
  refuses a package that lacks it, or that carries a personal token (`Assets\update-token.txt`). Never put the
  credentials or any token in the repository.
- **It needs the release gate:** `claude-kit\tools\release-scan\scan_package.py` beside this repository (or
  `CLAUDE_KIT`), and python. Packages go to every colleague's PC, so nothing is published unscanned; `-SkipReleaseGate` is
  for a broken gate, never for an inconvenient one.
- **It publishes the viewer library**, `@byggstyrning/viewer`, at the same version as the git tag
  `viewer-v<version>` in this repository (`packaging/publish_library.ps1`, from the scanned `.tgz`; docs/BESLUT.md
  18). Apps install it with `npm install "github:byggstyrning/Modellvisaren#viewer-v<version>"`. A published
  tag is never moved or replaced. NOT GitHub Packages: the organisation is refused there for billing (403,
  2026-10-23).
- **Report** the version released, that the update channel got it and that the library was published — or
  exactly why not.

## web/ and ios/: the web version and the iPhone app (docs/BESLUT.md 28, 29)

- **They do not cut a Windows release.** A push that touches only `web/` or `ios/` does not release. A
  change under `viewer/` still does: the web version and the app carry the viewer, so touch work there
  reaches `main` only with a Windows release (from MSI or DATOR).
- **Everything runs on CT 100 (pve-docker), in Docker:** `web/deploy/build.sh`, `test.sh all`,
  `deploy.sh`; `ios/check.sh`. Deploy after a change to `web/` or the viewer is pushed; `check.sh`
  must be all `ok`.
- **The app's native code changes rarely, and each change is a build by the user on the iPad.** Put
  what can be in the pages there. Before handing over a package: `ios/check.sh`, then `ios/mirror.sh`
  (the Mac must compile it), then `python3 ios/package.py`, and tell the user the build number.
- **Never put the team id, the server's address or a key in the repository**: they are in
  `/srv/modellvisaren/config/` on CT 100.

