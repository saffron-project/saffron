#!/usr/bin/env node
import { isVersionNewer, parseVersion } from './release-version.mjs';

const args = process.argv.slice(2);
if (args.length === 1) {
  if (!parseVersion(args[0])) {
    console.error(`version must use semver form: ${args[0]}`);
    process.exit(2);
  }
  process.exit(0);
}
const [candidate, current] = args;
if (args.length !== 2 || !parseVersion(candidate) || !parseVersion(current)) {
  console.error(`version values must use semver form: ${candidate} ${current}`);
  process.exit(2);
}
if (!isVersionNewer(candidate, current)) {
  console.error(
    `refusing to replace newer update feed ${current} with ${candidate}`,
  );
  process.exit(1);
}
