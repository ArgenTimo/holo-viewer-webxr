// Страница каталога: карточки моделей со ссылкой в просмотрщик.
// Всё, что пришло из API, попадает в DOM только через textContent и
// проверенные URL.
(function () {
  'use strict';

  var Api = window.HoloApi;
  var base = Api.resolveBase();
  var $ = function (id) { return document.getElementById(id); };

  $('api-input').value = base || '';

  $('api-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var next = Api.setBase($('api-input').value);
    if (!next) { $('api-input').setCustomValidity('Нужен адрес https://…'); $('api-input').reportValidity(); return; }
    $('api-input').setCustomValidity('');
    base = next;
    refresh(true);
  });
  $('api-input').addEventListener('input', function () { this.setCustomValidity(''); });

  function setStatus(state, text) {
    $('api-status').setAttribute('data-state', state);
    $('api-status-text').textContent = text;
  }

  function viewerHref(model) {
    var q = new URLSearchParams({ model: model.id });
    if (base !== Api.normalizeBase(window.APP_CONFIG.DEFAULT_API)) q.set('api', base);
    return 'view.html?' + q.toString();
  }

  function httpsUrl(raw) {
    try {
      var u = new URL(raw);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch (e) { return null; }
  }

  function chip(text, accent) {
    var s = document.createElement('span');
    s.className = 'chip' + (accent ? ' chip--accent' : '');
    s.textContent = text;
    return s;
  }

  function card(model) {
    var a = document.createElement('a');
    a.className = 'card';
    a.href = viewerHref(model);

    var thumb = document.createElement('div');
    thumb.className = 'card__thumb';
    var thumbUrl = model.thumbnail && httpsUrl(model.thumbnail.url);
    if (thumbUrl) {
      var img = document.createElement('img');
      img.src = thumbUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      thumb.appendChild(img);
    }
    a.appendChild(thumb);

    var body = document.createElement('div');
    body.className = 'card__body';
    var title = document.createElement('h3');
    title.className = 'card__title';
    title.textContent = model.name || model.id;
    body.appendChild(title);

    var meta = document.createElement('div');
    meta.className = 'meta';
    if (model.height_m) meta.appendChild(chip(model.height_m + ' м'));
    meta.appendChild(chip(model.rig_id ? 'анимируемая' : 'статичная'));
    (model.files || []).forEach(function (f) { meta.appendChild(chip(f.format.toUpperCase(), true)); });
    body.appendChild(meta);
    a.appendChild(body);
    return a;
  }

  function render(catalog) {
    var models = (catalog.models || []).filter(Api.isSupported);
    var grid = $('grid');
    grid.textContent = '';
    models.forEach(function (m) { grid.appendChild(card(m)); });
    $('catalog-empty').hidden = models.length > 0;
    $('catalog-meta').textContent = 'каталог v' + catalog.catalog_version + ' · ' + models.length + ' шт.';
  }

  var lastVersion = null;
  function refresh(force) {
    $('catalog-error').hidden = true;
    return Api.catalog(base)
      .then(function (r) {
        setStatus('ok', 'API · каталог v' + r.catalog.catalog_version);
        if (force || r.changed || lastVersion !== r.catalog.catalog_version) render(r.catalog);
        lastVersion = r.catalog.catalog_version;
      })
      .catch(function (e) {
        setStatus('err', 'API недоступен');
        $('catalog-error').textContent = Api.errorText(e) + ' Адрес: ' + base;
        $('catalog-error').hidden = false;
      });
  }

  refresh(true);
  setInterval(function () { if (document.visibilityState === 'visible') refresh(false); }, window.APP_CONFIG.CATALOG_POLL_MS);
})();
