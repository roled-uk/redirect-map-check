export function httpUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only http and https URLs are allowed');
  }
  if (url.username || url.password) throw new Error('URLs must not contain credentials');
  url.hash = '';
  return url;
}

export function normaliseUrl(value, ignoreTrailingSlash = false) {
  const url = httpUrl(value);
  if (ignoreTrailingSlash) url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.href;
}

function records(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const parsed = [];
  for (let i = 0; i < lines.length; i++) {
    let raw = lines[i];
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const line = i + 1;
    const cells = [];
    let field = '';
    let quoted = false;
    let closed = false;
    let error = '';
    for (let j = 0; j < raw.length; j++) {
      const char = raw[j];
      if (quoted) {
        if (char === '"' && raw[j + 1] === '"') { field += '"'; j++; }
        else if (char === '"') { quoted = false; closed = true; }
        else field += char;
      } else if (char === ',') {
        cells.push(field.trim());
        field = '';
        closed = false;
      } else if (char === '"' && !field.trim() && !closed) {
        quoted = true;
        field = '';
      } else if (char === '"' || (closed && char.trim())) {
        error = 'Invalid quoting in CSV field';
      } else if (!closed) field += char;
      if (quoted && j === raw.length - 1 && i + 1 < lines.length) raw += `\n${lines[++i]}`;
    }
    if (quoted) error = 'Unclosed quoted CSV field';
    cells.push(field.trim());
    parsed.push({ line, cells, error });
  }
  return parsed;
}

function resolveValue(value, base) {
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) {
    return httpUrl(new URL(value, base)).href;
  }
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(value)) throw new Error('Invalid URL');
  return httpUrl(value).href;
}

export function parseCsv(text, { base } = {}) {
  if (base !== undefined) base = httpUrl(base).href;
  const seen = new Set();
  const rows = [];
  let first = true;
  for (const { line, cells, error } of records(text)) {
    if (first && !error && cells[0].toLowerCase() === 'from') { first = false; continue; }
    first = false;
    const [from = '', to = '', status = ''] = cells;
    const row = { line, from, to };
    let message = error;
    if (!message && (cells.length < 2 || cells.length > 3 || !from || !to)) {
      message = 'Expected from,to columns and an optional status column';
    }
    if (!message) {
      // Missing --base is a usage error, rather than an invalid map row.
      for (const value of [from, to]) {
        if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') && !base) {
          throw new Error(`Line ${line}: relative URLs need --base`);
        }
      }
      try {
        row.from = resolveValue(from, base);
        if (seen.has(row.from)) throw new Error('Duplicate from URL');
        seen.add(row.from);
        row.to = resolveValue(to, base);
        if (row.from === row.to) throw new Error('from and to URLs are equal');
        if (status && !['301', '302', '307', '308'].includes(status)) {
          throw new Error('Expected status must be 301, 302, 307 or 308');
        }
        if (status) row.expectedStatus = Number(status);
      } catch (error) {
        message = error.message;
      }
    }
    rows.push(message ? { line, from, to, result: 'invalid', warnings: [], chain: [],
      finalUrl: null, message } : row);
  }
  return rows;
}
