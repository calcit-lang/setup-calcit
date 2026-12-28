const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const {
  assertSupportedPlatform,
  capsDownloadUrl,
  capsManifestUrl,
  cacheName,
  downloadCapsReleaseManifest,
  downloadReleaseManifest,
  downloadUrl,
  downloadWasmtimeSha256,
  ensureCrCompatibilityLink,
  installStandaloneCaps,
  installStandaloneWasmtime,
  installTool,
  manifestUrl,
  parseWasmtimeSha256,
  resolveCalcitReleaseVersion,
  resolveWasmtimePlatformAsset,
  standaloneCapsCacheName,
  standaloneWasmtimeCacheName,
  verifyAssetChecksum,
  wasmtimeDownloadUrl,
  wasmtimeSha256Url,
  wasmtimeTargetDylibPath,
} = require("../lib/install");

test("accepts only the released Linux x64 artifact platform", () => {
  assert.doesNotThrow(() => assertSupportedPlatform("linux", "x64"));
  assert.throws(() => assertSupportedPlatform("darwin", "arm64"), /E_SETUP_PLATFORM_UNSUPPORTED/);
  assert.throws(() => assertSupportedPlatform("linux", "arm64"), /E_SETUP_PLATFORM_UNSUPPORTED/);
});

test("uses a stable per-tool cache name and release URL", () => {
  assert.equal(cacheName("calcit"), "calcit-calcit");
  assert.equal(cacheName("caps"), "calcit-caps");
  assert.equal(standaloneCapsCacheName(), "calcit-caps-release");
  assert.equal(downloadUrl("caps", "0.14.3"), "https://github.com/calcit-lang/calcit/releases/download/0.14.3/caps");
  assert.equal(
    manifestUrl("0.14.3"),
    "https://github.com/calcit-lang/calcit/releases/download/0.14.3/calcit-release-manifest.json",
  );
  assert.equal(capsDownloadUrl("caps", "0.1.1"), "https://github.com/calcit-lang/caps/releases/download/0.1.1/caps");
  assert.equal(
    capsManifestUrl("0.1.1"),
    "https://github.com/calcit-lang/caps/releases/download/0.1.1/caps-release-manifest.json",
  );
});

test("downloads and validates the independent caps release manifest", async () => {
  const manifest = {
    schemaVersion: 1,
    version: "0.1.1",
    assets: [{ name: "caps", sha256: "a".repeat(64), size: 123 }],
  };
  const result = await downloadCapsReleaseManifest({
    version: "0.1.1",
    toolCache: {
      downloadTool: async (url) => {
        assert.equal(url, capsManifestUrl("0.1.1"));
        return "/runner/temp/caps-manifest";
      },
    },
    fileSystem: { readFileSync: () => JSON.stringify(manifest) },
  });
  assert.deepEqual(result, manifest);
});

test("rejects malformed JSON in the independent caps release manifest", async () => {
  await assert.rejects(
    downloadCapsReleaseManifest({
      version: "0.1.1",
      toolCache: { downloadTool: async () => "/runner/temp/caps-manifest" },
      fileSystem: { readFileSync: () => "not valid JSON" },
    }),
    /E_SETUP_CAPS_MANIFEST_INVALID: malformed release manifest for 0\.1\.1/,
  );
});

test("rejects a null independent caps release manifest with the documented error", async () => {
  await assert.rejects(
    downloadCapsReleaseManifest({
      version: "0.1.1",
      toolCache: { downloadTool: async () => "/runner/temp/caps-manifest" },
      fileSystem: { readFileSync: () => "null" },
    }),
    /E_SETUP_CAPS_MANIFEST_INVALID: malformed release manifest for 0\.1\.1/,
  );
});

test("rejects an independent caps manifest that omits the binary", async () => {
  await assert.rejects(
    downloadCapsReleaseManifest({
      version: "0.1.1",
      toolCache: { downloadTool: async () => "/runner/temp/caps-manifest" },
      fileSystem: { readFileSync: () => JSON.stringify({ schemaVersion: 1, version: "0.1.1", assets: [] }) },
    }).then((manifest) => verifyAssetChecksum({ downloaded: "/runner/temp/caps", assetName: "caps", manifest })),
    /E_SETUP_MANIFEST_ASSET_MISSING/,
  );
});

