import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareNumericVersions,
  isNumericVersionNewer,
  nightlyPackageVersion,
} from './release-version.mjs';

test('nightly rolling versions stay ahead of the latest stable minor', () => {
  const nightly = nightlyPackageVersion('v0.1.0', '8');
  assert.equal(nightly, '0.2.8');
  assert.equal(isNumericVersionNewer(nightly, '0.1.0'), true);
  assert.equal(isNumericVersionNewer(nightly, '0.2.7'), true);
  assert.equal(
    isNumericVersionNewer(nightlyPackageVersion('v0.1.0', '9'), nightly),
    true,
  );
});

test('nightly base advances after a stable minor release', () => {
  const nightly = nightlyPackageVersion('v0.2.1', '20');
  assert.equal(nightly, '0.3.20');
  assert.equal(isNumericVersionNewer(nightly, '0.2.1'), true);
  assert.equal(isNumericVersionNewer(nightly, '0.2.19'), true);
});

test('numeric version comparison rejects invalid input', () => {
  assert.throws(() => compareNumericVersions('0.2.8-main', '0.1.0'));
  assert.throws(() => nightlyPackageVersion('main-8-abcdefg', '8'));
  assert.throws(() => nightlyPackageVersion('v0.1.0', '0'));
});
