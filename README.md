# setup-calcit

`setup-calcit` installs the Calcit tools declared by the checked-out project. For a normal project, the
only Calcit version source is `deps.cirru`:

```cirru.no-check
{} $ :calcit-version |0.79.0
```

`:calcit-version` also accepts a SemVer requirement such as `|>=0.79.0`, `|^0.79.0`, or `"|>=0.79.0, <0.80.0"`.
When a SemVer requirement is declared and the `version` input is omitted, `setup-calcit` resolves the
highest matching non-draft release tag from `calcit-lang/calcit` GitHub Releases (skipping prereleases
unless explicitly requested in the requirement). Bare exact versions like `|0.79.0` continue to resolve
directly to that exact tag without querying the Releases API.

### Normal usage

```yml
- uses: actions/checkout@v4

- uses: calcit-lang/setup-calcit@v1.7.0
```

This downloads `calcit` for the version in `deps.cirru` and downloads the independently versioned
`caps` Linux x64 binary from the `calcit-lang/caps` GitHub release. It also creates a lightweight
`cr -> calcit` link in the Action tool directory, so an unchanged legacy workflow keeps working while it
migrates. For versions released before the rename, it downloads `cr` and exposes it as `calcit`.
New and edited commands should use `calcit`:

```yml
- run: caps --ci
- run: calcit calcit.cirru --check-only
```

The Action only installs tools. It does not install modules, format a Snapshot, run a quality gate, or
run your tests.

### Opt-in Native `defwasm-import` host plugin (`calcit_wasmtime`)

Ordinary projects do not download or install `calcit_wasmtime`. Projects whose Native `calcit` / `calcit test`
runs execute `defwasm-import` WASI Components (such as `calcit.std` `crypto`/`hash`/`date`/`compress` or
`calcit-regex`) can explicitly add `calcit_wasmtime` to `tools`:

```yml
- uses: calcit-lang/setup-calcit@v1.7.0
  with:
    deps-file: deps.cirru
    tools: calcit,caps,calcit_wasmtime
```

When `calcit_wasmtime` is requested in `tools`, `setup-calcit` downloads the matching prebuilt dynamic library
from `calcit-lang/calcit_wasmtime` (`libcalcit_wasmtime-linux-x86_64.so`, `libcalcit_wasmtime-linux-aarch64.so`,
or `libcalcit_wasmtime-darwin-aarch64.dylib`), verifies its `.sha256` checksum, caches it in the runner tool
cache, and installs it to `~/.config/calcit/modules/calcit_wasmtime/dylibs/libcalcit_wasmtime.{so,dylib}` where
`calcit` discovers it automatically.

### Inputs

- `deps-file`: project-relative path to `deps.cirru`; defaults to the workspace root. If the selected
  file does not exist, it is treated as a task without a project declaration and requires the `version`
  fallback input.
- `tools`: comma-separated tools to install; defaults to `cr,caps` for v1 compatibility, and also accepts
  `cr-wasm` and `calcit_wasmtime` (alias `wasmtime-bridge`). `cr` is a compatibility alias for the canonical
  `calcit` tool; requesting both canonical and alias names is a duplicate error. `calcit_wasmtime` is strictly
  opt-in and never installed unless listed in `tools`.
- `caps-version`: independent `calcit-caps` release; defaults to the cross-project-verified `0.3.0`.
  It does not follow `deps.cirru :calcit-version` and is cached separately.
- `wasmtime-version`: independent `calcit_wasmtime` release; defaults to `0.3.1` and is consulted only when
  `calcit_wasmtime` is requested in `tools`.
- `github-token`: optional read-only token for GitHub Release API requests (SemVer requirement resolution and download fallback) when unauthenticated API limits are an issue.
- `cr-wasm`: compatibility input that adds `cr-wasm` to `tools`.
- `version`: fallback for a task without `deps.cirru`, or an exact version override compatible with a SemVer requirement in `deps.cirru`. If both sources are exact versions, they must match.

The Action rejects malformed, duplicate, or conflicting declarations before downloading anything. A
missing selected file or a file without `:calcit-version` can use `version`; without either source it
fails with `E_SETUP_VERSION_MISSING`. It exposes `version`, `version-source`, `caps-version`,
`wasmtime-version`, `deps-file`, `tools`, and `cache-hit` as outputs.