test("verifies a downloaded tool against its release manifest before caching", () => {
  const content = Buffer.from("calcit binary");
  const manifest = {
    schemaVersion: 1,
    version: "0.14.3",
    assets: [
      {
        name: "calcit",
        sha256: createHash("sha256").update(content).digest("hex"),
        size: content.length,
      },
    ],
  };
  const fileSystem = { readFileSync: () => content };
  assert.doesNotThrow(() => verifyAssetChecksum({ downloaded: "/runner/temp/calcit", assetName: "calcit", manifest, fileSystem }));
  assert.throws(
    () => verifyAssetChecksum({ downloaded: "/runner/temp/calcit", assetName: "caps", manifest, fileSystem }),
    /E_SETUP_MANIFEST_ASSET_MISSING/,
  );
  assert.throws(
    () => verifyAssetChecksum({ downloaded: "/runner/temp/calcit", assetName: "calcit", manifest: { ...manifest, assets: [{ ...manifest.assets[0], size: 1 }] }, fileSystem }),
    /E_SETUP_CHECKSUM_MISMATCH/,
  );
});

test("keeps releases without a manifest in explicit legacy compatibility mode", async () => {
  const messages = [];
  const manifest = await downloadReleaseManifest({
    version: "0.14.3",
    toolCache: { downloadTool: async () => Promise.reject({ statusCode: 404 }) },
    info: (message) => messages.push(message),
  });
  assert.equal(manifest, null);
  assert.match(messages[0], /no checksum manifest/);
});

test("reports malformed manifest JSON with the setup error prefix", async () => {
  await assert.rejects(
    downloadReleaseManifest({
      version: "0.14.3",
      toolCache: { downloadTool: async () => "/runner/temp/manifest" },
      fileSystem: { readFileSync: () => "not valid JSON" },
    }),
    /E_SETUP_MANIFEST_INVALID: malformed release manifest for 0\.14\.3/,
  );
});

test("rejects manifest assets with an invalid size", async () => {
  const manifest = JSON.stringify({
    schemaVersion: 1,
    version: "0.14.3",
    assets: [{ name: "calcit", sha256: "a".repeat(64), size: -1 }],
  });
  await assert.rejects(
    downloadReleaseManifest({
      version: "0.14.3",
      toolCache: { downloadTool: async () => "/runner/temp/manifest" },
      fileSystem: { readFileSync: () => manifest },
    }),
    /E_SETUP_MANIFEST_INVALID: malformed asset record/,
  );
});

test("restores a cached tool without downloading it", async () => {
  const result = await installTool({
    bin: "calcit",
    version: "0.14.3",
    toolCache: {
      find: (tool, version) => {
        assert.equal(tool, "calcit-calcit");
        assert.equal(version, "0.14.3");
        return "/runner/tool-cache/calcit-calcit/0.14.3/x64";
      },
      downloadTool: () => assert.fail("a cache hit must not download"),
      cacheFile: () => assert.fail("a cache hit must not cache"),
    },
  });
  assert.deepEqual(result, {
    bin: "calcit",
    executable: "/runner/tool-cache/calcit-calcit/0.14.3/x64/calcit",
    installDir: "/runner/tool-cache/calcit-calcit/0.14.3/x64",
    cacheHit: true,
  });
});

