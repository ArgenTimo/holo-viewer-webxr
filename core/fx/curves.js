// Значение параметра слоя во времени.
//
// Параметр — либо число/цвет/строка, либо кривая:
//   { ramp: [a, b], seconds, delay_s?, loop?: 'once'|'loop'|'pingpong', ease?: 'linear'|'in'|'out'|'inout' }
//   { pulse: [min, max], hz }     — плавно туда-обратно (синус)
//   { flicker: [min, max], hz }   — случайные скачки, как пламя или неисправная лампа
// t — секунды от включения эффекта.

const EASE = {
  linear: (k) => k,
  in: (k) => k * k,
  out: (k) => 1 - (1 - k) * (1 - k),
  inout: (k) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)),
};

function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function isCurve(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v) && (Array.isArray(v.ramp) || Array.isArray(v.pulse) || Array.isArray(v.flicker));
}

export function evaluate(v, t) {
  if (!isCurve(v)) return v;
  if (v.ramp) {
    const [a, b] = v.ramp;
    const seconds = v.seconds > 0 ? v.seconds : 1;
    let k = (t - (v.delay_s || 0)) / seconds;
    if (k < 0) k = 0;
    if (v.loop === 'loop') k = k % 1;
    else if (v.loop === 'pingpong') { k = k % 2; if (k > 1) k = 2 - k; }
    else k = Math.min(k, 1);
    return a + (b - a) * (EASE[v.ease] || EASE.linear)(k);
  }
  if (v.pulse) {
    const [a, b] = v.pulse;
    return a + (b - a) * (0.5 - 0.5 * Math.cos(t * (v.hz || 1) * Math.PI * 2));
  }
  const [a, b] = v.flicker;
  const s = t * (v.hz || 8);
  const i = Math.floor(s), f = s - i;
  const k = hash(i) + (hash(i + 1) - hash(i)) * f * f * (3 - 2 * f);
  return a + (b - a) * k;
}

// Сколько длится кривая (для «один раз»): ramp без цикла — delay + seconds.
export function curveEnd(v) {
  if (!isCurve(v) || !v.ramp || v.loop === 'loop' || v.loop === 'pingpong') return 0;
  return (v.delay_s || 0) + (v.seconds || 0);
}
