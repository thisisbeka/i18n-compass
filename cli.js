import {readFile} from 'node:fs/promises';
import {parseArgs, stripVTControlCharacters} from 'node:util';
import {compare} from './compass.js';

const help = [
  'Usage: node cli.js REFERENCE.json LOCALE.json [LOCALE.json ...] [options]',
  '  --format text|json    Report format (default: text)',
  '  --ignore-extra        Skip keys found only in translations',
  '  --limit N             Max diagnostics per file in text mode',
  '  -h, --help            Show this help',
  'Exit status: 0 clean | 1 differences | 2 input error'
].join('\n');

// Keep terminal formatting under our control, even with unusual names and paths.
function visible(value) {
  return stripVTControlCharacters(value).replace(
    /[\p{Cc}\p{Cf}\u2028\u2029]/gu, c => '\\u{' + c.codePointAt(0).toString(16) + '}'
  );
}

async function load(file) {
  let raw;
  try {
    const data = await readFile(file);
    raw = new TextDecoder('utf-8', {fatal: true}).decode(data);
  } catch (err) {
    throw Error(visible(file) + ': ' + (err.code ?? 'cannot read file'));
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    // JSON.parse messages can expose translation text on some Node versions.
    throw Error(visible(file) + ': invalid JSON');
  }
  if (doc === null || Array.isArray(doc) || typeof doc !== 'object') {
    throw Error(visible(file) + ': expected a JSON object');
  }
  return doc;
}

function detail(issue) {
  if (issue.code === 'type') return '  ' + issue.expected + ' → ' + issue.actual;
  if (issue.code === 'placeholders') {
    return [
      issue.missing.length ? '  missing ' + issue.missing.join(', ') : '',
      issue.extra.length ? '  extra ' + issue.extra.join(', ') : ''
    ].join('');
  }
  return '';
}

function lines(report, limit) {
  const result = ['Reference  ' + visible(report.reference)];
  for (const {file, checkedStrings, issues} of report.locales) {
    result.push('', visible(file) + '  ·  strings checked: ' + checkedStrings + '  ·  issues: ' + issues.length);
    for (const issue of issues.slice(0, limit)) {
      result.push('  ' + issue.code.padEnd(14) + visible(issue.path) + visible(detail(issue)));
    }
    if (issues.length > limit) result.push('  ... ' + (issues.length - limit) + ' more');
  }
  result.push('', 'Locales: ' + report.locales.length + '  ·  issues: ' + report.totalIssues);
  return result.join('\n');
}

async function run() {
  const {positionals, values} = parseArgs({
    allowPositionals: true,
    options: {
      format: {type: 'string', default: 'text'},
      'ignore-extra': {type: 'boolean', default: false},
      limit: {type: 'string'},
      help: {type: 'boolean', short: 'h'}
    }
  });
  if (values.help) return console.log(help);
  if (positionals.length < 2) throw Error(help);
  if (!['json', 'text'].includes(values.format)) throw Error('expected --format text or json');
  if (values.limit !== undefined && (values.format !== 'text' ||
      !/^\d+$/.test(values.limit) || !Number.isSafeInteger(Number(values.limit)))) {
    throw Error('--limit needs a non-negative integer in text mode');
  }
  const [base, ...files] = positionals;
  const reference = await load(base);
  const report = {reference: base, locales: [], totalIssues: 0};
  for (const file of files) {
    const result = compare(reference, await load(file), {ignoreExtra: values['ignore-extra']});
    report.locales.push({file, ...result});
    report.totalIssues += result.issues.length;
  }
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  console.log(values.format === 'json' ? JSON.stringify(report, null, 2) : lines(report, limit));
  if (report.totalIssues) process.exitCode = 1;
}

run().catch(error => {
  console.error('i18n-compass: ' + error.message);
  process.exitCode = 2;
});
