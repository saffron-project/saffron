import { execFileSync } from 'node:child_process';

const env = process.env;
const repository = env.GITHUB_REPOSITORY;
const releaseTag = required('RELEASE_TAG');
const target = required('TARGET_SHA');
const stable = (env.RELEASE_STABLE ?? '') === 'true';
const maxCommits = Number(env.RELEASE_NOTES_MAX ?? '100');
const rollingPrefix = env.ROLLING_PREFIX ?? 'main-';
const stableTagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
  throw new Error('GITHUB_REPOSITORY is missing or invalid');
}
if (!Number.isInteger(maxCommits) || maxCommits < 1) {
  throw new Error('RELEASE_NOTES_MAX must be a positive integer');
}

function required(name) {
  const value = env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

async function githubApi(path) {
  const token = env.GH_TOKEN ?? env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(
      'GH_TOKEN or GITHUB_TOKEN is required when RELEASE_BASELINE is not set',
    );
  }
  const apiUrl = env.GITHUB_API_URL ?? 'https://api.github.com';
  const response = await fetch(`${apiUrl}/repos/${repository}${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(
      `GitHub API ${path} failed with ${response.status}: ${await response.text()}`,
    );
  }
  return response.json();
}

async function previousReleaseTag() {
  if (env.RELEASE_BASELINE) {
    return env.RELEASE_BASELINE;
  }
  const releases = [];
  for (let page = 1; page <= 5; page += 1) {
    const batch = await githubApi(`/releases?per_page=100&page=${page}`);
    releases.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  const candidates = releases
    .filter((release) => !release.draft && release.tag_name !== releaseTag)
    .filter((release) =>
      stable
        ? !release.prerelease && stableTagPattern.test(release.tag_name ?? '')
        : release.prerelease && release.tag_name.startsWith(rollingPrefix),
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (candidates.length > 0) {
    return candidates[0].tag_name;
  }
  if (stable) {
    const tags = git(['tag', '--list', 'v*', '--sort=-version:refname'])
      .split('\n')
      .map((tag) => tag.trim())
      .filter((tag) => tag && tag !== releaseTag);
    return tags[0] ?? '';
  }
  return '';
}

function commitExists(revision) {
  try {
    git(['rev-parse', '--verify', `${revision}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function readCommits(baseline, targetCommit) {
  const format = '--format=%H%x1f%h%x1f%an%x1f%s';
  const args = ['log', '--first-parent', format];
  if (baseline) {
    args.push(`${baseline}..${targetCommit}`);
  } else {
    args.push(`-${maxCommits}`, targetCommit);
  }
  const output = git(args);
  if (!output) {
    return { commits: [], truncated: false, total: 0 };
  }
  const commits = output.split('\n').map((line) => {
    const [hash, short, author, subject] = line.split('\x1f');
    return { hash, short, author, subject };
  });
  if (baseline && commits.length > maxCommits) {
    return {
      commits: commits.slice(0, maxCommits),
      truncated: true,
      total: commits.length,
    };
  }
  return {
    commits,
    truncated: baseline ? false : commits.length >= maxCommits,
    total: commits.length,
  };
}

function markdown(text) {
  return String(text ?? '').replace(
    /[\\`*_[\]]/g,
    (character) => `\\${character}`,
  );
}

const baseline = await previousReleaseTag();
if (baseline && !commitExists(baseline)) {
  throw new Error(
    `previous release tag ${baseline} is not available locally; fetch tags first`,
  );
}
if (!commitExists(target)) {
  throw new Error(`release target ${target} is not available locally`);
}

const targetCommit = git(['rev-parse', `${target}^{commit}`]);
const { commits, truncated, total } = readCommits(baseline, targetCommit);
const repoUrl = `https://github.com/${repository}`;
const lines = ["## What's Changed", ''];

if (commits.length === 0) {
  lines.push('- No commits since the previous release.');
} else {
  for (const commit of commits) {
    lines.push(
      `- [\`${commit.short}\`](${repoUrl}/commit/${commit.hash}) ${markdown(commit.subject)} — ${markdown(commit.author)}`,
    );
  }
}
if (truncated) {
  lines.push(`- …and ${Math.max(0, total - commits.length)} more commits.`);
}
if (baseline) {
  lines.push(
    '',
    `**Full Changelog**: ${repoUrl}/compare/${baseline}...${targetCommit}`,
  );
} else {
  lines.push('', `**Full Changelog**: ${repoUrl}/commits/${targetCommit}`);
}

process.stdout.write(`${lines.join('\n')}\n`);
