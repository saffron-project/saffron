const numericVersionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const stableTagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseNumericVersion(version) {
  const match = numericVersionPattern.exec(version ?? '');
  if (!match) return null;
  return match.slice(1).map(Number);
}

export function compareNumericVersions(a, b) {
  const left = parseNumericVersion(a);
  const right = parseNumericVersion(b);
  if (!left || !right) {
    throw new Error(`invalid numeric semver comparison: ${a} ${b}`);
  }
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index])
      return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function isNumericVersionNewer(candidate, current) {
  return compareNumericVersions(candidate, current) > 0;
}

export function nightlyPackageVersion(latestStableTag, runNumber) {
  const match = stableTagPattern.exec(latestStableTag ?? '');
  const run = Number(runNumber);
  if (!match || !Number.isSafeInteger(run) || run < 1) {
    throw new Error(
      `invalid nightly version input: ${latestStableTag} run ${runNumber}`,
    );
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return `${major}.${minor + 1}.${run}`;
}
