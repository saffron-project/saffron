import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);
const script = path.join(repo, 'scripts/ci/publish-update-feed.sh');
const assetNames = [
  'saffron_nightly_windows_x86_64-setup.exe',
  'saffron_nightly_windows_x86_64-update.zip',
  'saffron_nightly_macos_arm64.dmg',
  'saffron_nightly_macos_arm64-update.zip',
  'saffron_nightly_linux_x86_64.AppImage',
  'saffron_nightly_linux_x86_64.deb',
  'saffron_nightly_linux_x86_64.rpm',
  'saffron_nightly_linux_arm64.AppImage',
  'saffron_nightly_linux_arm64.deb',
  'saffron_nightly_linux_arm64.rpm',
  'saffron_stable_windows_x86_64-setup.exe',
  'saffron_stable_windows_x86_64-update.zip',
  'saffron_stable_macos_arm64.dmg',
  'saffron_stable_macos_arm64-update.zip',
  'saffron_stable_linux_x86_64.AppImage',
  'saffron_stable_linux_x86_64.deb',
  'saffron_stable_linux_x86_64.rpm',
  'saffron_stable_linux_arm64.AppImage',
  'saffron_stable_linux_arm64.deb',
  'saffron_stable_linux_arm64.rpm',
  'SHA256SUMS.txt',
  'update.json',
];

function executable(file, content) {
  writeFileSync(file, content);
  chmodSync(file, 0o755);
}

