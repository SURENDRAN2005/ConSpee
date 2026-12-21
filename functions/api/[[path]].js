/**
 * Cloudflare Pages Function: proxies /api/* to the Node + MongoDB backend (e.g. Render)
 * so auth cookies and Google OAuth work seamlessly on your *.pages.dev domain.
 */
export async function onRequest(context) {
  const { request, env } = context
  const origin = (env.API_ORIGIN || 'https://conspee.onrender.com').replace(/\/+$/, '')
  const incomingUrl = new URL(request.url)
  const targetUrl = origin + incomingUrl.pathname + incomingUrl.search

  const headers = new Headers(request.headers)
  headers.set('x-forwarded-host', incomingUrl.host)
  headers.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''))
  headers.delete('host')

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body
    init.duplex = 'half'
  }

  const upstream = await fetch(targetUrl, init)
  const resHeaders = new Headers(upstream.headers)
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders,
  })
}
