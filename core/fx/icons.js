// Иконки эффектов: линейные, 24×24, цвет — currentColor. Ключ иконки хранится
// в эффекте (holo-web его не толкует); неизвестный ключ рисуется звёздочкой.
// Разметка — константы этого файла, внешние данные в SVG не попадают.

export const ICONS = {
  hologram: ['Голограмма', '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10" opacity=".6"/>'],
  sparkle: ['Блеск', '<path d="M12 2l1.8 5.5L19 9l-5.2 1.6L12 16l-1.8-5.4L5 9l5.2-1.5z"/><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>'],
  flame: ['Пламя', '<path d="M12 22c4 0 7-2.8 7-6.8 0-3.6-2.4-6-4-8.2-.4 2-1.4 3.2-2.6 3.6C12.8 7.4 11.6 4.4 9 2c.3 3.8-4 6.6-4 11.8C5 19 8 22 12 22z"/><path d="M12 22c-1.8 0-3-1.3-3-3 0-2 1.6-3 2.4-4.6.6 1.4 1.4 2 2.2 2.2.8 1.4 1.4 2.2 1.4 3 0 1.4-1.3 2.4-3 2.4z"/>'],
  ember: ['Тление', '<circle cx="12" cy="14" r="6"/><path d="M9 13l2 2 1-3 2 3" /><path d="M8 4l1 2M12 2v3M16 4l-1 2"/>'],
  smoke: ['Дым', '<path d="M5 18c-1.7 0-3-1.2-3-2.8S3.3 12.4 5 12.4c.3-2.4 2.3-4.2 4.8-4.2 1.9 0 3.6 1.1 4.3 2.8.4-.1.8-.2 1.2-.2 2.4 0 4.2 1.8 4.2 4s-1.8 3.2-4.2 3.2z"/><path d="M8 21h8M10 5c0-1.4 1-2 2-2s2 .8 2 2"/>'],
  ash: ['Пепел', '<path d="M4 20h16"/><path d="M7 16h2M11 14h2M15 16h2M9 11h1M14 10h1M12 6h1M8 7h1M16 6h1"/>'],
  ice: ['Лёд', '<path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7"/><path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5M3.5 10.5L6 9 5.5 6M20.5 13.5L18 15l.5 3M3.5 13.5L6 15l-.5 3M20.5 10.5L18 9l.5-3"/>'],
  snow: ['Снег', '<circle cx="6" cy="6" r="1.2"/><circle cx="14" cy="4" r="1.2"/><circle cx="19" cy="9" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="16" cy="15" r="1.2"/><circle cx="5" cy="18" r="1.2"/><circle cx="12" cy="20" r="1.2"/>'],
  bolt: ['Молния', '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'],
  ghost: ['Призрак', '<path d="M5 21V11a7 7 0 0 1 14 0v10l-2.3-1.6L14.3 21 12 19.4 9.7 21l-2.4-1.6z"/><circle cx="9.5" cy="11" r="1"/><circle cx="14.5" cy="11" r="1"/>'],
  gold: ['Золото', '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12" opacity=".7"/>'],
  glitch: ['Глитч', '<path d="M4 4h6v6H4zM14 14h6v6h-6zM14 4h6v3h-6zM4 17h3v3H4z"/><path d="M10 10l4 4" stroke-dasharray="2 2"/>'],
  rain: ['Дождь', '<path d="M7 3l-2 5M12 3l-2 5M17 3l-2 5M9 12l-2 5M14 12l-2 5M19 12l-2 5"/>'],
  wireframe: ['Сетка', '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M12 2v20M3 7l18 10M21 7L3 17"/>'],
  contact: ['Касание', '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V6a1.5 1.5 0 0 1 3 0v8c0 4-2.5 6-6 6s-5-2-6.5-5L3 11a1.5 1.5 0 0 1 2.5-1.5L8 13"/>'],
  materialize: ['Появление', '<path d="M4 20h16M6 16h12M8 12h8M10 8h4M11.5 4h1"/>'],
  drop: ['Капля', '<path d="M12 3c3 4.2 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 3-6.8 6-11z"/>'],
  bubble: ['Пузыри', '<circle cx="9" cy="14" r="5"/><circle cx="17" cy="7" r="3"/><circle cx="18" cy="16" r="1.5"/><path d="M7 12a2.5 2.5 0 0 1 2-1.5"/>'],
  wave: ['Волна', '<path d="M2 12c2.5-4 5-4 7.5 0s5 4 7.5 0 4-4 5-2"/><path d="M2 18c2.5-4 5-4 7.5 0s5 4 7.5 0 4-4 5-2" opacity=".6"/>'],
  pixel: ['Пиксели', '<path d="M3 3h5v5H3zM10 10h4v4h-4zM16 3h5v5h-5zM3 16h5v5H3zM16 16h5v5h-5z"/>'],
  eye: ['Рентген', '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'],
  moon: ['Луна', '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'],
  sun: ['Солнце', '<circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1"/>'],
  crystal: ['Кристалл', '<path d="M12 2l5 6-5 14-5-14z"/><path d="M7 8h10M12 2v20" opacity=".6"/>'],
  atom: ['Энергия', '<circle cx="12" cy="12" r="1.6"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>'],
  leaf: ['Природа', '<path d="M5 19C5 10 10 4 20 4c0 10-6 15-15 15z"/><path d="M5 19L14 10"/>'],
  heart: ['Сердце', '<path d="M12 20s-8-4.8-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6.2-8 11-8 11z"/>'],
  skull: ['Череп', '<path d="M12 2a8 8 0 0 0-8 8c0 3 1.6 4.8 3 5.8V20h10v-4.2c1.4-1 3-2.8 3-5.8a8 8 0 0 0-8-8z"/><circle cx="9" cy="11" r="1.6"/><circle cx="15" cy="11" r="1.6"/><path d="M10 20v-2M14 20v-2"/>'],
  star: ['Звезда', '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'],
  magic: ['Волшебство', '<path d="M4 20L15 9"/><path d="M15 9l2-2M17 3v3M20 6h-3M19.5 3.5l-2 2M9 4v2M8 5h2M19 13v2M18 14h2"/>'],
  storm: ['Шторм', '<path d="M6 15a4 4 0 0 1-.4-8A6 6 0 0 1 17 7.5a3.8 3.8 0 0 1 1 7.5"/><path d="M12 13l-2 4h3l-2 4"/>'],
  radar: ['Сканер', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5" opacity=".6"/><path d="M12 12l6-6"/>'],
};

export const ICON_KEYS = Object.keys(ICONS);

export function iconSvg(key) {
  const icon = ICONS[key] || ICONS.star;
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icon[1]}</svg>`;
}

export function iconLabel(key) {
  return (ICONS[key] || ICONS.star)[0];
}