`bundle_calcit`/`bundler` are no longer supported. The current CLI release assets (`calcit`, `caps`, `cr-wasm`)
support Linux x64 runners; standalone `tools: calcit_wasmtime` supports `linux/x64`, `linux/arm64`, and
`darwin/arm64`.
The Action caches each installed tool in the runner tool cache, so repeated setup steps in the same job
reuse it. Its `cache-hit` output is `true` only when every requested tool came from that cache. Releases
that publish `calcit-release-manifest.json` are verified against its SHA-256 and byte-size record before a
binary is cached or added to `PATH`. Older releases without that manifest remain explicitly supported in
legacy compatibility mode; the Action logs that checksum verification is unavailable rather than claiming it ran.
For a release that does publish a manifest, the Action fetches it even on a tool-cache hit: the cache is not a
trust boundary, so every executable added to `PATH` is checked against the release checksum. A manifest download
failure other than the legacy 404 therefore fails the setup instead of trusting an unverifiable cached binary.
If a release download returns HTTP 502, 503, or 504, setup can retrieve the same tagged asset through
GitHub's Release API. This path verifies GitHub's published SHA-256 and byte size before using the file.
Standalone caps is downloaded as a prebuilt Linux x64 executable and verified against the
`caps-release-manifest.json` SHA-256 and byte-size record before it is cached or added to `PATH`; setup no
longer invokes Cargo to compile it. Calcit release manifests do not own or verify caps, and a `tools: caps`
setup does not request a Calcit release manifest.

### Reusable Module CI Workflow

Calcit library repositories can call the tool-agnostic reusable workflow
`.github/workflows/check-module.yml` instead of duplicating setup, formatting, strict check, test, and
documentation steps:

```yaml
jobs:
  check:
    uses: calcit-lang/setup-calcit/.github/workflows/check-module.yml@v1.7.0
    with:
      entries: "test"
      check-format: true
      check-strict: true
      check-tests: true
      check-docs: true
```

Supported `with:` inputs:

- `calcit-version`: optional Calcit version or SemVer requirement override (defaults to `deps.cirru :calcit-version`).
- `caps-version`: standalone `calcit-caps` release version (defaults to `0.3.0`).
- `deps-file`: project-relative path to `deps.cirru` (defaults to `deps.cirru`).
- `snapshot`: project-relative path to the Calcit snapshot (defaults to `calcit.cirru`).
- `entries`: whitespace- or comma-separated entry names to execute (e.g. `default test` or `test`).
- `check-format`: run `calcit <snapshot> edit format` and fail on diff (default `true`).
- `check-strict`: run `calcit <snapshot> --check-only --all-defs` (default `true`).
- `check-tests`: run `calcit <snapshot> test` (default `false`).
- `check-docs`: run `docs format-md --check` and `docs check-md --failures-only` on `docs-files` (default `false`).
- `docs-files`: whitespace- or comma-separated Markdown files checked when `check-docs` is `true` (default `README.md`).
- `node-version`: optional Node.js version to set up when module entries or tests require Node.

### Migrating from setup-cr

GitHub Actions does not follow action-repository rename redirects. Therefore
[`calcit-lang/setup-cr`](https://github.com/calcit-lang/setup-cr) remains the
legacy Action and existing workflows do not need to change. New projects should
use `calcit-lang/setup-calcit@v1.7.0`; migrating an existing project is an explicit,
one-line replacement after its CI has passed:

```yaml
- uses: calcit-lang/setup-calcit@v1.7.0
```

The version outputs remain stable during migration, and v1 accepts the old
`tools: cr,...` spelling as an alias. Its `tools` output preserves the requested
spelling, so the v1 default remains `cr,caps`; `tools: calcit,caps` reports
`calcit,caps`. Do not depend on a repository redirect for `uses:` references.

For CI quality, entries, examples, backend tests, and consumer regression, see the Calcit documentation:

```bash
calcit docs search setup-calcit --summary
calcit docs read library-quality.md --full
```

### License

MIT