test("downloads the manifest-verified Calcit binary through GitHub's asset API after HTTP 504", async () => {
  const version = "0.38.0";
  const releaseApi = "https://api.github.com/repos/calcit-lang/calcit/releases";
  const content = Buffer.from("calcit binary");
  const manifest = {
    version,
    assets: [{ name: "calcit", sha256: createHash("sha256").update(content).digest("hex"), size: content.length }],
  };
  const expectedDigest = `sha256:${manifest.assets[0].sha256}`;
  const apiAsset = { name: "calcit", id: 123, size: content.length, digest: expectedDigest };
  let expectedAuth;
  const calls = [];
  const toolCache = {
    find: () => "",
    downloadTool: async (url, _destination, auth, headers) => {
      calls.push(url);
      if (url === downloadUrl("calcit", version)) {
        assert.equal(auth, undefined);
        throw { httpStatusCode: 504 };
      }
      assert.equal(auth, expectedAuth);
      if (url === `${releaseApi}/tags/${version}`) {
        return "/runner/temp/release";
      }
      assert.equal(url, `${releaseApi}/assets/123`);
      assert.equal(headers.accept, "application/octet-stream");
      return "/runner/temp/asset";
    },
    cacheFile: async (downloaded) => {
      assert.equal(downloaded, "/runner/temp/asset");
      return "/runner/cache";
    },
  };
  const fileSystem = {
    readFileSync: (filename) => filename === "/runner/temp/release"
      ? JSON.stringify({ tag_name: version, assets: [apiAsset] })
      : content,
    chmodSync: () => {},
  };
  const result = await installTool({ bin: "calcit", version, toolCache, manifest, fileSystem });
  assert.equal(result.executable, "/runner/cache/calcit");
  assert.deepEqual(calls, [downloadUrl("calcit", version), `${releaseApi}/tags/${version}`, `${releaseApi}/assets/123`]);

  expectedAuth = "Bearer test-token";
  await installTool({ bin: "calcit", version, toolCache, manifest, fileSystem, apiToken: "test-token" });
  expectedAuth = undefined;

  const mismatched = { ...manifest, assets: [{ ...manifest.assets[0], sha256: "0".repeat(64) }] };
  toolCache.cacheFile = () => assert.fail("a failed checksum must not reach the cache");
  await assert.rejects(installTool({ bin: "calcit", version, toolCache, manifest: mismatched, fileSystem }), /E_SETUP_CHECKSUM_MISMATCH/);
  apiAsset.digest = `sha256:${"0".repeat(64)}`;
  await assert.rejects(installTool({ bin: "calcit", version, toolCache, manifest, fileSystem }), /E_SETUP_RELEASE_ASSET_API:.*E_SETUP_CHECKSUM_MISMATCH/);
  apiAsset.digest = expectedDigest;
  apiAsset.size += 1;
  await assert.rejects(installTool({ bin: "calcit", version, toolCache, manifest, fileSystem }), /E_SETUP_RELEASE_ASSET_API:.*E_SETUP_CHECKSUM_MISMATCH/);
});

test("verifies a cached tool before adding it to PATH", async () => {
  const content = Buffer.from("cached calcit");
  const manifest = {
    schemaVersion: 1,
    version: "0.14.3",
    assets: [{ name: "calcit", sha256: createHash("sha256").update(content).digest("hex"), size: content.length }],
  };
  const result = await installTool({
    bin: "calcit",
    version: "0.14.3",
    manifest,
    toolCache: {
      find: () => "/runner/tool-cache/calcit-calcit/0.14.3/x64",
      downloadTool: () => assert.fail("a cache hit must not download the tool"),
      cacheFile: () => assert.fail("a cache hit must not cache"),
    },
    fileSystem: { readFileSync: () => content },
  });
  assert.equal(result.cacheHit, true);
  await assert.rejects(
    installTool({
      bin: "calcit",
      version: "0.14.3",
      manifest: { ...manifest, assets: [{ ...manifest.assets[0], size: 1 }] },
      toolCache: { find: () => "/runner/tool-cache/calcit-calcit/0.14.3/x64" },
      fileSystem: { readFileSync: () => content },
    }),
    /E_SETUP_CHECKSUM_MISMATCH/,
  );
});

