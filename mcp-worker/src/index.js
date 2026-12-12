// Almanac Cloud MCP Worker Entrypoint (Cloudflare Workers, 24/7 Edge, Zero User DB)
// Supports TWO storage backends transparently:
//   1. Multi-tenant Google Drive (`gd_<encrypted>` token) -> user's own Google Drive appDataFolder
//   2. Personal GitHub Gist (`env.MCP_SECRET` token)      -> owner's existing Private Gist

import { handleMcpJsonRpc } from './mcp-handler.js';
import {
  readGistState,
  writeGistState,
  genId,
  nowOccurredStr,
  normalizeCategory,
  normalizeValence
} from './gist-store.js';
import { encryptDriveToken, decryptDriveToken } from './crypto.js';
import { createGoogleDriveStore } from './gdrive-store.js';

const DEFAULT_PWA_URL = 'https://thaliatwong-uni.github.io/almanac/';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Accept'
};

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS }
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function extractToken(request, url, pathToken = '') {
  if (pathToken) return pathToken;
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return url.searchParams.get('token') || '';
}

function createGistStoreAdapter(env) {
  let lastGistId = '';
  return {
    async readState() {
      const { gistId, state } = await readGistState(env);
      lastGistId = gistId;
      return state;
    },
    async writeState(state) {
      if (!lastGistId) {
        const { gistId } = await readGistState(env);
        lastGistId = gistId;
      }
      return writeGistState(env, lastGistId, state);
    }
  };
}

async function resolveStoreFromToken(env, token) {
  if (!token) return null;

  // 1. Multi-tenant stateless Google Drive token (`gd_...`)
  if (token.startsWith('gd_')) {
    try {
      const payload = await decryptDriveToken(env, token);
      return createGoogleDriveStore(env, payload.rt);
    } catch {
      return null;
    }
  }

  // 2. Owner's existing personal Gist secret (`env.MCP_SECRET`)
  const expected = String(env.MCP_SECRET || '').trim();
  if (expected && timingSafeEqual(token, expected)) {
    return createGistStoreAdapter(env);
  }

  return null;
}

function safeRedirectUrl(raw) {
  if (!raw) return DEFAULT_PWA_URL;
  try {
    const u = new URL(raw);
    if (
      u.hostname === 'thaliatwong-uni.github.io' ||
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname.endsWith('.pages.dev')
    ) {
      return u.origin + u.pathname;
    }
  } catch {}
  return DEFAULT_PWA_URL;
}

async function handleGoogleOAuthStart(url, env) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) {
    return jsonRes({ error: 'GOOGLE_CLIENT_ID 尚未配置' }, 500);
  }
  const pwaRedirect = safeRedirectUrl(url.searchParams.get('redirect'));
  const callbackUri = `${url.origin}/auth/google/callback`;
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', callbackUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email'
  );
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', pwaRedirect);
  return Response.redirect(authUrl.toString(), 302);
}

async function handleGoogleOAuthCallback(url, env) {
  const error = url.searchParams.get('error');
  const pwaRedirect = safeRedirectUrl(url.searchParams.get('state'));
  if (error) {
    return Response.redirect(`${pwaRedirect}#gd_error=${encodeURIComponent(error)}`, 302);
  }

  const code = url.searchParams.get('code');
  if (!code) {
    return Response.redirect(`${pwaRedirect}#gd_error=missing_code`, 302);
  }

  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  const callbackUri = `${url.origin}/auth/google/callback`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: callbackUri,
      grant_type: 'authorization_code'
    }).toString()
  });

  if (!tokenRes.ok) {
    return Response.redirect(`${pwaRedirect}#gd_error=token_exchange_failed`, 302);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData.refresh_token) {
    return Response.redirect(`${pwaRedirect}#gd_error=missing_refresh_token`, 302);
  }
  if (!String(tokenData.scope || '').includes('drive.appdata')) {
    return Response.redirect(
      `${pwaRedirect}#gd_error=${encodeURIComponent('请勾选允许访问 Google Drive 专属空间权限后再点继续')}`,
      302
    );
  }

  let email = '';
  if (tokenData.access_token) {
    try {
      const infoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      if (infoRes.ok) {
        const info = await infoRes.json();
        email = info.email || '';
      }
    } catch {}
  }

  const encryptedToken = await encryptDriveToken(env, { rt: tokenData.refresh_token, email });
  return Response.redirect(
    `${pwaRedirect}#gd_token=${encodeURIComponent(encryptedToken)}&gd_email=${encodeURIComponent(email)}`,
    302
  );
}

