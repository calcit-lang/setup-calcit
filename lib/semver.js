const SEMVER_IDENTIFIER = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const SEMVER_PATTERN = new RegExp(
  `^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${SEMVER_IDENTIFIER}(?:\\.${SEMVER_IDENTIFIER})*))?(?:\\+([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`,
);
const COMPARATOR_PATTERN = /^(>=|>|<=|<|=|\^|~)\s*(.+)$/;
const NUMERIC_IDENTIFIER = /^\d+$/;

function parseSemver(input) {
  if (typeof input !== "string") {
    return null;
  }
  const match = SEMVER_PATTERN.exec(input);
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
    build: match[5] || null,
    raw: input,
  };
}

function isExactSemver(input) {
  return parseSemver(input) !== null;
}

function compareIdentifiers(a, b) {
  const aNum = NUMERIC_IDENTIFIER.test(a);
  const bNum = NUMERIC_IDENTIFIER.test(b);
  if (aNum && bNum) {
    return Math.sign(Number(a) - Number(b));
  }
  if (aNum) {
    return -1;
  }
  if (bNum) {
    return 1;
  }
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compareSemver(a, b) {
  const left = typeof a === "string" ? parseSemver(a) : a;
  const right = typeof b === "string" ? parseSemver(b) : b;
  if (!left || !right) {
    throw new Error("E_SETUP_VERSION_INVALID: cannot compare non-SemVer values");
  }
  if (left.major !== right.major) {
    return Math.sign(left.major - right.major);
  }
  if (left.minor !== right.minor) {
    return Math.sign(left.minor - right.minor);
  }
  if (left.patch !== right.patch) {
    return Math.sign(left.patch - right.patch);
  }
  const leftHasPre = left.prerelease.length > 0;
  const rightHasPre = right.prerelease.length > 0;
  if (!leftHasPre && !rightHasPre) {
    return 0;
  }
  if (!leftHasPre) {
    return 1;
  }
  if (!rightHasPre) {
    return -1;
  }
  const len = Math.min(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const cmp = compareIdentifiers(left.prerelease[i], right.prerelease[i]);
    if (cmp !== 0) {
      return cmp;
    }
  }
  return Math.sign(left.prerelease.length - right.prerelease.length);
}

function parseRequirement(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(",");
  const comparators = [];
  for (const part of parts) {
    const segment = part.trim();
    if (!segment) {
      return null;
    }
    const match = COMPARATOR_PATTERN.exec(segment);
    if (!match) {
      return null;
    }
    const op = match[1];
    const version = parseSemver(match[2].trim());
    if (!version) {
      return null;
    }
    comparators.push({ op, version });
  }
  return comparators.length > 0 ? comparators : null;
}

function isSemverRequirement(raw) {
  return parseRequirement(raw) !== null;
}

function satisfiesComparator(candidate, comparator) {
  const { op, version } = comparator;
  const cmp = compareSemver(candidate, version);
  switch (op) {
    case "=":
      return cmp === 0;
    case ">=":
      return cmp >= 0;
    case ">":
      return cmp > 0;
    case "<=":
      return cmp <= 0;
    case "<":
      return cmp < 0;
    case "^":
      if (cmp < 0) {
        return false;
      }
      if (version.major > 0) {
        return candidate.major < version.major + 1;
      }
      if (version.minor > 0) {
        return candidate.major === 0 && candidate.minor < version.minor + 1;
      }
      return candidate.major === 0 && candidate.minor === 0 && candidate.patch < version.patch + 1;
    case "~":
      return cmp >= 0 && candidate.major === version.major && candidate.minor === version.minor;
    default:
      return false;
  }
}

function satisfiesRequirement(candidateStr, requirementStr, { isPrerelease = false } = {}) {
  const candidate = parseSemver(candidateStr);
  if (!candidate) {
    return false;
  }
  const comparators = parseRequirement(requirementStr);
  if (!comparators) {
    return false;
  }
  const candidateIsPrerelease = isPrerelease || candidate.prerelease.length > 0;
  if (candidateIsPrerelease) {
    const allowedByPrerelease = comparators.some(
      (c) =>
        c.version.prerelease.length > 0 &&
        c.version.major === candidate.major &&
        c.version.minor === candidate.minor &&
        c.version.patch === candidate.patch,
    );
    if (!allowedByPrerelease) {
      return false;
    }
  }
  return comparators.every((comparator) => satisfiesComparator(candidate, comparator));
}

function selectHighestMatchingRelease(releases, requirementStr) {
  if (!Array.isArray(releases)) {
    return null;
  }
  let best = null;
  for (const release of releases) {
    if (!release || release.draft === true || typeof release.tag_name !== "string") {
      continue;
    }
    const tag = release.tag_name;
    if (!satisfiesRequirement(tag, requirementStr, { isPrerelease: Boolean(release.prerelease) })) {
      continue;
    }
    const parsed = parseSemver(tag);
    if (!best || compareSemver(parsed, best.parsed) > 0) {
      best = { tag, parsed };
    }
  }
  return best ? best.tag : null;
}

module.exports = {
  compareSemver,
  isExactSemver,
  isSemverRequirement,
  parseRequirement,
  parseSemver,
  satisfiesRequirement,
  selectHighestMatchingRelease,
};
