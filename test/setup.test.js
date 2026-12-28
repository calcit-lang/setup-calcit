const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");

test("setup() never downloads or installs calcit_wasmtime under default tools, and installs it only on explicit opt-in", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "setup-calcit-e2e-"));
  const homeDir = path.join(tmpRoot, "home");
  const workspaceDir = path.join(tmpRoot, "workspace");
  const tempDownloads = path.join(tmpRoot, "downloads");
  const cacheRoot = path.join(tmpRoot, "tool-cache");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(tempDownloads, { recursive: true });
  fs.mkdirSync(cacheRoot, { recursive: true });

  fs.writeFileSync(path.join(workspaceDir, "deps.cirru"), "{} (:calcit-version |0.80.6)\n");

  const fakeCalcit = Buffer.from("#!/bin/sh\necho 0.80.6\n");
  const fakeCaps = Buffer.from("#!/bin/sh\necho 'caps 0.3.0'\n");
  const fakeWasmtimeSo = Buffer.from("ELF-fake-libcalcit-wasmtime-x86_64");
  const wasmtimeSha = createHash("sha256").update(fakeWasmtimeSo).digest("hex");

  const calcitManifest = JSON.stringify({
    schemaVersion: 1,
    version: "0.80.6",
    assets: [{ name: "calcit", sha256: createHash("sha256").update(fakeCalcit).digest("hex"), size: fakeCalcit.length }],
  });
  const capsManifest = JSON.stringify({
    schemaVersion: 1,
    version: "0.3.0",
    assets: [{ name: "caps", sha256: createHash("sha256").update(fakeCaps).digest("hex"), size: fakeCaps.length }],
  });

  let inputs = {};
  let outputs = {};
  let addedPaths = [];
  let requestedUrls = [];

  const corePath = require.resolve("@actions/core");
  const tcPath = require.resolve("@actions/tool-cache");
  const installPath = require.resolve("../lib/install");
  const indexPath = require.resolve("../index");

  const origCore = require.cache[corePath];
  const origTc = require.cache[tcPath];
  const origHome = process.env.HOME;
  const origWorkspace = process.env.GITHUB_WORKSPACE;

  const cachedTools = new Map();
  let dlCounter = 0;

  try {
    process.env.HOME = homeDir;
    process.env.GITHUB_WORKSPACE = workspaceDir;

    require.cache[corePath] = {
      id: corePath,
      filename: corePath,
      loaded: true,
      exports: {
        getInput: (name) => inputs[name] || "",
        setOutput: (name, value) => {
          outputs[name] = value;
        },
        addPath: (p) => addedPaths.push(p),
        info: () => {},
        setFailed: (msg) => {
          throw new Error(String(msg));
        },
        summary: {
          addHeading() {
            return this;
          },
          addTable() {
            return this;
          },
          async write() {},
        },
      },
    };

    require.cache[tcPath] = {
      id: tcPath,
      filename: tcPath,
      loaded: true,
      exports: {
        find: (tool, version) => cachedTools.get(`${tool}@${version}`) || "",
        downloadTool: async (url) => {
          requestedUrls.push(url);
          const file = path.join(tempDownloads, `dl-${(dlCounter += 1)}`);
          if (url.endsWith("/calcit-release-manifest.json")) {
            fs.writeFileSync(file, calcitManifest);
          } else if (url.endsWith("/0.80.6/calcit")) {
            fs.writeFileSync(file, fakeCalcit);
          } else if (url.endsWith("/caps-release-manifest.json")) {
            fs.writeFileSync(file, capsManifest);
          } else if (url.endsWith("/0.3.0/caps")) {
            fs.writeFileSync(file, fakeCaps);
          } else if (url.endsWith("/libcalcit_wasmtime-linux-x86_64.so.sha256")) {
            fs.writeFileSync(file, `${wasmtimeSha}  libcalcit_wasmtime-linux-x86_64.so\n`);
          } else if (url.endsWith("/libcalcit_wasmtime-linux-x86_64.so")) {
            fs.writeFileSync(file, fakeWasmtimeSo);
          } else {
            throw new Error(`unexpected URL: ${url}`);
          }
          return file;
        },
        cacheFile: async (source, target, tool, version) => {
          const dir = path.join(cacheRoot, tool, version);
          fs.mkdirSync(dir, { recursive: true });
          fs.copyFileSync(source, path.join(dir, target));
          cachedTools.set(`${tool}@${version}`, dir);
          return dir;
        },
      },
    };

    delete require.cache[installPath];
    const installMod = require("../lib/install");
    const origPlatform = os.platform;
    const origArch = os.arch;
    os.platform = () => "linux";
    os.arch = () => "x64";

    try {
      delete require.cache[indexPath];
      const setup = require("../index");

      // 1. Default tools (""): zero calcit_wasmtime requests or files
      inputs = {};
      outputs = {};
      addedPaths = [];
      requestedUrls = [];
      await setup();

      const expectedDylib = path.join(
        homeDir,
        ".config",
        "calcit",
        "modules",
        "calcit_wasmtime",
        "dylibs",
        "libcalcit_wasmtime.so",
      );
      assert.equal(fs.existsSync(expectedDylib), false);
      assert.equal(requestedUrls.some((u) => u.includes("calcit_wasmtime")), false);
      assert.equal(outputs.tools, "cr,caps");
      assert.equal(outputs["wasmtime-version"], "");
      assert.equal(addedPaths.length, 2);

      // 2. Explicit opt-in tools: "calcit,caps,calcit_wasmtime"
      inputs = { tools: "calcit,caps,calcit_wasmtime" };
      outputs = {};
      addedPaths = [];
      requestedUrls = [];
      await setup();

      assert.equal(fs.existsSync(expectedDylib), true);
      assert.deepEqual(fs.readFileSync(expectedDylib), fakeWasmtimeSo);
      assert.equal(outputs.tools, "calcit,caps,calcit_wasmtime");
      assert.equal(outputs["wasmtime-version"], "0.3.1");
      assert.equal(outputs["cache-hit"], "false");
      // Only calcit and caps directories are added to PATH, not the dylib cache directory
      assert.equal(addedPaths.length, 2);
      assert.equal(addedPaths.some((p) => p.includes("calcit-wasmtime-release")), false);
      assert.equal(installMod.wasmtimeTargetDylibPath({ homeDir, platform: "linux", arch: "x64" }), expectedDylib);
    } finally {
      os.platform = origPlatform;
      os.arch = origArch;
    }
  } finally {
    if (origCore) require.cache[corePath] = origCore;
    else delete require.cache[corePath];
    if (origTc) require.cache[tcPath] = origTc;
    else delete require.cache[tcPath];
    delete require.cache[installPath];
    delete require.cache[indexPath];
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (origWorkspace === undefined) delete process.env.GITHUB_WORKSPACE;
    else process.env.GITHUB_WORKSPACE = origWorkspace;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
