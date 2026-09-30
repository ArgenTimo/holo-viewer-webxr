// Глитч при касании модели с реальным миром (/api-docs/mobile.html §9).
//
// Точки касания модели считает сервис (~1500 точек поверхности, у каждой —
// кость). Каждый кадр мы двигаем их с костями и спрашиваем у AR, насколько
// точка далеко от реального мира:
//   - пол, найденный hit-test'ом: точка ниже пола — внутри;
//   - карта глубины WebXR (depth-sensing), если устройство её даёт: точка
//     чуть дальше реальной поверхности — внутри предмета.
// Попавшие внутрь точки — contactSpheres → сферы того же глитча.
import * as THREE from 'three';

import { contactSpheres } from './holo-math.js';

// Точка дальше реальной поверхности больше чем на столько — не «внутри
// предмета», а просто за ним (предмет между камерой и моделью).
const OBJECT_THICKNESS_M = 0.15;
// У пола ноги стоят всегда: касанием считается только уход под пол.
const FLOOR_SINK_M = 0.01;

export class ContactSensor {
  constructor(set, root) {
    this.set = set;
    this.count = Math.floor(set.points.length / 7);
    this.world = new Float64Array(this.count * 3);
    const bones = new Map();
    root.traverse((o) => { if (o.isBone || o.type === 'Bone') bones.set(o.name, o); });
    const sanitize = THREE.PropertyBinding.sanitizeNodeName;
    // '' — сама модель (статичный меш без скелета).
    this.nodes = set.bones.map((b) => (b === '' ? root : bones.get(sanitize(b)) || bones.get(b) || null));
    this.v = new THREE.Vector3();
  }

  // Мировые координаты точек в этом кадре.
  update() {
    const p = this.set.points, v = this.v;
    for (let i = 0; i < this.count; i += 1) {
      const node = this.nodes[p[i * 7]];
      v.set(p[i * 7 + 1], p[i * 7 + 2], p[i * 7 + 3]);
      if (node) v.applyMatrix4(node.matrixWorld);
      this.world[i * 3] = v.x; this.world[i * 3 + 1] = v.y; this.world[i * 3 + 2] = v.z;
    }
    return this.world;
  }
}

// Знаковое расстояние до реального мира в этом кадре. floorY — высота пола
// под моделью; depth — { info (XRCPUDepthInformation), view (XRView) } или null.
export function realWorldDistance(floorY, depth) {
  const proj = new THREE.Matrix4(), viewInv = new THREE.Matrix4(), q = new THREE.Vector4();
  if (depth) {
    proj.fromArray(depth.view.projectionMatrix);
    viewInv.fromArray(depth.view.transform.inverse.matrix);
  }
  return (x, y, z) => {
    let d = Infinity;
    if (floorY !== null && floorY !== undefined) d = y - floorY + FLOOR_SINK_M;
    // У пола — только правило пола: иначе карта глубины видит пол под ногами.
    if (depth && y > (floorY ?? -Infinity) + 0.03) {
      q.set(x, y, z, 1).applyMatrix4(viewInv);
      const pointDepth = -q.z;
      if (pointDepth > 0.05) {
        q.applyMatrix4(proj);
        const u = (q.x / q.w + 1) / 2, w = (1 - q.y / q.w) / 2;
        if (u > 0 && u < 1 && w > 0 && w < 1) {
          let real = NaN;
          try { real = depth.info.getDepthInMeters(u, w); } catch (e) { real = NaN; }
          if (real > 0) {
            const dd = real - pointDepth; // минус — точка за реальной поверхностью
            if (dd > -OBJECT_THICKNESS_M) d = Math.min(d, dd);
          }
        }
      }
    }
    return d;
  };
}

export function contactGlitch(sensor, distance, marginM) {
  return contactSpheres(sensor.update(), distance, { margin: marginM });
}
