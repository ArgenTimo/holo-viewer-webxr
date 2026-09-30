// Просмотрщик одной модели: view.html?model=<id>[&api=<base>].
//
// Движок SceneView стартует параллельно с загрузкой описания модели и GLB —
// друг от друга они не зависят. GLB качается здесь, чтобы показать прогресс,
// и отдаётся SceneView как blob:-URL (второго сетевого запроса нет).
(function () {
  'use strict';

  var Api = window.HoloApi;
  var AR = window.HoloAR;
  var $ = function (id) { return document.getElementById(id); };

  // Цвет очистки Filament — в линейном пространстве; это #121A2A на экране.
  var CLEAR_COLOR = [0.0060, 0.0103, 0.0232, 1.0];
  var FRAMING_MARGIN = 1.35;

  var base = Api.resolveBase();
  var modelId = new URLSearchParams(location.search).get('model');

  // Ссылка обратно в каталог сохраняет выбранный API.
  var catalogHref = './' + (base !== Api.normalizeBase(window.APP_CONFIG.DEFAULT_API) ? '?api=' + encodeURIComponent(base) : '');
  ['back-link', 'catalog-link', 'error-catalog'].forEach(function (id) { $(id).href = catalogHref; });

  function showError(text) {
    $('loader').hidden = true;
    $('error-text').textContent = text;
    $('error-box').hidden = false;
  }
  $('retry').addEventListener('click', function () { location.reload(); });

  function toast(text) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2200);
  }

  function safeUrl(raw) {
    try {
      var u = new URL(raw);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch (e) { return null; }
  }

  // Ссылка, которую не стыдно отправить: только model и, если нужно, api.
  function shareUrl() {
    var u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('model', modelId);
    if (base !== Api.normalizeBase(window.APP_CONFIG.DEFAULT_API)) u.searchParams.set('api', base);
    return u.href;
  }

  $('share-btn').addEventListener('click', function () {
    var url = shareUrl();
    if (navigator.share && (AR.isIOS || AR.isAndroid)) {
      navigator.share({ title: document.title, url: url }).catch(function () {});
      return;
    }
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
      .then(function () { toast('Ссылка скопирована'); })
      .catch(function () { window.prompt('Скопируйте ссылку:', url); });
  });

  if (!modelId) {
    $('title').textContent = 'Модель не выбрана';
    showError('В ссылке нет параметра model. Выберите модель в каталоге.');
    return;
  }

  // --- Движок ----------------------------------------------------------------

  var engineReady = SceneView.create('scene', {
    autoRotate: true,
    backgroundColor: CLEAR_COLOR,
    iblUrl: 'environments/neutral_ibl.ktx',
  });
  engineReady.catch(function () {}); // обработается ниже, когда дождёмся загрузки

  // --- Описание модели ------------------------------------------------------

  function spec(label, value, href) {
    var dt = document.createElement('dt');
    dt.textContent = label;
    var dd = document.createElement('dd');
    if (href) {
      var a = document.createElement('a');
      a.href = href;
      a.textContent = value;
      a.setAttribute('download', '');
      dd.appendChild(a);
    } else {
      dd.textContent = value;
    }
    $('specs').appendChild(dt);
    $('specs').appendChild(dd);
  }

  function renderInfo(model) {
    document.title = (model.name || model.id) + ' — Holo Viewer';
    $('title').textContent = model.name || model.id;

    var thumb = model.thumbnail && safeUrl(model.thumbnail.url);
    if (thumb) { $('loader-preview').src = thumb; $('loader-preview').hidden = false; }

    if (model.height_m) {
      spec('Высота', model.height_m + ' м');
      $('stage-dims').textContent = 'H ' + model.height_m + ' M · 1:1 В AR';
    }
    spec('Тип', model.rig_id ? 'персонаж со скелетом' : 'статичная модель');
    if (model.rig_id) spec('Риг', model.rig_id);
    spec('Версия', 'v' + model.version);
    (model.files || []).forEach(function (f) {
      var href = safeUrl(f.url);
      spec(f.format.toUpperCase(), Api.formatBytes(f.size_bytes), href);
    });
    spec('ID', model.id);
  }

  // Файл модели для AR — тот же GLB, что ушёл в SceneView, с уже подмешанными
  // анимациями каталога. Резолвится, когда модель загружена в просмотрщик.
  var resolveArModel, rejectArModel;
  var arModel = new Promise(function (res, rej) { resolveArModel = res; rejectArModel = rej; });
  arModel.catch(function () {});
  var viewer = null; // экземпляр SceneView, когда движок готов

  // Пока идёт AR-сессия, Filament не рисует: GPU нужен three.js.
  function pauseViewer() { if (viewer) viewer._running = false; }
  function resumeViewer() { if (viewer) { viewer._running = true; viewer._maybeResume(); } }

  // --- Помощь, когда AR на Android недоступен --------------------------------

  function hideArHelp() { $('ar-help').hidden = true; }
  $('ar-help-close').addEventListener('click', hideArHelp);

  // actions: [{ label, href?, onClick?, primary? }]
  function showArHelp(title, text, actions) {
    $('ar-help-title').textContent = title;
    $('ar-help-text').textContent = text;
    var box = $('ar-help-actions');
    box.textContent = '';
    actions.forEach(function (a) {
      var el = document.createElement(a.href ? 'a' : 'button');
      el.className = 'btn' + (a.primary ? ' btn--primary' : '');
      el.textContent = a.label;
      if (a.href) { el.href = a.href; el.rel = 'noopener'; }
      else { el.type = 'button'; el.addEventListener('click', a.onClick); }
      box.appendChild(el);
    });
    $('qr-sheet').hidden = true;
    $('ar-help').hidden = false;
    // На телефоне кнопка AR ниже сцены — подсказка не должна оказаться за экраном.
    $('stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function installArcoreAction(primary) {
    return { label: 'Установить ARCore из Google Play', href: AR.ARCORE_PLAY_URL, primary: primary };
  }

  function helpFor(state, model, detail) {
    var sv = AR.plan(model); // Scene Viewer тоже на ARCore, но иногда выручает
    var sceneViewer = sv.mode === 'sceneviewer'
      ? [{ label: 'Открыть в Google Scene Viewer', onClick: function () { AR.launch(sv, model); } }] : [];
    var recheck = { label: 'Я установил — проверить снова', onClick: function () { location.reload(); } };
    var b = AR.androidBrowser();

    if (state === 'browser') {
      var where = b.inApp ? 'Во встроенном браузере приложения (Telegram, Instagram и т. п.)'
        : b.mi ? 'В браузере Mi' : 'В этом браузере';
      showArHelp('Откройте страницу в Chrome',
        where + ' нет WebXR, поэтому AR здесь не запустится. Откройте эту же ссылку в Google Chrome. ' +
        'Для AR также нужны «Сервисы Google Play для AR» (ARCore).',
        [{ label: 'Открыть в Chrome', href: AR.chromeIntentUrl(shareUrl()), primary: true }, installArcoreAction(false)].concat(sceneViewer));
      return;
    }
    if (state === 'insecure') {
      showArHelp('Нужен HTTPS', 'AR в браузере работает только на страницах https://. Откройте ссылку по HTTPS.', sceneViewer);
      return;
    }
    // 'arcore' или сессия не запустилась
    showArHelp('Нужен ARCore',
      'Для AR на Android нужны «Сервисы Google Play для AR» (ARCore). Установите или обновите их в Google Play, ' +
      'затем вернитесь на эту страницу — модель откроется в AR.' +
      (b.chrome ? '' : ' Если уже установлено — откройте страницу в Google Chrome.') +
      (detail ? ' (' + detail + ')' : ''),
      [installArcoreAction(true), recheck].concat(b.chrome ? [] : [{ label: 'Открыть в Chrome', href: AR.chromeIntentUrl(shareUrl()) }]).concat(sceneViewer));
  }

  function wireAr(model) {
    // WebXR AR проверяем везде, кроме iOS (там его нет): кроме Android это,
    // например, браузер Quest. Подсказки про ARCore — только для Android.
    var state = AR.isIOS ? Promise.resolve(null) : AR.androidArState();
    // Модуль с three.js подгружается заранее, чтобы requestSession успел
    // выполниться, пока действует жест пользователя.
    var xrModule = state.then(function (st) { return st === 'ok' ? import('./webxr-ar.js') : null; }).catch(function () { return null; });

    function arOpts(onEnd) {
      return {
        title: model.name || model.id, model: arModel, onStart: pauseViewer,
        onEnd: function () { resumeViewer(); if (onEnd) onEnd(); },
        effects: fxState ? { definitions: fxState.definitions, model: fxState.model, look: fxState.look, onLook: fxState.setLook } : null,
      };
    }

    wireArSim(arOpts);

    Promise.all([state, xrModule]).then(function (r) {
      var st = r[0], xr = r[1];
      var p = st === 'ok' || AR.isAndroid ? { mode: 'android' } : AR.plan(model);
      if (!p.mode) {
        $('ar-note').textContent = p.note;
        $('ar-note').hidden = false;
        return;
      }
      $('ar-btn').hidden = false;
      if (p.mode === 'qr') $('ar-btn-text').textContent = 'Открыть в AR на телефоне';

      // Вернулись из Google Play — проверяем ARCore заново, без перезагрузки.
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible' || !AR.isAndroid || st === 'ok') return;
        AR.androidArState().then(function (next) {
          if (next !== 'ok') return;
          return import('./webxr-ar.js').then(function (m) {
            st = next; xr = m;
            hideArHelp();
            toast('ARCore готов — можно открывать AR');
          });
        }).catch(function () {});
      });

      $('ar-btn').addEventListener('click', function () {
        if (p.mode === 'android') {
          if (st !== 'ok' || !xr) { helpFor(st, model); return; }
          xr.start(arOpts())
            .catch(function (e) {
              // Chrome сам предлагает поставить ARCore; отказ или старая версия
              // приходят сюда как ошибка requestSession.
              helpFor('arcore', model, e && e.name === 'NotSupportedError' ? 'сессия AR не поддерживается' : (e && e.message));
            });
          return;
        }
        if (p.mode !== 'qr') { AR.launch(p, model); return; }
        AR.renderQr($('qr-code'), shareUrl());
        $('qr-sheet').hidden = false;
        $('qr-close').focus();
      });
    });
    $('qr-close').addEventListener('click', function () { $('qr-sheet').hidden = true; $('ar-btn').focus(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { $('qr-sheet').hidden = true; hideArHelp(); } });
  }

  // «AR в виртуальной комнате»: тот же js/webxr-ar.js, но устройство —
  // симулятор (js/dev/xr-sim.js), а вместо камеры — комната с кубами. Есть
  // везде, в том числе на iPhone, где WebXR нет вовсе. Настоящий navigator.xr
  // подменяется только на время сессии.
  function wireArSim(arOpts) {
    var sim = window.HoloXrSim;
    // С ?xrsim=1 симулятор и так стоит за основной кнопкой «Открыть в AR».
    if (!sim || sim.enabledByFlag) return;
    var btn = $('ar-sim-btn');
    btn.hidden = false;
    btn.addEventListener('click', function () {
      if (sim.active) return;
      btn.disabled = true;
      sim.install();
      import('./webxr-ar.js')
        .then(function (xr) { return xr.start(arOpts(function () { sim.uninstall(); btn.disabled = false; })); })
        .catch(function (e) {
          sim.uninstall();
          btn.disabled = false;
          toast('Не удалось запустить симуляцию AR' + (e && e.message ? ': ' + e.message : ''));
        });
    });
  }

  // --- Загрузка GLB с прогрессом --------------------------------------------

  function download(url, expectedSize, onProgress) {
    return fetch(url).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var total = Number(resp.headers.get('Content-Length')) || expectedSize || 0;
      if (!resp.body || !resp.body.getReader) return resp.arrayBuffer();
      var reader = resp.body.getReader();
      var chunks = [], received = 0;
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return new Blob(chunks).arrayBuffer();
          chunks.push(r.value);
          received += r.value.length;
          onProgress(received, total);
          return pump();
        });
      }
      return pump();
    });
  }

  function onProgress(received, total) {
    $('progress').hidden = false;
    if (total) {
      var pct = Math.min(100, Math.round(received / total * 100));
      $('progress-bar').style.width = pct + '%';
      $('loader-text').textContent = 'Загрузка ' + pct + ' % · ' + Api.formatBytes(total);
    } else {
      $('loader-text').textContent = 'Загрузка… ' + Api.formatBytes(received);
    }
  }

  // --- Анимации ---------------------------------------------------------------
  // Только проверенные: анимации каталога, которые оператор посмотрел на этой
  // модели и одобрил (approved_animations), подмешанные в GLB до загрузки
  // (js/glb-merge.js). Клипы, встроенные в файл модели, не проверены и не
  // показываются (руководство API, раздел 5; решение 0031 holo-web).
  // Одобренные под другой скелет (same_rig: false) видны серыми: без
  // ретаргетинга их не проиграть.

  function catalogAnimations(model) {
    return Api.catalog(base).then(function (r) {
      var all = (r.catalog.animations || []).filter(Api.isSupported);
      var byId = {};
      all.forEach(function (a) { byId[a.id] = a; });
      var playable = [], foreign = [], seen = {};
      (model.approved_animations || []).forEach(function (ap) {
        var a = byId[ap.animation_id];
        if (!a || seen[a.id]) return;
        seen[a.id] = true;
        (a.rig_id === model.rig_id ? playable : foreign).push(a);
      });
      return { playable: playable, foreign: foreign, definitions: r.catalog.effects || [] };
    }).catch(function () { return { playable: [], foreign: [], definitions: [] }; });
  }

  function downloadAnimations(list) {
    return Promise.all(list.map(function (a) {
      var f = Api.fileOf(a, 'glb');
      var url = f && safeUrl(f.url);
      if (!url) return null;
      return fetch(url)
        .then(function (resp) { if (!resp.ok) throw new Error(); return resp.arrayBuffer(); })
        .then(function (buffer) { return { buffer: buffer, name: a.name, entry: a }; })
        .catch(function () { return null; });
    })).then(function (r) { return r.filter(Boolean); });
  }

  function clipButton(label, onClick, extraClass) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn--sm clip-btn' + (extraClass ? ' ' + extraClass : '');
    b.textContent = label;
    if (onClick) b.addEventListener('click', onClick); else b.disabled = true;
    return b;
  }

  function group(title) {
    var wrap = document.createElement('div');
    wrap.className = 'clip-group';
    var h = document.createElement('p');
    h.className = 'clip-group__title';
    h.textContent = title;
    var list = document.createElement('div');
    list.className = 'clips';
    wrap.appendChild(h);
    wrap.appendChild(list);
    $('clips').appendChild(wrap);
    return list;
  }

  function wireClips(sv, embeddedCount, merged, foreign) {
    var animator = sv._animator;
    var count = 0;
    try { count = animator ? animator.getAnimationCount() : 0; } catch (e) { count = 0; }

    var buttons = [];
    function select(i) {
      buttons.forEach(function (b) { b.setAttribute('aria-pressed', String(b._clip === i)); });
      if (i < 0) sv.stopAnimation(); else sv.playAnimation(i, true);
    }
    function add(list, i, label) {
      var b = clipButton(label, function () { select(i); });
      b._clip = i;
      buttons.push(b);
      list.appendChild(b);
    }

    // Встроенные в файл клипы не показываем: они не проверены.
    if (merged.added.length || foreign.length || merged.skipped.length) {
      var cat = group('Проверенные');
      merged.added.forEach(function (a) { if (a.index < count) add(cat, a.index, a.name); });
      merged.skipped.forEach(function (a) {
        var b = clipButton(a.name, null, 'clip-btn--off');
        b.title = 'Кости не совпали с моделью — нужен ретаргетинг';
        cat.appendChild(b);
      });
      foreign.forEach(function (a) {
        var b = clipButton(a.name, null, 'clip-btn--off');
        b.title = 'Одобрена для модели, но сделана под другой скелет (' + a.rig_id + ') — без ретаргетинга не играет';
        cat.appendChild(b);
      });
      if (foreign.length || merged.skipped.length) {
        var note = document.createElement('p');
        note.className = 'muted';
        note.textContent = 'Серые — анимации под другой скелет: без ретаргетинга они не проигрываются.';
        cat.parentNode.appendChild(note);
      }
    }
    if (embeddedCount > 0) {
      var hidden = document.createElement('p');
      hidden.className = 'muted';
      hidden.textContent = 'Клипы, встроенные в файл модели (' + embeddedCount + '), скрыты: они не проверены оператором.';
      $('clips').appendChild(hidden);
    }
    if (!buttons.length && !foreign.length && !merged.skipped.length) {
      if (embeddedCount > 0) {
        var none = document.createElement('p');
        none.className = 'muted';
        none.textContent = 'Проверенных анимаций для этой модели пока нет.';
        $('clips').insertBefore(none, $('clips').firstChild);
        $('clips-section').hidden = false;
      }
      return;
    }

    if (buttons.length) {
      var stopRow = document.createElement('div');
      stopRow.className = 'clips';
      stopRow.appendChild(clipButton('Пауза', function () { select(-1); }, 'btn--ghost'));
      $('clips').appendChild(stopRow);
    }
    $('clips-section').hidden = false;
    // Сами не запускаем: камера кадрирует по позе покоя, а клип может увести
    // меш за кадр. Клип включает пользователь.
  }

  // sceneview.js обновляет матрицы костей только пока играет клип. Без этого
  // Filament рисует скиннованный меш в пространстве привязки (у моделей из
  // Mixamo это Z-up и сантиметры — модель «лежит»), поэтому позу покоя
  // применяем сами.
  function applyRestPose(sv) {
    try {
      if (sv._animator && sv._animator.updateBoneMatrices) sv._animator.updateBoneMatrices();
      sv._primeFrame();
    } catch (e) { /* без скелета — нечего обновлять */ }
  }

  // Габариты скелета в мире по позиции покоя. getBoundingBox() у Filament
  // считается по вершинам в пространстве привязки и для моделей с повёрнутым
  // и масштабированным корнем (Mixamo) не совпадает с тем, что на экране.
  function skeletonBounds(sv, json) {
    var asset = sv._asset, tm = sv._engine.getTransformManager();
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], n = 0;
    (json.skins || []).forEach(function (skin) {
      skin.joints.forEach(function (j) {
        var name = json.nodes[j].name;
        if (!name) return;
        var e = asset.getFirstEntityByName(name);
        if (!e) return;
        var m = tm.getWorldTransform(tm.getInstance(e));
        for (var k = 0; k < 3; k++) {
          var v = m[12 + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
        n++;
      });
    });
    return n ? { min: min, max: max } : null;
  }

  // Кадрирует камеру SceneView по заданным габаритам (та же формула, что у
  // sceneview.js в _showModel, плюс FRAMING_MARGIN).
  function frame(sv, box) {
    var c = [0, 1, 2].map(function (k) { return (box.min[k] + box.max[k]) / 2; });
    var size = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
    if (!(size > 0)) return;
    var canvas = $('scene');
    var aspect = canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 1;
    sv._orbitTarget = c;
    sv._orbitHeight = c[1];
    sv.setCameraDistance(size * 1.8 * FRAMING_MARGIN / Math.max(0.5, Math.min(1, aspect)));
    sv._nearPlane = Math.min(0.1, sv._orbitRadius / 100);
    sv._minRadius = Math.min(0.5, sv._orbitRadius * 0.25);
    sv._maxRadius = Math.max(50, sv._orbitRadius * 5);
    sv._camera.setProjectionFov(sv._fov || 45, canvas.width / canvas.height, sv._nearPlane, 1000, Filament.Camera$Fov.VERTICAL);
  }

  // --- Голо-эффекты (решение 0031 holo-web) ------------------------------------
  // Образ пользователя (палитра, мерцание, дождь, касание, появление) живёт
  // в браузере и передаётся ссылкой; глитч по багам анимации — от сервиса.

  var effectsReady = Promise.resolve(null);
  var fxState = null;

  function initEffects(model) {
    return Promise.all([import('./effects/look.js'), import('./effects/model-effects.js')])
      .then(function (m) {
        var lookMod = m[0];
        var loaded = lookMod.loadLook();
        var state = {
          model: m[1].modelEffects(model),
          look: loaded.look,
          definitions: [],
          lookMod: lookMod,
          setLook: function (next) {
            state.look = next;
            lookMod.saveLook(next);
            renderFx();
          },
          attach: function (definitions) { state.definitions = definitions; },
        };
        fxState = state;
        if (loaded.fromLink) toast('Открыт образ по ссылке');
        renderFx();
        $('fx-edit').addEventListener('click', function () {
          import('./effects/editor.js').then(function (ed) {
            ed.open({
              title: model.name || model.id,
              model: arModel,
              effects: state.model,
              definitions: state.definitions,
              look: state.look,
              shareUrl: shareUrl,
              onLook: state.setLook,
            });
          });
        });
        $('fx-section').hidden = false;
        return state;
      })
      .catch(function (e) { console.warn('Эффекты недоступны:', e); return null; });
  }

  function renderFx() {
    var s = fxState;
    if (!s) return;
    var preset = s.lookMod.PRESETS.filter(function (p) { return p.id === s.look.preset; })[0];
    $('fx-look').textContent = preset ? preset.emoji + ' ' + preset.name : '🎛 Свой образ';
    var chips = $('fx-chips');
    chips.textContent = '';
    [
      ['Баги анимации', s.look.bugs.on && !!s.model.glitchSettings, !!s.model.glitchSettings],
      ['Касание', s.look.contact.on, s.model.hasContactPoints],
      ['Мерцание', s.look.shimmer.on, true],
      ['Дождь', s.look.rain.on, true],
      ['Появление', s.look.materialize.on, true],
    ].forEach(function (c) {
      if (!c[2]) return;
      var el = document.createElement('span');
      el.className = 'fx-chip';
      el.dataset.on = String(c[1]);
      el.textContent = c[0];
      chips.appendChild(el);
    });
    $('fx-note').textContent = s.model.glitchSettings
      ? 'Баги анимации закрывает голо-глитч: места считает сервис, в AR он включается иконкой.'
      : 'Для этой модели сервис не включил глитч по багам — остальное работает.';
  }

  // --- Поехали --------------------------------------------------------------

  Api.model(base, modelId)
    .catch(function (e) { throw new Error(Api.errorText(e)); })
    .then(function (model) {
      renderInfo(model);
      effectsReady = initEffects(model);
      wireAr(model);

      var glb = Api.fileOf(model, 'glb');
      var glbUrl = glb && safeUrl(glb.url);
      if (!glbUrl) throw new Error('У этой модели нет GLB-файла, а 3D-просмотр в браузере работает с GLB.');

      var bytes = download(glbUrl, glb.size_bytes, onProgress)
        .catch(function () { throw new Error('Не удалось скачать модель. Проверьте, что API доступен.'); });
      var engine = engineReady
        .catch(function () { throw new Error('3D-движок не запустился: браузеру нужен WebGL 2 и WebAssembly.'); });
      var anims = catalogAnimations(model).then(function (c) {
        return downloadAnimations(c.playable).then(function (files) { return { files: files, foreign: c.foreign, definitions: c.definitions }; });
      });

      return Promise.all([engine, bytes, anims]).then(function (r) {
        var sv = r[0], modelBuffer = r[1], animSet = r[2];
        viewer = sv;
        var embeddedCount = 0;
        try { embeddedCount = (GlbMerge.parse(modelBuffer).json.animations || []).length; } catch (e) { /* разберёт Filament */ }
        var merged = { buffer: modelBuffer, added: [], skipped: [] };
        if (animSet.files.length) {
          try { merged = GlbMerge.mergeAnimations(modelBuffer, animSet.files); }
          catch (e) { console.warn('Не удалось подмешать анимации из каталога:', e); }
        }

        var playlist = merged.added.map(function (a) {
          return { index: a.index, name: a.name, animation_id: a.animation_id, clip: a.clip };
        });
        var def = playlist.filter(function (p) { return p.animation_id === model.default_animation_id; })[0];
        resolveArModel({ buffer: merged.buffer, playlist: playlist, defaultIndex: def ? def.index : -1 });
        effectsReady.then(function (fx) { if (fx) fx.attach(animSet.definitions); });
        var blobUrl = URL.createObjectURL(new Blob([merged.buffer], { type: 'model/gltf-binary' }));
        $('loader-text').textContent = 'Подготовка сцены…';
        return sv.loadModel(blobUrl)
          .catch(function () { throw new Error('Файл модели не удалось разобрать как glTF 2.0.'); })
          .then(function () {
            URL.revokeObjectURL(blobUrl);
            applyRestPose(sv);
            var box = null;
            try { box = skeletonBounds(sv, GlbMerge.parse(merged.buffer).json); } catch (e) { box = null; }
            // Модели в API нормализованы: стоят на полу (min Y = 0) в начале
            // координат, height_m — реальная высота. Скелет даёт только ширину
            // (T-поза): его z-разброс портят IK-контроллеры, вынесенные из тела.
            if (box && model.height_m > 0) {
              var half = Math.min(Math.max(box.max[0] - box.min[0], 0.3 * model.height_m), 2 * model.height_m) / 2;
              box = { min: [-half, 0, -half], max: [half, model.height_m, half] };
            }
            if (box) frame(sv, box);
            // Без скелета SceneView уже кадрировал вплотную (1.8 × габарит); оставляем воздух.
            else if (sv._orbitRadius) sv.setCameraDistance(sv._orbitRadius * FRAMING_MARGIN);
            $('loader').hidden = true;
            $('stage-hint').hidden = false;
            setTimeout(function () { $('stage-hint').hidden = true; }, 5000);
            wireClips(sv, embeddedCount, merged, animSet.foreign);
          });
      });
    })
    .catch(function (e) {
      rejectArModel(e);
      if ($('title').textContent === 'Загрузка…') $('title').textContent = 'Модель недоступна';
      showError(e.message);
    });
})();