test("downloads, caches, and marks a fresh tool executable", async () => {
  const chmodCalls = [];
  const result = await installTool({
    bin: "caps",
    version: "0.14.3",
    toolCache: {
      find: () => "",
      downloadTool: async (url) => {
        assert.equal(url, downloadUrl("caps", "0.14.3"));
        return "/runner/temp/download";
      },
      cacheFile: async (source, target, tool, version) => {
        assert.equal(source, "/runner/temp/download");
        assert.equal(target, "caps");
        assert.equal(tool, "calcit-caps");
        assert.equal(version, "0.14.3");
        return "/runner/tool-cache/calcit-caps/0.14.3/x64";
      },
    },
    fileSystem: { chmodSync: (file, mode) => chmodCalls.push([file, mode]) },
  });
  assert.equal(result.cacheHit, false);
  assert.equal(result.executable, "/runner/tool-cache/calcit-caps/0.14.3/x64/caps");
  assert.deepEqual(chmodCalls, [[result.executable, 0o755]]);
});

test("restores the independent caps release from its own versioned cache", async () => {
  const content = Buffer.from("cached caps");
  const manifest = {
    schemaVersion: 1,
    version: "0.1.1",
    assets: [{ name: "caps", sha256: createHash("sha256").update(content).digest("hex"), size: content.length }],
  };
  const result = await installStandaloneCaps({
    version: "0.1.1",
    manifest,
    toolCache: {
      find: (tool, version) => {
        assert.equal(tool, "calcit-caps-release");
        assert.equal(version, "0.1.1");
        return "/runner/tool-cache/calcit-caps-release/0.1.1/x64";
      },
      downloadTool: () => assert.fail("a cache hit must not download the binary"),
      cacheFile: () => assert.fail("a cache hit must not cache"),
    },
    fileSystem: { readFileSync: () => content },
  });
  assert.deepEqual(result, {
    bin: "caps",
    executable: "/runner/tool-cache/calcit-caps-release/0.1.1/x64/caps",
    installDir: "/runner/tool-cache/calcit-caps-release/0.1.1/x64",
    cacheHit: true,
  });
});

test("downloads, verifies, and caches the independent caps release binary", async () => {
  const calls = [];
  const content = Buffer.from("downloaded caps");
  const manifest = {
    schemaVersion: 1,
    version: "0.1.1",
    assets: [{ name: "caps", sha256: createHash("sha256").update(content).digest("hex"), size: content.length }],
  };
  const result = await installStandaloneCaps({
    version: "0.1.1",
    manifest,
    toolCache: {
      find: () => "",
      downloadTool: async (url) => {
        calls.push(["download", url]);
        return "/runner/temp/caps";
      },
      cacheFile: async (source, target, tool, version) => {
        calls.push(["cache", source, target, tool, version]);
        return "/runner/tool-cache/calcit-caps-release/0.1.1/x64";
      },
    },
    fileSystem: {
      readFileSync: (file) => {
        assert.equal(file, "/runner/temp/caps");
        return content;
      },
      chmodSync: (file, mode) => calls.push(["chmod", file, mode]),
    },
  });

  assert.deepEqual(calls, [
    ["download", capsDownloadUrl("caps", "0.1.1")],
    ["cache", "/runner/temp/caps", "caps", "calcit-caps-release", "0.1.1"],
    ["chmod", "/runner/tool-cache/calcit-caps-release/0.1.1/x64/caps", 0o755],
  ]);
  assert.deepEqual(result, {
    bin: "caps",
    executable: "/runner/tool-cache/calcit-caps-release/0.1.1/x64/caps",
    installDir: "/runner/tool-cache/calcit-caps-release/0.1.1/x64",
    cacheHit: false,
  });
});

test("rejects an independent caps binary with a mismatched checksum", async () => {
  await assert.rejects(
    installStandaloneCaps({
      version: "0.1.1",
      manifest: {
        schemaVersion: 1,
        version: "0.1.1",
        assets: [{ name: "caps", sha256: "a".repeat(64), size: 1 }],
      },
      toolCache: {
        find: () => "",
        downloadTool: async () => "/runner/temp/caps",
        cacheFile: () => assert.fail("a mismatched executable must not be cached"),
      },
      fileSystem: { readFileSync: () => Buffer.from("not the published caps") },
    }),
    /E_SETUP_CHECKSUM_MISMATCH/,
  );
});

