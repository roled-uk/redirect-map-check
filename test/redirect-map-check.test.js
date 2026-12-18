import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { parseCsv, normaliseUrl } from '../src/csv.js';
import { check } from '../src/check.js';
import { run } from '../src/run.js';
import { report, summarise, exitCode } from '../src/report.js';
import { parseArguments, main } from '../src/cli.js';

async function server(t) {
  const requests = [];
  const redirects = {
    '/pass': [301, '/end'],
    '/chain': [301, '/second'],
    '/second': [302, '/end'],
    '/wrong': [301, '/elsewhere'],
    '/missing': [301, '/404'],
    '/loop': [301, '/loop-again'],
    '/loop-again': [302, '/loop'],
    '/self-loop': [301, '/self-loop#fragment'],
    '/temporary302': [302, '/end'],
    '/temporary307': [307, '/end'],
    '/permanent308': [308, '/end'],
    '/relative/start': [301, '../end'],
    '/slash': [301, '/end/'],
    '/query': [301, '/end?kept=1'],
    '/fragment': [301, '/end#fragment'],
    '/unsupported': [301, 'ftp://example.com/end'],
  };
  const instance = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers, method: req.method });
    if (req.url === '/timeout') return;
    if (req.url === '/network-error') { req.socket.destroy(); return; }
    if (req.url.startsWith('/many/')) {
      const count = Number(req.url.slice('/many/'.length));
      res.writeHead(301, { location: count > 1 ? `/many/${count - 1}` : '/end' }).end();
    } else if (redirects[req.url]) {
      const [status, location] = redirects[req.url];
      res.writeHead(status, { location }).end();
    } else if (req.url === '/no-location') res.writeHead(301).end();
    else if (req.url === '/404') res.writeHead(404).end('missing');
    else res.end('finished');
  });
  await new Promise((resolve) => instance.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    instance.close((error) => error ? reject(error) : resolve());
    instance.closeAllConnections();
  }));
  return { base: `http://127.0.0.1:${instance.address().port}`, requests };
}

const row = (base, from, to = '/end', extra = {}) => ({
  line: 2, from: `${base}${from}`, to: `${base}${to}`, ...extra,
});

