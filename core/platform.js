// Что умеет устройство и как открыть AR там, где WebXR нет.
//
// Где WebXR AR есть (Chrome на Android с ARCore), AR работает прямо на
// странице — core/ar/session.js. Иначе:
//   iOS     — AR Quick Look, файл USDZ из каталога (в Safari WebXR нет);
//   Android — Google Scene Viewer, файл GLB из каталога;
//   десктоп — QR-код на эту же страницу.
// Модели в API уже в метрах, поэтому масштабирование пользователем отключено.
// Все ссылки из каталога проходят safeUrl: только http(s), никаких javascript:.
import { fileOf, safeUrl } from './api.js';

const ua = navigator.userAgent;
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/i.test(ua);
export const isMobile = isIOS || isAndroid;

export const ARCORE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.google.ar.core';

function quickLookSupported() {
  const a = document.createElement('a');
  return !!(a.relList && a.relList.supports && a.relList.supports('ar'));
}

// Quick Look реагирует только на <a rel="ar">, у которого первый потомок — <img>.
function openQuickLook(usdzUrl) {
  const a = document.createElement('a');
  a.setAttribute('rel', 'ar');
  a.href = usdzUrl + '#allowsContentScaling=0';
  a.appendChild(document.createElement('img'));
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function openSceneViewer(glbUrl, title, fallbackUrl) {
  const params = new URLSearchParams({ file: glbUrl, mode: 'ar_preferred', resizable: 'false', title: title || '' });
  location.href = 'intent://arvr.google.com/scene-viewer/1.2?' + params.toString() +
    '#Intent;scheme=https;package=com.google.android.googlequicksearchbox;' +
    'action=android.intent.action.VIEW;' +
    'S.browser_fallback_url=' + encodeURIComponent(fallbackUrl) + ';end;';
}

// Системный AR для модели: { mode: 'quicklook' | 'sceneviewer' | 'qr' | null, url?, note? }.
export function systemAr(model) {
  const usdz = safeUrl(fileOf(model, 'usdz')?.url);
  const glb = safeUrl(fileOf(model, 'glb')?.url);
  if (isIOS) {
    if (!usdz) return { mode: null, note: 'Для этой модели нет версии для iPhone.' };
    if (!quickLookSupported()) return { mode: null, note: 'Откройте ссылку в Safari, чтобы посмотреть модель в комнате.' };
    return { mode: 'quicklook', url: usdz };
  }
  if (isAndroid) return glb ? { mode: 'sceneviewer', url: glb } : { mode: null, note: 'Для этой модели нет версии для Android.' };
  return { mode: 'qr' };
}

export function launchSystemAr(plan, model) {
  if (plan.mode === 'quicklook') openQuickLook(plan.url);
  else if (plan.mode === 'sceneviewer') openSceneViewer(plan.url, model.name, location.href);
}

export function renderQr(container, text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  // createSvgTag строит SVG сам, из закодированных битов; текст ссылки в разметку не попадает.
  container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

// --- Android: ARCore и браузер -------------------------------------------------
// AR на Android держится на «Сервисах Google Play для AR» (ARCore). На многих
// телефонах (в том числе Xiaomi/POCO) их нет из коробки. Второй частый случай —
// страница открыта не в Chrome: браузер Mi, встроенные браузеры Telegram и
// Instagram (WebView) WebXR не умеют.
export function androidBrowser() {
  const inApp = /; wv\)/.test(ua) || /FBAN|FBAV|Instagram|Telegram|Line\/|VKClient|OKApp/i.test(ua);
  const mi = /MiuiBrowser|XiaoMi\//i.test(ua);
  const other = /EdgA|OPR\/|SamsungBrowser|YaBrowser|Firefox|UCBrowser|HeyTapBrowser|HuaweiBrowser/i.test(ua);
  return { chrome: /Chrome\/\d+/.test(ua) && !inApp && !mi && !other, inApp, mi };
}

// Та же страница, но в Chrome (intent). Нет Chrome — останемся здесь.
export function chromeIntentUrl(url) {
  const u = new URL(url);
  return 'intent://' + u.host + u.pathname + u.search + u.hash +
    '#Intent;scheme=' + u.protocol.replace(':', '') + ';package=com.android.chrome;' +
    'S.browser_fallback_url=' + encodeURIComponent(url) + ';end;';
}

// WebXR AR в этом браузере: 'ok' | 'arcore' | 'browser' | 'insecure'.
export async function webxrState() {
  if (!window.isSecureContext) return 'insecure';
  if (!navigator.xr || !navigator.xr.isSessionSupported) return 'browser';
  try { return (await navigator.xr.isSessionSupported('immersive-ar')) ? 'ok' : 'arcore'; } catch (e) { return 'arcore'; }
}
