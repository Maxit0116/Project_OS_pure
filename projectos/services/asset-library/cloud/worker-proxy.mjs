/**
 * Project OS Asset Library — Cloudflare Worker Proxy Template (M7)
 *
 * Strictly proxies non-OSS / proprietary-API asset providers (Unsplash, Pexels,
 * Pixabay, GIPHY, Tenor, Freesound, Openverse, SVGL) without mirroring assets.
 *
 * Deploy:
 *   wrangler secret put UNSPLASH_ACCESS_KEY
 *   wrangler secret put PEXELS_API_KEY
 *   wrangler secret put PIXABAY_API_KEY
 *   wrangler secret put GIPHY_API_KEY
 *   wrangler secret put TENOR_API_KEY
 *   wrangler secret put FREESOUND_API_KEY
 *   wrangler deploy
 *
 * Never commit live keys to Git.
 */

const ALLOWED_PROVIDERS = {
  unsplash: {
    baseUrl: 'https://api.unsplash.com/search/photos',
    auth: (env, headers) => {
      if (env.UNSPLASH_ACCESS_KEY) {
        headers.set('Authorization', `Client-ID ${env.UNSPLASH_ACCESS_KEY}`)
      }
    },
    queryParam: 'query',
  },
  pexels: {
    baseUrl: 'https://api.pexels.com/v1/search',
    auth: (env, headers) => {
      if (env.PEXELS_API_KEY) headers.set('Authorization', env.PEXELS_API_KEY)
    },
    queryParam: 'query',
  },
  pixabay: {
    baseUrl: 'https://pixabay.com/api/',
    auth: (env, _headers, url) => {
      if (env.PIXABAY_API_KEY) url.searchParams.set('key', env.PIXABAY_API_KEY)
    },
    queryParam: 'q',
  },
  giphy: {
    baseUrl: 'https://api.giphy.com/v1/gifs/search',
    auth: (env, _headers, url) => {
      if (env.GIPHY_API_KEY) url.searchParams.set('api_key', env.GIPHY_API_KEY)
    },
    queryParam: 'q',
  },
  tenor: {
    baseUrl: 'https://tenor.googleapis.com/v2/search',
    auth: (env, _headers, url) => {
      if (env.TENOR_API_KEY) url.searchParams.set('key', env.TENOR_API_KEY)
    },
    queryParam: 'q',
  },
  freesound: {
    baseUrl: 'https://freesound.org/apiv2/search/text/',
    auth: (env, headers) => {
      if (env.FREESOUND_API_KEY) {
        headers.set('Authorization', `Token ${env.FREESOUND_API_KEY}`)
      }
    },
    queryParam: 'query',
  },
  openverse: {
    baseUrl: 'https://api.openverse.org/v1/images/',
    auth: () => {},
    queryParam: 'q',
  },
  svgl: {
    baseUrl: 'https://api.svgl.app/',
    auth: () => {},
    queryParam: 'search',
  },
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }
    if (request.method !== 'GET') {
      return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS })
    }

    const reqUrl = new URL(request.url)
    const match = /^\/proxy\/([a-z0-9-]+)$/i.exec(reqUrl.pathname)
    if (!match) {
      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      })
    }

    const providerId = match[1].toLowerCase()
    const spec = ALLOWED_PROVIDERS[providerId]
    if (!spec) {
      return new Response(JSON.stringify({ error: `Unsupported provider: ${providerId}` }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      })
    }

    const query = (reqUrl.searchParams.get('q') ?? '').trim().slice(0, 160)
    const limit = Math.min(Math.max(Number(reqUrl.searchParams.get('limit') ?? 20) || 20, 1), 30)

    const upstreamUrl = new URL(spec.baseUrl)
    if (query) upstreamUrl.searchParams.set(spec.queryParam, query)
    upstreamUrl.searchParams.set('per_page', String(limit))
    upstreamUrl.searchParams.set('limit', String(limit))

    const headers = new Headers({
      Accept: 'application/json',
      'User-Agent': 'ProjectOS-AssetProxy/1.0',
    })
    spec.auth(env, headers, upstreamUrl)

    const upstreamRes = await fetch(upstreamUrl.toString(), { headers })
    const body = await upstreamRes.text()
    return new Response(body, {
      status: upstreamRes.status,
      headers: {
        'Content-Type': upstreamRes.headers.get('Content-Type') ?? 'application/json',
        'Cache-Control': 'public, max-age=300',
        ...CORS_HEADERS,
      },
    })
  },
}
