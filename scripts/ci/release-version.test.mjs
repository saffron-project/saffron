import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareVersions,
  isVersionNewer,
  nightlyPackageVersion,
  nightlyUpdateVersion,
} from './release-version.mjs';

test('nightly update versions stay ahead of the latest stable release', () => {
  const updateVersion = nightlyUpdateVersion('v0.1.0', '8');
  assert.equal(updateVersion, '0.2.0-nightly.8');
  assert.equal(isVersionNewer(updateVersion, '0.1.0'), true);
  assert.equal(
    isVersionNewer(nightlyUpdateVersion('v0.1.0', '9'), updateVersion),
    true,
  );
});

test('future stable releases sort after their corresponding nightlies', () => {
  const nightly = nightlyUpdateVersion('v0.1.0', '8');
  assert.equal(isVersionNewer('0.2.0', nightly), true);
  assert.equal(isVersionNewer('0.2.1', nightly), true);
  assert.equal(isVersionNewer(nightly, '0.2.0'), false);
});

test('nightly package versions remain numeric for installer metadata', () => {
  const packageVersion = nightlyPackageVersion('v0.1.0', '8');
  assert.equal(packageVersion, '0.2.8');
  assert.equal(isVersionNewer(packageVersion, '0.1.0'), true);
  assert.equal(
    isVersionNewer(nightlyPackageVersion('v0.1.0', '9'), packageVersion),
    true,
  );
});

test('nightly base advances after a stable minor release', () => {
  assert.equal(nightlyUpdateVersion('v0.2.1', '20'), '0.3.0-nightly.20');
  assert.equal(nightlyPackageVersion('v0.2.1', '20'), '0.3.20');
});

test('semver comparison implements prerelease precedence', () => {
  assert.equal(compareVersions('0.2.0-nightly.8', '0.2.0'), -1);
  assert.equal(compareVersions('0.2.0-nightly.9', '0.2.0-nightly.8'), 1);
  assert.equal(compareVersions('0.2.0-nightly.8', '0.2.0-nightly.8'), 0);
  assert.equal(compareVersions('0.2.0-nightly.8+build', '0.2.0-nightly.8'), 0);
});

test('version comparison rejects invalid input', () => {
  assert.throws(() => compareVersions('0.2.8_main', '0.1.0'));
  assert.throws(() => compareVersions('0.2.0-nightly.01', '0.1.0'));
  assert.throws(() => nightlyPackageVersion('main-8-abcdefg', '8'));
  assert.throws(() => nightlyUpdateVersion('v0.1.0', '0'));
});
