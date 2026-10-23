# Modellvisaren — standing instructions

## Release after every push (the same rule as Koordinatverktyget)

Every push to `main` that changes the app is followed, in the same turn and without asking, by a release:

```powershell
.\packaging\new_release.ps1
```

It runs the viewer's tests and the updater check, bumps `version.txt`, tags, builds, signs, publishes on
`byggstyrning/Modellvisaren` (private), mirrors the zip and the signed package to the update channel
(`VilhelmH-git/Modellvisaren-releases`, private since 2026-10-21 — what the installed apps ask for their next
version, through the GitHub App) and
copies the zip into the shared OneDrive folder `Modellvisaren` as `Modellvisaren-latest.zip` (README,
*Releasing*; docs/BESLUT.md 7 and 8). Installed apps update from the channel and new machines install from the
folder, so a change that is pushed but not released has not reached anyone.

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
  does — and the `.pfx` is deleted afterwards, never committed, never put in the shared folder. **Copied to
  `DATOR` on 2026-10-23** (AES256 `.pfx` through personal OneDrive, deleted after the import), so either machine
  can release; 1.0.12 was cut on DATOR.
- **Never pass `-NewCertificate` or `-CreateCertificate` on your own.** `-CreateCertificate` was for the first
  release only (`-Version 1.0.0 -CreateCertificate`). A new key makes every recipient import a new certificate
  with admin rights and breaks the in-app update.
- **The only key in a package is the GitHub App's.** The channel is private; the app asks openly, then through
  the GitHub App "Byggstyrning Releases" (`app/Services/GitHubApp.cs`), whose read-only credentials the csproj
  embeds from `%USERPROFILE%\keys\boomerhubb-github-app.json`. The release refuses to run without that file and
  refuses a package that lacks it, or that carries a personal token (`Assets\update-token.txt`). Never put the
  credentials or any token in the repository.
- **It needs the release gate:** `claude-kit\tools\release-scan\scan_package.py` beside this repository (or
  `CLAUDE_KIT`), and python. Packages go to every colleague's PC, so nothing is published unscanned; `-SkipReleaseGate` is
  for a broken gate, never for an inconvenient one.
- **It publishes the viewer library**, `@byggstyrning/viewer`, to the organisation's GitHub Packages at the same
  version (docs/BESLUT.md 18), with gh's token, which needs the `write:packages` scope. Without it the release
  refuses at the start; grant it once per machine with
  `gh auth refresh --hostname github.com --scopes write:packages,read:packages` (the user does this - it opens a
  browser). `-NoPackage` releases without publishing, and prints the command for later.
- **Report** the version released, that the update channel got it, that the library was published and that the
  shared folder was updated — or exactly why not.