test('checks fixed redirect scenarios with a local HTTP server', async (t) => {
  const { base, requests } = await server(t);
  await t.test('a single permanent redirect passes and sends the required request', async () => {
    const result = await check(row(base, '/pass'));
    assert.equal(result.result, 'pass');
    assert.equal(result.finalUrl, `${base}/end`);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.chain, [{ url: `${base}/pass`, status: 301 }, { url: `${base}/end`, status: 200 }]);
    for (const request of requests) {
      assert.equal(request.method, 'GET');
      assert.equal(request.headers['user-agent'], 'redirect-map-check');
    }
  });
  await t.test('two redirects stay a pass with a chain warning', async () => {
    const result = await check(row(base, '/chain'));
    assert.equal(result.result, 'pass');
    assert.deepEqual(result.warnings, [{ type: 'chain', hops: 2 }]);
    assert.deepEqual(result.chain.map(({ status }) => status), [301, 302, 200]);
  });
  await t.test('failure categories take precedence over temporary and expected status checks', async () => {
    for (const [from, to, expected] of [
      ['/end', '/elsewhere', 'not-redirected'],
      ['/wrong', '/end', 'wrong-destination'],
      ['/missing', '/end', 'wrong-destination'],
      ['/missing', '/404', 'destination-error'],
      ['/loop', '/end', 'loop'],
      ['/self-loop', '/end', 'loop'],
    ]) {
      const result = await check(row(base, from, to, { expectedStatus: 308 }));
      assert.equal(result.result, expected, from);
      assert.deepEqual(result.warnings, []);
    }
    const wrong = await check(row(base, '/wrong'));
    assert.equal(wrong.finalUrl, `${base}/elsewhere`);
    assert.match(wrong.message, /ended at .*\/elsewhere/);
    assert.match((await check(row(base, '/missing', '/404'))).message, /404/);
  });
  await t.test('hop limit counts redirects, permits its boundary and checks loops first', async () => {
    const boundary = await check(row(base, '/many/2'), { maxHops: 2 });
    assert.equal(boundary.result, 'pass');
    assert.equal(boundary.chain.length, 3);
    const exceeded = await check(row(base, '/many/3'), { maxHops: 2 });
    assert.equal(exceeded.result, 'too-many-hops');
    assert.deepEqual(exceeded.chain.map(({ status }) => status), [301, 301, 301]);
    assert.equal((await check(row(base, '/pass'), { maxHops: 0 })).result, 'too-many-hops');
    assert.equal((await check(row(base, '/self-loop'), { maxHops: 0 })).result, 'loop');
  });
  await t.test('302 and 307 require permission or a matching expected status', async () => {
    for (const status of [302, 307]) {
      const input = row(base, `/temporary${status}`);
      assert.equal((await check(input)).result, 'temporary');
      assert.equal((await check(input, { allowTemporary: true })).result, 'pass');
      assert.equal((await check({ ...input, expectedStatus: status })).result, 'pass');
      const mismatch = await check({ ...input, expectedStatus: 301 });
      assert.equal(mismatch.result, 'status-mismatch');
      assert.match(mismatch.message, new RegExp(`received HTTP ${status}`));
      assert.equal((await check({ ...input, expectedStatus: 301 }, { allowTemporary: true })).result, 'status-mismatch');
    }
    for (const [from, status] of [['/pass', 301], ['/permanent308', 308]]) {
      assert.equal((await check(row(base, from, '/end', { expectedStatus: status }))).result, 'pass');
      assert.equal((await check(row(base, from, '/end', { expectedStatus: 302 }))).result, 'status-mismatch');
    }
  });
  await t.test('relative Location and fragments resolve correctly', async () => {
    assert.equal((await check(row(base, '/relative/start'))).result, 'pass');
    assert.equal((await check(row(base, '/fragment'))).result, 'pass');
    assert.equal((await check(row(base, '/unsupported'))).result, 'error');
    assert.equal((await check(row(base, '/no-location'))).result, 'wrong-destination');
  });
  await t.test('trailing slash comparison is optional and query strings are preserved', async () => {
    assert.equal((await check(row(base, '/slash'))).result, 'wrong-destination');
    assert.equal((await check(row(base, '/slash'), { ignoreTrailingSlash: true })).result, 'pass');
    assert.equal((await check(row(base, '/query', '/end?kept=1'))).result, 'pass');
    assert.equal((await check(row(base, '/query', '/end?kept=2'))).result, 'wrong-destination');
    assert.equal((await check(row(base, '/query'))).result, 'wrong-destination');
  });
  await t.test('timeouts and network errors become results with messages', async () => {
    const timedOut = await check(row(base, '/timeout'), { timeout: 30 });
    assert.equal(timedOut.result, 'error');
    assert.match(timedOut.message, /timed out after 30 ms/);
    assert.deepEqual(timedOut.chain, []);
    const network = await check(row(base, '/network-error'));
    assert.equal(network.result, 'error');
    assert.ok(network.message.length > 0);
  });
});

test('normalisation handles scheme, host, default ports, fragments, slash and query', () => {
  assert.equal(normaliseUrl('HTTPS://WWW.EXAMPLE.COM:443/a?q=1#part'), 'https://www.example.com/a?q=1');
  assert.equal(normaliseUrl('HTTP://EXAMPLE.COM:80/a'), 'http://example.com/a');
  assert.equal(normaliseUrl('https://example.com:8443/a'), 'https://example.com:8443/a');
  assert.equal(normaliseUrl('https://example.com/a/?q=1', true), 'https://example.com/a?q=1');
  assert.equal(normaliseUrl('https://example.com/', true), 'https://example.com/');
  assert.equal(normaliseUrl('https://example.com/a/'), 'https://example.com/a/');
});

