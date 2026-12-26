'use strict';

// Only the public development suites, with a fixed local model and no API settings.
// Never locate, decrypt or enumerate outside acceptance materials.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { manifest, packPresent } = require('../src/main/local-reader/pack');
const reader = require('../src/main/local-reader/reader');
const { processReadingText } = require('../src/main/llm-service');
const { loadEvalFile, runEvalSuites, summarizeEval } = require('../src/main/reading-eval');
const names = ['clarifications', 'translations', 'lookups', 'references', 'terms'];

async function run(args) {
  const [name = names[0], id] = args;
  if (!names.includes(name) || args.length > 2) throw Error('Use one development set: ' + names.join(', '));
  const { suites } = loadEvalFile(path.join(__dirname, '../eval/dev', name + '.json'));
  if (id !== undefined && !suites[0].cases.some(item => item.id === id)) throw Error('Unknown case in this suite.');
  if (!packPresent()) throw Error('Install the local Apple silicon reader first. No network fallback was used.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-dev-eval-'));
  const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: manifest.model };
  const records = await runEvalSuites({ suites, onlyCase: id, settings, processReadingText, onRecord: record => {
    fs.appendFileSync(path.join(dir, 'results.jsonl'), JSON.stringify(record) + '\n', { mode: 0o600 });
    console.log(record.id, record.failure?.code || record.semanticStatus, record.firstResultMs + 'ms', record.elapsedMs + 'ms');
  } });
  const summary = { model: manifest.model, revision: manifest.revision, ...summarizeEval(records) };
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
  console.log('Review outputs against eval/dev/' + name + '.json. Results: ' + dir);
  if (records.some(record => !record.automaticPass)) process.exitCode = 1;
}

if (require.main === module) {
  run(process.argv.slice(2).filter(arg => !arg.startsWith('--reading-qa-usage='))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(reader.stop);
}