function makeFixture(currentVersion, currentTarget, options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'nightly-feed-test-'));
  const bin = path.join(root, 'bin');
  const state = path.join(root, 'state');
  const assets = path.join(root, 'assets');
  const log = path.join(root, 'calls.log');
  mkdirSync(bin);
  mkdirSync(state);
  mkdirSync(assets);
  writeFileSync(log, '');
  for (const name of assetNames) writeFileSync(path.join(assets, name), name);
  if (currentVersion !== null) {
    writeFileSync(
      path.join(state, 'update.json'),
      JSON.stringify({ version: currentVersion }),
    );
  }
  writeFileSync(path.join(state, 'release-exists'), '');
  writeFileSync(path.join(state, 'target'), currentTarget);
  if (options.downloadFails)
    writeFileSync(path.join(state, 'download-fails'), '');
  executable(
    path.join(bin, 'gh'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'gh %s\\n' "$*" >> "$MOCK_LOG"
if [ "$1" = release ] && [ "$2" = view ]; then
  [ -f "$MOCK_STATE/release-exists" ]
  if [[ "$*" == *--json* ]] && [ -f "$MOCK_STATE/update.json" ]; then
    printf 'update.json\n'
  fi
  exit
fi
if [ "$1" = release ] && [ "$2" = download ]; then
  dir=
  while [ "$#" -gt 0 ]; do
    if [ "$1" = --dir ]; then
      dir=$2
      shift 2
    else
      shift
    fi
  done
  if [ -f "$MOCK_STATE/download-fails" ]; then
    exit 1
  fi
  cp "$MOCK_STATE/update.json" "$dir/update.json"
  exit
fi
`,
  );
  executable(
    path.join(bin, 'git'),
    `#!/usr/bin/env bash
set -euo pipefail
printf 'git %s\\n' "$*" >> "$MOCK_LOG"
if [ "$1" = ls-remote ]; then
  if [ -f "$MOCK_STATE/target" ]; then
    printf '%s\\t%s\\n' "$(cat "$MOCK_STATE/target")" "$3"
  fi
fi
`,
  );
  return { assets, bin, log, root, state };
}

const shellTest = process.platform === 'win32' ? test.skip : test;

function publish(
  fixtureData,
  {
    channel = 'nightly',
    version = '0.2.0-nightly.7',
    target = 'a'.repeat(40),
    sourceTag = 'main-7-abcdefg',
  } = {},
) {
  return spawnSync(
    'bash',
    [script, channel, target, version, sourceTag, fixtureData.assets],
    {
      cwd: repo,
      env: {
        ...process.env,
        PATH: `${fixtureData.bin}:${process.env.PATH}`,
        MOCK_LOG: fixtureData.log,
        MOCK_STATE: fixtureData.state,
      },
      encoding: 'utf8',
    },
  );
}

shellTest('nightly feed refuses to replace a newer version', () => {
  const fixture = makeFixture('0.2.0-nightly.8', 'b'.repeat(40));
  const result = publish(fixture, {
    version: '0.2.0-nightly.7',
    target: 'a'.repeat(40),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /refusing to replace newer update feed/);
  const calls = readFileSync(fixture.log, 'utf8');
  assert.equal(calls.includes('git push'), false);
  assert.equal(calls.includes('gh release upload'), false);
});

shellTest(
  'nightly feed allows an idempotent retry for the same version and target',
  () => {
    const target = 'a'.repeat(40);
    const fixture = makeFixture('0.2.0-nightly.7', target);
    const result = publish(fixture, { version: '0.2.0-nightly.7', target });
    assert.equal(result.status, 0, result.stderr);
    const uploads = readFileSync(fixture.log, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('gh release upload'));
    assert.equal(uploads.length, 2);
    assert.equal(uploads[0].includes('update.json'), false);
    assert.equal(
      uploads[0].includes('saffron_nightly_windows_x86_64-setup.exe'),
      true,
    );
    assert.equal(uploads[0].includes('saffron_nightly_macos_arm64.dmg'), true);
    assert.equal(uploads[0].includes('saffron_nightly_linux_arm64.deb'), true);
    assert.equal(uploads[1].includes('update.json'), true);
    const calls = readFileSync(fixture.log, 'utf8');
    assert.equal(calls.includes('gh release edit nightly --latest'), true);
    assert.equal(calls.includes('--prerelease=false'), true);
  },
);

shellTest(
  'stable feed is published without taking the latest release slot',
  () => {
    const target = 'a'.repeat(40);
    const fixture = makeFixture('0.2.0', target);
    const result = publish(fixture, {
      channel: 'stable',
      version: '0.2.0',
      target,
      sourceTag: 'v0.2.0',
    });
    assert.equal(result.status, 0, result.stderr);
    const calls = readFileSync(fixture.log, 'utf8');
    assert.equal(calls.includes('gh release edit stable'), true);
    assert.equal(calls.includes('--latest=false'), true);
    const uploads = calls
      .split('\n')
      .filter((line) => line.startsWith('gh release upload'));
    assert.equal(uploads.length, 2);
    assert.equal(
      uploads[0].includes('saffron_stable_windows_x86_64-setup.exe'),
      true,
    );
    assert.equal(uploads[0].includes('saffron_stable_macos_arm64.dmg'), true);
    assert.equal(uploads[0].includes('saffron_stable_linux_arm64.deb'), true);
    assert.equal(
      uploads[0].includes('saffron_stable_windows_x86_64-update.zip'),
      true,
    );
    assert.equal(uploads[0].includes('update.json'), false);
    assert.equal(uploads[1].includes('update.json'), true);
  },
);

shellTest(
  'nightly feed recovers an interrupted publication for the same target',
  () => {
    const target = 'a'.repeat(40);
    const fixture = makeFixture(null, target);
    const result = publish(fixture, {
      version: '0.2.0-nightly.7',
      target,
    });
    assert.equal(result.status, 0, result.stderr);
    const uploads = readFileSync(fixture.log, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('gh release upload'));
    assert.equal(uploads.length, 2);
    assert.equal(uploads[1].includes('update.json'), true);
  },
);

shellTest(
  'nightly feed refuses to overwrite when the current manifest download fails',
  () => {
    const target = 'a'.repeat(40);
    const fixture = makeFixture('0.2.0-nightly.7', target, {
      downloadFails: true,
    });
    const result = publish(fixture, {
      version: '0.2.0-nightly.7',
      target,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not be downloaded/);
    const calls = readFileSync(fixture.log, 'utf8');
    assert.equal(calls.includes('git push'), false);
    assert.equal(calls.includes('gh release upload'), false);
  },
);

shellTest(
  'nightly feed rejects the same version for a different target',
  () => {
    const fixture = makeFixture('0.2.0-nightly.7', 'b'.repeat(40));
    const result = publish(fixture, {
      version: '0.2.0-nightly.7',
      target: 'a'.repeat(40),
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /refusing to replace newer update feed/);
    assert.equal(readFileSync(fixture.log, 'utf8').includes('git push'), false);
  },
);
