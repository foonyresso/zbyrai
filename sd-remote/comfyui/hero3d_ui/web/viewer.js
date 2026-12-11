/* Невеликий переглядач .glb на WebGL2 без сторонніх бібліотек (працює без інтернету). */
"use strict";

function createViewer(canvas) {
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: true });
  if (!gl) return null;

  const VS = `#version 300 es
  layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec2 t; layout(location=3) in vec3 c;
  uniform mat4 mvp; uniform mat3 rot;
  out vec3 vn; out vec2 vt; out vec3 vc;
  void main() { vn = rot * n; vt = t; vc = c; gl_Position = mvp * vec4(p, 1.0); }`;
  const FS = `#version 300 es
  precision highp float;
  in vec3 vn; in vec2 vt; in vec3 vc;
  uniform sampler2D tex; uniform int mode; uniform bool hasTex; uniform vec3 factor; uniform float bright;
  out vec4 o;
  void main() {
    vec3 base = hasTex ? texture(tex, vt).rgb : pow(vc, vec3(1.0 / 2.2));
    base *= factor;
    vec3 nn = normalize(vn); if (!gl_FrontFacing) nn = -nn;
    float key = max(dot(nn, normalize(vec3(0.45, 0.55, 0.7))), 0.0);
    float fill = max(dot(nn, normalize(vec3(-0.7, 0.1, 0.35))), 0.0);
    float light = 0.5 + 0.55 * key + 0.2 * fill;
    vec3 col = base;
    if (mode == 1) col = base * light;
    if (mode == 2) col = vec3(0.66, 0.65, 0.63) * (0.22 + 0.75 * key + 0.3 * fill);
    if (mode == 3) col = vec3(0.86, 0.74, 0.48);
    o = vec4(col * bright, 1.0);
  }`;

  function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const U = {};
  for (const k of ["mvp", "rot", "tex", "mode", "hasTex", "factor", "bright"]) U[k] = gl.getUniformLocation(prog, k);

  const view = { yaw: 0, pitch: 0, dist: 3, tx: 0, ty: 0, mode: 0, bright: 1, spin: false, locked: false };
  let source = null, backup = null;
  let parts = [], size = 1, center = [0, 0, 0];

  const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

  function mul(a, b) {
    const r = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let w = 0; w < 4; w++)
      r[c * 4 + w] = a[w] * b[c * 4] + a[4 + w] * b[c * 4 + 1] + a[8 + w] * b[c * 4 + 2] + a[12 + w] * b[c * 4 + 3];
    return r;
  }
  const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function nodeMatrix(n) {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
      t[0], t[1], t[2], 1];
  }

  function clear() {
    for (const p of parts) {
      gl.deleteVertexArray(p.vao);
      p.buffers.forEach(b => gl.deleteBuffer(b));
      if (p.tex) gl.deleteTexture(p.tex);
    }
    parts = [];
  }

  async function load(arrayBuffer, keepView, root) {
    const head = new DataView(arrayBuffer);
    if (head.getUint32(0, true) !== 0x46546c67) throw new Error("Це не файл .glb");
    let off = 12, json = null, bin = null;
    while (off < head.byteLength) {
      const len = head.getUint32(off, true), type = head.getUint32(off + 4, true);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(arrayBuffer, off + 8, len)));
      else if (type === 0x004e4942) bin = arrayBuffer.slice(off + 8, off + 8 + len);
      off += 8 + len;
    }

    function read(index) {
      const a = json.accessors[index], bv = json.bufferViews[a.bufferView];
      const T = COMP[a.componentType], n = WIDTH[a.type];
      const start = (bv.byteOffset || 0) + (a.byteOffset || 0);
      const stride = bv.byteStride || n * T.BYTES_PER_ELEMENT;
      if (stride === n * T.BYTES_PER_ELEMENT) return { data: new T(bin.slice(start, start + a.count * stride)), n, count: a.count, norm: !!a.normalized };
      const out = new T(a.count * n);
      for (let i = 0; i < a.count; i++) out.set(new T(bin.slice(start + i * stride, start + i * stride + n * T.BYTES_PER_ELEMENT)), i * n);
      return { data: out, n, count: a.count, norm: !!a.normalized };
    }

    const found = [];
    (function walk(ids, parent) {
      for (const id of ids) {
        const node = json.nodes[id], m = mul(parent, nodeMatrix(node));
        if (node.mesh !== undefined) for (const prim of json.meshes[node.mesh].primitives) found.push({ prim, m });
        if (node.children) walk(node.children, m);
      }
    })(json.scenes[json.scene || 0].nodes, root || IDENT);

    const next = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    let tris = 0, verts = 0;
    for (const { prim, m } of found) {
      if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
      const pos = read(prim.attributes.POSITION);
      const p = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.data[i * 3], y = pos.data[i * 3 + 1], z = pos.data[i * 3 + 2];
        for (let k = 0; k < 3; k++) {
          const v = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
          p[i * 3 + k] = v; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v;
        }
      }
      let idx;
      if (prim.indices !== undefined) idx = Uint32Array.from(read(prim.indices).data);
      else idx = Uint32Array.from({ length: pos.count }, (_, i) => i);

      let nrm;
      if (prim.attributes.NORMAL !== undefined) {
        const src = read(prim.attributes.NORMAL).data;
        nrm = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++)
          nrm[i * 3 + k] = m[k] * src[i * 3] + m[4 + k] * src[i * 3 + 1] + m[8 + k] * src[i * 3 + 2];
      } else {
        nrm = new Float32Array(pos.count * 3);
        for (let i = 0; i < idx.length; i += 3) {
          const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
          const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
          const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          for (const o of [a, b, c]) { nrm[o] += nx; nrm[o + 1] += ny; nrm[o + 2] += nz; }
        }
      }

      const vao = gl.createVertexArray(), buffers = [];
      gl.bindVertexArray(vao);
      function attr(loc, data, n, norm) {
        const b = gl.createBuffer(); buffers.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        const type = data instanceof Float32Array ? gl.FLOAT : data instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE;
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, type, norm, 0, 0);
      }
      attr(0, p, 3, false);
      attr(1, nrm, 3, false);
      if (prim.attributes.TEXCOORD_0 !== undefined) { const t = read(prim.attributes.TEXCOORD_0); attr(2, t.data, 2, t.norm); }
      if (prim.attributes.COLOR_0 !== undefined) { const c = read(prim.attributes.COLOR_0); attr(3, c.data, c.n, c.norm); }
      else gl.vertexAttrib3f(3, 0.6, 0.6, 0.6);

      const tri = gl.createBuffer(); buffers.push(tri);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, tri); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

      const mat = json.materials?.[prim.material]?.pbrMetallicRoughness || {};
      let tex = null, image = null, texSize = null;
      if (mat.baseColorTexture) {
        image = json.textures[mat.baseColorTexture.index].source;
        const img = json.images[image];
        const bv = json.bufferViews[img.bufferView];
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(bin, bv.byteOffset || 0, bv.byteLength)], { type: img.mimeType }));
        tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        texSize = [bitmap.width, bitmap.height];
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      next.push({ vao, buffers, tri, idx, lines: null, tex, image, texSize, factor: (mat.baseColorFactor || [1, 1, 1]).slice(0, 3), count: idx.length });
      tris += idx.length / 3; verts += pos.count;
    }
    gl.bindVertexArray(null);
    if (!next.length) throw new Error("У файлі немає моделі");
    clear();
    parts = next;
    source = { json, bin };
    backup = null;
    center = lo.map((v, k) => (v + hi[k]) / 2);
    size = Math.max(...hi.map((v, k) => v - lo[k])) || 1;
    if (!keepView) frame(0);
    return { tris, verts };
  }

  function frame(angle) {
    if (angle === "face") Object.assign(view, { yaw: 0, pitch: 0, dist: 0.75, tx: 0, ty: 0.36 });
    else Object.assign(view, { yaw: -angle * Math.PI / 180, pitch: 0, dist: 1.9, tx: 0, ty: 0 });
  }

  function lineBuffer(part) {
    const out = new Uint32Array(part.idx.length * 2);
    for (let i = 0, o = 0; i < part.idx.length; i += 3) {
      const a = part.idx[i], b = part.idx[i + 1], c = part.idx[i + 2];
      out[o++] = a; out[o++] = b; out[o++] = b; out[o++] = c; out[o++] = c; out[o++] = a;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, out, gl.STATIC_DRAW);
    part.buffers.push(buf);
    return { buf, count: out.length };
  }

  function matrices(w, h) {
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const ry = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
    const rx = [1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1];
    const rot = mul(rx, ry);
    const k = 1 / size;
    const model = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, -center[0] * k, -center[1] * k, -center[2] * k, 1];
    const f = 1 / Math.tan(35 * Math.PI / 360), near = 0.05, far = 20;
    const proj = [f * h / w, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    const cam = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -view.tx, -view.ty, -view.dist, 1];
    // поворот навколо центра моделі, потім зсув камери
    return { mvp: mul(proj, mul(cam, mul(rot, model))), rot3: [rot[0], rot[1], rot[2], rot[4], rot[5], rot[6], rot[8], rot[9], rot[10]] };
  }

  /* ---------- накладання картинки на текстуру з поточного ракурсу ---------- */
  let bakeProgs = null;
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  function bakePrograms() {
    if (bakeProgs) return bakeProgs;
    const depth = program(`#version 300 es
    layout(location=0) in vec3 p; uniform mat4 mvp; void main() { gl_Position = mvp * vec4(p, 1.0); }`,
      `#version 300 es
    precision highp float; out vec4 o; void main() { o = vec4(1.0); }`);
    const project = program(`#version 300 es
    layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec2 t;
    uniform mat4 mvp; uniform mat3 rot; uniform vec2 shift;
    out vec4 clip; out vec3 vn;
    void main() { clip = mvp * vec4(p, 1.0); vn = rot * n; gl_Position = vec4(t * 2.0 - 1.0 + shift, 0.0, 1.0); }`,
      `#version 300 es
    precision highp float;
    in vec4 clip; in vec3 vn; uniform sampler2D over; uniform highp sampler2D depth; out vec4 o;
    void main() {
      vec3 s = clip.xyz / clip.w * 0.5 + 0.5;
      if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) discard;
      if (s.z > texture(depth, s.xy).r + 0.0015) discard;
      vec4 c = texture(over, vec2(s.x, 1.0 - s.y));
      float facing = smoothstep(0.08, 0.4, normalize(vn).z);
      if (c.a * facing <= 0.002) discard;
      o = vec4(c.rgb, c.a * facing);
    }`);
    const mix = program(`#version 300 es
    out vec2 uv; void main() { vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = q; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }`,
      `#version 300 es
    precision highp float; in vec2 uv; uniform sampler2D base; uniform sampler2D layer; out vec4 o;
    void main() { vec4 b = texture(base, uv), l = texture(layer, uv); o = vec4(mix(b.rgb, l.rgb, l.a), b.a); }`);
    return (bakeProgs = { depth, project, mix });
  }
  function target(w, h, depthOnly) {
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, depthOnly ? gl.DEPTH_COMPONENT24 : gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, depthOnly ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb };
  }
  function upload(data, w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return tex;
  }

  /* overlay: canvas того самого співвідношення сторін, що й вікно перегляду */
  function bake(overlay) {
    const progs = bakePrograms(), w = canvas.width, h = canvas.height, m = matrices(w, h);
    const over = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, over);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlay);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const depth = target(w, h, true);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(progs.depth);
    gl.uniformMatrix4fv(gl.getUniformLocation(progs.depth, "mvp"), false, m.mvp);
    for (const p of parts) {
      gl.bindVertexArray(p.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.tri);
      gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.DEPTH_TEST);

    const changed = [];
    for (const p of parts) {
      if (!p.tex || changed.some(c => c.image === p.image)) continue;
      const [tw, th] = p.texSize;
      const layer = target(tw, th, false);
      gl.viewport(0, 0, tw, th);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(progs.project);
      const u = n => gl.getUniformLocation(progs.project, n);
      gl.uniformMatrix4fv(u("mvp"), false, m.mvp);
      gl.uniformMatrix3fv(u("rot"), false, m.rot3);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, depth.tex); gl.uniform1i(u("depth"), 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, over); gl.uniform1i(u("over"), 0);
      // спершу зсунуті копії (запас навколо швів), точна поверх них
      const shifts = [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]];
      for (const [dx, dy] of shifts) {
        gl.uniform2f(u("shift"), 2 * dx / tw, 2 * dy / th);
        for (const q of parts) {
          if (q.image !== p.image) continue;
          gl.bindVertexArray(q.vao);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, q.tri);
          gl.drawElements(gl.TRIANGLES, q.count, gl.UNSIGNED_INT, 0);
        }
      }
      const out = target(tw, th, false);
      gl.useProgram(progs.mix);
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, layer.tex); gl.uniform1i(gl.getUniformLocation(progs.mix, "layer"), 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, p.tex); gl.uniform1i(gl.getUniformLocation(progs.mix, "base"), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = new Uint8Array(tw * th * 4);
      gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      changed.push({ image: p.image, pixels, w: tw, h: th });
      for (const t of [layer, out]) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(depth.fb); gl.deleteTexture(depth.tex); gl.deleteTexture(over);
    gl.useProgram(prog);
    if (!changed.length) throw new Error("У цієї моделі немає текстури");

    backup = parts.map(p => p.tex);
    const fresh = new Map(changed.map(c => [c.image, upload(c.pixels, c.w, c.h)]));
    for (const p of parts) if (fresh.has(p.image)) p.tex = fresh.get(p.image);
    return changed;
  }

  function revert() {
    if (!backup) return;
    const old = new Set(backup);
    new Set(parts.map(p => p.tex)).forEach(t => { if (t && !old.has(t)) gl.deleteTexture(t); });
    parts.forEach((p, i) => { p.tex = backup[i]; });
    backup = null;
  }

  /* новий .glb з тією ж геометрією і заміненими картинками */
  async function exportGlb(changed) {
    const json = structuredClone(source.json), blobs = new Map();
    for (const c of changed) {
      const cv = Object.assign(document.createElement("canvas"), { width: c.w, height: c.h });
      cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(c.pixels.buffer), c.w, c.h), 0, 0);
      const blob = await new Promise(r => cv.toBlob(r, "image/png"));
      blobs.set(json.images[c.image].bufferView, new Uint8Array(await blob.arrayBuffer()));
      json.images[c.image].mimeType = "image/png";
    }
    const chunks = [];
    let length = 0;
    json.bufferViews.forEach((bv, i) => {
      const data = blobs.get(i) || new Uint8Array(source.bin, bv.byteOffset || 0, bv.byteLength);
      const pad = (4 - length % 4) % 4;
      if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
      bv.byteOffset = length; bv.byteLength = data.length;
      chunks.push(data); length += data.length;
    });
    const tail = (4 - length % 4) % 4;
    if (tail) { chunks.push(new Uint8Array(tail)); length += tail; }
    json.buffers = [{ byteLength: length }];
    let text = new TextEncoder().encode(JSON.stringify(json));
    const extra = (4 - text.length % 4) % 4;
    if (extra) { const t = new Uint8Array(text.length + extra).fill(32); t.set(text); text = t; }
    const head = new Uint32Array([0x46546c67, 2, 12 + 8 + text.length + 8 + length]);
    return new Blob([head, new Uint32Array([text.length, 0x4e4f534a]), text, new Uint32Array([length, 0x004e4942]), ...chunks]);
  }

  /* квадратна картинка моделі спереду для прев'ю поруч із файлом */
  function snapshot(side) {
    const saved = { ...view };
    Object.assign(view, { mode: 0, bright: 1, spin: false });
    frame(0);
    canvas.width = canvas.height = side;
    render(side, side, [0.43, 0.43, 0.47, 1]);
    const url = canvas.toDataURL("image/png");
    Object.assign(view, saved);
    draw();
    return url;
  }

  function draw() {
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (view.spin) view.yaw += 0.008;
    render(w, h, [0, 0, 0, 0]);
  }

  function render(w, h, background) {
    gl.viewport(0, 0, w, h);
    gl.clearColor(...background);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!parts.length) return;
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    const m = matrices(w, h);
    gl.uniformMatrix4fv(U.mvp, false, m.mvp);
    gl.uniformMatrix3fv(U.rot, false, m.rot3);
    gl.uniform1i(U.mode, view.mode);
    gl.uniform1f(U.bright, view.bright);
    for (const p of parts) {
      gl.bindVertexArray(p.vao);
      gl.uniform1i(U.hasTex, p.tex ? 1 : 0);
      gl.uniform3fv(U.factor, p.factor);
      if (p.tex) gl.bindTexture(gl.TEXTURE_2D, p.tex);
      if (view.mode === 3) {
        p.lines ||= lineBuffer(p);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.lines.buf);
        gl.drawElements(gl.LINES, p.lines.count, gl.UNSIGNED_INT, 0);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.tri);
        gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0);
      }
    }
    gl.bindVertexArray(null);
  }
  (function loop() { draw(); requestAnimationFrame(loop); })();

  let drag = null;
  canvas.addEventListener("pointerdown", e => { if (view.locked) return; drag = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointerup", () => { drag = null; });
  canvas.addEventListener("pointermove", e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) { const s = view.dist * 0.63 / canvas.clientHeight; view.tx -= dx * s; view.ty += dy * s; }
    else { view.yaw += dx * 0.01; view.pitch = Math.max(-1.4, Math.min(1.4, view.pitch + dy * 0.01)); }
  });
  canvas.addEventListener("wheel", e => { e.preventDefault(); if (!view.locked) view.dist = Math.max(0.2, Math.min(8, view.dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });
  canvas.addEventListener("contextmenu", e => e.preventDefault());

  return { view, load, frame, draw, snapshot, bake, revert, exportGlb };
}
