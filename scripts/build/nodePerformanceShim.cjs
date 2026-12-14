// Performance globals shim for the CI baseline runtime (Node.js 14).
//
// The LKG compiler executed during the ATS variant build reads
// `performance` / `PerformanceObserver` at module scope, which Node 14
// does not expose as globals (they became globals in Node 16). This shim
// is preloaded into build subprocesses via NODE_OPTIONS by
// scripts/build/atsPack.mjs when the current runtime lacks the globals.
//
// It only fills missing globals from the built-in perf_hooks module, so
// it is a no-op on Node 16+ and adds no third-party dependency.

"use strict";

const perfHooks = require("perf_hooks");

if (typeof globalThis.performance === "undefined") {
    globalThis.performance = perfHooks.performance;
}

if (typeof globalThis.PerformanceObserver === "undefined") {
    globalThis.PerformanceObserver = perfHooks.PerformanceObserver;
}
