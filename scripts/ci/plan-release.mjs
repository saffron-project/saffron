import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import {
  compareVersions,
  nightlyPackageVersion,
  nightlyUpdateVersion,
} from './release-version.mjs';

const env = process.env;
const stableTagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function fail(message) {
  console.error(`release plan error: ${message}`);
  process.exit(1);
}

function writeOutput(name, value) {
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
  } else {
    console.log(`${name}=${value}`);
  }
}

async function latestStableTag() {
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GH_TOKEN ?? env.GITHUB_TOKEN;
  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    fail('GITHUB_REPOSITORY is missing or invalid');
  }
  if (!token) {
    fail('GH_TOKEN or GITHUB_TOKEN is required to plan a rolling release');
  }
  const apiUrl = env.GITHUB_API_URL ?? 'https://api.github.com';
  const releases = [];
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(
      `${apiUrl}/repos/${repository}/releases?per_page=100&page=${page}`,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          connection: 'close',
          'x-github-api-version': '2022-11-28',
        },
      },
    );
    if (!response.ok) {
      fail(`unable to list stable releases: HTTP ${response.status}`);
    }
    const batch = await response.json();
    releases.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  const stableTags = releases
    .filter(
      (release) =>
        !release.draft &&
        !release.prerelease &&
        stableTagPattern.test(release.tag_name ?? ''),
    )
    .map((release) => release.tag_name)
    .sort((left, right) => compareVersions(right.slice(1), left.slice(1)));
  return stableTags[0] ?? 'v0.0.0';
}

const eventName = env.GITHUB_EVENT_NAME ?? '';
const ref = env.GITHUB_REF ?? '';
const refName = env.GITHUB_REF_NAME ?? '';
const sha = env.GITHUB_SHA ?? '';
const runNumber = env.GITHUB_RUN_NUMBER ?? '';
const inputTag = (env.INPUT_TAG ?? '').trim();
const inputTarget = (env.INPUT_TARGET ?? '').trim();

if (!/^[0-9a-f]{40}$/.test(sha)) {
  fail('GITHUB_SHA is missing or is not a full commit SHA');
}

let releaseTag;
let stable;
let target;
let packageVersion;
let updateVersion;
let title;

if (eventName === 'workflow_dispatch') {
  if (!inputTag) {
    fail('workflow_dispatch requires the tag input');
  }
  const match = stableTagPattern.exec(inputTag);
  if (!match) {
    fail('release tags must use vX.Y.Z numeric semver format');
  }
  if (inputTarget && !/^[0-9a-f]{40}$/.test(inputTarget)) {
    fail('workflow_dispatch target must be a full commit SHA');
  }
  releaseTag = inputTag;
  stable = true;
  target = inputTarget || sha;
  packageVersion = inputTag.slice(1);
  updateVersion = packageVersion;
  title = `Saffron ${packageVersion}`;
} else if (eventName === 'push' && ref.startsWith('refs/tags/')) {
  const match = stableTagPattern.exec(refName);
  if (!match) {
    fail('release tags must use vX.Y.Z numeric semver format');
  }
  releaseTag = refName;
  stable = true;
  target = sha;
  packageVersion = refName.slice(1);
  updateVersion = packageVersion;
  title = `Saffron ${packageVersion}`;
} else if (eventName === 'push' && refName === 'main') {
  if (!/^\d+$/.test(runNumber)) {
    fail('GITHUB_RUN_NUMBER is missing');
  }
  const shortSha = sha.slice(0, 7);
  releaseTag = `main-${runNumber}-${shortSha}`;
  stable = false;
  target = sha;
  const stableTag = await latestStableTag();
  packageVersion = nightlyPackageVersion(stableTag, runNumber);
  updateVersion = nightlyUpdateVersion(stableTag, runNumber);
  title = `Saffron main ${shortSha}`;
} else {
  fail(`unsupported event/ref combination: ${eventName} ${ref}`);
}

if (!target) {
  fail('release target is empty');
}

{
  const privateKeyBase64 = (env.UPDATE_SIGNING_PRIVATE_KEY ?? '').trim();
  const publicKeyBase64 = (env.UPDATE_SIGNING_PUBLIC_KEY ?? '').trim();
  if (!privateKeyBase64 || !publicKeyBase64) {
    fail(
      'releases require UPDATE_SIGNING_PRIVATE_KEY and UPDATE_SIGNING_PUBLIC_KEY secrets',
    );
  }
  try {
    const privateKey = createPrivateKey({
      key: Buffer.from(privateKeyBase64, 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
    if (privateKey.asymmetricKeyType !== 'ed25519') {
      throw new Error('private key is not Ed25519');
    }
    const derived = createPublicKey(privateKey)
      .export({ format: 'der', type: 'spki' })
      .toString('base64');
    if (derived !== publicKeyBase64) {
      throw new Error('public key does not match private key');
    }
  } catch (error) {
    fail(`update signing key pair is invalid: ${error.message}`);
  }
}

try {
  target = execFileSync('git', ['rev-parse', `${target}^{commit}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
} catch {
  fail(`release target is not available as a commit: ${target}`);
}

if (!/^[0-9a-f]{40}$/.test(target)) {
  fail('resolved release target is not a full commit SHA');
}

writeOutput('release_tag', releaseTag);
writeOutput('stable', stable ? 'true' : 'false');
writeOutput('prerelease', stable ? 'false' : 'true');
writeOutput('target', target);
writeOutput('package_version', packageVersion);
writeOutput('update_version', updateVersion);
writeOutput('title', title);
writeOutput('short_sha', target.length >= 7 ? target.slice(0, 7) : target);
