// Симулятор AR для разработки: подменяет navigator.xr устройством, которое
// «видит» виртуальную комнату вместо камеры. js/webxr-ar.js и весь интерфейс
// AR работают как есть, по тому же коду, что и на телефоне: сессия
// immersive-ar, hit-test, dom-overlay, select, beforexrselect.
//
// Включение: view.html?model=<id>&xrsim=1 или dev/phone.html (рамка телефона).
// Флаг живёт в sessionStorage вкладки, чтобы переживать переходы по каталогу;
// выключить — ?xrsim=0 или кнопкой «XR SIM ✕» в углу страницы.
//
// Управление в сессии: перетаскивание — повернуть «телефон», клик/тап —
// касание экрана (select), WASD/стрелки — идти, Q/E — ниже/выше,
// два пальца — идти (на тач-экране).
(function () {
  'use strict';

  var KEY = 'holo-viewer.xrsim';
  var q = new URLSearchParams(location.search).get('xrsim');
  try {
    if (q === '1') sessionStorage.setItem(KEY, '1');
    if (q === '0') sessionStorage.removeItem(KEY);
    if (sessionStorage.getItem(KEY) !== '1') return;
  } catch (e) {
    if (q !== '1') return;
  }

  var sessionModule = new URL('./xr-sim-session.js', document.currentScript.src).href;
  var active = null;

  var fakeXr = {
    isSessionSupported: function (mode) { return Promise.resolve(mode === 'immersive-ar'); },
    requestSession: function (mode, init) {
      if (mode !== 'immersive-ar') return Promise.reject(new DOMException('Симулятор умеет только immersive-ar', 'NotSupportedError'));
      if (active) return Promise.reject(new DOMException('Сессия уже идёт', 'InvalidStateError'));
      return import(sessionModule).then(function (m) {
        active = m.createSession(init || {});
        window.__xrSim = active; // для отладки из консоли: __xrSim._pos, _yaw, _pitch
        active.addEventListener('end', function () { active = null; window.__xrSim = null; });
        return active;
      });
    },
    addEventListener: function () {},
    removeEventListener: function () {},
  };
  Object.defineProperty(navigator, 'xr', { value: fakeXr, configurable: true });

  // three.js выбирает путь рендера по наличию этих классов. Настоящие классы
  // Chrome не примут поддельную сессию, поэтому подставляем свой XRWebGLLayer
  // (рисует прямо в canvas) и прячем XRWebGLBinding (слои WebXR).
  window.XRWebGLBinding = undefined;
  window.XRWebGLLayer = function XRWebGLLayer(session, gl) {
    var w = gl.canvas.clientWidth || window.innerWidth;
    var h = gl.canvas.clientHeight || window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.framebuffer = null;
    this.framebufferWidth = Math.round(w * dpr);
    this.framebufferHeight = Math.round(h * dpr);
    this.antialias = true;
    this.ignoreDepthValues = false;
  };
  window.XRWebGLLayer.prototype.getViewport = function () {
    return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
  };
  [window.WebGLRenderingContext, window.WebGL2RenderingContext].forEach(function (C) {
    if (C) C.prototype.makeXRCompatible = function () { return Promise.resolve(); };
  });

  // Метка, что страница в режиме симулятора, и выключатель.
  function badge() {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'XR SIM ✕';
    b.title = 'Симулятор AR включён. Нажмите, чтобы выключить.';
    b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:10;padding:4px 10px;border-radius:999px;' +
      'border:1px solid #63e6ff;background:rgba(11,15,22,.85);color:#63e6ff;font:600 11px/1.4 ui-monospace,monospace;cursor:pointer';
    b.addEventListener('click', function () {
      var u = new URL(location.href);
      u.searchParams.set('xrsim', '0');
      location.href = u.href;
    });
    document.body.appendChild(b);
  }
  if (document.body) badge(); else document.addEventListener('DOMContentLoaded', badge);
})();
