import { spawnSync } from 'node:child_process';

const result = spawnSync(
  'gofmt',
  ['-l', 'internal', 'main.go', 'plugins/embed.go'],
  {
    encoding: 'utf8',
  },
);
if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stderr);
  process.exit(result.status ?? 1);
}
if (result.stdout.trim()) {
  process.stderr.write(`Run gofmt on:\n${result.stdout}`);
  process.exit(1);
}