test("falls back to the legacy cr release asset when calcit is unavailable", async () => {
  const urls = [];
  const result = await installTool({
    bin: "calcit",
    version: "0.14.3",
    toolCache: {
      find: () => "",
      downloadTool: async (url) => {
        urls.push(url);
        if (url.endsWith("/calcit")) {
          throw { httpStatusCode: 404 };
        }
        return "/runner/temp/legacy-cr";
      },
      cacheFile: async (source, target, tool, version) => {
        assert.equal(source, "/runner/temp/legacy-cr");
        assert.equal(target, "calcit");
        assert.equal(tool, "calcit-calcit");
        assert.equal(version, "0.14.3");
        return "/runner/tool-cache/calcit-calcit/0.14.3/x64";
      },
    },
    fileSystem: { chmodSync: () => {} },
  });
  assert.deepEqual(urls, [downloadUrl("calcit", "0.14.3"), downloadUrl("cr", "0.14.3")]);
  assert.equal(result.executable, "/runner/tool-cache/calcit-calcit/0.14.3/x64/calcit");
});

test("propagates non-transient Calcit download failures without a legacy fallback", async () => {
  const urls = [];
  const failure = { httpStatusCode: 403 };

  await assert.rejects(
    installTool({
      bin: "calcit",
      version: "0.14.3",
      toolCache: {
        find: () => "",
        downloadTool: async (url) => {
          urls.push(url);
          throw failure;
        },
        cacheFile: () => assert.fail("a failed download must not be cached"),
      },
    }),
    (error) => error === failure,
  );
  assert.deepEqual(urls, [downloadUrl("calcit", "0.14.3")]);
});

test("adds a relative cr compatibility link next to calcit", () => {
  const calls = [];
  const compatibilityPath = ensureCrCompatibilityLink(
    { executable: "/runner/tool-cache/calcit-calcit/0.14.3/x64/calcit", installDir: "/runner/tool-cache/calcit-calcit/0.14.3/x64" },
    {
      existsSync: () => false,
      symlinkSync: (...args) => calls.push(args),
      copyFileSync: () => assert.fail("symlink should succeed"),
      chmodSync: () => assert.fail("symlink should not need chmod"),
    },
  );
  assert.equal(compatibilityPath, "/runner/tool-cache/calcit-calcit/0.14.3/x64/cr");
  assert.deepEqual(calls, [["calcit", compatibilityPath]]);
});

test("copies calcit only when a compatibility link cannot be created", () => {
  const calls = [];
  ensureCrCompatibilityLink(
    { executable: "/runner/tool-cache/calcit-calcit/0.14.3/x64/calcit", installDir: "/runner/tool-cache/calcit-calcit/0.14.3/x64" },
    {
      existsSync: () => false,
      symlinkSync: () => {
        throw new Error("link unavailable");
      },
      copyFileSync: (...args) => calls.push(["copy", ...args]),
      chmodSync: (...args) => calls.push(["chmod", ...args]),
    },
  );
  assert.deepEqual(calls, [
    ["copy", "/runner/tool-cache/calcit-calcit/0.14.3/x64/calcit", "/runner/tool-cache/calcit-calcit/0.14.3/x64/cr"],
    ["chmod", "/runner/tool-cache/calcit-calcit/0.14.3/x64/cr", 0o755],
  ]);
});

test("resolves the highest matching Calcit release from GitHub Releases API", async () => {
  const calls = [];
  const messages = [];
  const releases = [
    { tag_name: "0.80.0-rc.1", draft: false, prerelease: true },
    { tag_name: "0.79.2", draft: false, prerelease: false },
    { tag_name: "0.79.0", draft: false, prerelease: false },
    { tag_name: "0.78.4", draft: false, prerelease: false },
  ];
  const resolved = await resolveCalcitReleaseVersion({
    requirement: "^0.79.0",
    apiToken: "gh-token",
    info: (msg) => messages.push(msg),
    toolCache: {
      downloadTool: async (url, _dest, auth, headers) => {
        calls.push({ url, auth, headers });
        return "/runner/temp/releases.json";
      },
    },
    fileSystem: {
      readFileSync: () => JSON.stringify(releases),
    },
  });

  assert.equal(resolved, "0.79.2");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/calcit-lang/calcit/releases?per_page=100&page=1");
  assert.equal(calls[0].auth, "Bearer gh-token");
  assert.equal(calls[0].headers.accept, "application/vnd.github+json");
  assert.match(messages[0], /0\.79\.2/);
});

