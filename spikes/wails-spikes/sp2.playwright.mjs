import {chromium} from 'playwright';
import fs from 'node:fs';

const candidates = [];
if (process.platform === 'darwin') {
  candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
} else if (process.platform === 'win32') {
  candidates.push('C:/Program Files/Google/Chrome/Application/chrome.exe');
  candidates.push('C:/Program Files (x86)/Google/Chrome/Application/chrome.exe');
} else {
  candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
}
const executablePath = candidates.find(path => fs.existsSync(path));
const browser = await chromium.launch({
  ...(executablePath ? {executablePath} : {}),
  headless: true
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.stack || String(error)));
page.on('console', message => {
  if (message.type() === 'error') errors.push(message.text());
});
await page.goto('http://127.0.0.1:18765/', {waitUntil: 'networkidle'});
await page.click('#ping');
await page.waitForFunction(() => document.body.dataset.ping === 'pong:browser', null, {timeout: 5000});
await page.click('#event');
await page.waitForFunction(() => document.body.dataset.event === 'browser-event', null, {timeout: 5000});
const result = {
  browser: executablePath || 'playwright-default',
  ping: await page.textContent('#ping-result'),
  event: await page.textContent('#event-result'),
  errors
};
await browser.close();
console.log(JSON.stringify(result, null, 2));
if (result.ping !== 'pong:browser' || result.event !== 'browser-event' || errors.length) process.exit(1);
