export function summarise(results) {
  return {
    total: results.length,
    passed: results.filter((row) => row.result === 'pass').length,
    warnings: results.filter((row) => row.warnings.length > 0).length,
    failed: results.filter((row) => !['pass', 'invalid'].includes(row.result)).length,
    invalid: results.filter((row) => row.result === 'invalid').length,
  };
}

export function exitCode(results, { strict = false } = {}) {
  const summary = summarise(results);
  return summary.failed || summary.invalid || (strict && summary.warnings) ? 1 : 0;
}

function clean(value) {
  return String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

export function report(results, { json = false, colour = false } = {}) {
  const summary = summarise(results);
  if (json) return `${JSON.stringify({ summary, results }, null, 2)}\n`;
  const lines = results.map((row) => {
    const mark = row.result !== 'pass' ? 'FAIL' : row.warnings.length ? 'WARN' : 'PASS';
    const code = mark === 'PASS' ? 32 : mark === 'WARN' ? 33 : 31;
    const label = colour ? `\x1b[${code}m${mark}\x1b[0m` : mark;
    const chain = row.chain.map(({ status }) => status).join(' -> ');
    const detail = row.result !== 'pass' ? ` [${row.result}] ${row.message} (${chain || 'no responses'})` :
      row.warnings.length ? ` (chain: ${row.warnings[0].hops} redirects)` : '';
    return `${label}  Line ${row.line}: ${clean(row.from)} -> ${clean(row.finalUrl ?? row.to)}${clean(detail)}`;
  });
  lines.push(`Total: ${summary.total}, passed: ${summary.passed}, warnings: ${summary.warnings}, failed: ${summary.failed}, invalid: ${summary.invalid}`);
  return `${lines.join('\n')}\n`;
}