test('requests use manual redirects and an AbortSignal and retain partial chains on errors', async () => {
  const input = row('https://example.com', '/old');
  const result = await check(input, { fetchImpl: async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers['User-Agent'], 'redirect-map-check');
    assert.ok(options.signal instanceof AbortSignal);
    if (url === input.from) return new Response(null, { status: 301, headers: { location: '/end' } });
    throw new Error('offline');
  } });
  assert.equal(result.result, 'error');
  assert.equal(result.message, 'offline');
  assert.equal(result.finalUrl, input.to);
  assert.deepEqual(result.chain, [{ url: input.from, status: 301 }]);
});

test('CSV supports BOM, CRLF, headers, comments, quoted commas and doubled quotes', () => {
  const rows = parseCsv('\uFEFFFrOm,to,status\r\n# comment\r\n\r\n"/old,a","/new,a",301\r\n' +
    '  # another comment\r\n"/old?name=""quoted"",value",/new,\r\n', { base: 'https://www.example.com' });
  assert.deepEqual(rows, [
    { line: 4, from: 'https://www.example.com/old,a', to: 'https://www.example.com/new,a', expectedStatus: 301 },
    { line: 6, from: 'https://www.example.com/old?name=%22quoted%22,value', to: 'https://www.example.com/new' },
  ]);
  const noHeader = parseCsv('https://example.com/old,https://example.com/new');
  assert.equal(noHeader[0].line, 1);
  assert.equal(noHeader[0].from, 'https://example.com/old');
  assert.deepEqual(parseCsv('# comment\n\nfrom,to\n'), []);
});

test('CSV invalid rows keep line numbers and valid rows continue', () => {
  const rows = parseCsv(['from,to,status',
    '/old,/new,301',
    'https://EXAMPLE.COM:443/old#fragment,/other,',
    '/same,/same,',
    'not a URL,/end,',
    '/missing',
    '/bad-status,/end,303',
    '/empty,,',
    '/extra,/end,301,extra',
    '/good,/end,308',
    '"/bad"text,/end,',
    '"/unclosed,/end,',
  ].join('\n'), { base: 'https://example.com' });
  assert.equal(rows.length, 11);
  assert.deepEqual(rows.filter(({ result }) => result === 'invalid').map(({ line }) => line), [3, 4, 5, 6, 7, 8, 9, 11, 12]);
  assert.match(rows[1].message, /Duplicate/);
  assert.match(rows[2].message, /equal/);
  assert.match(rows[4].message, /columns/);
  assert.match(rows[5].message, /status/);
  assert.equal(rows[8].expectedStatus, 308);
  for (const invalid of rows.filter(({ result }) => result === 'invalid')) {
    assert.deepEqual(invalid.chain, []);
    assert.deepEqual(invalid.warnings, []);
    assert.equal(invalid.finalUrl, null);
    assert.ok(invalid.message);
  }
});

test('CSV rejects unsupported URLs per row and requires a base for either relative column', () => {
  for (const input of ['ftp://example.com/old,https://example.com/end',
    'https://example.com/old,not-a-url', '//example.com/old,https://example.com/end',
    'https://example.com/old,https://example.com:bad/end']) {
    assert.equal(parseCsv(input)[0].result, 'invalid', input);
  }
  assert.throws(() => parseCsv('from,to\n/old,https://example.com/end'), /Line 2: relative URLs need --base/);
  assert.throws(() => parseCsv('# comment\n\nhttps://example.com/old,/end'), /Line 3: relative URLs need --base/);
  const duplicates = parseCsv('https://example.com/old,bad\nhttps://example.com/old,https://example.com/end');
  assert.match(duplicates[1].message, /Duplicate/);
  assert.equal(parseCsv('https://EXAMPLE.COM:443/same#one,https://example.com/same#two')[0].result, 'invalid');
});

