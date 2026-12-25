// logPlan can embed public demo-field records. Use a nearby Finney point distinct
// at the four decimals used by planMemory and planCacheKey, even on a cache hit.
export const kansasPoint = { lat: 38.1095, lon: -100.7061 };
export const replayId = 'jun-2022';

export function smokeOptions(env) {
  return {
    replayEnabled: env.E2E_REPLAY === '1',
    aiEnabled: env.E2E_AI === '1',
    explainEnabled: env.E2E_EXPLAIN === '1',
  };
}

function requestBody(request) {
  try { return request.postDataJSON(); } catch { return null; }
}

export function smokeGuard(base, result, { replayEnabled, aiEnabled, explainEnabled }) {
  const { name } = result;
  let replaySent = false;
  return async route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    const method = request.method();
    // Avoid starting Cloudflare analytics. Keep all unexpected writes (including RUM) blocked.
    if (method === 'GET' && origin === 'https://static.cloudflareinsights.com'
        && /^\/beacon\.min\.js(?:\/|$)/.test(pathname)) return route.abort('blockedbyclient');
    const explain = pathname === '/api/research/explain';
    const chat = pathname === '/api/scout/chat';
    const replay = pathname === '/api/fieldwatch/agent/finney-ks/check';
    if (!explain && !chat && !replay && ['GET', 'HEAD', 'OPTIONS'].includes(method)) return route.continue();
    if (origin === base.origin && method === 'POST') {
      // Playwright only routes the first hop. A 307/308 could otherwise send the
      // same POST to a paid endpoint or a different origin without another check.
      async function sendPost() {
        const response = await route.fetch({ maxRedirects: 0, timeout: 180_000 }).catch(() => null);
        if (!response) return route.abort('failed');
        if (response.status() >= 300 && response.status() < 400) {
          result.blockedWrites.push(`POST ${pathname} redirect (${response.status()})`);
          return route.abort('blockedbyclient');
        }
        return route.fulfill({ response });
      }
      if (pathname === '/api/wind-screen') return sendPost();
      if (pathname === '/api/plan' && name === 'kansas-plan') {
        const body = requestBody(request);
        if (body?.lat === kansasPoint.lat && body.lon === kansasPoint.lon) return sendPost();
      }
      if (explain && name === 'kansas-plan') {
        if (explainEnabled) return sendPost();
        // PlanExplanation handles a failed fetch as unavailable. Never fabricate a successful narrative.
        result.skippedExplanations++;
        return route.abort('blockedbyclient');
      }
      if (chat && aiEnabled && name === 'sprout') return sendPost();
      if (replay && replayEnabled && name === 'field-watch' && !replaySent) {
        const body = requestBody(request);
        if (body?.mode === 'replay' && body.replayId === replayId) {
          replaySent = true; // Reserve the single attempt before awaiting the network.
          return sendPost();
        }
      }
    }
    result.blockedWrites.push(`${method} ${pathname}`);
    return route.abort('blockedbyclient');
  };
}
