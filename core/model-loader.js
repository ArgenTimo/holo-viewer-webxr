// Модель из каталога, готовая к показу: GLB с подмешанными анимациями.
//
// Анимации — только проверенные: анимации каталога, которые оператор посмотрел
// на этой модели и одобрил (approved_animations), под тот же скелет. Их клипы
// переносятся в GLB модели по именам костей (core/glb-merge.js). Клипы,
// встроенные в файл модели, не проверены и не показываются (руководство API
// holo-web, §5). Одобренные под другой скелет без ретаргетинга не играют.
import { fileOf, isSupported, safeUrl } from './api.js';
import { GlbMerge } from './glb-merge.js';
import { modelEffects } from './fx/holo/model-effects.js';

async function download(url, expectedSize, onProgress) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const total = Number(resp.headers.get('Content-Length')) || expectedSize || 0;
  if (!resp.body || !resp.body.getReader || !onProgress) return resp.arrayBuffer();
  const reader = resp.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
    received += r.value.length;
    onProgress(received, total);
  }
  return new Blob(chunks).arrayBuffer();
}

export function playableAnimations(model, catalog) {
  const byId = new Map((catalog.animations || []).filter(isSupported).map((a) => [a.id, a]));
  const playable = [], foreign = [], seen = new Set();
  for (const ap of model.approved_animations || []) {
    const a = byId.get(ap.animation_id);
    if (!a || seen.has(a.id)) continue;
    seen.add(a.id);
    (a.rig_id === model.rig_id ? playable : foreign).push(a);
  }
  return { playable, foreign };
}

// → { buffer, playlist: [{ index, name, animation_id, clip }], defaultIndex, foreign, holo }
export async function loadModel(model, catalog, onProgress) {
  const glb = fileOf(model, 'glb');
  const glbUrl = glb && safeUrl(glb.url);
  if (!glbUrl) throw new Error('У этой модели нет файла для просмотра в браузере.');

  const { playable, foreign } = playableAnimations(model, catalog);
  const [buffer, anims] = await Promise.all([
    download(glbUrl, glb.size_bytes, onProgress).catch(() => { throw new Error('Не удалось скачать модель. Проверьте соединение.'); }),
    Promise.all(playable.map(async (a) => {
      const url = safeUrl(fileOf(a, 'glb')?.url);
      if (!url) return null;
      try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        return { buffer: await resp.arrayBuffer(), name: a.name, entry: a };
      } catch (e) { return null; }
    })).then((r) => r.filter(Boolean)),
  ]);

  let merged = { buffer, added: [], skipped: [] };
  if (anims.length) {
    try { merged = GlbMerge.mergeAnimations(buffer, anims); }
    catch (e) { console.warn('Не удалось подмешать анимации из каталога:', e); }
  }
  const playlist = merged.added.map((a) => ({ index: a.index, name: a.name, animation_id: a.animation_id, clip: a.clip }));
  const def = playlist.find((p) => p.animation_id === model.default_animation_id);
  return {
    buffer: merged.buffer,
    playlist,
    defaultIndex: def ? def.index : (playlist[0] ? playlist[0].index : -1),
    foreign: foreign.concat(merged.skipped || []),
    holo: { model: modelEffects(model), definitions: catalog.effects || [] },
  };
}
