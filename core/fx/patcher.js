// Общая точка встраивания эффектов в материалы модели.
//
// three.js даёт материалу один onBeforeCompile. Эффектов же несколько
// (голограмма holo-web и слои движка v2), и каждому нужно дописать свой код в
// одни и те же места шейдера. Патчер собирает части от всех источников и
// вклеивает их одним проходом, в порядке регистрации:
//
//   vertexHead     — после #include <common> вершинного шейдера
//   vertexBegin    — после #include <begin_vertex>: `transformed` ещё до скиннинга
//   vertexProject  — после #include <project_vertex>: есть mvPosition, gl_Position
//   fragmentHead   — после #include <common> фрагментного шейдера
//   fragment       — после #include <dithering_fragment>: итоговый gl_FragColor
//
// uniforms — объект { имя: { value } }, общий для всех материалов источника.

const KEY = Symbol('fx-parts');
let generation = 0;

export function patchMaterial(material, id, parts) {
  let reg = material[KEY];
  if (!reg) {
    reg = material[KEY] = { parts: new Map(), key: '' };
    material.onBeforeCompile = (shader) => build(shader, reg);
    material.customProgramCacheKey = () => reg.key;
  }
  if (parts) reg.parts.set(id, parts);
  else reg.parts.delete(id);
  generation += 1;
  reg.key = [...reg.parts.keys()].join('|') + '#' + generation;
  material.needsUpdate = true;
}

export function unpatchMaterial(material, id) {
  if (material[KEY]) patchMaterial(material, id, null);
}

function build(shader, reg) {
  const all = [...reg.parts.values()];
  for (const p of all) if (p.uniforms) Object.assign(shader.uniforms, p.uniforms);
  const join = (k) => all.map((p) => p[k] || '').filter(Boolean).join('\n');
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${join('vertexHead')}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${join('vertexBegin')}`)
    .replace('#include <project_vertex>', `#include <project_vertex>\n${join('vertexProject')}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${join('fragmentHead')}`)
    .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${join('fragment')}`);
}
