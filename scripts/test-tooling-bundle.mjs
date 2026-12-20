#!/usr/bin/env node
import {
  createDocument,
  loadCompiledModule,
  loadLanguageData,
  loadSchema,
} from "./lib/extension-runtime.mjs";

const { computeDiagnostics } = loadCompiledModule("diagnostics.js");
if (typeof computeDiagnostics !== "function") {
  throw new Error("diagnostics tooling bundle does not export computeDiagnostics");
}

const diagnostics = computeDiagnostics(createDocument("global\n    daemon"), loadSchema("3.2"), {
  languageData: loadLanguageData("3.2"),
  deprecatedWarnings: true,
});
if (!Array.isArray(diagnostics)) {
  throw new Error("diagnostics tooling bundle returned a non-array result");
}

const duplicateServers = computeDiagnostics(
  createDocument("backend api\n    server one 127.0.0.1:80\n    server one 127.0.0.1:81"),
  loadSchema("3.4"),
);
const related = duplicateServers.find(
  (diagnostic) => diagnostic.code === "duplicate-server" && diagnostic.range.start.line === 2,
)?.relatedInformation?.[0];
if (related?.location?.range?.start?.line !== 1) {
  throw new Error("diagnostics tooling bundle did not report the first duplicate server location");
}

console.log(`Diagnostics tooling bundle passed (${diagnostics.length} diagnostics)`);
