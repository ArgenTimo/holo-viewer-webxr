// Переключатель студий платформы holo — как «студия ▾» в holo-studio и
// holo-animation-studio (holo-hub/docs/DECISIONS.md, «Переключатель студий»).
// Внутри хаба (iframe) просит хаб переключить вкладку (postMessage hub:goto),
// открытая отдельно — уходит через хаб (?open=…). Модели студия эффектов не
// принимает, поэтому «перенести модель» здесь нет — только переход.
const ME = 'fx';
const inHub = window.parent !== window;
const HUB = (() => {
  try { if (inHub && document.referrer) return new URL(document.referrer).origin; } catch (e) { /* */ }
  return 'http://127.0.0.1:8700';
})();

const $ = (id) => document.getElementById(id);
const btn = $('switch-btn');
const menu = $('switch-menu');

function goto(target) {
  if (inHub) { window.parent.postMessage({ type: 'hub:goto', ...target }, '*'); return; }
  location.href = `${HUB}/?open=${encodeURIComponent(target.studio || target.tab)}`;
}

function row(label, sub, color, onClick, disabled) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'switch-row';
  b.disabled = Boolean(disabled);
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = color;
  const text = document.createElement('span');
  const t = document.createElement('b');
  t.textContent = label;
  const s = document.createElement('small');
  s.textContent = sub;
  text.append(t, s);
  b.append(dot, text);
  if (onClick) b.addEventListener('click', () => { close(); onClick(); });
  return b;
}

function sub(text) {
  const p = document.createElement('p');
  p.className = 'sub';
  p.textContent = text;
  return p;
}

async function render() {
  menu.replaceChildren(sub('Студии'));
  let studios = null;
  try {
    const r = await fetch(HUB + '/api/studios');
    if (r.ok) studios = await r.json();
  } catch (e) { studios = null; }
  if (!studios) {
    const w = document.createElement('p');
    w.className = 'switch-warn';
    w.textContent = 'Платформа holo-hub не запущена (holo-hub/studio.sh start).';
    menu.append(w);
    return;
  }
  for (const s of studios) {
    const here = s.id === ME;
    const color = /^#[0-9a-f]{3,8}$/i.test(s.color || '') ? s.color : '#888';
    menu.append(row(s.title, here ? 'ты здесь' : s.up ? s.subtitle : 'не запущена', s.up ? color : '#555', here ? null : () => goto({ studio: s.id }), here));
  }
  menu.append(sub('Платформа'));
  menu.append(row('каталог работ', 'модели всех студий', '#8a93a3', () => goto({ tab: 'catalog' })));
  menu.append(row('лента', 'что происходило', '#8a93a3', () => goto({ tab: 'feed' })));
}

function open() { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); render(); }
function close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); }

btn.addEventListener('click', () => (menu.hidden ? open() : close()));
document.addEventListener('click', (e) => { if (!menu.hidden && !$('switch').contains(e.target)) close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) close(); });
