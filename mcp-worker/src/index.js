// Almanac Cloud MCP Worker Entrypoint (Cloudflare Workers, 24/7 Edge)
// Endpoints:
//   GET  /health               -> Health check
//   POST /mcp or /mcp/<secret> -> Remote MCP (Streamable HTTP)
//   POST /capture              -> Quick capture for iOS Shortcuts / Gemini App

import { handleMcpJsonRpc } from './mcp-handler.js';
import {
  readGistState,
  writeGistState,
  genId,
  nowOccurredStr,
  normalizeCategory,
  normalizeValence
} from './gist-store.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function verifySecret(request, url, env, pathSecret = '') {
  const expected = String(env.MCP_SECRET || '').trim();
  if (!expected) return false; // Fail closed if secret not configured
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const queryToken = url.searchParams.get('token') || '';
  return (
    (bearer && timingSafeEqual(bearer, expected)) ||
    (pathSecret && timingSafeEqual(pathSecret, expected)) ||
    (queryToken && timingSafeEqual(queryToken, expected))
  );
}

async function handleQuickCapture(request, env) {
  let body = {};
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    body = await request.json();
  } else {
    body = { text: await request.text() };
  }

  const text = String(body.text || '').trim();
  if (!text) return jsonRes({ ok: false, error: 'text 不能为空' }, 400);

  const { gistId, state } = await readGistState(env);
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
    await writeGistState(env, gistId, state);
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
  await writeGistState(env, gistId, state);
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
      return jsonRes({ ok: true, service: 'almanac-mcp', mode: 'cloudflare-worker' });
    }

    // Match /mcp or /mcp/<secret>
    const mcpMatch = path.match(/^\/mcp(?:\/([^/]+))?$/);
    if (mcpMatch) {
      const pathSecret = decodeURIComponent(mcpMatch[1] || '');
      if (!verifySecret(request, url, env, pathSecret)) {
        return jsonRes({ error: 'Unauthorized' }, 401);
      }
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
        const results = (await Promise.all(payload.map(item => handleMcpJsonRpc(env, item)))).filter(Boolean);
        if (results.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
        return jsonRes(results);
      }

      const resp = await handleMcpJsonRpc(env, payload);
      if (!resp) return new Response(null, { status: 202, headers: CORS_HEADERS });
      return jsonRes(resp);
    }

    // Match /capture or /capture/<secret> (for iOS Shortcuts / Gemini App)
    const capMatch = path.match(/^\/capture(?:\/([^/]+))?$/);
    if (capMatch && request.method === 'POST') {
      const pathSecret = decodeURIComponent(capMatch[1] || '');
      if (!verifySecret(request, url, env, pathSecret)) {
        return jsonRes({ error: 'Unauthorized' }, 401);
      }
      try {
        return await handleQuickCapture(request, env);
      } catch (err) {
        return jsonRes({ ok: false, error: err.message }, 500);
      }
    }

    return jsonRes({ error: 'Not Found' }, 404);
  }
};
