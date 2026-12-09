#!/usr/bin/env node
import {
  isNumericVersionNewer,
  parseNumericVersion,
} from './release-version.mjs';

const [candidate, current] = process.argv.slice(2);
if (!parseNumericVersion(candidate) || !parseNumericVersion(current)) {
  console.error(
    `version values must use numeric X.Y.Z form: ${candidate} ${current}`,
  );
  process.exit(2);
}
if (!isNumericVersionNewer(candidate, current)) {
  console.error(
    `refusing to replace newer update feed ${current} with ${candidate}`,
  );
  process.exit(1);
}
