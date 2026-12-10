import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../..',
);
const script = path.join(repo, 'scripts/ci/plan-release.mjs');
const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: repo,
  encoding: 'utf8',
}).trim();
const keys = generateKeyPairSync('ed25519');
const privateKey = keys.privateKey
  .export({ format: 'der', type: 'pkcs8' })
  .toString('base64');
const publicKey = keys.publicKey
  .export({ format: 'der', type: 'spki' })
  .toString('base64');

async function planRollingRelease(releases) {
  const server = createServer((request, response) => {
    assert.equal(
      request.url,
      '/repos/saffron-project/saffron/releases?per_page=100&page=1',
    );
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(releases));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const output = path.join(
    mkdtempSync(path.join(tmpdir(), 'release-plan-')),
    'output',
  );
  writeFileSync(output, '');
  const address = server.address();
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [script], {
      cwd: repo,
      env: {
        ...process.env,
        GITHUB_API_URL: `http://127.0.0.1:${address.port}`,
        GITHUB_EVENT_NAME: 'push',
        GITHUB_OUTPUT: output,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REF_NAME: 'main',
        GITHUB_REPOSITORY: 'saffron-project/saffron',
        GITHUB_RUN_NUMBER: '8',
        GITHUB_SHA: sha,
        GH_TOKEN: 'test-token',
        UPDATE_SIGNING_PRIVATE_KEY: privateKey,
        UPDATE_SIGNING_PUBLIC_KEY: publicKey,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => {
      stdout += data;
    });
    child.stderr.on('data', (data) => {
      stderr += data;
    });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
  server.closeAllConnections?.();
  server.close();
  assert.equal(result.status, 0, result.stderr);
  return Object.fromEntries(
    readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('=')),
  );
}

test('rolling release versions use the next minor after latest stable', async () => {
  const output = await planRollingRelease([
    { tag_name: 'v0.1.0', draft: false, prerelease: false },
  ]);
  assert.equal(output.package_version, '0.2.8');
  assert.equal(output.update_version, '0.2.0-nightly.8');
  assert.equal(output.release_tag, `main-8-${sha.slice(0, 7)}`);
});

test('rolling release versions fall back before the first stable release', async () => {
  const output = await planRollingRelease([]);
  assert.equal(output.package_version, '0.1.8');
  assert.equal(output.update_version, '0.1.0-nightly.8');
});

test('stable discovery ignores fixed feeds, prereleases, and lower versions', async () => {
  const output = await planRollingRelease([
    { tag_name: 'nightly', draft: false, prerelease: false },
    { tag_name: 'stable', draft: false, prerelease: false },
    { tag_name: 'v0.3.0', draft: false, prerelease: true },
    { tag_name: 'v0.1.10', draft: false, prerelease: false },
    { tag_name: 'v0.2.1', draft: false, prerelease: false },
  ]);
  assert.equal(output.package_version, '0.3.8');
  assert.equal(output.update_version, '0.3.0-nightly.8');
});
