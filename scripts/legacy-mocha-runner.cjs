"use strict";

/**
 * Mocha runner for VS Code builds whose Node runtime cannot load Mocha 12.
 * The project pins Mocha 10 so this file can run inside VS Code 1.85.
 */
async function run() {
  const Mocha = require("mocha");
  const { mochaOpts, files, preload, colorDefault } = JSON.parse(process.env.VSCODE_TEST_OPTIONS);
  const mocha = new Mocha({
    ui: "tdd",
    color: colorDefault,
    ...mochaOpts,
  });
  const required = [...preload, ...(mochaOpts.require ?? [])].map((file) => require(file));
  delete mochaOpts.require;
  for (const { mochaGlobalSetup } of required) {
    await mochaGlobalSetup?.();
  }
  for (const file of files) {
    mocha.addFile(file);
  }
  await new Promise((resolve, reject) =>
    mocha.run((failures) =>
      failures
        ? reject(failures > 1 ? `${failures} tests failed.` : `${failures} test failed.`)
        : resolve(),
    ),
  );
  for (const { mochaGlobalTeardown } of required) {
    await mochaGlobalTeardown?.();
  }
}

exports.run = run;
