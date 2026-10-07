/**
 * The version of the messages between the view and its host (src/main.js,
 * the table at the top): their types and their fields.
 *
 * The app is built together with the view, so it never sees another version.
 * claude-kit-byggstyrning's IFC viewer is not: it downloads the view from the update channel
 * (Modellvisaren-viewer-<version>.zip, VIEWER.json inside) and keeps the copy
 * it has when a release carries a protocol it does not know.
 *
 * Raise it when a message is renamed or removed, or a field changes meaning.
 * A new message or a new optional field is not a change: a host ignores what
 * it does not know. Read by build.mjs into VIEWER.json as well.
 */
export const PROTOCOL = 1;
