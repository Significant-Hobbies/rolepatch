/**
 * Backend performance timing middleware for Workers.
 *
 * Wraps a fetch handler to measure response time with
 * `performance.now()`, reports it via the `Server-Timing` response header,
 * and logs requests slower than 200 ms via `console.warn`.
 */
import { DAILY_PATH, dailyActions } from './daily-actions.mjs';
import { observeRequest } from './app-health.mjs';

export function withTiming(handler) {
  return async (request, env, ctx) => {
    const url = new URL(request.url);
    // Never instrument, cache or forward the private reporting endpoint.
    if (url.pathname === DAILY_PATH) return dailyActions(request, env);
    const start = performance.now();
    const response = await handler(request, env, ctx);
    const duration = performance.now() - start;

    // Add Server-Timing header
    const headers = new Headers(response.headers);
    headers.set('Server-Timing', `app;dur=${Math.round(duration)}`);
    const timedResponse = new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
      // `response.body` already represents the inner response's encoded or
      // identity bytes. Re-running automatic encoding here can add a second
      // gzip layer while preserving only one Content-Encoding header.
      encodeBody: 'manual',
    });

    // Log slow requests
    if (duration > 200) {
      console.warn(`[slow] ${request.method} ${url.pathname} — ${Math.round(duration)}ms`);
    }

    observeRequest(request, timedResponse, duration, env, ctx);
    return timedResponse;
  };
}
