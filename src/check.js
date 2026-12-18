import { httpUrl, normaliseUrl } from './csv.js';

export async function check(row, { timeout = 10000, maxHops = 10, allowTemporary = false,
  ignoreTrailingSlash = false, fetchImpl = fetch } = {}) {
  if (row.result === 'invalid') return row;
  const { line, from, to, expectedStatus } = row;
  const chain = [];
  const warnings = [];
  const seen = new Set();
  let finalUrl = from;
  let hops = 0;
  const finish = (result, message) => ({ line, from, to, result, warnings, chain, finalUrl, message });
  for (;;) {
    let signal;
    try {
      finalUrl = httpUrl(finalUrl).href;
      seen.add(finalUrl);
      signal = AbortSignal.timeout(timeout);
      const response = await fetchImpl(finalUrl, {
        method: 'GET', redirect: 'manual', credentials: 'omit',
        headers: { 'User-Agent': 'redirect-map-check' }, signal,
      });
      chain.push({ url: finalUrl, status: response.status });
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (response.status >= 300 && response.status < 400 && location) {
        const next = httpUrl(new URL(location, finalUrl)).href;
        hops++;
        if (seen.has(next)) {
          finalUrl = next;
          return finish('loop', 'A URL repeats in the redirect chain');
        }
        if (hops > maxHops) return finish('too-many-hops', `More than ${maxHops} redirects`);
        finalUrl = next;
        continue;
      }
      break;
    } catch (error) {
      const message = signal?.aborted ? `Request timed out after ${timeout} ms` :
        error.cause?.code ? `${error.message} (${error.cause.code})` : error.message;
      return finish('error', message);
    }
  }
  const firstStatus = chain[0].status;
  const finalStatus = chain.at(-1).status;
  if (firstStatus < 300 || firstStatus >= 400) {
    return finish('not-redirected', `First response was HTTP ${firstStatus}`);
  }
  if (normaliseUrl(finalUrl, ignoreTrailingSlash) !== normaliseUrl(to, ignoreTrailingSlash)) {
    return finish('wrong-destination', `Expected ${to}; ended at ${finalUrl}`);
  }
  if (finalStatus < 200 || finalStatus >= 300) {
    return finish('destination-error', `Destination returned HTTP ${finalStatus}`);
  }
  if ([302, 307].includes(firstStatus) && expectedStatus === undefined && !allowTemporary) {
    return finish('temporary', `First redirect was temporary (HTTP ${firstStatus})`);
  }
  if (expectedStatus !== undefined && firstStatus !== expectedStatus) {
    return finish('status-mismatch', `Expected first-hop HTTP ${expectedStatus}; received HTTP ${firstStatus}`);
  }
  if (hops > 1) warnings.push({ type: 'chain', hops });
  return finish('pass', hops > 1 ? `Redirect chain: ${hops} hops` : 'Redirect matches the map');
}