async function handleQuickCapture(request, store) {
  let body = {};
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/json')) body = await request.json();
  else body = { text: await request.text() };

  const text = String(body.text || '').trim();
  if (!text) return jsonRes({ ok: false, error: 'text 不能为空' }, 400);

  const state = await store.readState();
  const now = new Date().toISOString();
  const type = body.type === 'experience' ? 'experience' : 'thought';

  if (type === 'experience') {
    const entry = {
      id: genId('exp'),
      summary: text,
      category: normalizeCategory(body.category),
      occurred_at: String(body.occurred_at || nowOccurredStr()).trim(),
      created_at: now
    };
    state.experiences.unshift(entry);
    await store.writeState(state);
    return jsonRes({ ok: true, message: `已记录经历（${entry.category}）`, id: entry.id });
  }

  const entry = {
    id: genId('t'),
    text,
    tag: ['偏好', '反思', '随想'].includes(body.tag) ? body.tag : '随想',
    mood: '觉察',
    valence: normalizeValence(body.valence),
    created_at: now
  };
  state.thoughts.unshift(entry);
  await store.writeState(state);
  return jsonRes({ ok: true, message: '已记录思绪到 Almanac', id: entry.id });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (path === '/' || path === '/health') {
      return jsonRes({ ok: true, service: 'almanac-mcp', mode: 'stateless-gdrive-and-gist' });
    }

    // Google OAuth routes
    if (path === '/auth/google/start' && request.method === 'GET') {
      return handleGoogleOAuthStart(url, env);
    }
    if (path === '/auth/google/callback' && request.method === 'GET') {
      return handleGoogleOAuthCallback(url, env);
    }

    // Stateless PWA <-> User's Google Drive API
    if (path === '/api/drive/state') {
      const token = extractToken(request, url);
      if (!token.startsWith('gd_')) return jsonRes({ error: 'Unauthorized' }, 401);
      const store = await resolveStoreFromToken(env, token);
      if (!store) return jsonRes({ error: 'Unauthorized' }, 401);
      try {
        if (request.method === 'GET') {
          const state = await store.readState();
          return jsonRes({ ok: true, state });
        }
        if (request.method === 'PUT' || request.method === 'POST') {
          const incoming = await request.json();
          const saved = await store.writeState(incoming);
          return jsonRes({ ok: true, state: saved });
        }
        return jsonRes({ error: 'Method Not Allowed' }, 405);
      } catch (err) {
        return jsonRes({ ok: false, error: err.message, message: err.message }, 500);
      }
    }

    // Remote MCP endpoint (/mcp or /mcp/<token>)
    const mcpMatch = path.match(/^\/mcp(?:\/([^/]+))?$/);
    if (mcpMatch) {
      const token = extractToken(request, url, decodeURIComponent(mcpMatch[1] || ''));
      const store = await resolveStoreFromToken(env, token);
      if (!store) return jsonRes({ error: 'Unauthorized' }, 401);
      if (request.method === 'GET') {
        return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
      }
      if (request.method !== 'POST') {
        return jsonRes({ error: 'Method Not Allowed' }, 405);
      }

      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonRes({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }, 400);
      }

      if (Array.isArray(payload)) {
        const results = (await Promise.all(payload.map(item => handleMcpJsonRpc(store, item)))).filter(Boolean);
        if (results.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
        return jsonRes(results);
      }

      const resp = await handleMcpJsonRpc(store, payload);
      if (!resp) return new Response(null, { status: 202, headers: CORS_HEADERS });
      return jsonRes(resp);
    }

    // Quick capture endpoint (/capture or /capture/<token>)
    const capMatch = path.match(/^\/capture(?:\/([^/]+))?$/);
    if (capMatch && request.method === 'POST') {
      const token = extractToken(request, url, decodeURIComponent(capMatch[1] || ''));
      const store = await resolveStoreFromToken(env, token);
      if (!store) return jsonRes({ error: 'Unauthorized' }, 401);
      try {
        return await handleQuickCapture(request, store);
      } catch (err) {
        return jsonRes({ ok: false, error: err.message, message: err.message }, 500);
      }
    }

    return jsonRes({ error: 'Not Found' }, 404);
  }
};
