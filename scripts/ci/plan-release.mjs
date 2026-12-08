import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { appendFileSync } from 'node:fs';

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
  title = `Saffron ${packageVersion}`;
} else if (eventName === 'push' && refName === 'main') {
  if (!/^\d+$/.test(runNumber)) {
    fail('GITHUB_RUN_NUMBER is missing');
  }
  const shortSha = sha.slice(0, 7);
  releaseTag = `main-${runNumber}-${shortSha}`;
  stable = false;
  target = sha;
  packageVersion = `0.0.${runNumber}`;
  title = `Saffron main ${shortSha}`;
} else {
  fail(`unsupported event/ref combination: ${eventName} ${ref}`);
}

if (!target) {
  fail('release target is empty');
}

if (stable) {
  const privateKeyBase64 = (env.UPDATE_SIGNING_PRIVATE_KEY ?? '').trim();
  const publicKeyBase64 = (env.UPDATE_SIGNING_PUBLIC_KEY ?? '').trim();
  if (!privateKeyBase64 || !publicKeyBase64) {
    fail(
      'stable releases require UPDATE_SIGNING_PRIVATE_KEY and UPDATE_SIGNING_PUBLIC_KEY secrets',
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
writeOutput('title', title);
writeOutput('short_sha', target.length >= 7 ? target.slice(0, 7) : target);
