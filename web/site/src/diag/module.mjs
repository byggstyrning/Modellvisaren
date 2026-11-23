// The self-test's module worker: an import beside it, then an answer. The viewer's
// fragments worker is a module worker started the same way.
import { helper } from "./module-helper.mjs";

self.onmessage = (event) => self.postMessage({ ok: true, echo: event.data, helper: helper() });
