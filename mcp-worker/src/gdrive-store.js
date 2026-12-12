// Almanac Stateless Google Drive Store (appDataFolder)
// Zero database on server: all user data lives exclusively in the user's own Google Drive.

import { createEmptyState } from './gist-store.js';

const DRIVE_FOLDER_NAME = 'Almanac';
const DRIVE_FILENAME = 'almanac-data.json';

function sanitizeState(state) {
  return {
    ...state,
    settings: {
      ...(state.settings || {}),
      apiKey: '',
      githubToken: ''
    }
  };
}

export async function refreshGoogleAccessToken(env, refreshToken) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('Worker 尚未配置 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google 令牌刷新失败（HTTP ${res.status}）${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error('Google 未返回 access_token');
  return data.access_token;
}

async function findOrCreateAlmanacFolder(accessToken) {
  const q = encodeURIComponent(
    `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  );
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id,name)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`查询 Google Drive 失败（HTTP ${res.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
  }
  const data = await res.json();
  if (Array.isArray(data.files) && data.files.length > 0) {
    return data.files[0].id;
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8'
    },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder'
    })
  });
  if (!createRes.ok) {
    const errBody = await createRes.text().catch(() => '');
    throw new Error(`创建 Almanac 文件夹失败（HTTP ${createRes.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
  }
  const created = await createRes.json();
  return created.id;
}

async function findOrCreateAppDataFile(accessToken) {
  const folderId = await findOrCreateAlmanacFolder(accessToken);
  const q = encodeURIComponent(
    `name='${DRIVE_FILENAME}' and '${folderId}' in parents and trashed=false`
  );
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&pageSize=5`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!listRes.ok) {
    const errBody = await listRes.text().catch(() => '');
    throw new Error(`查询 Google Drive 失败（HTTP ${listRes.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
  }
  const listData = await listRes.json();
  if (Array.isArray(listData.files) && listData.files.length > 0) {
    return listData.files[0].id;
  }

  // Create visible Almanac/almanac-data.json in user's My Drive
  const boundary = 'almanac_boundary_' + Math.random().toString(36).slice(2, 10);
  const metadata = JSON.stringify({ name: DRIVE_FILENAME, parents: [folderId] });
  const initialJson = JSON.stringify(sanitizeState(createEmptyState()), null, 2);
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${initialJson}\r\n` +
    `--${boundary}--`;

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: multipartBody
    }
  );
  if (!createRes.ok) {
    const errBody = await createRes.text().catch(() => '');
    throw new Error(`初始化 Google Drive 数据文件失败（HTTP ${createRes.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
  }
  const created = await createRes.json();
  return created.id;
}

export function createGoogleDriveStore(env, refreshToken) {
  let cachedToken = '';
  let cachedFileId = '';

  async function ensureReady() {
    if (!cachedToken) cachedToken = await refreshGoogleAccessToken(env, refreshToken);
    if (!cachedFileId) cachedFileId = await findOrCreateAppDataFile(cachedToken);
    return { accessToken: cachedToken, fileId: cachedFileId };
  }

  return {
    async readState() {
      const { accessToken, fileId } = await ensureReady();
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`读取 Google Drive 数据失败（HTTP ${res.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
      }
      const text = await res.text();
      let parsed = {};
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = {};
        }
      }
      const base = createEmptyState();
      const state = {
        ...base,
        ...parsed,
        meta: { ...base.meta, ...(parsed.meta || {}) },
        settings: { ...base.settings, ...(parsed.settings || {}) }
      };
      return state;
    },

    async writeState(state) {
      const { accessToken, fileId } = await ensureReady();
      const now = new Date().toISOString();
      state.meta = {
        ...(state.meta || {}),
        updatedAt: now,
        lastSyncAt: now
      };
      const res = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8'
          },
          body: JSON.stringify(sanitizeState(state), null, 2)
        }
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`写入 Google Drive 失败（HTTP ${res.status}）${errBody ? `: ${errBody.slice(0, 180)}` : ''}`);
      }
      return state;
    }
  };
}