test("fails with E_SETUP_VERSION_NO_MATCH when no Calcit release satisfies the requirement", async () => {
  await assert.rejects(
    resolveCalcitReleaseVersion({
      requirement: ">=9.0.0",
      toolCache: {
        downloadTool: async () => "/runner/temp/releases.json",
      },
      fileSystem: {
        readFileSync: () => JSON.stringify([{ tag_name: "0.79.0", draft: false, prerelease: false }]),
      },
    }),
    /E_SETUP_VERSION_NO_MATCH: no released calcit version satisfies '>=9\.0\.0'/,
  );
});

test("fails with E_SETUP_RELEASES_FETCH when GitHub Releases API cannot be read", async () => {
  await assert.rejects(
    resolveCalcitReleaseVersion({
      requirement: ">=0.79.0",
      toolCache: {
        downloadTool: async () => {
          throw new Error("HTTP 403 rate limit exceeded");
        },
      },
    }),
    /E_SETUP_RELEASES_FETCH:.*rate limit/,
  );
});

test("resolves platform assets and zero-config discovery paths for opt-in calcit_wasmtime", () => {
  assert.equal(standaloneWasmtimeCacheName(), "calcit-wasmtime-release");
  assert.deepEqual(resolveWasmtimePlatformAsset("linux", "x64"), {
    assetName: "libcalcit_wasmtime-linux-x86_64.so",
    dylibName: "libcalcit_wasmtime.so",
  });
  assert.deepEqual(resolveWasmtimePlatformAsset("linux", "arm64"), {
    assetName: "libcalcit_wasmtime-linux-aarch64.so",
    dylibName: "libcalcit_wasmtime.so",
  });
  assert.deepEqual(resolveWasmtimePlatformAsset("darwin", "arm64"), {
    assetName: "libcalcit_wasmtime-darwin-aarch64.dylib",
    dylibName: "libcalcit_wasmtime.dylib",
  });
  assert.throws(() => resolveWasmtimePlatformAsset("darwin", "x64"), /E_SETUP_PLATFORM_UNSUPPORTED/);
  assert.throws(() => resolveWasmtimePlatformAsset("win32", "x64"), /E_SETUP_PLATFORM_UNSUPPORTED/);

  assert.doesNotThrow(() => assertSupportedPlatform("darwin", "arm64", ["calcit_wasmtime"]));
  assert.doesNotThrow(() => assertSupportedPlatform("linux", "arm64", ["calcit_wasmtime"]));
  assert.throws(
    () => assertSupportedPlatform("darwin", "arm64", ["calcit", "caps", "calcit_wasmtime"]),
    /E_SETUP_PLATFORM_UNSUPPORTED/,
  );

  assert.equal(
    wasmtimeTargetDylibPath({ homeDir: "/home/runner", platform: "linux", arch: "x64" }),
    "/home/runner/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.so",
  );
  assert.equal(
    wasmtimeTargetDylibPath({ homeDir: "/home/runner", platform: "linux", arch: "arm64" }),
    "/home/runner/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.so",
  );
  assert.equal(
    wasmtimeTargetDylibPath({ homeDir: "/Users/runner", platform: "darwin", arch: "arm64" }),
    "/Users/runner/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.dylib",
  );
  assert.equal(
    wasmtimeDownloadUrl("libcalcit_wasmtime-linux-x86_64.so", "0.3.1"),
    "https://github.com/calcit-lang/calcit_wasmtime/releases/download/0.3.1/libcalcit_wasmtime-linux-x86_64.so",
  );
  assert.equal(
    wasmtimeSha256Url("libcalcit_wasmtime-linux-x86_64.so", "0.3.1"),
    "https://github.com/calcit-lang/calcit_wasmtime/releases/download/0.3.1/libcalcit_wasmtime-linux-x86_64.so.sha256",
  );
});