test('runner limits concurrency and preserves input order including invalid rows', async () => {
  const inputs = Array.from({ length: 7 }, (_, index) => row('https://example.com', `/old-${index}`, '/end', { line: index + 1 }));
  const invalid = parseCsv('bad,https://example.com/end')[0];
  inputs.splice(2, 0, invalid);
  let active = 0;
  let maximum = 0;
  const completed = [];
  const results = await run(inputs, { concurrency: 2, checker: async (input) => {
    active++;
    maximum = Math.max(maximum, active);
    if (input === inputs[0]) await new Promise((resolve) => setTimeout(resolve, 15));
    else await new Promise((resolve) => setImmediate(resolve));
    active--;
    completed.push(input);
    return { ...input, result: 'pass' };
  } });
  assert.equal(maximum, 2);
  assert.notEqual(completed[0], inputs[0]);
  assert.deepEqual(results.map(({ from }) => from), inputs.map(({ from }) => from));
  assert.equal(results[2], invalid);
  assert.equal(completed.length, 7);
  assert.deepEqual(await run([]), []);
  active = 0;
  maximum = 0;
  await run(inputs.filter((input) => input !== invalid), { checker: async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
  } });
  assert.equal(maximum, 5);
});

async function cli(args, { text = 'from,to\nhttps://example.com/old,https://example.com/end', ...options } = {}) {
  let stdout = '';
  let stderr = '';
  const code = await main(args, {
    stdout: { isTTY: false, write: (value) => { stdout += value; } },
    stderr: { write: (value) => { stderr += value; } },
    readFile: () => text,
    ...options,
  });
  return { code, stdout, stderr };
}

test('CLI parses defaults, options and bad values', () => {
  const readFile = (file, encoding) => {
    assert.equal(file, 'map.csv');
    assert.equal(encoding, 'utf8');
    return '/old,/end,301';
  };
  const options = parseArguments(['map.csv', '--base', 'https://www.example.com', '--concurrency', '2',
    '--timeout', '50', '--max-hops', '0', '--allow-temporary', '--ignore-trailing-slash', '--strict', '--json', '--no-colour'], readFile);
  assert.deepEqual(options, {
    rows: [{ line: 1, from: 'https://www.example.com/old', to: 'https://www.example.com/end', expectedStatus: 301 }],
    concurrency: 2, timeout: 50, maxHops: 0, allowTemporary: true,
    ignoreTrailingSlash: true, strict: true, json: true, noColour: true,
  });
  const defaults = parseArguments(['map.csv'], () => 'https://example.com/old,https://example.com/end');
  assert.equal(defaults.concurrency, 5);
  assert.equal(defaults.timeout, 10000);
  assert.equal(defaults.maxHops, 10);
  assert.equal(defaults.strict, false);
  assert.deepEqual(parseArguments(['--help']), { help: true });
  assert.deepEqual(parseArguments(['-h']), { help: true });
  for (const args of [[], ['--bad'], ['map.csv', 'other.csv'], ['map.csv', '--timeout'],
    ['map.csv', '--concurrency', '0'], ['map.csv', '--concurrency', '1.5'],
    ['map.csv', '--concurrency', '9007199254740992'], ['map.csv', '--timeout', '0'],
    ['map.csv', '--timeout', '2147483648'], ['map.csv', '--timeout', 'Infinity'],
    ['map.csv', '--max-hops=-1'], ['map.csv', '--max-hops', '1.5'],
    ['map.csv', '--base', 'not a URL'], ['map.csv', '--base', 'ftp://example.com']]) {
    assert.throws(() => parseArguments(args, readFile), undefined, args.join(' '));
  }
});

test('CLI returns help and usage exit codes without running checks', async () => {
  const runner = async () => { assert.fail('Usage and help must not run checks'); };
  const help = await cli(['--help'], { runner });
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Usage: redirect-map-check/);
  assert.equal(help.stderr, '');
  for (const args of [[], ['--bad'], ['map.csv', '--timeout', '0']]) {
    const result = await cli(args, { runner });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Usage: redirect-map-check/);
  }
  const unreadable = await cli(['map.csv'], { runner, readFile: () => { throw new Error('unreadable'); } });
  assert.equal(unreadable.code, 2);
  assert.match(unreadable.stderr, /Could not read/);
  const relative = await cli(['map.csv'], { text: 'from,to\n/old,/end', runner });
  assert.equal(relative.code, 2);
  assert.match(relative.stderr, /Line 2/);
});

