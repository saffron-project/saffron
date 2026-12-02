import {Events} from '/runtime.js';
import {Ping, TriggerEvent, ReportJSON, SaveComplete, RequestClose, RequestQuit, InspectWindow} from '/bindings/spike/spikeservice.js';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') || 'sp2';
const windowName = params.get('window') || '';
document.getElementById('mode').textContent = `mode=${mode} window=${windowName}`;

const results = {mode: windowName ? 'sp6' : mode, windowName, checks: {}};
if (navigator.userAgent.includes('Windows')) document.body.classList.add('windows');
async function flush(name = 'spike-results') {
  await ReportJSON(name, JSON.stringify(results, null, 2));
}

document.getElementById('ping')?.addEventListener('click', async () => {
  const value = await Ping('browser');
  document.getElementById('ping-result').textContent = value;
  document.body.dataset.ping = value;
});
document.getElementById('event')?.addEventListener('click', async () => {
  await TriggerEvent('browser-event');
});
Events.On('spike-event', event => {
  document.getElementById('event-result').textContent = event.data;
  document.body.dataset.event = event.data;
});

if (mode === 'sp3') {
  setTimeout(async () => {
    try {
      const html = '<b>webview-html</b>';
      const text = 'webview-html';
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], {type: 'text/html'}),
          'text/plain': new Blob([text], {type: 'text/plain'})
        })
      ]);
      results.checks.browserHtmlClipboard = true;
    } catch (error) {
      results.checks.browserHtmlClipboard = false;
      results.checks.browserHtmlClipboardError = error.message || String(error);
    }
    try {
      const host = document.createElement('div');
      host.contentEditable = 'true';
      host.innerHTML = '<b>exec-html</b>';
      host.style.position = 'fixed';
      host.style.left = '-1000px';
      document.body.appendChild(host);
      const range = document.createRange();
      range.selectNodeContents(host);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      results.checks.execCommandHtmlClipboard = document.execCommand('copy');
      selection.removeAllRanges();
      host.remove();
    } catch (error) {
      results.checks.execCommandHtmlClipboard = false;
      results.checks.execCommandHtmlClipboardError = error.message || String(error);
    }
    await flush('sp3-browser-clipboard');
  }, 800);
}

if (mode === 'sp4' || mode === 'sp4quit') {
  setTimeout(() => mode === 'sp4quit' ? RequestQuit() : RequestClose(), 5000);
  Events.On('sp4-save-request', async () => {
    document.getElementById('sp4-state').textContent = 'saving';
    await new Promise(resolve => setTimeout(resolve, 300));
    document.getElementById('sp4-state').textContent = 'saved';
    await SaveComplete();
  });
}

if (mode === 'sp5') {
  setTimeout(async () => {
    results.checks.nativeWindow = JSON.parse(await InspectWindow());
    const style = getComputedStyle(document.getElementById('titlebar'));
    results.checks.dragRegion = style.getPropertyValue('--wails-draggable').trim();
    await flush('sp5-results');
  }, 800);
}

if (windowName) {
  runSP6().catch(async error => {
    results.fatal = error.stack || String(error);
    await flush('sp6-results');
  });
}

async function runSP6() {
  let markCrossWindowReceived;
  const crossWindowReceived = new Promise(resolve => { markCrossWindowReceived = resolve; });
  if (windowName === 'two') {
    results.checks.crossWindowReceived = false;
    Events.On('sp6-cross-window', event => {
      results.checks.crossWindowReceived = event.data === 'from-one';
      markCrossWindowReceived();
    });
  }
  results.checks.cryptoSubtle = !!(crypto.subtle && crypto.subtle.digest);
  if (results.checks.cryptoSubtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('saffron'));
    results.checks.cryptoDigestLength = new Uint8Array(digest).length;
  }

  const workerResponse = await fetch('/plugins/test/worker.js');
  results.checks.moduleWorkerRoute = workerResponse.ok && workerResponse.headers.get('x-spike-plugin-route') === 'true';
  results.checks.moduleWorker = await new Promise(resolve => {
    const timeout = setTimeout(() => resolve(false), 3000);
    const worker = new Worker('/plugins/test/worker.js', {type: 'module'});
    worker.onmessage = event => {
      clearTimeout(timeout);
      worker.terminate();
      resolve(event.data && event.data.ok === true);
    };
    worker.onerror = () => {
      clearTimeout(timeout);
      resolve(false);
    };
    worker.postMessage('ping');
  });

  results.checks.pasteFile = await new Promise(resolve => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    textarea.addEventListener('paste', event => {
      resolve(!!(event.clipboardData && event.clipboardData.files && event.clipboardData.files.length === 1 && event.clipboardData.files[0] instanceof File));
    }, {once: true});
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'paste.txt', {type: 'text/plain'}));
    const event = new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true});
    textarea.dispatchEvent(event);
    setTimeout(() => resolve(false), 1000);
  });

  if (windowName === 'one') {
    setTimeout(async () => {
      Events.Emit('sp6-cross-window', 'from-one');
      results.checks.crossWindowSent = true;
      await flush('sp6-results-one');
    }, 1000);
  } else {
    await Promise.race([
      crossWindowReceived,
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
    await flush('sp6-results');
  }
}
