import { check } from './check.js';

export async function run(rows, { concurrency = 5, checker = check, ...options } = {}) {
  const results = new Array(rows.length);
  let next = 0;
  async function worker() {
    while (next < rows.length) {
      const index = next++;
      results[index] = rows[index].result === 'invalid' ? rows[index] : await checker(rows[index], options);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()));
  return results;
}
