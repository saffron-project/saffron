#!/usr/bin/env node
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

if (process.argv.length < 4 || process.argv.length > 6) {
  console.error(
    'usage: node scripts/ci/build-update-manifest.mjs <assets-dir> <version> [channel] [artifact-version]',
  );
  process.exit(2);
}
const [assetsDir, version, channel = 'stable', artifactVersion = version] =
  process.argv.slice(2);
if (!['stable', 'nightly'].includes(channel)) {
  console.error(`unsupported update channel: ${channel}`);
  process.exit(2);
}
const secret = process.env.UPDATE_SIGNING_PRIVATE_KEY?.trim();
if (!secret) {
  console.error(
    'UPDATE_SIGNING_PRIVATE_KEY is required to sign the update manifest',
  );
  process.exit(2);
}
let key;
try {
  key = createPrivateKey({
    key: Buffer.from(secret, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  if (key.asymmetricKeyType !== 'ed25519')
    throw new Error('not an Ed25519 key');
} catch (error) {
  console.error(
    'UPDATE_SIGNING_PRIVATE_KEY must be a base64 PKCS#8 Ed25519 private key:',
    error.message,
  );
  process.exit(2);
}

const entries = [
  ['windows', 'amd64', `saffron_${artifactVersion}_windows_x86_64-update.zip`],
  ['darwin', 'arm64', `saffron_${artifactVersion}_macos_arm64-update.zip`],
  ['linux', 'amd64', `saffron_${artifactVersion}_linux_x86_64.AppImage`],
  ['linux', 'arm64', `saffron_${artifactVersion}_linux_arm64.AppImage`],
];
const artifacts = entries.map(([platform, arch, filename]) => {
  const file = path.join(assetsDir, filename);
  let data;
  try {
    data = readFileSync(file);
  } catch {
    console.error(`missing update artifact: ${filename}`);
    process.exit(1);
  }
  const digest = createHash('sha256').update(data).digest();
  return {
    platform,
    arch,
    url: filename,
    filename,
    filetype: filename.endsWith('.zip') ? 'zip' : 'appimage',
    size: statSync(file).size,
    digestAlgo: 'sha256',
    digest: digest.toString('base64'),
    signatureAlgo: 'ed25519',
    signature: sign(null, digest, key).toString('base64'),
  };
});
const manifest = {
  schemaVersion: 1,
  version,
  channel,
  name: `Saffron ${version}`,
  publishedAt: new Date().toISOString(),
  artifacts,
};
writeFileSync(
  path.join(assetsDir, 'update.json'),
  JSON.stringify(manifest, null, 2) + '\n',
);
console.log(`created ${channel} update.json`);
