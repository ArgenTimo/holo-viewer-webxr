// Клиент holo-web API (только чтение). Контракт — /api-docs/guide.html:
// ошибки ветвятся по error.code, каталог синхронизируется через ETag,
// незнакомые поля игнорируются, URL файлов берутся из каталога как есть.
(function (global) {
  'use strict';

  var STORAGE_API = 'holo-viewer.api';
  var STORAGE_CATALOG = 'holo-viewer.catalog.';

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* приватный режим */ }
  }

  function normalizeBase(raw) {
    if (!raw) return null;
    try {
      var u = new URL(String(raw).trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/, '');
    } catch (e) {
      return null;
    }
  }

  // ?api= важнее запомненного, запомненное важнее значения из config.js.
  function resolveBase() {
    var fromQuery = normalizeBase(new URLSearchParams(location.search).get('api'));
    if (fromQuery) {
      storageSet(STORAGE_API, fromQuery);
      return fromQuery;
    }
    return normalizeBase(storageGet(STORAGE_API)) || normalizeBase(global.APP_CONFIG.DEFAULT_API);
  }

  function setBase(raw) {
    var base = normalizeBase(raw);
    if (base) storageSet(STORAGE_API, base);
    return base;
  }

  function ApiError(code, message, status) {
    var e = new Error(message);
    e.code = code;
    e.status = status;
    return e;
  }

  function readError(resp) {
    return resp.json().then(
      function (body) {
        var err = body && body.error;
        return ApiError(err && err.code || (resp.status === 503 ? 'UNAVAILABLE' : 'HTTP_' + resp.status),
          err && err.message || resp.statusText, resp.status);
      },
      function () {
        return ApiError(resp.status === 503 ? 'UNAVAILABLE' : 'HTTP_' + resp.status, resp.statusText, resp.status);
      }
    );
  }

  function getJson(base, path, headers) {
    return fetch(base + '/api/v1' + path, { headers: headers || {}, cache: 'no-store' })
      .catch(function () { throw ApiError('NETWORK', 'Сервис недоступен', 0); })
      .then(function (resp) {
        if (resp.status === 304) return { status: 304, resp: resp };
        if (!resp.ok) return readError(resp).then(function (e) { throw e; });
        return resp.json().then(function (body) { return { status: resp.status, resp: resp, body: body }; });
      });
  }

  function health(base) {
    return getJson(base, '/health').then(function (r) { return r.body; });
  }

  // Каталог с кэшем по ETag: 304 — отдаём сохранённую копию.
  function catalog(base) {
    var key = STORAGE_CATALOG + base;
    var cached = null;
    try { cached = JSON.parse(storageGet(key) || 'null'); } catch (e) { cached = null; }
    var headers = cached && cached.etag ? { 'If-None-Match': cached.etag } : {};
    return getJson(base, '/catalog', headers).then(function (r) {
      if (r.status === 304 && cached) return { catalog: cached.body, changed: false };
      if (r.status === 304) return getJson(base, '/catalog').then(function (r2) { return { catalog: r2.body, changed: true }; });
      var etag = r.resp.headers.get('ETag');
      if (etag) storageSet(key, JSON.stringify({ etag: etag, body: r.body }));
      return { catalog: r.body, changed: true };
    });
  }

  function model(base, id) {
    return getJson(base, '/models/' + encodeURIComponent(id)).then(function (r) { return r.body; });
  }

  // --- Помощники над данными каталога -------------------------------------

  function compareVersions(a, b) {
    var pa = String(a || '0').split('.'), pb = String(b || '0').split('.');
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  function isSupported(entry) {
    return compareVersions(entry.min_app_version, global.APP_CONFIG.APP_VERSION) <= 0;
  }

  function fileOf(entry, format) {
    var files = entry && entry.files || [];
    for (var i = 0; i < files.length; i++) if (files[i].format === format) return files[i];
    return null;
  }

  function formatBytes(n) {
    if (!n && n !== 0) return '';
    if (n < 1024) return n + ' Б';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' КБ';
    return (n / 1048576).toFixed(1) + ' МБ';
  }

  function errorText(e) {
    switch (e && e.code) {
      case 'NETWORK': return 'API не отвечает. Возможно, инстанс выключен или сменился адрес туннеля.';
      case 'NOT_FOUND': return 'Модель не найдена или не опубликована.';
      case 'UNAVAILABLE': return 'Контент ещё не выпущен владельцем (503).';
      case 'BAD_REQUEST': return 'Некорректный запрос: ' + e.message;
      case 'INTERNAL': return 'Сбой на стороне сервиса. Попробуйте позже.';
      default: return (e && e.message) || 'Неизвестная ошибка';
    }
  }

  global.HoloApi = {
    resolveBase: resolveBase,
    setBase: setBase,
    normalizeBase: normalizeBase,
    health: health,
    catalog: catalog,
    model: model,
    isSupported: isSupported,
    fileOf: fileOf,
    formatBytes: formatBytes,
    errorText: errorText,
  };
})(window);
