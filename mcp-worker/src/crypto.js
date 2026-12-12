// Zero-dependency Web Crypto AES-256-GCM stateless token vault for Cloudflare Workers

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(secret) {
  if (!secret || secret.length < 16) {
    throw new Error('Worker 缺少加密密钥 ENCRYPTION_KEY');
  }
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(secret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptDriveToken(env, payload) {
  const key = await deriveKey(String(env.ENCRYPTION_KEY || env.MCP_SECRET || ''));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const cipher = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, iv.length);
  return `gd_${toBase64Url(combined)}`;
}

export async function decryptDriveToken(env, token) {
  if (typeof token !== 'string' || !token.startsWith('gd_')) {
    throw new Error('无效的 Google Drive 令牌格式');
  }
  const key = await deriveKey(String(env.ENCRYPTION_KEY || env.MCP_SECRET || ''));
  const combined = fromBase64Url(token.slice(3));
  if (combined.length < 28) throw new Error('令牌数据损坏');
  const iv = combined.slice(0, 12);
  const cipher = combined.slice(12);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  const obj = JSON.parse(decoder.decode(plainBuf));
  if (!obj?.rt) throw new Error('令牌缺少 refresh_token');
  return obj;
}
