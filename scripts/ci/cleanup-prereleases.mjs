const args = process.argv.slice(2);

function option(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

const keep = Number(option('--keep', '10'));
const prefix = option('--prefix', 'main-');
const dryRun = args.includes('--dry-run');
const repository = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;

if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
  throw new Error('GITHUB_REPOSITORY is missing or invalid');
}
if (!token) {
  throw new Error('GH_TOKEN or GITHUB_TOKEN is required');
}
if (!Number.isInteger(keep) || keep < 1) {
  throw new Error('--keep must be a positive integer');
}

async function api(path, method = 'GET') {
  const apiUrl = process.env.GITHUB_API_URL ?? 'https://api.github.com';
  const response = await fetch(`${apiUrl}/repos/${repository}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (response.status === 204) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `GitHub API ${method} ${path} failed with ${response.status}: ${await response.text()}`,
    );
  }
  return response.json();
}

async function listReleases() {
  const releases = [];
  for (let page = 1; page <= 5; page += 1) {
    const batch = await api(`/releases?per_page=100&page=${page}`);
    releases.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  return releases;
}

const rolling = (await listReleases())
  .filter(
    (release) =>
      !release.draft &&
      release.prerelease &&
      release.tag_name.startsWith(prefix),
  )
  .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
const stale = rolling.slice(keep);

if (stale.length === 0) {
  console.log(
    `No stale ${prefix} releases found (${rolling.length}/${keep} retained).`,
  );
  process.exit(0);
}

for (const release of stale) {
  console.log(
    `${dryRun ? 'Would delete' : 'Deleting'} release ${release.tag_name}`,
  );
  if (!dryRun) {
    await api(`/releases/${release.id}`, 'DELETE');
    try {
      await api(
        `/git/refs/tags/${encodeURIComponent(release.tag_name)}`,
        'DELETE',
      );
    } catch (error) {
      console.warn(
        `Release deleted, but tag cleanup failed for ${release.tag_name}: ${error.message}`,
      );
    }
  }
}
