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
const runAttempt = env.GITHUB_RUN_ATTEMPT ?? '1';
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
  if (!/^\d+$/.test(runNumber) || !/^\d+$/.test(runAttempt)) {
    fail('GITHUB_RUN_NUMBER or GITHUB_RUN_ATTEMPT is missing');
  }
  const shortSha = sha.slice(0, 7);
  releaseTag = `main-${runNumber}-${runAttempt}-${shortSha}`;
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

writeOutput('release_tag', releaseTag);
writeOutput('stable', stable ? 'true' : 'false');
writeOutput('prerelease', stable ? 'false' : 'true');
writeOutput('target', target);
writeOutput('package_version', packageVersion);
writeOutput('title', title);
writeOutput('short_sha', target.length >= 7 ? target.slice(0, 7) : target);
