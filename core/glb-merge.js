// Подмешивание анимаций из каталога в GLB модели.
//
// SceneView Web проигрывает только клипы, лежащие в самом файле модели:
// загрузить анимацию отдельным файлом и наложить на чужой меш он не умеет.
// Поэтому клипы из файла анимации переносятся в GLB модели до загрузки:
// каналы перепривязываются к узлам модели по имени кости (руководство API,
// раздел 5: имена сравниваются после удаления [ ] . : / и замены пробелов на _),
// ключевые кадры дописываются в бинарный буфер модели.
//
// Ретаргетинга здесь нет: если кости не совпали по именам, клип не переносится.
(function (global) {
  'use strict';

  var GLB_MAGIC = 0x46546c67; // 'glTF'
  var CHUNK_JSON = 0x4e4f534a;
  var CHUNK_BIN = 0x004e4942;

  function parse(buffer) {
    var dv = new DataView(buffer);
    if (dv.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
    var json = null, bin = new Uint8Array(0), off = 12;
    while (off + 8 <= buffer.byteLength) {
      var len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      var data = new Uint8Array(buffer, off + 8, len);
      if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(data));
      else if (type === CHUNK_BIN) bin = data;
      off += 8 + len;
    }
    if (!json) throw new Error('GLB without JSON chunk');
    return { json: json, bin: bin };
  }

  function pad4(n) { return (n + 3) & ~3; }

  function build(json, bin) {
    var jsonBytes = new TextEncoder().encode(JSON.stringify(json));
    var jsonLen = pad4(jsonBytes.length), binLen = pad4(bin.length);
    var total = 12 + 8 + jsonLen + (binLen ? 8 + binLen : 0);
    var out = new Uint8Array(total), dv = new DataView(out.buffer);
    dv.setUint32(0, GLB_MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, jsonLen, true); dv.setUint32(16, CHUNK_JSON, true);
    out.set(jsonBytes, 20);
    for (var i = 20 + jsonBytes.length; i < 20 + jsonLen; i++) out[i] = 0x20; // JSON дополняется пробелами
    if (binLen) {
      var b = 20 + jsonLen;
      dv.setUint32(b, binLen, true); dv.setUint32(b + 4, CHUNK_BIN, true);
      out.set(bin, b + 8);
    }
    return out.buffer;
  }

  function normalizeBone(name) {
    return String(name || '').replace(/[\[\].:\/]/g, '').replace(/ /g, '_');
  }

  // Копирует accessor (и байты его bufferView) из src в dst; возвращает новый индекс.
  function copyAccessor(src, index, dst, chunks, cache) {
    if (cache[index] !== undefined) return cache[index];
    var acc = src.json.accessors[index];
    if (acc.sparse || acc.bufferView === undefined) throw new Error('unsupported accessor');
    var view = src.json.bufferViews[acc.bufferView];
    var start = (view.byteOffset || 0);
    var bytes = src.bin.subarray(start, start + view.byteLength);

    var offset = dst.binLength;
    chunks.push({ offset: offset, bytes: bytes });
    dst.binLength = pad4(offset + bytes.length);

    var newView = { buffer: 0, byteOffset: offset, byteLength: view.byteLength };
    if (view.byteStride) newView.byteStride = view.byteStride;
    dst.json.bufferViews.push(newView);

    var newAcc = JSON.parse(JSON.stringify(acc));
    newAcc.bufferView = dst.json.bufferViews.length - 1;
    dst.json.accessors.push(newAcc);
    cache[index] = dst.json.accessors.length - 1;
    return cache[index];
  }

  // model — ArrayBuffer GLB модели; anims — [{ buffer, name }].
  // Возвращает { buffer, added: [{ name, clip, coverage }], skipped: [{ name, coverage }] }.
  function mergeAnimations(modelBuffer, anims) {
    var model = parse(modelBuffer);
    var json = model.json;
    if (!json.buffers || json.buffers.length !== 1 || json.buffers[0].uri) {
      throw new Error('модель должна хранить данные в одном бинарном чанке GLB');
    }
    json.animations = json.animations || [];
    json.accessors = json.accessors || [];
    json.bufferViews = json.bufferViews || [];

    var byName = {};
    json.nodes.forEach(function (n, i) { if (n.name) byName[normalizeBone(n.name)] = i; });

    var dst = { json: json, binLength: pad4(model.bin.length) };
    var chunks = [];
    var added = [], skipped = [];

    anims.forEach(function (a) {
      var src;
      try { src = parse(a.buffer); } catch (e) { skipped.push({ name: a.name, coverage: 0 }); return; }
      (src.json.animations || []).forEach(function (clip) {
        var channels = clip.channels.filter(function (c) { return c.target.node !== undefined; });
        var mapped = channels.filter(function (c) {
          return byName[normalizeBone(src.json.nodes[c.target.node].name)] !== undefined;
        });
        var coverage = channels.length ? mapped.length / channels.length : 0;
        // Меньше половины костей совпало — это другой скелет, клип только испортит позу.
        if (coverage < 0.5) { skipped.push({ name: a.name, clip: clip.name, coverage: coverage }); return; }

        var cache = {}, samplerMap = {}, samplers = [], outChannels = [];
        try {
          mapped.forEach(function (c) {
            if (samplerMap[c.sampler] === undefined) {
              var s = clip.samplers[c.sampler];
              samplers.push({
                input: copyAccessor(src, s.input, dst, chunks, cache),
                output: copyAccessor(src, s.output, dst, chunks, cache),
                interpolation: s.interpolation || 'LINEAR',
              });
              samplerMap[c.sampler] = samplers.length - 1;
            }
            outChannels.push({
              sampler: samplerMap[c.sampler],
              target: { node: byName[normalizeBone(src.json.nodes[c.target.node].name)], path: c.target.path },
            });
          });
        } catch (e) {
          skipped.push({ name: a.name, clip: clip.name, coverage: coverage });
          return;
        }
        var label = a.name + (src.json.animations.length > 1 ? ' · ' + clip.name : '');
        json.animations.push({ name: label, channels: outChannels, samplers: samplers });
        added.push({
          name: a.name, clip: clip.name, coverage: coverage, index: json.animations.length - 1,
          // Какой анимации каталога этот клип — по нему ищется дорожка эффекта.
          animation_id: a.entry ? a.entry.id : null,
        });
      });
    });

    if (!added.length) return { buffer: modelBuffer, added: added, skipped: skipped };

    var bin = new Uint8Array(dst.binLength);
    bin.set(model.bin, 0);
    chunks.forEach(function (c) { bin.set(c.bytes, c.offset); });
    json.buffers[0].byteLength = bin.length;
    return { buffer: build(json, bin), added: added, skipped: skipped };
  }

  global.GlbMerge = { mergeAnimations: mergeAnimations, normalizeBone: normalizeBone, parse: parse };
})(window);

export const GlbMerge = window.GlbMerge;
