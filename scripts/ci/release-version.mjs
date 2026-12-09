const stableTagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

export function parseVersion(version) {
  const match = semverPattern.exec(version ?? '');
  if (!match) return null;
  const prerelease = match[4] ? match[4].split('.') : [];
  if (
    prerelease.some(
      (part) => /^\d+$/.test(part) && !/^(0|[1-9]\d*)$/.test(part),
    )
  )
    return null;
  return {
    core: match.slice(1, 4).map(Number),
    prerelease,
  };
}

function comparePrerelease(left, right) {
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index] === undefined) return -1;
    if (right[index] === undefined) return 1;
    if (left[index] === right[index]) continue;
    const leftNumeric = /^\d+$/.test(left[index]);
    const rightNumeric = /^\d+$/.test(right[index]);
    if (leftNumeric && rightNumeric) {
      const numeric = BigInt(left[index]) < BigInt(right[index]) ? -1 : 1;
      return numeric;
    }
    if (leftNumeric) return -1;
    if (rightNumeric) return 1;
    return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) {
    throw new Error(`invalid semver comparison: ${a} ${b}`);
  }
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index])
      return left.core[index] < right.core[index] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

export function isVersionNewer(candidate, current) {
  return compareVersions(candidate, current) > 0;
}

function nightlyBase(latestStableTag, runNumber) {
  const match = stableTagPattern.exec(latestStableTag ?? '');
  const run = Number(runNumber);
  if (!match || !Number.isSafeInteger(run) || run < 1) {
    throw new Error(
      `invalid nightly version input: ${latestStableTag} run ${runNumber}`,
    );
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]) + 1,
    run,
  };
}

export function nightlyPackageVersion(latestStableTag, runNumber) {
  const base = nightlyBase(latestStableTag, runNumber);
  return `${base.major}.${base.minor}.${base.run}`;
}

export function nightlyUpdateVersion(latestStableTag, runNumber) {
  const base = nightlyBase(latestStableTag, runNumber);
  return `${base.major}.${base.minor}.0-nightly.${base.run}`;
}
