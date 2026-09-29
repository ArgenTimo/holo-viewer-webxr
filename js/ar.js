// «Открыть в AR» — запасные пути, когда WebXR AR в браузере нет.
//
// Где WebXR AR есть (Chrome на Android с ARCore), AR работает прямо на
// странице — js/webxr-ar.js, с кнопками анимаций. Иначе:
//   iOS     — AR Quick Look, файл USDZ из каталога (в Safari WebXR нет);
//   Android — Google Scene Viewer, файл GLB из каталога;
//   десктоп — QR-код, чтобы продолжить на телефоне.
// Модели в API уже нормализованы в метры (height_m), поэтому масштабирование
// пользователем отключено.
(function (global) {
  'use strict';

  var ua = navigator.userAgent;
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/i.test(ua);

  function quickLookSupported() {
    var a = document.createElement('a');
    return !!(a.relList && a.relList.supports && a.relList.supports('ar'));
  }

  // Quick Look реагирует только на <a rel="ar">, у которого первый потомок — <img>.
  function openQuickLook(usdzUrl) {
    var a = document.createElement('a');
    a.setAttribute('rel', 'ar');
    a.href = usdzUrl + '#allowsContentScaling=0';
    a.appendChild(document.createElement('img'));
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function openSceneViewer(glbUrl, title, fallbackUrl) {
    var params = new URLSearchParams({
      file: glbUrl,
      mode: 'ar_preferred',
      resizable: 'false',
      title: title || '',
    });
    var intent = 'intent://arvr.google.com/scene-viewer/1.2?' + params.toString() +
      '#Intent;scheme=https;package=com.google.android.googlequicksearchbox;' +
      'action=android.intent.action.VIEW;' +
      'S.browser_fallback_url=' + encodeURIComponent(fallbackUrl) + ';end;';
    location.href = intent;
  }

  // Что умеет это устройство для данной модели.
  // mode: 'quicklook' | 'sceneviewer' | 'qr' | null; note — пояснение, если AR нет.
  function plan(model) {
    var usdz = global.HoloApi.fileOf(model, 'usdz');
    var glb = global.HoloApi.fileOf(model, 'glb');
    if (isIOS) {
      if (!usdz) return { mode: null, note: 'Для AR на iPhone и iPad нужна USDZ-версия модели, а в каталоге её нет.' };
      if (!quickLookSupported()) return { mode: null, note: 'Этот браузер не поддерживает AR Quick Look. Откройте страницу в Safari.' };
      return { mode: 'quicklook', file: usdz };
    }
    if (isAndroid) {
      if (!glb) return { mode: null, note: 'Для AR на Android нужна GLB-версия модели, а в каталоге её нет.' };
      return { mode: 'sceneviewer', file: glb };
    }
    return { mode: 'qr' };
  }

  function launch(p, model) {
    if (p.mode === 'quicklook') openQuickLook(p.file.url);
    else if (p.mode === 'sceneviewer') openSceneViewer(p.file.url, model.name, location.href);
  }

  function renderQr(container, text) {
    var qr = global.qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    // createSvgTag строит SVG сам, из закодированных битов; текст ссылки в разметку не попадает.
    container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }

  // --- Android: ARCore и браузер ---------------------------------------------
  // AR на Android держится на «Сервисах Google Play для AR» (ARCore). На многих
  // телефонах (в том числе Xiaomi/POCO) их нет из коробки, и WebXR AR молча
  // недоступен. Второй частый случай — страница открыта не в Chrome: браузер Mi,
  // встроенные браузеры Telegram/Instagram (WebView) WebXR не умеют.
  var ARCORE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.google.ar.core';

  function androidBrowser() {
    var inApp = /; wv\)/.test(ua) || /FBAN|FBAV|Instagram|Telegram|Line\/|VKClient|OKApp/i.test(ua);
    var mi = /MiuiBrowser|XiaoMi\//i.test(ua);
    var other = /EdgA|OPR\/|SamsungBrowser|YaBrowser|Firefox|UCBrowser|HeyTapBrowser|HuaweiBrowser/i.test(ua);
    var chrome = /Chrome\/\d+/.test(ua) && !inApp && !mi && !other;
    return { chrome: chrome, inApp: inApp, mi: mi };
  }

  // Та же страница, но в Chrome (intent). Нет Chrome — останемся здесь.
  function chromeIntentUrl(url) {
    var u = new URL(url);
    return 'intent://' + u.host + u.pathname + u.search + u.hash +
      '#Intent;scheme=' + u.protocol.replace(':', '') + ';package=com.android.chrome;' +
      'S.browser_fallback_url=' + encodeURIComponent(url) + ';end;';
  }

  // Что с AR в этом браузере: 'ok' | 'arcore' (нужен/не готов ARCore) |
  // 'browser' (браузер без WebXR) | 'insecure' (страница не по HTTPS).
  function androidArState() {
    if (!window.isSecureContext) return Promise.resolve('insecure');
    if (!navigator.xr || !navigator.xr.isSessionSupported) return Promise.resolve('browser');
    return navigator.xr.isSessionSupported('immersive-ar')
      .then(function (ok) { return ok ? 'ok' : 'arcore'; })
      .catch(function () { return 'arcore'; });
  }

  global.HoloAR = {
    plan: plan, launch: launch, renderQr: renderQr, isIOS: isIOS, isAndroid: isAndroid,
    ARCORE_PLAY_URL: ARCORE_PLAY_URL, androidBrowser: androidBrowser,
    chromeIntentUrl: chromeIntentUrl, androidArState: androidArState,
  };
})(window);
