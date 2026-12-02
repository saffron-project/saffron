import {corpus, tableRows} from './common.js';
import * as pm from './prosemirror.js';
import * as cm from './codemirror.js';

const tableSample = '| A | B |\n| --- | --- |\n| 1 | 2 |\n\n正文\n';

function tableShape(markdown) {
  const rows = tableRows(markdown.split('\n\n')[0] + '\n');
  return {rows: rows.length, cols: rows[0]?.length || 0};
}

function runCandidate(name, impl) {
  const result = {name, checks: [], roundTrips: [], tables: [], input: null, perf: null, error: null};
  try {
    for (let i = 0; i < corpus.length; i++) {
      const sample = corpus[i];
      const serialized = impl.serialize(sample);
      result.roundTrips.push({index: i, pass: serialized === sample, inputLength: sample.length, outputLength: serialized.length});
    }
    const outputs = impl.table(tableSample);
    const expected = [
      {rows: 3, cols: 2},
      {rows: 2, cols: 2},
      {rows: 2, cols: 3},
      {rows: 2, cols: 2}
    ];
    ['add-row', 'remove-row', 'add-column', 'remove-column'].forEach((op, i) => {
      const actual = tableShape(outputs[i]);
      result.tables.push({op, pass: actual.rows === expected[i].rows && actual.cols === expected[i].cols, actual, expected: expected[i]});
    });
    result.input = impl.input();
    result.rawEditable = impl.rawEditable ? impl.rawEditable() : null;
    result.perf = impl.perf;
    result.pass = result.roundTrips.every(x => x.pass) && result.tables.every(x => x.pass);
  } catch (error) {
    result.error = error && (error.stack || error.message || String(error));
    result.pass = false;
  }
  return result;
}

async function run() {
  const out = {started: new Date().toISOString(), userAgent: navigator.userAgent, candidates: []};
  await new Promise(resolve => setTimeout(resolve, 50));
  out.candidates.push(runCandidate('prosemirror', pm.smoke()));
  document.body.dataset.pm = 'done';
  await new Promise(resolve => setTimeout(resolve, 50));
  out.candidates.push(runCandidate('codemirror', cm.smoke()));
  out.finished = true;
  const pre = document.createElement('pre');
  pre.id = 'results';
  pre.textContent = JSON.stringify(out, null, 2);
  document.body.innerHTML = '';
  document.body.appendChild(pre);
  document.title = 'spike-results-ready';
}

run().catch(error => {
  const pre = document.createElement('pre');
  pre.id = 'results';
  pre.textContent = JSON.stringify({finished: true, fatal: error.stack || String(error)}, null, 2);
  document.body.innerHTML = '';
  document.body.appendChild(pre);
  document.title = 'spike-results-ready';
});
