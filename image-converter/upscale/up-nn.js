// Апскейлер: нейромережі через TensorFlow.js (WebGPU / WebGL / WASM / JS). Тайли з перекриттям, каскад проходів, відкат на простіший рушій.
// TF.js і моделі вантажаться лише при першому використанні (vendor/, models/); важка модель RRDN: з CDN з кешем у Cache Storage.
(function (root) {
  var isNode = typeof process !== 'undefined' && process.versions && process.versions.node && typeof window === 'undefined' && typeof importScripts === 'undefined';
  var BASE = (function () {
    try {
      if (isNode) return __dirname + '/';
      if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) return new URL('./', document.currentScript.src).href;
      if (typeof importScripts === 'function') return new URL('./upscale/', self.location.href).href;
    } catch (e) { /* нижче порожньо */ }
    return './upscale/';
  })();
  var CDN_RRDN = 'https://cdn.jsdelivr.net/npm/@upscalerjs/esrgan-thick@1.0.0/models/';
  var CACHE = 'zbyrai-upscale-models-v1';
  var state = { tf: null, backend: '', models: {}, failed: {}, scripts: {} };

  function loadScript(rel) {
    if (state.scripts[rel]) return state.scripts[rel];
    var url = BASE + rel, p;
    if (isNode) p = Promise.resolve().then(function () { require(url); });
    else if (typeof importScripts === 'function') p = Promise.resolve().then(function () { importScripts(url); });
    else p = new Promise(function (res, rej) { var s = document.createElement('script'); s.src = url; s.onload = res; s.onerror = function () { rej(new Error('Не вдалося завантажити ' + rel)); }; document.head.appendChild(s); });
    state.scripts[rel] = p; p.catch(function () { delete state.scripts[rel]; });
    return p;
  }

  // ---- моделі: описи ----
  // Повертає опис моделі для варіанта й рідного масштабу f. T: розмір вхідного тайла, pad: перекриття з кожного боку (обрізається).
  function specFor(variant, f, job) {
    job = job || {};
    if (variant === 'compact') return { id: 'general_fast', kind: 'graph', url: 'models/realesrgan/general_fast-64/model.json', f: 4, T: 64, pad: 8, modelDenoise: false };
    if (variant === 'compact-anime') return { id: 'anime_fast', kind: 'graph', url: 'models/realesrgan/anime_fast-64/model.json', f: 4, T: 64, pad: 8, modelDenoise: false };
    if (variant === 'cugan') {
      var lvl = job.cons ? 'conservative' : f === 2 ? ['no-denoise', 'denoise1x', 'denoise2x', 'denoise3x'][job.denoise || 0] : ((job.denoise || 0) >= 2 ? 'denoise3x' : 'no-denoise');
      return { id: 'cugan_' + f + 'x_' + lvl, kind: 'graph', url: 'models/realcugan/' + f + 'x-' + lvl + '-64/model.json', f: f, T: 64, pad: 12, modelDenoise: !job.cons && (job.denoise || 0) > 0 && (f === 2 || job.denoise >= 2) };
    }
    if (variant === 'rrdn') return { id: 'rrdn_' + f, kind: 'layers', url: CDN_RRDN + 'x' + f + '/model.json', cdn: true, f: f, T: 96, pad: 12, modelDenoise: false };
    throw new Error('Невідомий варіант: ' + variant);
  }

  // ---- рушій ----
  async function initBackend(order, hooks) {
    if (!state.tf) {
      hooks.status && hooks.status('Завантаження рушія нейромереж…');
      if (isNode) state.tf = require(BASE + 'vendor/tf.min.js'); else { await loadScript('vendor/tf.min.js'); state.tf = root.tf; }
      if (!state.tf) throw new Error('TensorFlow.js не завантажився');
    }
    var tf = state.tf, list = order.filter(function (b) { return !state.failed[b]; });
    if (state.backend && list[0] === state.backend) return state.backend;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      try {
        if (b === 'webgpu') { if (typeof navigator === 'undefined' || !navigator.gpu) continue; await loadScript('vendor/tf-backend-webgpu.min.js'); }
        if (b === 'webgl' && typeof OffscreenCanvas === 'undefined' && typeof document === 'undefined') continue;
        if (b === 'wasm') { await loadScript('vendor/tf-backend-wasm.min.js'); tf.wasm.setWasmPaths(BASE + 'vendor/'); }
        var ok = await tf.setBackend(b); if (!ok) { state.failed[b] = 1; continue; }
        await tf.ready();
        var t = tf.tidy(function () { return tf.add(tf.tensor1d([1, 2]), tf.tensor1d([3, 4])); }), v = await t.data(); t.dispose();
        if (v[0] !== 4 || v[1] !== 6) throw new Error('перевірка рушія не пройшла');
        if (state.backend !== b) disposeModels();
        state.backend = b; return b;
      } catch (e) { state.failed[b] = 1; }
    }
    throw new Error('Жоден рушій нейромереж не запустився на цьому пристрої');
  }
  function disposeModels() { Object.keys(state.models).forEach(function (k) { try { state.models[k].dispose(); } catch (e) { /* не критично */ } }); state.models = {}; }

  // Власні шари моделі RRDN (з пакета UpscalerJS, MIT): множення на β і перестановка пікселів.
  function registerRrdnLayers(tf) {
    if (state.rrdn) return; state.rrdn = true;
    var Layer = tf.layers.Layer;
    function inp(x) { return Array.isArray(x) ? x[0] : x; }
    class MultiplyBeta extends Layer { constructor() { super({}); this.beta = 0.2; } call(x) { return tf.mul(inp(x), this.beta); } }
    MultiplyBeta.className = 'MultiplyBeta';
    [2, 3, 4, 8].forEach(function (s) {
      class PixelShuffle extends Layer { constructor() { super({}); this.scale = s; } computeOutputShape(sh) { return [sh[0], sh[1], sh[2], 3]; } call(x) { return tf.depthToSpace(inp(x), this.scale, 'NHWC'); } }
      PixelShuffle.className = 'PixelShuffle' + s + 'x';
      tf.serialization.registerClass(PixelShuffle);
    });
    tf.serialization.registerClass(MultiplyBeta);
  }

  // Завантаження файлів моделі з кешем (Cache Storage); недоступний кеш (file://, приватний режим) не заважає.
  async function cachedFetch(url, init) {
    var cache = null; try { if (typeof caches !== 'undefined') cache = await caches.open(CACHE); } catch (e) { cache = null; }
    if (cache) { try { var hit = await cache.match(url); if (hit) return hit; } catch (e) { /* далі в мережу */ } }
    var resp = await fetch(url, init);
    if (cache && resp.ok) { try { await cache.put(url, resp.clone()); } catch (e) { /* не критично */ } }
    return resp;
  }

  async function loadModel(spec, hooks) {
    if (state.models[spec.id]) return state.models[spec.id];
    var tf = state.tf, keys = Object.keys(state.models);
    if (keys.length >= 2) { try { state.models[keys[0]].dispose(); } catch (e) { /* не критично */ } delete state.models[keys[0]]; }
    hooks.status && hooks.status('Завантаження моделі…');
    var m;
    if (spec.kind === 'layers') registerRrdnLayers(tf);
    if (isNode) {
      var fs = require('fs'), dir = (BASE + spec.url).replace(/model\.json$/, ''), mj = JSON.parse(fs.readFileSync(dir + 'model.json', 'utf8'));
      var specs = [].concat.apply([], mj.weightsManifest.map(function (g) { return g.weights; })), bin = Buffer.concat(mj.weightsManifest[0].paths.map(function (p) { return fs.readFileSync(dir + p); }));
      var h = tf.io.fromMemory({ modelTopology: mj.modelTopology, weightSpecs: specs, weightData: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) });
      m = spec.kind === 'layers' ? await tf.loadLayersModel(h) : await tf.loadGraphModel(h);
    } else {
      var url = spec.cdn ? spec.url : BASE + spec.url, opts = { fetchFunc: cachedFetch, onProgress: function (f) { hooks.status && hooks.status('Завантаження моделі: ' + Math.round(f * 100) + '%'); } };
      m = spec.kind === 'layers' ? await tf.loadLayersModel(url, opts) : await tf.loadGraphModel(url, opts);
    }
    state.models[spec.id] = m; return m;
  }

  // ---- вихід у чергу подій, щоб воркер встигав отримувати «скасувати» ----
  var lastYield = 0;
  function yieldNow() {
    var now = Date.now(); if (now - lastYield < 40) return Promise.resolve(); lastYield = now;
    return new Promise(function (res) { setTimeout(res, 0); });
  }

  // ---- прохід нейромережі по тайлах ----
  // src: {w,h,data RGBA}; повертає об'єкт з band(ty) і rowFn(y) (вихід рідного масштабу f).
  function Pass(src, spec, ctx) {
    this.src = src; this.spec = spec; this.ctx = ctx; this.C = spec.T - 2 * spec.pad; this.f = spec.f;
    this.w = src.w; this.h = src.h; this.ow = src.w * spec.f; this.oh = src.h * spec.f;
    this.nx = Math.ceil(this.w / this.C); this.ny = Math.ceil(this.h / this.C); this.bands = {};
  }
  Pass.prototype.tiles = function () { return this.nx * this.ny; };
  Pass.prototype.infer = async function (model, input) {
    var tf = state.tf, T = this.spec.T;
    var out = tf.tidy(function () { var y = model.predict(tf.tensor4d(input, [1, T, T, 3])); return Array.isArray(y) ? y[0] : y; });
    var data = await out.data(); out.dispose(); return data;
  };
  Pass.prototype.band = async function (ty) {
    if (this.bands[ty]) return this.bands[ty];
    var ctx = this.ctx, sp = this.spec, T = sp.T, pad = sp.pad, C = this.C, f = sp.f, w = this.w, h = this.h, src = this.src.data;
    var y0 = ty * C, bh = Math.min(C, h - y0), ow = this.ow, buf = new Uint8ClampedArray(ow * bh * f * 4), input = new Float32Array(T * T * 3);
    for (var i = 3; i < buf.length; i += 4) buf[i] = 255;
    for (var tx = 0; tx < this.nx; tx++) {
      if (ctx.cancelled()) throw new Error('cancel');
      var x0 = tx * C, cw = Math.min(C, w - x0), uni = true, r0 = -1, g0 = 0, b0 = 0, k = 0;
      for (var yy = 0; yy < T; yy++) {
        var sy = Math.min(h - 1, Math.max(0, y0 - pad + yy)) * w;
        for (var xx = 0; xx < T; xx++) {
          var sx = Math.min(w - 1, Math.max(0, x0 - pad + xx)), p = (sy + sx) * 4, r = src[p], g = src[p + 1], b = src[p + 2];
          if (r0 < 0) { r0 = r; g0 = g; b0 = b; } else if (uni && (r !== r0 || g !== g0 || b !== b0)) uni = false;
          input[k++] = r / 255; input[k++] = g / 255; input[k++] = b / 255;
        }
      }
      if (uni) {
        for (var oy = 0; oy < bh * f; oy++) for (var ox = 0; ox < cw * f; ox++) { var q = (oy * ow + x0 * f + ox) * 4; buf[q] = r0; buf[q + 1] = g0; buf[q + 2] = b0; }
      } else {
        var out = await ctx.infer(this, input), TO = T * f;
        for (oy = 0; oy < bh * f; oy++) {
          var so = ((pad * f + oy) * TO + pad * f) * 3, dq = (oy * ow + x0 * f) * 4;
          for (ox = 0; ox < cw * f; ox++) { buf[dq] = out[so] * 255; buf[dq + 1] = out[so + 1] * 255; buf[dq + 2] = out[so + 2] * 255; dq += 4; so += 3; }
        }
      }
      ctx.tick(); await yieldNow();
    }
    var keys = Object.keys(this.bands); if (keys.length >= 2) delete this.bands[Math.min.apply(null, keys.map(Number))];
    return (this.bands[ty] = { y0: ty * C * f, buf: buf });
  };
  Pass.prototype.rowFn = function () {
    var self = this, bandRows = this.C * this.f, ow = this.ow;
    return async function (y) {
      var ty = Math.floor(y / bandRows), b = await self.band(ty), o = (y - b.y0) * ow * 4;
      return b.buf.subarray(o, o + ow * 4);
    };
  };
  Pass.prototype.materialize = async function () {
    var out = new Uint8ClampedArray(this.ow * this.oh * 4), ow = this.ow;
    for (var ty = 0; ty < this.ny; ty++) { var b = await this.band(ty); out.set(b.buf, b.y0 * ow * 4); delete this.bands[ty]; }
    return { w: this.ow, h: this.oh, data: out };
  };

  // Підготовка: рушій, модель(і), план проходів. Повертає {w,h,rowFn,info}: рядки результату рідного масштабу останнього проходу (потім їх зменшує ресемплер до потрібного розміру).
  async function build(src, job, hooks) {
    var UpCore = root.UpCore || (isNode ? require('./up-core.js') : null), v = UpCore.variantById(job.variant);
    var factors = UpCore.plan(job.k, v.native), order = job.order || UpCore.engineOrder(job.engine);
    var backend = await initBackend(order, hooks), tf = state.tf;
    var cur = { w: src.width, h: src.height, data: src.data }, total = 0, w = cur.w, h = cur.h, specs = [];
    factors.forEach(function (f) { var sp = specFor(job.variant, f, job); specs.push(sp); total += Math.ceil(w / (sp.T - 2 * sp.pad)) * Math.ceil(h / (sp.T - 2 * sp.pad)); w *= sp.f; h *= sp.f; });
    var done = 0, info = { backend: backend, model: specs[0].id, passes: factors.length, modelDenoise: specs[0].modelDenoise };
    var ctx = {
      cancelled: hooks.cancelled || function () { return false; },
      tick: function () { done++; hooks.progress && hooks.progress(done / total, 'Апскейл (' + backend + ')'); },
      infer: async function (pass, input) {
        for (var tries = 0; tries < 4; tries++) {
          try { var m = await loadModel(pass.spec, hooks); return await pass.infer(m, input); }
          catch (e) {
            if (ctx.cancelled()) throw new Error('cancel');
            if (tries >= 3) throw e;
            state.failed[state.backend] = 1; hooks.status && hooks.status('Рушій ' + state.backend + ' не впорався, пробую простіший…');
            await initBackend(order, hooks); info.backend = state.backend;
          }
        }
      }
    };
    for (var i = 0; i < specs.length - 1; i++) { cur = await new Pass(cur, specs[i], ctx).materialize(); }
    var last = new Pass(cur, specs[specs.length - 1], ctx);
    return { w: last.ow, h: last.oh, rowFn: last.rowFn(), info: info, tiles: total };
  }

  root.UpNN = { BASE: BASE, specFor: specFor, build: build, state: state, initBackend: initBackend, loadModel: loadModel, disposeModels: disposeModels };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.UpNN;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
