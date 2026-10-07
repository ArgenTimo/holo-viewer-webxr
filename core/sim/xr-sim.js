// Симулятор AR: устройство WebXR, которое вместо камеры «видит» виртуальную
// комнату. js/webxr-ar.js и весь интерфейс AR работают как есть, по тому же
// коду, что на телефоне: сессия immersive-ar, hit-test, dom-overlay, select,
// beforexrselect, depth-sensing.
//
// Два способа включить:
//   - кнопка «AR в виртуальной комнате» на странице модели: HoloXrSim.install()
//     перед сессией и uninstall() после неё — настоящий WebXR не затронут;
//   - ?xrsim=1 (или dev/phone.html): симулятор подменяет navigator.xr на всю
//     вкладку, и основная кнопка «Открыть в AR» ведёт в комнату, как на
//     Android. Флаг живёт в sessionStorage; выключить — ?xrsim=0 или «XR SIM ✕».
//
// Управление: перетаскивание — повернуть «телефон», клик/тап — касание экрана
// (select), WASD/стрелки — идти, Q/E — ниже/выше, два пальца — идти.
(function () {
  'use strict';

  var KEY = 'holo-viewer.xrsim';
  var sessionModule = new URL('./xr-sim-session.js', document.currentScript.src).href;
  var active = null;
  var simOptions = {};

  var fakeXr = {
    isSessionSupported: function (mode) { return Promise.resolve(mode === 'immersive-ar'); },
    requestSession: function (mode, init) {
      if (mode !== 'immersive-ar') return Promise.reject(new DOMException('Симулятор умеет только immersive-ar', 'NotSupportedError'));
      if (active) return Promise.reject(new DOMException('Сессия уже идёт', 'InvalidStateError'));
      return import(sessionModule).then(function (m) {
        active = m.createSession(init || {}, simOptions);
        window.__xrSim = active; // для отладки из консоли: __xrSim._pos, _yaw, _pitch
        active.addEventListener('end', function () { active = null; window.__xrSim = null; });
        return active;
      });
    },
    addEventListener: function () {},
    removeEventListener: function () {},
  };

  // three.js выбирает путь рендера по наличию этих классов. Настоящие классы
  // Chrome не примут поддельную сессию, поэтому подставляем свой XRWebGLLayer
  // (рисует прямо в canvas) и прячем XRWebGLBinding (слои WebXR).
  function SimLayer(session, gl) {
    var w = gl.canvas.clientWidth || window.innerWidth;
    var h = gl.canvas.clientHeight || window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.framebuffer = null;
    this.framebufferWidth = Math.round(w * dpr);
    this.framebufferHeight = Math.round(h * dpr);
    this.antialias = true;
    this.ignoreDepthValues = false;
  }
  SimLayer.prototype.getViewport = function () {
    return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
  };
  function simMakeXRCompatible() { return Promise.resolve(); }

  var saved = null;
  var contexts = [window.WebGLRenderingContext, window.WebGL2RenderingContext].filter(Boolean);

  // options.frame — элемент, в границах которого показывать AR (просмотрщик студии).
  function install(options) {
    simOptions = options || {};
    if (saved) return;
    saved = {
      xr: Object.getOwnPropertyDescriptor(navigator, 'xr'),
      layer: Object.getOwnPropertyDescriptor(window, 'XRWebGLLayer'),
      binding: Object.getOwnPropertyDescriptor(window, 'XRWebGLBinding'),
      compat: contexts.map(function (C) { return Object.getOwnPropertyDescriptor(C.prototype, 'makeXRCompatible'); }),
    };
    Object.defineProperty(navigator, 'xr', { value: fakeXr, configurable: true, writable: true });
    Object.defineProperty(window, 'XRWebGLLayer', { value: SimLayer, configurable: true, writable: true });
    Object.defineProperty(window, 'XRWebGLBinding', { value: undefined, configurable: true, writable: true });
    contexts.forEach(function (C) {
      Object.defineProperty(C.prototype, 'makeXRCompatible', { value: simMakeXRCompatible, configurable: true, writable: true });
    });
  }

  function restore(target, name, desc) {
    if (desc) Object.defineProperty(target, name, desc);
    else delete target[name];
  }

  function uninstall() {
    if (!saved || enabledByFlag) return;
    restore(navigator, 'xr', saved.xr);
    restore(window, 'XRWebGLLayer', saved.layer);
    restore(window, 'XRWebGLBinding', saved.binding);
    contexts.forEach(function (C, i) { restore(C.prototype, 'makeXRCompatible', saved.compat[i]); });
    saved = null;
  }

  // --- Режим на всю вкладку (?xrsim=1) -----------------------------------------
  var enabledByFlag = false;
  var q = new URLSearchParams(location.search).get('xrsim');
  try {
    if (q === '1') sessionStorage.setItem(KEY, '1');
    if (q === '0') sessionStorage.removeItem(KEY);
    enabledByFlag = sessionStorage.getItem(KEY) === '1';
  } catch (e) {
    enabledByFlag = q === '1';
  }

  window.HoloXrSim = {
    install: install,
    uninstall: uninstall,
    get enabledByFlag() { return enabledByFlag; },
    get active() { return active; },
  };

  if (!enabledByFlag) return;
  install();

  function badge() {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'XR SIM ✕';
    b.title = 'Симулятор AR включён для всей вкладки. Нажмите, чтобы выключить.';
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
