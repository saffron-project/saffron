import fs from 'node:fs';

const mode = process.argv[2];
const dir = process.argv[3] || 'results';
function read(name) {
  const path = `${dir}/saffron-${name}.json`;
  if (!fs.existsSync(path)) throw new Error(`missing ${path}`);
  return JSON.parse(fs.readFileSync(path, 'utf8'));
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

if (mode === 'sp5') {
  const result = read('sp5-results');
  assert(result.checks.dragRegion === 'drag', `drag region mismatch: ${result.checks.dragRegion}`);
  if (process.platform === 'darwin') {
    const native = result.checks.nativeWindow || {};
    for (const key of ['titled','closable','miniaturizable','resizable','fullSizeContentView','closeButtonObject','miniaturizeButtonObject','zoomButtonObject','titleHidden']) {
      assert(native[key] === true, `macOS ${key} is not true`);
    }
  }
  if (process.platform === 'win32') {
    const native = result.checks.nativeWindow || {};
    for (const key of ['captionIsNative','minimizeIsNative','maximizeIsNative','closeIsNative']) {
      assert(native[key] === true, `Windows ${key} is not true: ${JSON.stringify(native)}`);
    }
  }
  console.log('sp5 report accepted');
} else if (mode === 'sp6') {
  const one = read('sp6-results-one');
  const two = read('sp6-results');
  assert(one.checks.cryptoSubtle === true, 'window one crypto.subtle unavailable');
  assert(one.checks.cryptoDigestLength === 32, 'window one SHA-256 digest length mismatch');
  assert(one.checks.moduleWorkerRoute === true, 'window one module Worker did not use Go resource route');
  assert(one.checks.moduleWorker === true, 'window one module worker failed');
  assert(one.checks.pasteFile === true, 'window one paste File object failed');
  assert(one.checks.crossWindowSent === true, 'window one did not report event send');
  assert(two.checks.cryptoSubtle === true, 'window two crypto.subtle unavailable');
  assert(two.checks.cryptoDigestLength === 32, 'window two SHA-256 digest length mismatch');
  assert(two.checks.moduleWorkerRoute === true, 'window two module Worker did not use Go resource route');
  assert(two.checks.moduleWorker === true, 'window two module worker failed');
  assert(two.checks.pasteFile === true, 'window two paste File object failed');
  assert(two.checks.crossWindowReceived === true, 'window two did not receive cross-window event');
  console.log('sp6 reports accepted');
} else {
  throw new Error(`unknown mode ${mode}`);
}
