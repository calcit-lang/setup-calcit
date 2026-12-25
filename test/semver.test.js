const test = require("node:test");
const assert = require("node:assert/strict");

const {
  compareSemver,
  isExactSemver,
  isSemverRequirement,
  satisfiesRequirement,
  selectHighestMatchingRelease,
} = require("../lib/semver");

test("distinguishes exact SemVer versions from SemVer requirements", () => {
  assert.equal(isExactSemver("0.79.0"), true);
  assert.equal(isExactSemver("0.79.0-rc.1"), true);
  assert.equal(isExactSemver(">=0.79.0"), false);
  assert.equal(isExactSemver("^0.79.0"), false);

  assert.equal(isSemverRequirement(">=0.79.0"), true);
  assert.equal(isSemverRequirement("^0.79.0"), true);
  assert.equal(isSemverRequirement(">=0.79.0, <0.80.0"), true);
  assert.equal(isSemverRequirement("~0.79.0"), true);
  assert.equal(isSemverRequirement("=0.79.0"), true);
  assert.equal(isSemverRequirement("0.79.0"), false);
  assert.equal(isSemverRequirement(">=0.79.0,"), false);
  assert.equal(isSemverRequirement(">=main"), false);
});

test("compares SemVer precedence including prereleases", () => {
  assert.equal(compareSemver("0.79.0", "0.79.0"), 0);
  assert.equal(compareSemver("0.79.1", "0.79.0"), 1);
  assert.equal(compareSemver("0.79.0", "0.80.0"), -1);
  assert.equal(compareSemver("0.79.0", "0.79.0-rc.1"), 1);
  assert.equal(compareSemver("0.79.0-rc.2", "0.79.0-rc.1"), 1);
  assert.equal(compareSemver("0.79.0-rc.10", "0.79.0-rc.2"), 1);
  assert.equal(compareSemver("0.79.0-alpha.1", "0.79.0-alpha"), 1);
});

test("matches >=, ^, ~, and compound ranges", () => {
  assert.equal(satisfiesRequirement("0.79.0", ">=0.79.0"), true);
  assert.equal(satisfiesRequirement("0.80.1", ">=0.79.0"), true);
  assert.equal(satisfiesRequirement("0.78.9", ">=0.79.0"), false);

  assert.equal(satisfiesRequirement("0.79.0", "^0.79.0"), true);
  assert.equal(satisfiesRequirement("0.79.5", "^0.79.0"), true);
  assert.equal(satisfiesRequirement("0.80.0", "^0.79.0"), false);
  assert.equal(satisfiesRequirement("0.78.9", "^0.79.0"), false);

  assert.equal(satisfiesRequirement("1.2.3", "^1.2.3"), true);
  assert.equal(satisfiesRequirement("1.9.9", "^1.2.3"), true);
  assert.equal(satisfiesRequirement("2.0.0", "^1.2.3"), false);

  assert.equal(satisfiesRequirement("0.0.3", "^0.0.3"), true);
  assert.equal(satisfiesRequirement("0.0.4", "^0.0.3"), false);

  assert.equal(satisfiesRequirement("0.79.2", "~0.79.1"), true);
  assert.equal(satisfiesRequirement("0.80.0", "~0.79.1"), false);

  assert.equal(satisfiesRequirement("0.79.0", ">=0.79.0, <0.80.0"), true);
  assert.equal(satisfiesRequirement("0.79.9", ">=0.79.0, <0.80.0"), true);
  assert.equal(satisfiesRequirement("0.80.0", ">=0.79.0, <0.80.0"), false);
  assert.equal(satisfiesRequirement("0.78.9", ">=0.79.0, <0.80.0"), false);
});

test("skips prereleases and drafts unless prerelease is explicitly requested", () => {
  const releases = [
    { tag_name: "0.80.0", draft: true, prerelease: false },
    { tag_name: "0.80.0-rc.1", draft: false, prerelease: true },
    { tag_name: "0.79.3", draft: false, prerelease: true },
    { tag_name: "0.79.2", draft: false, prerelease: false },
    { tag_name: "0.79.0", draft: false, prerelease: false },
    { tag_name: "0.78.5", draft: false, prerelease: false },
    { tag_name: "nightly", draft: false, prerelease: true },
  ];

  assert.equal(selectHighestMatchingRelease(releases, ">=0.79.0"), "0.79.2");
  assert.equal(selectHighestMatchingRelease(releases, "^0.79.0"), "0.79.2");
  assert.equal(selectHighestMatchingRelease(releases, ">=0.79.0, <0.80.0"), "0.79.2");
  assert.equal(selectHighestMatchingRelease(releases, ">=0.80.0-rc.1"), "0.80.0-rc.1");
  assert.equal(selectHighestMatchingRelease(releases, ">=0.99.0"), null);

  const preOnly = [
    { tag_name: "0.79.1-rc.1", draft: false, prerelease: true },
    { tag_name: "0.79.0-rc.2", draft: false, prerelease: true },
    { tag_name: "0.79.0-rc.1", draft: false, prerelease: true },
  ];
  assert.equal(selectHighestMatchingRelease(preOnly, ">=0.79.0-rc.1, <0.80.0"), "0.79.0-rc.2");
});
