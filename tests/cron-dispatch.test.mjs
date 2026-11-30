// The 10-minute timer must reach its last step: asking GitHub to run update.yml, which fetches new matches from EA and posts the results.
// On 2026-11-27 a call to once() without its import threw half way through, so match results stopped (GitHub's own schedule only runs every 6-12 h).
import { env } from './mock.mjs';
import worker from '../bot/worker.js';
import { t, done } from './lib.mjs';

const realFetch = globalThis.fetch, realError = console.error;
let dispatched = 0;
const crashed = [];
console.error = (...a) => { if (/^job .* crashed/.test(String(a[0]))) crashed.push(a.join(' ')); else realError(...a); };
globalThis.fetch = async (url) => {
  if (String(url).endsWith('/actions/workflows/update.yml/dispatches')) dispatched++;
  return new Response('{}', { status: 200 });
};
// every flag-gated job on, so each line of the timer is really run
const flags = Object.fromEntries(['absence', 'mascot', 'serverIntel', 'navigator', 'engagementPoints', 'pointsEconomy', 'insights', 'statInsights', 'reminders', 'memberLive', 'watchlist', 'fun', 'birthday', 'serverTools', 'cardStudio', 'pins', 'rushLfg'].map((k) => [k, 'members']));
const e = { ...env, FEATURES: JSON.stringify(flags), GH_DISPATCH_TOKEN: 'test-token', GITHUB_REPO: 'owner/repo' };
for (const cron of ['*/10 * * * *', '* * * * *']) {
  const pending = [];
  let threw = null;
  await worker.scheduled({ cron }, e, { waitUntil: (p) => pending.push(p) }).catch((x) => { threw = x; });
  await Promise.allSettled(pending);
  t(`${cron}: the timer finishes`, !threw, threw?.message);
}
t('the 10-minute timer asks for the site update exactly once', dispatched === 1, String(dispatched));
t('no timer job crashes while starting', crashed.length === 0, crashed.join('; '));
globalThis.fetch = realFetch; console.error = realError;
done();
