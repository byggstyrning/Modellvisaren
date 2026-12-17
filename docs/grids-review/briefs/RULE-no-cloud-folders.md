# HARD RULE from the user (2026-12-16): no cloud-synced folders, no .rvt

The user saw OneDrive downloading a Revit file because a session read files in the
SharePoint/OneDrive sync folders, and said: *"I do not want to do that. Whatever is doing that,
stop it."*

From now on, for every step of this task:

- **Never touch anything under `C:\Users\vilhe\Byggstyrning\`** (the OneDrive/SharePoint sync:
  e.g. `25009 Operan …\Revit\A1\`, `26017 Fresenius …`), **anything under any `OneDrive…`
  folder, or `C:\Users\vilhe\DC\`** (Autodesk Desktop Connector). Not to read, not to grep, not
  to list, not to stat, not to open in the app or the harness. Reading a file there makes
  OneDrive download it; a recursive search there downloads everything it passes.
- **Never touch any `.rvt` file, anywhere.**
- A path that points into those folders is not to be opened, **wherever you found it**: in the
  claude-kit library, in Modellvisaren's remembered files or settings, in an earlier session's
  transcript, in a config file.
- **Use only local copies already on disk:**
  - `C:\rbp-scratch\` (e.g. `C:\rbp-scratch\a1-heavy\2026-12-16\ifc\`, `C:\rbp-scratch\T123\`)
  - `C:\Users\vilhe\Desktop\H29 heavy objects\`
  - `C:\Users\vilhe\Documents\*.ifc`
  - the hand-made test IFCs
- If a model you need is not in those places, write "no local copy" and go on without it. Do
  not fetch it from anywhere.
- **Starting Modellvisaren:** the app reopens the models it had open last time. If any
  remembered path lies in a cloud folder, starting the app would read it. Before you start a
  development build, make sure it will not restore such files (check where the remembered list
  is stored without opening the files it names; start with an explicit local file and no
  restore, or with a separate data folder). If you cannot guarantee that, do not start the app:
  report it instead.
- If something you started earlier is still running against those folders (a background grep,
  a script, a watcher), stop it now.

Confirm in your next reply, in one line, that nothing of yours reads those folders.