test("parses and validates calcit_wasmtime .sha256 sidecar files", async () => {
  const hash = "b".repeat(64);
  assert.equal(
    parseWasmtimeSha256(`${hash}  libcalcit_wasmtime-linux-x86_64.so\n`, "libcalcit_wasmtime-linux-x86_64.so", "0.3.1"),
    hash,
  );
  assert.equal(
    parseWasmtimeSha256(`${hash.toUpperCase()} *libcalcit_wasmtime-darwin-aarch64.dylib`, "libcalcit_wasmtime-darwin-aarch64.dylib", "0.3.1"),
    hash,
  );
  assert.equal(parseWasmtimeSha256(hash, "libcalcit_wasmtime-linux-x86_64.so", "0.3.1"), hash);
  assert.throws(
    () => parseWasmtimeSha256("not-a-sha256", "libcalcit_wasmtime-linux-x86_64.so", "0.3.1"),
    /E_SETUP_WASMTIME_CHECKSUM_INVALID/,
  );
  assert.throws(
    () => parseWasmtimeSha256(`${hash}  wrong-file.so`, "libcalcit_wasmtime-linux-x86_64.so", "0.3.1"),
    /E_SETUP_WASMTIME_CHECKSUM_INVALID/,
  );

  const downloadedSha = await downloadWasmtimeSha256({
    assetName: "libcalcit_wasmtime-linux-x86_64.so",
    version: "0.3.1",
    toolCache: {
      downloadTool: async (url) => {
        assert.equal(url, wasmtimeSha256Url("libcalcit_wasmtime-linux-x86_64.so", "0.3.1"));
        return "/runner/temp/wasmtime.sha256";
      },
    },
    fileSystem: {
      readFileSync: () => `${hash}  libcalcit_wasmtime-linux-x86_64.so\n`,
    },
  });
  assert.equal(downloadedSha, hash);
});

test("downloads, verifies .sha256, caches, and installs calcit_wasmtime into ~/.config/calcit/modules/calcit_wasmtime/dylibs", async () => {
  const calls = [];
  const dylibBytes = Buffer.from("ELF-prebuilt-calcit-wasmtime");
  const sha = createHash("sha256").update(dylibBytes).digest("hex");
  const assetName = "libcalcit_wasmtime-linux-x86_64.so";
  const result = await installStandaloneWasmtime({
    version: "0.3.1",
    platform: "linux",
    arch: "x64",
    homeDir: "/home/runner",
    toolCache: {
      find: (tool, version) => {
        calls.push(["find", tool, version]);
        return "";
      },
      downloadTool: async (url) => {
        calls.push(["download", url]);
        return url.endsWith(".sha256") ? "/runner/temp/dylib.sha256" : "/runner/temp/dylib.so";
      },
      cacheFile: async (source, target, tool, version) => {
        calls.push(["cache", source, target, tool, version]);
        return "/runner/tool-cache/calcit-wasmtime-release/0.3.1/x64";
      },
    },
    fileSystem: {
      readFileSync: (file) =>
        file === "/runner/temp/dylib.sha256" ? `${sha}  ${assetName}\n` : dylibBytes,
      mkdirSync: (dir, opts) => calls.push(["mkdir", dir, opts]),
      copyFileSync: (src, dest) => calls.push(["copy", src, dest]),
      chmodSync: (file, mode) => calls.push(["chmod", file, mode]),
    },
  });

  const expectedTarget = "/home/runner/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.so";
  assert.deepEqual(calls, [
    ["download", wasmtimeSha256Url(assetName, "0.3.1")],
    ["find", "calcit-wasmtime-release", "0.3.1"],
    ["download", wasmtimeDownloadUrl(assetName, "0.3.1")],
    ["cache", "/runner/temp/dylib.so", assetName, "calcit-wasmtime-release", "0.3.1"],
    ["mkdir", "/home/runner/.config/calcit/modules/calcit_wasmtime/dylibs", { recursive: true }],
    ["copy", `/runner/tool-cache/calcit-wasmtime-release/0.3.1/x64/${assetName}`, expectedTarget],
    ["chmod", expectedTarget, 0o755],
  ]);
  assert.deepEqual(result, {
    bin: "calcit_wasmtime",
    assetName,
    dylibName: "libcalcit_wasmtime.so",
    executable: expectedTarget,
    targetPath: expectedTarget,
    installDir: "/runner/tool-cache/calcit-wasmtime-release/0.3.1/x64",
    cacheHit: false,
    addToPath: false,
  });
});

