/**
 * The version of the messages between Modellvisaren's page and the app
 * (src/page.js, the table at the top): their types and their fields. The page
 * says it in its `ready`.
 *
 * The app is built together with the page, so it never sees another version.
 * Raise it when a message is renamed or removed, or a field changes meaning.
 * A new message or a new optional field is not a change: a host ignores what
 * it does not know.
 *
 * Apps that embed the viewer do not use these messages: they call the library
 * (src/index.js), whose version is the package's (@byggstyrning/viewer).
 */
export const PROTOCOL = 1;
