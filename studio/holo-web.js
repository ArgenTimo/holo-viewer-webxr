// Запись эффектов в holo-web (решение 0034 holo-web) — вызовы его функций.
//
// Студия — внутренний инструмент на этом компьютере, входа в ней нет: сервер
// студии (scripts/serve.py studio) проксирует /__fn в эмулятор функций holo-web
// и сам подписывает запросы локальным пользователем.

const PROJECT = new URLSearchParams(location.search).get('project') || 'demo-holo-web';
const REGION = 'us-central1';

async function call(name, data) {
  const resp = await fetch(`/__fn/${PROJECT}/${REGION}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: data || {} }),
  }).catch(() => null);
  if (!resp) throw new Error('holo-web не отвечает. Запущен ли стенд (bash scripts/stand-up.sh в holo-web)?');
  const body = await resp.json().catch(() => ({}));
  if (body.error) throw Object.assign(new Error(body.error.message || 'Ошибка holo-web'), { code: body.error.status });
  if (!resp.ok) throw new Error(resp.status === 503 ? 'holo-web не отвечает. Запущен ли стенд?' : 'holo-web ответил ' + resp.status);
  return body.result;
}

export const listPresets = () => call('listEffectPresets', {}).then((r) => r.presets || []);
export const savePreset = (p) => call('saveEffectPreset', { ...(p.id ? { id: p.id } : {}), name: p.name, icon: p.icon, definition: p.definition });
export const deletePreset = (id) => call('deleteEffectPreset', { id });
export const setUi = (items) => call('setEffectPresetsUi', { items });
