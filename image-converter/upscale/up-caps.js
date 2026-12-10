// Апскейлер: визначення можливостей пристрою (WebGPU, WebGL2, пам'ять, відеокарта) для підказок і порядку рушіїв. Лише на головному потоці.
(function (root) {
  var cached = null;
  async function detect() {
    if (cached) return cached;
    var nav = root.navigator || {}, c = { mobile: false, mem: nav.deviceMemory || 0, cores: nav.hardwareConcurrency || 0, webgpu: false, webgl2: false, arch: '', renderer: '', gpu: '' };
    try { c.mobile = !!(nav.userAgentData && nav.userAgentData.mobile) || /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || ''); } catch (e) { /* не критично */ }
    try {
      var cv = document.createElement('canvas'), gl = cv.getContext('webgl2');
      if (gl) {
        c.webgl2 = true; var ext = gl.getExtension('WEBGL_debug_renderer_info');
        c.renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
        var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
      }
    } catch (e) { /* не критично */ }
    try {
      if (nav.gpu && nav.gpu.requestAdapter) {
        var ad = await nav.gpu.requestAdapter();
        if (ad) { c.webgpu = true; var inf = ad.info || (ad.requestAdapterInfo ? await ad.requestAdapterInfo() : null); if (inf) { c.arch = [inf.architecture, inf.device, inf.description].filter(Boolean).join(' '); } }
      }
    } catch (e) { /* не критично */ }
    c.gpu = (c.renderer || c.arch || '').replace(/^ANGLE \(|\)$/g, '').slice(0, 90);
    cached = c; return c;
  }
  root.UpCaps = { detect: detect };
})(typeof window !== 'undefined' ? window : self);
