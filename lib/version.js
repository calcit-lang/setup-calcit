const path = require("path");
const { isExactSemver, isSemverRequirement, satisfiesRequirement } = require("./semver");

const CALCIT_VERSION = /:calcit-version\s+(?:"\|?([^"\r\n]*)"|\|?([^\s)\]\}]+))/g;
const SUPPORTED_TOOLS = new Set(["calcit", "caps", "cr-wasm", "calcit_wasmtime"]);
const DEFAULT_CAPS_VERSION = "0.3.0";
const DEFAULT_WASMTIME_VERSION = "0.3.1";

function isValidCalcitSpec(value) {
  return isExactSemver(value) || isSemverRequirement(value);
}

function parseCalcitVersion(content, source = "deps.cirru") {
  const matches = Array.from(content.matchAll(CALCIT_VERSION), (match) => (match[1] ?? match[2]).trim());

  if (matches.length === 0) {
    return null;
  }
  if (matches.length > 1) {
    throw new Error(`E_SETUP_VERSION_INVALID: found ${matches.length} :calcit-version declarations in ${source}`);
  }
  if (!isValidCalcitSpec(matches[0])) {
    throw new Error(`E_SETUP_VERSION_INVALID: '${matches[0]}' in ${source} is not a Calcit release version or SemVer requirement`);
  }
  return matches[0];
}

function resolveVersion({ depsContent, depsFile, inputVersion }) {
  const fileVersion = depsContent == null ? null : parseCalcitVersion(depsContent, depsFile);
  const explicitVersion = (inputVersion || "").trim();

  if (explicitVersion && !isValidCalcitSpec(explicitVersion)) {
    throw new Error(`E_SETUP_VERSION_INVALID: version input '${explicitVersion}' is not a Calcit release version or SemVer requirement`);
  }
  if (fileVersion && explicitVersion) {
    if (fileVersion === explicitVersion) {
      return { version: fileVersion, source: "deps-file" };
    }
    if (!isExactSemver(fileVersion) && isExactSemver(explicitVersion) && satisfiesRequirement(explicitVersion, fileVersion)) {
      return { version: explicitVersion, source: "input" };
    }
    throw new Error(
      `E_SETUP_VERSION_CONFLICT: ${depsFile} declares ${fileVersion}, but the version input requests ${explicitVersion}. Remove the input or make both values compatible.`,
    );
  }
  if (fileVersion) {
    return { version: fileVersion, source: "deps-file" };
  }
  if (explicitVersion) {
    return { version: explicitVersion, source: "input" };
  }
  throw new Error(
    `E_SETUP_VERSION_MISSING: declare :calcit-version in ${depsFile}, or supply the version input for a task without a project deps file.`,
  );
}

function resolveDepsFile(workspace, requestedPath) {
  const file = requestedPath.trim() || "deps.cirru";
  const resolvedWorkspace = path.resolve(workspace);
  const resolvedFile = path.resolve(resolvedWorkspace, file);
  const relative = path.relative(resolvedWorkspace, resolvedFile);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`E_SETUP_DEPS_PATH: deps-file '${file}' must stay inside the GitHub workspace`);
  }
  return { file, resolvedFile };
}

function resolveCapsVersion(inputVersion = "") {
  const version = inputVersion.trim() || DEFAULT_CAPS_VERSION;
  if (!isExactSemver(version)) {
    throw new Error(`E_SETUP_CAPS_VERSION_INVALID: caps-version '${version}' is not a standalone caps release version`);
  }
  return version;
}

function resolveWasmtimeVersion(inputVersion = "") {
  const version = inputVersion.trim() || DEFAULT_WASMTIME_VERSION;
  if (!isExactSemver(version)) {
    throw new Error(`E_SETUP_WASMTIME_VERSION_INVALID: wasmtime-version '${version}' is not a calcit_wasmtime release version`);
  }
  return version;
}

function normalizeToolName(requestedTool) {
  if (requestedTool === "cr") {
    return "calcit";
  }
  if (requestedTool === "wasmtime-bridge") {
    return "calcit_wasmtime";
  }
  return requestedTool;
}

function resolveTools(toolsInput, crWasm) {
  const requested = requestedTools(toolsInput, crWasm);

  const unique = new Set();
  for (const requestedTool of requested) {
    const tool = normalizeToolName(requestedTool);
    if (!SUPPORTED_TOOLS.has(tool)) {
      throw new Error(`E_SETUP_TOOL_UNKNOWN: '${requestedTool}' is not supported; use calcit, caps, cr-wasm, or calcit_wasmtime`);
    }
    if (unique.has(tool)) {
      throw new Error(
        `E_SETUP_TOOL_DUPLICATE: '${tool}' appears more than once (cr aliases calcit; wasmtime-bridge aliases calcit_wasmtime)`,
      );
    }
    unique.add(tool);
  }
  return [...unique];
}

function resolveToolOutput(toolsInput, crWasm) {
  const requested = requestedTools(toolsInput, crWasm);
  resolveTools(toolsInput, crWasm);
  return [...new Set(requested)];
}

function requestedTools(toolsInput, crWasm) {
  const requested = (toolsInput || "cr,caps")
    .split(",")
    .map((tool) => tool.trim())
    .filter(Boolean);

  if (crWasm && !requested.includes("cr-wasm")) {
    requested.push("cr-wasm");
  }
  if (requested.length === 0) {
    throw new Error("E_SETUP_TOOLS_EMPTY: tools must contain at least one supported tool");
  }
  return requested;
}

module.exports = {
  DEFAULT_CAPS_VERSION,
  DEFAULT_WASMTIME_VERSION,
  parseCalcitVersion,
  resolveCapsVersion,
  resolveDepsFile,
  resolveToolOutput,
  resolveTools,
  resolveVersion,
  resolveWasmtimeVersion,
};
