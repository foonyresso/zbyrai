// Telegram-стікери: кодування WebM VP9 (з прозорістю) через WebCodecs і власний мініатюрний WebM-мукссер.
// Колір і альфа кодуються двома потоками VP9 (альфа йде в BlockAdditions, як у libvpx/ffmpeg yuva420p): так само читає Telegram.
(function (root) {
  var enc8 = new TextEncoder();
  function cat(parts) { var n = 0, i; for (i = 0; i < parts.length; i++) n += parts[i].length; var o = new Uint8Array(n), p = 0; for (i = 0; i < parts.length; i++) { o.set(parts[i], p); p += parts[i].length; } return o; }
  function idBytes(id) { var b = []; while (id > 0) { b.unshift(id & 255); id = Math.floor(id / 256); } return new Uint8Array(b); }
  function sizeBytes(n) {
    var L = 1; while (n >= Math.pow(2, 7 * L) - 1) L++;
    var o = new Uint8Array(L), v = n;
    for (var i = L - 1; i >= 0; i--) { o[i] = v % 256; v = Math.floor(v / 256); }
    o[0] |= 1 << (8 - L); return o;
  }
  function E(id, content) { var c = content instanceof Uint8Array ? content : cat(content); return cat([idBytes(id), sizeBytes(c.length), c]); }
  function uint(id, v) { var b = []; do { b.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0); return E(id, new Uint8Array(b)); }
  function sint(id, v) { // знакове ціле мінімальної довжини
    var L = 1; while (v < -Math.pow(2, 8 * L - 1) || v >= Math.pow(2, 8 * L - 1)) L++;
    var o = new Uint8Array(L), x = v < 0 ? v + Math.pow(2, 8 * L) : v;
    for (var i = L - 1; i >= 0; i--) { o[i] = x % 256; x = Math.floor(x / 256); }
    return E(id, o);
  }
  function flt(id, v) { var b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return E(id, b); }
  function str(id, s) { return E(id, enc8.encode(s)); }

  // chunks: [{d: Uint8Array, key, ts (мс)}], alphaChunks: те саме або null. Повертає Uint8Array файлу WebM.
  function mux(chunks, alphaChunks, w, h, fps, durMs) {
    var header = E(0x1A45DFA3, [uint(0x4286, 1), uint(0x42F7, 1), uint(0x42F2, 4), uint(0x42F3, 8), str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2)]);
    var info = E(0x1549A966, [uint(0x2AD7B1, 1000000), flt(0x4489, durMs), str(0x4D80, 'Zbyrai'), str(0x5741, 'Zbyrai tg-stickers')]);
    var video = [uint(0xB0, w), uint(0xBA, h)]; if (alphaChunks) video.push(uint(0x53C0, 1));
    var track = E(0xAE, [uint(0xD7, 1), uint(0x73C5, 1), uint(0x83, 1), uint(0x9C, 0), str(0x86, 'V_VP9'), uint(0x23E383, Math.round(1e9 / fps)), E(0xE0, video)]);
    var tracks = E(0x1654AE6B, [track]);
    var frameMs = Math.round(1000 / fps), blocks = [uint(0xE7, 0)];
    chunks.forEach(function (c, i) {
      var rel = c.ts, head = new Uint8Array([0x81, (rel >> 8) & 255, rel & 255, alphaChunks ? 0 : (c.key ? 0x80 : 0)]), blk = cat([head, c.d]);
      if (!alphaChunks) { blocks.push(E(0xA3, blk)); return; }
      var parts = [E(0xA1, blk), E(0x75A1, [E(0xA6, [uint(0xEE, 1), E(0xA5, alphaChunks[i].d)])])];
      if (!c.key) parts.push(sint(0xFB, -frameMs));
      blocks.push(E(0xA0, parts));
    });
    var cluster = E(0x1F43B675, blocks);
    return cat([header, E(0x18538067, [info, tracks, cluster])]);
  }

  // RGBA (прямий, не множений) → I420 BT.709; прозорі пікселі «розмазуються» кольором сусідів, щоб не було темної облямівки.
  function bleed(d, w, h) {
    var a = new Uint8Array(w * h), i, p;
    for (p = 0; p < a.length; p++) a[p] = d[p * 4 + 3] > 0 ? 1 : 0;
    for (var pass = 0; pass < 3; pass++) {
      var na = a.slice();
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        p = y * w + x; if (a[p]) continue;
        var r = 0, g = 0, b = 0, n = 0;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          var q = yy * w + xx; if (a[q]) { r += d[q * 4]; g += d[q * 4 + 1]; b += d[q * 4 + 2]; n++; }
        }
        if (n) { d[p * 4] = r / n; d[p * 4 + 1] = g / n; d[p * 4 + 2] = b / n; na[p] = 1; }
      }
      a = na;
    }
  }
  function toI420(img, doBleed) {
    var w = img.width, h = img.height, d = doBleed ? new Uint8ClampedArray(img.data) : img.data;
    if (doBleed) bleed(d, w, h);
    var out = new Uint8Array(w * h * 3 / 2), uo = w * h, vo = uo + (w * h >> 2), x, y;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var p = (y * w + x) * 4, r = d[p], g = d[p + 1], b = d[p + 2];
      out[y * w + x] = 16 + ((0.18259 * r + 0.61423 * g + 0.06201 * b) + 0.5 | 0);
    }
    for (y = 0; y < h; y += 2) for (x = 0; x < w; x += 2) {
      var R = 0, G = 0, B = 0;
      for (var j = 0; j < 4; j++) { var q = ((y + (j >> 1)) * w + x + (j & 1)) * 4; R += d[q]; G += d[q + 1]; B += d[q + 2]; }
      R /= 4; G /= 4; B /= 4; var ci = (y >> 1) * (w >> 1) + (x >> 1);
      out[uo + ci] = Math.max(16, Math.min(240, 128 + (-0.10064 * R - 0.33857 * G + 0.43922 * B) + 0.5 | 0));
      out[vo + ci] = Math.max(16, Math.min(240, 128 + (0.43922 * R - 0.39894 * G - 0.04027 * B) + 0.5 | 0));
    }
    return out;
  }
  function alphaI420(img) {
    var w = img.width, h = img.height, out = new Uint8Array(w * h * 3 / 2).fill(128), d = img.data;
    for (var p = 0; p < w * h; p++) out[p] = d[p * 4 + 3];
    return out;
  }

  function supported() { return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'; }

  // frames: [ImageData]; повертає {blob, kbps}. kbps: бітрейт кольору; альфа отримує окремий малий бюджет.
  async function encode(frames, fps, kbps, alpha, onProgress) {
    var w = frames[0].width, h = frames[0].height, outC = [], outA = [], err = null, step = 1e6 / fps;
    var cfgBase = { codec: 'vp09.00.10.08', width: w, height: h, framerate: fps, latencyMode: 'quality', bitrateMode: 'variable' };
    function mk(list, kb) {
      var e = new VideoEncoder({ output: function (c) { var b = new Uint8Array(c.byteLength); c.copyTo(b); list.push({ d: b, key: c.type === 'key', ts: Math.round(c.timestamp / 1000) }); }, error: function (x) { err = x; } });
      e.configure(Object.assign({ bitrate: Math.round(kb * 1000) }, cfgBase)); return e;
    }
    var ec = mk(outC, kbps), ea = alpha ? mk(outA, Math.max(20, Math.min(120, kbps * 0.25))) : null;
    var cs = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false }, csA = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: true };
    for (var i = 0; i < frames.length; i++) {
      if (err) throw err;
      var ts = Math.round(i * step), fr = new VideoFrame(toI420(frames[i], alpha), { format: 'I420', codedWidth: w, codedHeight: h, timestamp: ts, duration: Math.round(step), colorSpace: cs });
      ec.encode(fr, { keyFrame: i === 0 }); fr.close();
      if (alpha) { var fa = new VideoFrame(alphaI420(frames[i]), { format: 'I420', codedWidth: w, codedHeight: h, timestamp: ts, duration: Math.round(step), colorSpace: csA }); ea.encode(fa, { keyFrame: i === 0 }); fa.close(); }
      while (ec.encodeQueueSize > 6) await new Promise(function (r) { setTimeout(r, 4); });
      if (onProgress && i % 5 === 0) onProgress((i + 1) / frames.length);
    }
    await ec.flush(); if (ea) await ea.flush(); ec.close(); if (ea) ea.close();
    if (err) throw err;
    if (!outC.length || (alpha && outC.length !== outA.length)) throw new Error('кодувальник VP9 повернув неповні дані');
    var bytes = mux(outC, alpha ? outA : null, w, h, fps, Math.round(frames.length * 1000 / fps));
    return { blob: new Blob([bytes], { type: 'video/webm' }), kbps: kbps };
  }

  root.TGWebm = { supported: supported, encode: encode, mux: mux };
})(window);
