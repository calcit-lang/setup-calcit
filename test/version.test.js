const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  parseCalcitVersion,
  resolveCapsVersion,
  resolveDepsFile,
  resolveToolOutput,
  resolveTools,
  resolveVersion,
  resolveWasmtimeVersion,
} = require("../lib/version");

test("reads one Calcit version or SemVer requirement from deps.cirru", () => {
  assert.equal(parseCalcitVersion("{} (:calcit-version |0.14.3)"), "0.14.3");
  assert.equal(parseCalcitVersion("{} (:calcit-version 0.14.3-beta.1)"), "0.14.3-beta.1");
  assert.equal(parseCalcitVersion("{} (:calcit-version |>=0.79.0)"), ">=0.79.0");
  assert.equal(parseCalcitVersion("{} (:calcit-version |^0.79.0)"), "^0.79.0");
  assert.equal(parseCalcitVersion('{} (:calcit-version "|>=0.79.0, <0.80.0")'), ">=0.79.0, <0.80.0");
  assert.equal(parseCalcitVersion("{} (:dependencies {})"), null);
});

test("rejects duplicate and malformed declared versions", () => {
  assert.throws(
    () => parseCalcitVersion("{} (:calcit-version |0.14.3) (:calcit-version |0.14.4)"),
    /E_SETUP_VERSION_INVALID/,
  );
  for (const version of ["main", "01.2.3", "1.2.3-01", "1.2.3-alpha..1", ">=main", ">=0.79.0,"]) {
    assert.throws(() => parseCalcitVersion(`{} (:calcit-version "|${version}")`), /E_SETUP_VERSION_INVALID/);
  }
});

test("uses deps as the normal version source and rejects conflicts", () => {
  assert.deepEqual(
    resolveVersion({ depsContent: "{} (:calcit-version |0.14.3)", depsFile: "deps.cirru", inputVersion: "" }),
    { version: "0.14.3", source: "deps-file" },
  );
  assert.deepEqual(
    resolveVersion({ depsContent: "{} (:calcit-version |>=0.79.0)", depsFile: "deps.cirru", inputVersion: "" }),
    { version: ">=0.79.0", source: "deps-file" },
  );
  assert.deepEqual(
    resolveVersion({ depsContent: "{} (:calcit-version |>=0.79.0)", depsFile: "deps.cirru", inputVersion: "0.79.2" }),
    { version: "0.79.2", source: "input" },
  );
  assert.throws(
    () => resolveVersion({ depsContent: "{} (:calcit-version |>=0.79.0)", depsFile: "deps.cirru", inputVersion: "0.78.0" }),
    /E_SETUP_VERSION_CONFLICT/,
  );
  assert.deepEqual(
    resolveVersion({ depsContent: null, depsFile: "deps.cirru", inputVersion: "0.14.3" }),
    { version: "0.14.3", source: "input" },
  );
  assert.deepEqual(
    resolveVersion({ depsContent: null, depsFile: "examples/missing/deps.cirru", inputVersion: "0.14.3" }),
    { version: "0.14.3", source: "input" },
  );
  assert.throws(
    () => resolveVersion({ depsContent: "{} (:calcit-version |0.14.3)", depsFile: "deps.cirru", inputVersion: "0.14.2" }),
    /E_SETUP_VERSION_CONFLICT/,
  );
  assert.throws(
    () => resolveVersion({ depsContent: "{} (:calcit-version |main)", depsFile: "deps.cirru", inputVersion: "0.14.3" }),
    /E_SETUP_VERSION_INVALID/,
  );
});

test("confines deps-file to the workspace", () => {
  const workspace = path.join(path.sep, "tmp", "workspace");
  assert.equal(resolveDepsFile(workspace, "examples/app/deps.cirru").resolvedFile, path.join(workspace, "examples/app/deps.cirru"));
  assert.throws(() => resolveDepsFile(workspace, "../deps.cirru"), /E_SETUP_DEPS_PATH/);
});

test("resolves the independent caps release separately from Calcit", () => {
  assert.equal(resolveCapsVersion(), "0.3.0");
  assert.equal(resolveCapsVersion(""), "0.3.0");
  assert.equal(resolveCapsVersion("0.1.1"), "0.1.1");
  assert.equal(resolveCapsVersion("0.2.0-rc.1"), "0.2.0-rc.1");
  assert.throws(() => resolveCapsVersion("main"), /E_SETUP_CAPS_VERSION_INVALID/);
});

test("resolves the independent calcit_wasmtime release separately from Calcit", () => {
  assert.equal(resolveWasmtimeVersion(), "0.3.1");
  assert.equal(resolveWasmtimeVersion(""), "0.3.1");
  assert.equal(resolveWasmtimeVersion("0.3.0"), "0.3.0");
  assert.equal(resolveWasmtimeVersion("0.4.0-rc.1"), "0.4.0-rc.1");
  assert.throws(() => resolveWasmtimeVersion("main"), /E_SETUP_WASMTIME_VERSION_INVALID/);
});

test("keeps calcit_wasmtime strictly opt-in and never enabled by default tools", () => {
  const actionYml = fs.readFileSync(path.join(__dirname, "..", "action.yml"), "utf8");
  assert.match(actionYml, /tools:\s*\n(?:\s+.*\n)*?\s+default:\s*"cr,caps"/);

  for (const defaultLike of ["", "cr,caps", "calcit,caps"]) {
    const resolved = resolveTools(defaultLike, false);
    assert.deepEqual(resolved, ["calcit", "caps"]);
    assert.equal(resolved.includes("calcit_wasmtime"), false);
  }
  assert.deepEqual(resolveToolOutput("", false), ["cr", "caps"]);
  assert.deepEqual(resolveToolOutput("calcit,caps", false), ["calcit", "caps"]);
});

test("normalizes requested tools including opt-in calcit_wasmtime and rejects unknown or duplicate tools", () => {
  assert.deepEqual(resolveTools("calcit,caps", true), ["calcit", "caps", "cr-wasm"]);
  assert.deepEqual(resolveTools("calcit,caps,calcit_wasmtime", false), ["calcit", "caps", "calcit_wasmtime"]);
  assert.deepEqual(resolveTools("calcit,caps,wasmtime-bridge", false), ["calcit", "caps", "calcit_wasmtime"]);
  assert.deepEqual(resolveTools("calcit_wasmtime", false), ["calcit_wasmtime"]);
  assert.deepEqual(resolveToolOutput("calcit,caps,calcit_wasmtime", false), ["calcit", "caps", "calcit_wasmtime"]);
  assert.deepEqual(resolveToolOutput("calcit,caps,wasmtime-bridge", false), ["calcit", "caps", "wasmtime-bridge"]);
  assert.throws(() => resolveTools("calcit,bundle_calcit", false), /E_SETUP_TOOL_UNKNOWN/);
  assert.throws(() => resolveTools("cr,calcit", false), /E_SETUP_TOOL_DUPLICATE/);
  assert.throws(() => resolveTools("calcit_wasmtime,wasmtime-bridge", false), /E_SETUP_TOOL_DUPLICATE/);
});