test("restores calcit_wasmtime from tool-cache after verifying .sha256 and copies to macOS dylib discovery path", async () => {
  const calls = [];
  const dylibBytes = Buffer.from("MachO-prebuilt-calcit-wasmtime");
  const sha = createHash("sha256").update(dylibBytes).digest("hex");
  const assetName = "libcalcit_wasmtime-darwin-aarch64.dylib";
  const cachedDir = "/runner/tool-cache/calcit-wasmtime-release/0.3.1/arm64";
  const expectedTarget = "/Users/runner/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.dylib";

  const result = await installStandaloneWasmtime({
    version: "0.3.1",
    platform: "darwin",
    arch: "arm64",
    homeDir: "/Users/runner",
    toolCache: {
      find: (tool, version) => {
        assert.equal(tool, "calcit-wasmtime-release");
        assert.equal(version, "0.3.1");
        return cachedDir;
      },
      downloadTool: async (url) => {
        assert.equal(url, wasmtimeSha256Url(assetName, "0.3.1"));
        return "/runner/temp/dylib.sha256";
      },
      cacheFile: () => assert.fail("a cache hit must not re-cache the dylib"),
    },
    fileSystem: {
      readFileSync: (file) =>
        file === "/runner/temp/dylib.sha256" ? `${sha}  ${assetName}\n` : dylibBytes,
      mkdirSync: (dir, opts) => calls.push(["mkdir", dir, opts]),
      copyFileSync: (src, dest) => calls.push(["copy", src, dest]),
      chmodSync: (file, mode) => calls.push(["chmod", file, mode]),
    },
  });

  assert.equal(result.cacheHit, true);
  assert.equal(result.addToPath, false);
  assert.equal(result.targetPath, expectedTarget);
  assert.deepEqual(calls, [
    ["mkdir", "/Users/runner/.config/calcit/modules/calcit_wasmtime/dylibs", { recursive: true }],
    ["copy", `${cachedDir}/${assetName}`, expectedTarget],
    ["chmod", expectedTarget, 0o755],
  ]);
});

test("rejects calcit_wasmtime dylib with a mismatched .sha256 before caching or installing", async () => {
  const assetName = "libcalcit_wasmtime-linux-x86_64.so";
  await assert.rejects(
    installStandaloneWasmtime({
      version: "0.3.1",
      platform: "linux",
      arch: "x64",
      homeDir: "/home/runner",
      toolCache: {
        find: () => "",
        downloadTool: async (url) => (url.endsWith(".sha256") ? "/runner/temp/dylib.sha256" : "/runner/temp/dylib.so"),
        cacheFile: () => assert.fail("a mismatched dylib must not be cached"),
      },
      fileSystem: {
        readFileSync: (file) =>
          file === "/runner/temp/dylib.sha256" ? `${"0".repeat(64)}  ${assetName}\n` : Buffer.from("tampered"),
        mkdirSync: () => assert.fail("a mismatched dylib must not create target dirs"),
        copyFileSync: () => assert.fail("a mismatched dylib must not be installed"),
        chmodSync: () => {},
      },
    }),
    /E_SETUP_CHECKSUM_MISMATCH/,
  );
});
