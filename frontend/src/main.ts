import { mount, tick } from 'svelte';
import { backend } from './bridge';
import { editorHost } from './editor-host';
import { start } from './plugin-host';
import { initialize, report, scheduleMarketAutoCheck } from './shell';
import App from './shell/App.svelte';
import './ui-kit/fallback.css';
import './ui-kit/app.css';
async function main() {
  await initialize();
  mount(App, { target: document.getElementById('app')! });
  await tick();
  if (new URLSearchParams(location.search).get('window') !== 'plugin') {
    await editorHost.ready;
    await backend.app.markReady();
    await start();
    scheduleMarketAutoCheck();
  }
}
void main().catch(report);
