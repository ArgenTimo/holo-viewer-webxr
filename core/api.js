// Клиент holo-web API (только чтение). Контракт — /api-docs/guide.html holo-web:
// ошибки ветвятся по error.code, каталог синхронизируется через ETag,
// незнакомые поля игнорируются, URL файлов берутся из каталога как есть.
//
// По умолчанию API — тот же адрес, что и у страницы: сервер приложения
// (scripts/serve.py) проксирует /api/v1 в holo-web и переписывает ссылки на
// файлы на свой адрес. Поэтому демо живёт по одной ссылке. ?api=<адрес> —
// другой API только для этой страницы: не запоминается, чтобы чужая ссылка
// не могла навсегда подменить источник моделей.

export const APP_VERSION = '2.0.0';

const STORAGE_CATALOG = 'holo.catalog.';

function storageGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* приватный режим */ }
}

export function normalizeBase(raw) {
  if (!raw) return null;
  try {
    const u = new URL(String(raw).trim(), location.href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
  } catch (e) {
    return null;
  }
}

export function resolveBase() {
  return normalizeBase(new URLSearchParams(location.search).get('api')) || location.origin;
}

function apiError(code, message, status) {
  const e = new Error(message);
  e.code = code;
  e.status = status;
  return e;
}

async function readError(resp) {
  try {
    const body = await resp.json();
    const err = body && body.error;
    return apiError(err && err.code || (resp.status === 503 ? 'UNAVAILABLE' : 'HTTP_' + resp.status),
      err && err.message || resp.statusText, resp.status);
  } catch (e) {
    return apiError(resp.status === 503 ? 'UNAVAILABLE' : 'HTTP_' + resp.status, resp.statusText, resp.status);
  }
}

async function getJson(base, path, headers) {
  let resp;
  try {
    resp = await fetch(base + '/api/v1' + path, { headers: headers || {}, cache: 'no-store' });
  } catch (e) {
    throw apiError('NETWORK', 'Сервис недоступен', 0);
  }
  if (resp.status === 304) return { status: 304, resp };
  if (!resp.ok) throw await readError(resp);
  return { status: resp.status, resp, body: await resp.json() };
}

export async function health(base) {
  return (await getJson(base, '/health')).body;
}

// Каталог с кэшем по ETag: 304 — отдаём сохранённую копию.
export async function catalog(base) {
  const key = STORAGE_CATALOG + base;
  let cached = null;
  try { cached = JSON.parse(storageGet(key) || 'null'); } catch (e) { cached = null; }
  const headers = cached && cached.etag ? { 'If-None-Match': cached.etag } : {};
  const r = await getJson(base, '/catalog', headers);
  if (r.status === 304 && cached) return { catalog: cached.body, changed: false };
  if (r.status === 304) return { catalog: (await getJson(base, '/catalog')).body, changed: true };
  const etag = r.resp.headers.get('ETag');
  if (etag) storageSet(key, JSON.stringify({ etag, body: r.body }));
  return { catalog: r.body, changed: true };
}

export async function model(base, id) {
  return (await getJson(base, '/models/' + encodeURIComponent(id))).body;
}

// --- Помощники над данными каталога -------------------------------------------

function compareVersions(a, b) {
  const pa = String(a || '0').split('.'), pb = String(b || '0').split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// Записи с min_app_version новее нашей скрываются (руководство API, раздел 4).
export function isSupported(entry) {
  return compareVersions(entry.min_app_version, APP_VERSION) <= 0;
}

export function fileOf(entry, format) {
  return (entry && entry.files || []).find((f) => f.format === format) || null;
}

export function safeUrl(raw) {
  try {
    const u = new URL(raw, location.href);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch (e) { return null; }
}

export function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024) return n + ' Б';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' КБ';
  return (n / 1048576).toFixed(1) + ' МБ';
}

export function errorText(e) {
  switch (e && e.code) {
    case 'NETWORK': return 'Сервис сейчас недоступен. Попробуйте через минуту.';
    case 'NOT_FOUND': return 'Такой модели больше нет.';
    case 'UNAVAILABLE': return 'Каталог ещё не готов. Попробуйте позже.';
    case 'BAD_REQUEST': return 'Некорректный запрос: ' + e.message;
    case 'INTERNAL': return 'Сбой на стороне сервиса. Попробуйте позже.';
    default: return (e && e.message) || 'Неизвестная ошибка';
  }
}