test('CLI checks local CSV maps, JSON shape, strict warnings and exit codes 0 and 1', async (t) => {
  const { base } = await server(t);
  const args = ['map.csv', '--base', base, '--json'];
  const passed = await cli(args, { text: 'from,to\n/pass,/end' });
  assert.equal(passed.code, 0);
  assert.equal(passed.stderr, '');
  const parsed = JSON.parse(passed.stdout);
  assert.deepEqual(Object.keys(parsed), ['summary', 'results']);
  assert.deepEqual(parsed.summary, { total: 1, passed: 1, warnings: 0, failed: 0, invalid: 0 });
  assert.deepEqual(Object.keys(parsed.results[0]).sort(), ['chain', 'finalUrl', 'from', 'line', 'message', 'result', 'to', 'warnings']);
  assert.equal(parsed.results[0].result, 'pass');
  assert.equal(parsed.results[0].line, 2);
  assert.deepEqual(parsed.results[0].chain[0], { url: `${base}/pass`, status: 301 });
  const warned = await cli(args, { text: '/chain,/end' });
  assert.equal(warned.code, 0);
  assert.equal(JSON.parse(warned.stdout).summary.warnings, 1);
  const strict = await cli([...args, '--strict'], { text: '/chain,/end' });
  assert.equal(strict.code, 1);
  assert.equal(JSON.parse(strict.stdout).results[0].result, 'pass');
  for (const text of ['/wrong,/end', 'not-a-url,/end']) {
    assert.equal((await cli(args, { text })).code, 1);
  }
  assert.equal((await cli(args, { text: '/temporary302,/end' })).code, 1);
  assert.equal((await cli([...args, '--allow-temporary'], { text: '/temporary302,/end' })).code, 0);
  assert.equal((await cli([...args, '--ignore-trailing-slash'], { text: '/slash,/end' })).code, 0);
});

test('text reports show marks, reasons, chains and totals and JSON preserves results', async () => {
  const base = 'https://example.com';
  const fetchImpl = async (url) => new URL(url).pathname === '/end' ? new Response(null) :
    new Response(null, { status: 301, headers: { location: '/end' } });
  const passed = await check(row(base, '/old'), { fetchImpl });
  const warned = { ...passed, warnings: [{ type: 'chain', hops: 2 }] };
  const failed = { ...passed, result: 'wrong-destination', message: 'Unexpected destination\n\x1b[31m' };
  const invalid = parseCsv('bad,https://example.com/end')[0];
  const results = [passed, warned, failed, invalid];
  const text = report(results);
  assert.match(text, /PASS  Line 2: https:\/\/example.com\/old -> https:\/\/example.com\/end/);
  assert.match(text, /WARN .*chain: 2 redirects/);
  assert.match(text, /FAIL .*\[wrong-destination\].*301 -> 200/);
  assert.match(text, /FAIL .*\[invalid\]/);
  assert.match(text, /Total: 4, passed: 2, warnings: 1, failed: 1, invalid: 1/);
  assert.equal(text.includes('\x1b'), false);
  assert.ok(report(results, { colour: true }).includes('\x1b[33mWARN\x1b[0m'));
  assert.deepEqual(JSON.parse(report(results, { json: true })), { summary: summarise(results), results });
  assert.equal(exitCode([passed]), 0);
  assert.equal(exitCode([warned]), 0);
  assert.equal(exitCode([warned], { strict: true }), 1);
  assert.equal(exitCode([failed]), 1);
  assert.equal(exitCode([invalid]), 1);
});

test('CLI colour requires a TTY, no --no-colour and no NO_COLOR variable', async () => {
  const result = { line: 1, from: 'https://example.com/old', to: 'https://example.com/end',
    result: 'pass', warnings: [], chain: [], finalUrl: 'https://example.com/end', message: 'Matches' };
  for (const [isTTY, noColour, env, expected] of [
    [true, false, {}, true], [false, false, {}, false], [true, true, {}, false],
    [true, false, { NO_COLOR: '' }, false], [true, false, { NO_COLOR: '1' }, false],
  ]) {
    let output = '';
    const response = await cli(['map.csv', ...(noColour ? ['--no-colour'] : [])], {
      stdout: { isTTY, write: (value) => { output += value; } }, env, runner: async () => [result],
    });
    assert.equal(response.code, 0);
    assert.equal(output.includes('\x1b'), expected);
  }
});
