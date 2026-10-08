// Эффекты модели из каталога holo-web (руководство API, раздел 6).
//
// Сервис считает: дорожки голо-глитча по багам анимации (effects[].tracks)
// и точки касания модели (effects[].contact_points) — их здесь только
// скачиваем, по URL из каталога, как есть. Приложение считает само: дождь,
// мерцание, касание в реальном времени — из настроек.
import { DEFAULT_GLITCH, withDefaults } from './holo-math.js';

export function modelEffects(model) {
  const byId = Object.fromEntries((model.effects || []).map((e) => [e.effect_id, e]));
  const glitch = byId.holo_glitch || null;
  const tracks = new Map((glitch?.tracks || []).map((t) => [t.animation_id, t]));
  const trackCache = new Map();
  let pointsPromise = null;

  return {
    // Настройки оператора для глитча по багам — не редактируются пользователем.
    glitchSettings: glitch ? withDefaults(DEFAULT_GLITCH, glitch.settings) : null,
    hasContactPoints: Boolean(glitch?.contact_points),

    // Дорожка для анимации каталога и имени клипа; null — нет (анализ не готов
    // или ломать нечего: играем без эффекта).
    async trackFor(animationId, clipName) {
      const ref = tracks.get(animationId);
      if (!ref) return null;
      if (!trackCache.has(ref.url)) {
        trackCache.set(ref.url, fetch(ref.url).then((r) => (r.ok ? r.json() : null)).catch(() => null));
      }
      const track = await trackCache.get(ref.url);
      if (!track || !track.clips) return null;
      return track.clips.find((c) => c.clip === clipName) || (track.clips.length === 1 ? track.clips[0] : null);
    },

    contactPoints() {
      if (!glitch?.contact_points) return Promise.resolve(null);
      pointsPromise ??= fetch(glitch.contact_points.url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      return pointsPromise;
    },

  };
}
