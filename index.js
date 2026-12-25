const fs = require("fs");
const { execFileSync } = require("child_process");
const core = require("@actions/core");
const tc = require("@actions/tool-cache");
const { isExactSemver } = require("./lib/semver");
const { resolveCapsVersion, resolveDepsFile, resolveToolOutput, resolveTools, resolveVersion } = require("./lib/version");
const {
  assertSupportedPlatform,
  downloadCapsReleaseManifest,
  downloadReleaseManifest,
  ensureCrCompatibilityLink,
  installStandaloneCaps,
  installTool,
  resolveCalcitReleaseVersion,
} = require("./lib/install");

const crWasm = core.getInput("cr-wasm") === "true";
const workspace = process.env.GITHUB_WORKSPACE || process.cwd();

function verifyCalcitVersion(executable, version) {
  const reported = execFileSync(executable, ["--version"], { encoding: "utf8" }).trim();
  if (reported !== version) {
    throw new Error(`E_SETUP_VERSION_VERIFY: downloaded calcit reports '${reported}', expected '${version}'`);
  }
}

module.exports = setup;

async function setup() {
  assertSupportedPlatform();
  const { file: depsFile, resolvedFile } = resolveDepsFile(workspace, core.getInput("deps-file"));
  const depsContent = fs.existsSync(resolvedFile) ? fs.readFileSync(resolvedFile, "utf8") : null;
  const { version: declaredVersion, source } = resolveVersion({
    depsContent,
    depsFile,
    inputVersion: core.getInput("version"),
  });
  const toolsInput = core.getInput("tools");
  const tools = resolveTools(toolsInput, crWasm);
  const outputTools = resolveToolOutput(toolsInput, crWasm);
  const capsVersion = resolveCapsVersion(core.getInput("caps-version"));
  const downloads = { toolCache: tc, info: core.info, apiToken: core.getInput("github-token") };
  const version = isExactSemver(declaredVersion)
    ? declaredVersion
    : await resolveCalcitReleaseVersion({ requirement: declaredVersion, ...downloads });

  core.info(`Setting up Calcit ${version} from ${source}${depsContent == null ? " (no deps file found)" : ""}`);
  const needsCalcitRelease = tools.some((bin) => bin !== "caps");
  const [manifest, capsManifest] = await Promise.all([
    needsCalcitRelease ? downloadReleaseManifest({ version, ...downloads }) : null,
    tools.includes("caps") ? downloadCapsReleaseManifest({ version: capsVersion, ...downloads }) : null,
  ]);
  const installations = await Promise.all(
    tools.map((bin) =>
      bin === "caps"
        ? installStandaloneCaps({ version: capsVersion, manifest: capsManifest, ...downloads })
        : installTool({ bin, version, manifest, ...downloads }),
    ),
  );
  for (const installation of installations) {
    core.addPath(installation.installDir);
  }
  const calcit = installations.find((installation) => installation.bin === "calcit");
  if (calcit) {
    ensureCrCompatibilityLink(calcit);
    verifyCalcitVersion(calcit.executable, version);
  }
  const caps = installations.find((installation) => installation.bin === "caps");
  if (caps) {
    const reported = execFileSync(caps.executable, ["--version"], { encoding: "utf8" }).trim();
    if (reported !== `caps ${capsVersion}`) {
      throw new Error(`E_SETUP_CAPS_VERSION_VERIFY: installed caps reports '${reported}', expected 'caps ${capsVersion}'`);
    }
  }
  const cacheHit = installations.every((installation) => installation.cacheHit);

  core.setOutput("version", version);
  core.setOutput("version-source", source);
  core.setOutput("caps-version", capsVersion);
  core.setOutput("deps-file", depsContent == null ? "" : depsFile);
  core.setOutput("tools", outputTools.join(","));
  core.setOutput("cache-hit", String(cacheHit));
  await core.summary
    .addHeading("Calcit setup")
    .addTable([
      [{ data: "Version", header: true }, version],
      [{ data: "Caps version", header: true }, capsVersion],
      [{ data: "Source", header: true }, source],
      [{ data: "Tools", header: true }, tools.join(", ")],
      [{ data: "Cache hit", header: true }, String(cacheHit)],
    ])
    .write();
}

if (require.main === module) {
  setup().catch((error) => core.setFailed(error.message || error));
}
