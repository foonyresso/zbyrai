/* «Обличчя з картинки»: обвести на малюнку, сумістити з моделлю, впекти в текстуру. */
"use strict";
(() => {
  if (!viewer) return;
  const overlay = $("overlay"), pick = $("pick"), dialog = $("pickDialog");
  const DEFAULTS = { x: 0, y: 0, size: 0.45, wide: 1, turn: 0, soft: 0.22, see: 0.6 };
  const SLIDER = { size: "fSize", wide: "fWide", turn: "fTurn", soft: "fSoft", see: "fSee" };
  let image = null, box = null, crop = null, state = null, baked = null, modeBefore = 0;

  /* ---------- крок 1: обвести обличчя ---------- */
  function drawPick() {
    const c = pick.getContext("2d");
    c.drawImage(image, 0, 0, pick.width, pick.height);
    if (!box) return;
    c.strokeStyle = "#e8d29e"; c.lineWidth = Math.max(2, pick.width / 400);
    c.beginPath();
    c.ellipse(box.x + box.w / 2, box.y + box.h / 2, Math.abs(box.w / 2), Math.abs(box.h / 2), 0, 0, 7);
    c.stroke();
    c.setLineDash([6, 6]); c.strokeRect(box.x, box.y, box.w, box.h); c.setLineDash([]);
  }
  async function usePicture(file) {
    image = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
    pick.width = Math.round(image.width * scale); pick.height = Math.round(image.height * scale);
    box = null; $("pickOk").disabled = true;
    drawPick();
  }
  const point = e => {
    const r = pick.getBoundingClientRect();
    return [(e.clientX - r.left) * pick.width / r.width, (e.clientY - r.top) * pick.height / r.height];
  };
  let start = null;
  pick.addEventListener("pointerdown", e => { if (!image) return; start = point(e); box = null; pick.setPointerCapture(e.pointerId); });
  pick.addEventListener("pointermove", e => {
    if (!start) return;
    const [x, y] = point(e);
    box = { x: Math.min(x, start[0]), y: Math.min(y, start[1]), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) };
    $("pickOk").disabled = box.w < 12 || box.h < 12;
    drawPick();
  });
  pick.addEventListener("pointerup", () => { start = null; });

  $("faceStart").onclick = async () => {
    dialog.showModal();
    if (!image && picture) await usePicture(picture);
    else if (image) drawPick();
    else { pick.width = 600; pick.height = 120; const c = pick.getContext("2d"); c.fillStyle = "#a39e93"; c.font = "18px sans-serif"; c.fillText("Натисни «Інша картинка» і вибери малюнок персонажа.", 20, 60); }
  };
  $("pickFile").onchange = e => e.target.files[0] && usePicture(e.target.files[0]);
  $("pickCancel").onclick = () => dialog.close();
  $("pickOk").onclick = () => {
    const k = image.width / pick.width;
    crop = Object.assign(document.createElement("canvas"), { width: Math.round(box.w * k), height: Math.round(box.h * k) });
    crop.getContext("2d").drawImage(image, box.x * k, box.y * k, box.w * k, box.h * k, 0, 0, crop.width, crop.height);
    dialog.close();
    state = { ...DEFAULTS };
    for (const [key, id] of Object.entries(SLIDER)) $(id).value = state[key];
    modeBefore = viewer.view.mode;
    align();
  };

  /* ---------- крок 2: сумістити ---------- */
  function masked() {
    const w = crop.width, h = crop.height;
    const out = Object.assign(document.createElement("canvas"), { width: w, height: h });
    const c = out.getContext("2d");
    c.drawImage(crop, 0, 0);
    c.globalCompositeOperation = "destination-in";
    c.translate(w / 2, h / 2); c.scale(w / 2, h / 2);
    const g = c.createRadialGradient(0, 0, Math.max(0, 1 - state.soft), 0, 0, 1);
    g.addColorStop(0, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g; c.fillRect(-1, -1, 2, 2);
    return out;
  }
  let face = null;
  function paint() {
    const gl = $("gl");
    if (overlay.width !== gl.width || overlay.height !== gl.height) { overlay.width = gl.width; overlay.height = gl.height; }
    const c = overlay.getContext("2d"), H = overlay.height;
    c.clearRect(0, 0, overlay.width, H);
    const h = state.size * H, w = h * crop.width / crop.height * state.wide;
    c.save();
    c.translate(overlay.width / 2 + state.x * H, H / 2 + state.y * H);
    c.rotate(state.turn * Math.PI / 180);
    c.drawImage(face, -w / 2, -h / 2, w, h);
    c.restore();
    overlay.style.opacity = state.see;
  }
  function align() {
    viewer.revert(); baked = null;
    viewer.view.spin = $("spin").checked = false;
    viewer.view.mode = 0;
    viewer.frame("face");
    viewer.view.locked = true;
    document.querySelector(".stage").classList.add("editing");
    overlay.hidden = false; $("facePanel").hidden = false; $("faceAlign").hidden = false; $("faceDone").hidden = true;
    $("faceStart").disabled = true;
    for (const id of ["modes", "angles", "spin"]) $(id).inert = true;
    face = masked();
    scrollTo(0, 0);
    requestAnimationFrame(paint);
  }
  function unlock() {
    viewer.view.locked = false;
    overlay.hidden = true;
    for (const id of ["modes", "angles", "spin"]) $(id).inert = false;
  }
  function close() {
    unlock();
    $("facePanel").hidden = true; $("faceStart").disabled = false;
    document.querySelector(".stage").classList.remove("editing");
    viewer.view.mode = modeBefore;
  }
  /* інша модель відкривається поверх редагування: тихо виходимо */
  window.faceAbort = () => { if (!$("facePanel").hidden) { viewer.revert(); baked = null; close(); } };

  for (const [key, id] of Object.entries(SLIDER)) $(id).oninput = e => {
    state[key] = +e.target.value;
    if (key === "soft") face = masked();
    paint();
  };
  let drag = null;
  overlay.addEventListener("pointerdown", e => { drag = [e.clientX, e.clientY]; overlay.setPointerCapture(e.pointerId); });
  overlay.addEventListener("pointerup", () => { drag = null; });
  overlay.addEventListener("pointermove", e => {
    if (!drag) return;
    state.x += (e.clientX - drag[0]) / overlay.clientHeight; state.y += (e.clientY - drag[1]) / overlay.clientHeight;
    drag = [e.clientX, e.clientY];
    paint();
  });
  overlay.addEventListener("wheel", e => {
    e.preventDefault();
    state.size = Math.max(0.05, Math.min(1.5, state.size * Math.exp(-e.deltaY * 0.0006)));
    $("fSize").value = state.size;
    paint();
  }, { passive: false });
  addEventListener("resize", () => { if (!overlay.hidden) requestAnimationFrame(paint); });

  /* ---------- крок 3: застосувати і зберегти ---------- */
  $("faceApply").onclick = () => {
    try {
      viewer.draw();
      paint();
      baked = viewer.bake(overlay);
    } catch (e) { status("Не вдалося накласти обличчя: " + e.message, true); return; }
    unlock();
    $("faceAlign").hidden = true; $("faceDone").hidden = false;
  };
  $("faceCancel").onclick = close;
  $("faceRedo").onclick = align;
  $("faceDrop").onclick = () => { viewer.revert(); baked = null; close(); };
  $("faceSave").onclick = async () => {
    if (!baked) return;
    $("faceSave").disabled = true;
    try {
      const blob = await viewer.exportGlb(baked);
      const base = currentName.replace(/\.glb$/i, "").replace(/(_face)?_\d{5}_?$/, "");
      const saved = await json("/3d/api/save?name=" + encodeURIComponent(base), { method: "POST", headers: { "X-Hero3D": "1", "Content-Type": "application/octet-stream" }, body: blob });
      close();
      const list = await refreshList();
      const m = list.find(x => x.name === saved.name);
      if (m) await openModel(m);
      status("Збережено: " + saved.name);
    } catch (e) {
      status("Не вдалося зберегти: " + e.message, true);
    }
    $("faceSave").disabled = false;
  };
})();
