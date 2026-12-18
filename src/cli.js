import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { httpUrl, parseCsv } from './csv.js';
import { run } from './run.js';
import { report, exitCode } from './report.js';

export const usage = `Usage: redirect-map-check map.csv [--base https://www.example.com] [--concurrency 5] [--timeout 10000]
                          [--max-hops 10] [--allow-temporary] [--ignore-trailing-slash] [--strict] [--json] [--no-colour]

  --base URL               Base URL for root-relative from and to paths
  --concurrency N          Maximum concurrent rows (default: 5)
  --timeout MS             Timeout per request in milliseconds (default: 10000)
  --max-hops N             Maximum redirects to follow (default: 10)
  --allow-temporary        Accept 302 and 307 without an expected status
  --ignore-trailing-slash  Compare /a/ and /a as equal
  --strict                 Exit 1 for warnings as well as failures
  --json                   Print {summary, results} as JSON
  --no-colour              Disable coloured output
  --help, -h               Show this help
`;

function integer(value, option, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(`${option} must be an integer from ${minimum} to ${maximum}`);
  }
  return number;
}

export function parseArguments(args, readFile = readFileSync) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true,
    options: { base: { type: 'string' }, concurrency: { type: 'string', default: '5' },
      timeout: { type: 'string', default: '10000' }, 'max-hops': { type: 'string', default: '10' },
      'allow-temporary': { type: 'boolean' }, 'ignore-trailing-slash': { type: 'boolean' },
      strict: { type: 'boolean' }, json: { type: 'boolean' }, 'no-colour': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' } } });
  if (values.help) return { help: true };
  if (positionals.length !== 1) throw new Error('Provide exactly one CSV map file');
  const concurrency = integer(values.concurrency, '--concurrency', 1);
  const timeout = integer(values.timeout, '--timeout', 1, 2147483647);
  const maxHops = integer(values['max-hops'], '--max-hops', 0);
  const base = values.base === undefined ? undefined : httpUrl(values.base).href;
  let text;
  try {
    text = readFile(positionals[0], 'utf8');
  } catch {
    throw new Error('Could not read the CSV map file');
  }
  return { rows: parseCsv(text, { base }), concurrency, timeout, maxHops,
    allowTemporary: values['allow-temporary'] || false,
    ignoreTrailingSlash: values['ignore-trailing-slash'] || false,
    strict: values.strict || false, json: values.json || false, noColour: values['no-colour'] || false };
}

export async function main(args, { stdout = process.stdout, stderr = process.stderr,
  readFile = readFileSync, runner = run, env = process.env } = {}) {
  let options;
  try {
    options = parseArguments(args, readFile);
  } catch (error) {
    stderr.write(`${error.message}\n${usage}`);
    return 2;
  }
  if (options.help) { stdout.write(usage); return 0; }
  const results = await runner(options.rows, options);
  stdout.write(report(results, { json: options.json,
    colour: Boolean(stdout.isTTY) && !options.noColour && env.NO_COLOR === undefined }));
  return exitCode(results, options);
}
