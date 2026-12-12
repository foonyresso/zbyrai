"use strict";
const $ = id => document.getElementById(id);
const clientId = "hero3d-" + Math.random().toString(36).slice(2);

const SLIDERS = {
  faces: { label: "Трикутники", min: 5000, max: 700000, step: 5000, def: 150000, hint: "Менше: легша модель. Для гри вистачає 20–60 тисяч.", fmt: v => v.toLocaleString("uk") },
  texture: { label: "Текстура", values: [1024, 2048, 4096], def: 2048, hint: "Чіткість кольорів. 4096 дає великий файл.", fmt: v => v + " px" },
  detail: { label: "Деталізація форми", min: 1024, max: 2048, step: 128, def: 1536, hint: "Більше: дрібніші деталі, але потрібно більше пам’яті." },
  smooth: { label: "Згладжування", min: 0, max: 60, step: 1, def: 20, hint: "Прибирає нерівності поверхні." },
  guide: { label: "Триматись картинки", min: 1, max: 12, step: 0.5, def: 7.5, hint: "Занадто високо може спотворити форму." },
  stepsShape: { label: "Кроки форми", min: 8, max: 40, step: 1, def: 20, hint: "Більше: повільніше, іноді чистіше." },
  stepsTex: { label: "Кроки кольору", min: 8, max: 40, step: 1, def: 12 },
  structure: { label: "Основа форми", values: [32, 64], def: 32, hint: "64 краще для тонких деталей, але важче." },
  padding: { label: "Відступ навколо персонажа", min: 1, max: 1.4, step: 0.05, def: 1.1 },
  remesh: { label: "Точність перебудови сітки", values: [512, 768, 1024], def: 768 },
  rStrength: { label: "Сила доробки", values: [1, 2, 3], def: 2, fmt: v => ["лише дрібні деталі", "помірно", "сильно"][v - 1],
    hint: "Це не денойз: Direct3D-V3 перебудовує форму етапами 512, 1024, 1536. Слабка: один етап, форма майже та сама. Сильна: усі етапи, форма міняється найбільше." },
  rDetail: { label: "Деталізація доробки", values: [1024, 1536], def: 1024, hint: "1536 дає більше деталей, але довше й потребує більше пам’яті відеокарти (для 10 ГБ почни з 1024).", fmt: v => v + " px" },
};
const PRESETS = {
  game: { faces: 40000, texture: 2048 },
  mid: { faces: 150000, texture: 2048 },
  max: { faces: 700000, texture: 4096 },
};
const STAGES = {
  192: "Прибираю фон", 299: "Роздивляюсь картинку", 3: "Накидаю основу форми", 119: "Накидаю основу форми",
  18: "Ліплю форму", 23: "Уточнюю деталі форми", 92: "Збираю поверхню", 12: "Розфарбовую", 93: "Збираю кольори",
  241: "Перебудовую сітку", 186: "Зменшую кількість трикутників", 196: "Розгортаю під текстуру",
  ...Refine.STAGES,
  901: "Готую заготовку", 905: "Прибираю внутрішній шар", 903: "Готую сіру форму", 147: "Наношу текстуру", 224: "Рахую рельєф", 233: "Рахую тіні", 322: "Зберігаю файл",
};

const controls = {};
function buildSliders() {
  for (const [key, s] of Object.entries(SLIDERS)) {
    const host = document.querySelector(`[data-s="${key}"]`);
    host.className = "slider";
    const range = Object.assign(document.createElement("input"), { type: "range", id: "s-" + key });
    if (s.values) Object.assign(range, { min: 0, max: s.values.length - 1, step: 1 });
    else Object.assign(range, { min: s.min, max: s.max, step: s.step });
    const label = document.createElement("label"), out = document.createElement("output");
    label.htmlFor = range.id; label.append(s.label, out);
    host.append(label, range);
    if (s.hint) host.append(Object.assign(document.createElement("small"), { textContent: s.hint }));
    const get = () => s.values ? s.values[+range.value] : +range.value;
    const show = () => { out.textContent = s.fmt ? s.fmt(get()) : get(); };
    const set = v => { range.value = s.values ? s.values.indexOf(v) : v; show(); };
    range.addEventListener("input", () => { show(); if (key === "faces" || key === "texture") markPreset(); save(); });
    controls[key] = { get, set };
    set(s.def);
  }
}
function markPreset() {
  for (const b of $("presets").children) {
    const p = PRESETS[b.dataset.p];
    b.classList.toggle("on", p.faces === controls.faces.get() && p.texture === controls.texture.get());
  }
}
function save() {
  const data = { seed: $("seed").value, randomSeed: $("randomSeed").checked, removeBg: $("removeBg").checked };
  for (const k in controls) data[k] = controls[k].get();
  localStorage.setItem("hero3d", JSON.stringify(data));
}
function restore() {
  let data = {};
  try { data = JSON.parse(localStorage.getItem("hero3d")) || {}; } catch { }
  for (const k in controls) if (data[k] !== undefined) controls[k].set(data[k]);
  if (data.seed !== undefined) $("seed").value = data.seed;
  $("randomSeed").checked = !!data.randomSeed;
  $("removeBg").checked = data.removeBg !== false;
  markPreset();
}

function status(text, bad) { $("status").textContent = text; $("status").classList.toggle("bad", !!bad); }

/* ---------- картинка ---------- */
let picture = null, running = null, refinable = false, currentModel = null;
function setPicture(file) {
  if (!file || !file.type.startsWith("image/")) return;
  picture = file;
  $("preview").src = URL.createObjectURL(file);
  $("preview").hidden = false;
  $("dropText").hidden = true;
  syncButtons();
  const base = file.name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40);
  if (base && base !== "image") $("name").value = base;
  status("Картинка готова. Тисни «Зробити 3D».");
}
function dropZone(el, onFile) {
  el.addEventListener("dragover", e => { e.preventDefault(); el.classList.add("over"); });
  el.addEventListener("dragleave", () => el.classList.remove("over"));
  el.addEventListener("drop", e => { e.preventDefault(); el.classList.remove("over"); onFile(e.dataTransfer.files[0]); });
}

// додаткові ракурси персонажа: з ними форму будує Pixal3D, якому видно боки й спину
const views = {};
let engine = "trellis";
function setEngine(name) {
  engine = name;
  for (const b of $("engine").children) b.classList.toggle("on", b.dataset.e === name);
  $("engineHint").textContent = name === "pixal"
    ? "Враховує додаткові ракурси, можна й з однією картинкою."
    : "Одна картинка. Додаткові ракурси не використовуються.";
}
function buildViews() {
  for (const host of $("views").children) {
    const key = host.dataset.view;
    const zone = Object.assign(document.createElement("label"), { className: "drop" });
    const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true });
    const img = Object.assign(document.createElement("img"), { alt: "", hidden: true });
    const text = Object.assign(document.createElement("span"), { textContent: "+ " + host.dataset.label });
    const clear = Object.assign(document.createElement("button"), { type: "button", textContent: "×", title: "Прибрати", hidden: true });
    const set = file => {
      if (file && !file.type.startsWith("image/")) return;
      if (file) views[key] = file; else delete views[key];
      img.src = file ? URL.createObjectURL(file) : "";
      img.hidden = clear.hidden = !file;
      text.hidden = !!file;
      input.value = "";
      if (file) setEngine("pixal");
      else if (!Object.keys(views).length) setEngine("trellis");
    };
    input.addEventListener("change", () => { if (input.files[0]) set(input.files[0]); });
    clear.addEventListener("click", () => set(null));
    dropZone(zone, file => { if (file) set(file); });
    zone.append(input, img, text);
    host.append(zone, clear);
  }
}
async function upload(file) {
  const form = new FormData();
  form.append("image", file, file.name || "picture.png");
  form.append("subfolder", "hero3d");
  const up = await json("/upload/image", { method: "POST", body: form });
  return (up.subfolder ? up.subfolder + "/" : "") + up.name;
}
const HF = "https://huggingface.co/Comfy-Org/";
const MODELS = {
  trellis: { file: "trellis_2_int8_convrot.safetensors", alt: ["trellis_2_bf16.safetensors"], size: "5,3 ГБ",
    url: HF + "TRELLIS.2/resolve/main/diffusion_models/trellis_2_int8_convrot.safetensors", dir: "DiffusionModels\\3D" },
  pixal: { file: "pixal3d_multiview_int8_convrot.safetensors", alt: ["pixal3d_multiview_bf16.safetensors"], size: "5,6 ГБ",
    url: HF + "Pixal3D/resolve/main/diffusion_models/pixal3d_multiview_int8_convrot.safetensors", dir: "DiffusionModels\\3D" },
};
// Файл може лежати в корені diffusion_models, у 3D чи в іншій підпапці, тому шукаємо за назвою файла
function findModel(list, current, wanted, pattern) {
  const base = name => name.split(/[\\/]/).pop().toLowerCase();
  const slash = current.includes("/") ? "/" : "\\";
  const folder = current.includes(slash) ? current.slice(0, current.lastIndexOf(slash) + 1) : "";
  for (const file of wanted) {
    const same = list.find(n => n === folder + file);
    if (same) return same;
    const any = list.find(n => base(n) === file);
    if (any) return any;
  }
  return pattern ? list.find(n => pattern.test(base(n))) || null : null;
}
const findPixalModel = (list, current) => findModel(list, current, [MODELS.pixal.file, ...MODELS.pixal.alt],
  /pixal3d.*multi.*view|multiview.*pixal/i);
function missingModel(kind, label) {
  const m = MODELS[kind];
  return new Error([
    "нема моделі " + label + ".",
    "Завантаж " + m.file + " (" + m.size + ") за посиланням " + m.url,
    "і поклади в папку ComfyUI\\models\\diffusion_models (наприклад, у підпапку 3D\\). Для Stability Matrix це Matrix\\Models\\" + m.dir + ".",
    "Потім онови список моделей у ComfyUI (клавіша R) або перезапусти його.",
  ].join(" "));
}
// Перевірка до запуску: ComfyUI віддає список файлів, тож замість незрозумілої помилки валідації кажемо, що саме докачати
async function checkTrellis(wf) {
  if (!(await json("/object_info/Trellis2ShapeStage")).Trellis2ShapeStage)
    throw new Error("у цьому ComfyUI нема вузлів TRELLIS.2 (вони вбудовані з версії 0.34). Онови ComfyUI в Stability Matrix.");
  const list = (await json("/object_info/UNETLoader")).UNETLoader.input.required.unet_name[0];
  if (engine === "trellis") {
    const m = MODELS.trellis;
    const model = findModel(list, wf[40].inputs.unet_name, [m.file, ...m.alt], /trellis.?2.*(int8|bf16)/i);
    if (!model) throw missingModel("trellis", "TRELLIS.2");
    wf[40].inputs.unet_name = model;
  }
  const others = [
    ["VAELoader", "vae_name", "trellis_2_shape_vae_bf16.safetensors"],
    ["VAELoader", "vae_name", "trellis_2_texture_vae_bf16.safetensors"],
    ["CLIPVisionLoader", "clip_name", "dino_v3_L_naf_fp32.safetensors"],
    ["LoadBackgroundRemovalModel", "bg_removal_name", "birefnet.safetensors"],
  ];
  const lost = [];
  for (const [cls, field, file] of others) {
    const have = (await json("/object_info/" + cls).catch(() => null))?.[cls]?.input?.required?.[field]?.[0];
    if (Array.isArray(have) && !have.includes(file)) lost.push(file);
  }
  if (lost.length) throw new Error("нема файлів: " + lost.join(", ") + ". Їх бере Comfy-Org/TRELLIS.2 на huggingface.co (" + HF + "TRELLIS.2). Поклади їх у відповідні папки моделей і натисни R у ComfyUI.");
}
async function useViews(wf) {
  const list = (await json("/object_info/UNETLoader")).UNETLoader.input.required.unet_name[0];
  const model = findPixalModel(list, wf[40].inputs.unet_name);
  if (!model) throw missingModel("pixal", "для кількох ракурсів");
  wf[40].inputs.unet_name = model;
  const inputs = { clip_vision_model: ["15", 0], fov: 20, front: ["302", 0] };
  let node = 960;
  for (const [key, file] of Object.entries(views)) {
    const load = String(node++), cut = String(node++), crop = String(node++);
    wf[load] = { class_type: "LoadImage", inputs: { image: await upload(file) } };
    if (wf[248].inputs.switch) wf[cut] = { class_type: "RemoveBackground", inputs: { bg_removal_model: ["193", 0], image: [load, 0] } };
    wf[crop] = { class_type: "ImageCropToMask", inputs: { ...wf[312].inputs, images: [load, 0], masks: wf[248].inputs.switch ? [cut, 0] : [load, 1] } };
    inputs[key] = [crop, 0];
  }
  wf[299] = { class_type: "Pixal3DMultiViewConditioning", inputs };
}

/* ---------- генерація ---------- */
async function json(url, options) {
  const r = await fetch(url, options);
  const text = await r.text();
  if (!r.ok) throw new Error(text.slice(0, 400) || r.status);
  return text ? JSON.parse(text) : null;
}
function post(url, body) {
  return json(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

function syncButtons() {
  $("go").disabled = !picture || !!running;
  $("refine").disabled = !!running || !refinable;
}
async function askForge() {
  // сторінка оновилась, а ComfyUI ще не перезапущений: 3D має працювати й без вкладки генерації
  const forge = await json("/3d/api/gen/forge").catch(() => ({ up: false }));
  if (forge.up && confirm([
    "Forge займає багато пам’яті, і разом із ним 3D може впасти.",
    forge.busy ? "УВАГА: Forge зараз щось генерує (можливо, для сайту)." : "",
    "Закрити Forge? (OK: закрити, Скасувати: робити 3D разом із ним)",
  ].join(" "))) {
    status("Закриваю Forge…");
    await json("/3d/api/gen/close-forge", { method: "POST", headers: { "X-Hero3D": "1" } });
  }
}

async function generate() {
  if (!picture || running) return;
  running = { id: null, done: 0, total: 1, picture };
  syncButtons(); $("stop").hidden = false; $("bar").hidden = false; $("fill").style.width = "2%";
  try {
    await askForge();
    status("Відправляю картинку…");
    const uploaded = await upload(picture);
    const wf = await json("/3d/static/workflow_api.json");

    if ($("randomSeed").checked) $("seed").value = Math.floor(Math.random() * 1e9);
    const seed = Math.max(0, Math.floor(+$("seed").value || 0));
    const set = (node, values) => Object.assign(wf[node].inputs, values);
    set(122, { image: uploaded });
    set(248, { switch: $("removeBg").checked });
    set(312, { pad_factor: controls.padding.get() });
    set(3, { seed, cfg: controls.guide.get() });
    set(18, { seed, cfg: controls.guide.get(), steps: controls.stepsShape.get() });
    set(23, { seed, cfg: controls.guide.get() });
    set(12, { seed: seed + 1, steps: controls.stepsTex.get() });
    set(119, { resolution: String(controls.structure.get()) });
    set(94, { target_resolution: controls.detail.get() });
    set(241, { resolution: controls.remesh.get(), smooth_iters: controls.smooth.get() });
    set(186, { target_face_count: controls.faces.get() });
    set(288, { value: controls.texture.get() });
    const name = $("name").value.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "character";
    set(322, { filename_prefix: "3d/" + name });
    save();

    await checkTrellis(wf);
    if (engine === "pixal") await useViews(wf);

    // прибираємо внутрішній шар після перебудови сітки («модель у моделі»); вузол з'являється після перезапуску ComfyUI
    let shape = ["241", 0];
    if ((await json("/object_info/Hero3DOuterShell")).Hero3DOuterShell) {
      wf[905] = { class_type: "Hero3DOuterShell", inputs: { mesh: shape, grid: 384, seal: 2 } };
      shape = ["905", 0];
      wf[186].inputs.mesh = wf[224].inputs.high_poly = wf[233].inputs.high_poly = shape;
    }

    // проміжні кадри: груба заготовка, потім сіра форма
    wf[901] = { class_type: "VoxelToMesh", inputs: { algorithm: "basic", threshold: 0.6, voxel: ["119", 0] } };
    wf[902] = { class_type: "SaveGLB", inputs: { mesh: ["901", 0], filename_prefix: "3d/_stages/stage_draft" } };
    wf[903] = { class_type: "DecimateMesh", inputs: { mesh: shape, target_face_count: 150000, placement_mode: "midpoint" } };
    wf[904] = { class_type: "SaveGLB", inputs: { mesh: ["903", 0], filename_prefix: "3d/_stages/stage_shape" } };

    running.total = Object.keys(wf).length;
    const res = await post("/prompt", { prompt: wf, client_id: clientId });
    running.id = res.prompt_id;
    running.started = Date.now();
    status("У черзі…");
    poll();
  } catch (e) {
    finish("Не вийшло запустити: " + e.message, true);
  }
}

async function poll() {
  const job = running;
  if (!job?.id) return;
  try {
    const h = await json("/history/" + job.id);
    const item = h[job.id];
    if (item) {
      if (item.status?.status_str === "success") {
        const secs = Math.round((Date.now() - job.started) / 1000);
        finish(`Готово за ${secs} с.`);
        const list = await refreshList();
        const refined = job.kind === "refine";
        const saved = item.outputs?.[refined ? Refine.NODES.save : 322]?.["3d"]?.[0]?.filename;
        const model = list.find(m => m.name === saved) || list[0];
        if (model) {
          // картинка лишається поруч із моделлю: з нею модель можна доробити пізніше
          if (job.picture && !refined) await saveSource(model.name, job.picture).catch(e => console.warn(e));
          if (job.sourceBlob) await saveSource(model.name, job.sourceBlob).catch(e => console.warn(e));
          await openModel(model);
          if (refined) { viewer.view.mode = 2; pick($("modes"), $("modes").children[2]); }
        }
      } else {
        const err = item.status?.messages?.find(m => m[0] === "execution_error")?.[1]?.exception_message;
        if (!err) finish("Зупинено.");
        else if (/on device|CUDA|out of memory/i.test(err)) finish(job.kind === "refine"
          ? "Не вистачило пам’яті відеокарти. Постав «Деталізацію доробки» 1024, закрий інші програми з відеокартою і спробуй ще раз."
          : "Не вистачило пам’яті відеокарти. Зменш «Деталізацію форми» (1536 або менше) і спробуй ще раз.", true);
        else if (/memory|alloc/i.test(err)) finish("Не вистачило оперативної пам’яті. Закрий важкі програми (Blender, Photoshop, ігри) і спробуй ще раз.", true);
        else finish("Помилка: " + err.slice(0, 300), true);
      }
      return;
    }
    const q = await json("/queue");
    if (![...q.queue_running, ...q.queue_pending].some(x => x[1] === job.id)) {
      const again = await json("/history/" + job.id);
      if (!again[job.id]) { finish("Завдання зникло з черги.", true); return; }
    }
  } catch {
    status("Немає зв’язку з ComfyUI, чекаю…", true);
  }
  if (running === job) setTimeout(poll, 2000);
}

let stageQueue = Promise.resolve(), stageShown = 0;
function showStage(node, file) {
  const job = running, rank = node === "904" ? 2 : 1;
  if (!file || !viewer || !job) return;
  stageQueue = stageQueue.then(async () => {
    if (running !== job || (job.stageRank || 0) >= rank) return;
    const r = await fetch(`/view?filename=${encodeURIComponent(file.filename)}&subfolder=${encodeURIComponent(file.subfolder)}&type=output`);
    const buffer = await r.arrayBuffer();
    if (running !== job) return;
    if (!job.stageRank) { job.modeBefore = viewer.view.mode; viewer.frame(0); }
    window.faceAbort?.();
    // груба заготовка зберігається в інших осях: повертаємо її вертикально
    await viewer.load(buffer, true, rank === 1 ? [0, 1, 0, 0, 0, 0, -1, 0, -1, 0, 0, 0, 0, 0, 0, 1] : null);
    job.stageRank = rank;
    viewer.view.mode = 2;
    $("empty").hidden = true; $("download").hidden = $("blender").hidden = true; $("faceStart").disabled = true;
    $("badge").hidden = false;
    $("badge").textContent = rank === 1 ? "Етап 1 з 3: груба заготовка" : "Етап 2 з 3: форма без кольору. Якщо крива, тисни «Стоп».";
    $("info").textContent = "";
  }).catch(e => console.warn(e));
}
function endStages(job) {
  $("badge").hidden = true;
  if (job?.stageRank) viewer.view.mode = job.modeBefore;
}

function finish(text, bad) {
  endStages(running);
  running = null;
  syncButtons(); $("stop").hidden = true; $("bar").hidden = true;
  status(text, bad);
}

function listen() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?clientId=${clientId}`);
  ws.onmessage = e => {
    if (typeof e.data !== "string" || !running) return;
    const { type, data } = JSON.parse(e.data);
    if (data?.prompt_id !== running.id) return;
    if (type === "executed" && (data.node === "902" || data.node === "904")) showStage(data.node, data.output?.["3d"]?.[0]);
    if (type === "execution_cached") running.done += data.nodes.length;
    if (type === "executing" && data.node) {
      running.done++;
      running.stage = STAGES[data.node] || running.stage || "Працюю";
      status(running.stage + "…");
      $("fill").style.width = Math.min(97, 100 * running.done / running.total) + "%";
    }
    if (type === "progress") status(`${running.stage || "Працюю"}: крок ${data.value} з ${data.max}`);
  };
  ws.onclose = () => setTimeout(listen, 3000);
}

/* ---------- доробка готової моделі (Direct3D-V3) ---------- */
const INSTALL_REFINE = "Встанови: запусти Запуск_SD_і_3D.bat і відповідай Y на питання про Direct3D-V3 (близько 12 ГБ) " +
  "або виконай install.py <папка ComfyUI> --refine. Потім перезапусти ComfyUI.";
async function saveSource(name, blob) {
  await json("/3d/api/source?name=" + encodeURIComponent(name), { method: "POST", headers: { "X-Hero3D": "1", "Content-Type": "application/octet-stream" }, body: blob });
}
async function refine() {
  if (running || !refinable || !currentModel) return;
  const model = currentModel;
  running = { id: null, done: 0, total: 1, kind: "refine" };
  syncButtons(); $("stop").hidden = false; $("bar").hidden = false; $("fill").style.width = "2%";
  try {
    status("Перевіряю Direct3D-V3…");
    const info = await json("/3d/api/refine/info?name=" + encodeURIComponent(model.name));
    if (info.problems.length) throw new Error("для доробки " + info.problems.join(", ") + ". " + INSTALL_REFINE);
    for (const cls of ["Direct3DMeshPathClean", "Direct3DRefineFileClean", "Hero3DLoadMesh", "DecimateMesh", "SaveGLB"]) {
      if (!(await json("/object_info/" + cls))[cls]) throw new Error("ComfyUI ще не бачить вузол " + cls + ". Перезапусти ComfyUI (закрий вікно з ним і запусти Запуск_SD_і_3D.bat). Якщо це Direct3D-V3, спершу встанови: " + INSTALL_REFINE);
    }
    const bgList = (await json("/object_info/LoadBackgroundRemovalModel")).LoadBackgroundRemovalModel.input.required.bg_removal_name[0];
    const bgModel = bgList.find(n => n.split(/[\\/]/).pop().toLowerCase() === "birefnet.safetensors");
    if (!bgModel) throw new Error("нема birefnet.safetensors (прибирання фону). Скачай його з " + HF + "TRELLIS.2 (папка background_removal) у Matrix\\Models\\BackgroundRemoval і натисни R у ComfyUI.");

    let source = null;
    if (info.src) {
      const r = await fetch(`/view?filename=${encodeURIComponent(model.name.replace(/\.glb$/i, ".src." + info.src))}&subfolder=3d&type=output`);
      if (r.ok) source = await r.blob();
    }
    if (!source && picture) source = picture;
    if (!source) throw new Error("нема картинки, з якої зроблено цю модель. Кинь її в ліву рамку і спробуй ще раз.");
    await askForge();
    status("Відправляю картинку…");
    const uploaded = await upload(source instanceof File ? source : new File([source], "source." + (info.src || "png"), { type: source.type || "image/png" }));
    if ($("randomSeed").checked) $("seed").value = Math.floor(Math.random() * 1e9);
    const wf = Refine.graph({
      image: uploaded, bgModel, meshPath: info.path, strength: controls.rStrength.get(), resolution: controls.rDetail.get(),
      faces: controls.faces.get(), seed: Math.max(0, Math.floor(+$("seed").value || 0)), name: model.name,
      run: Math.random().toString(36).slice(2, 10),
    });
    save();
    running.total = Object.keys(wf).length;
    running.sourceBlob = source;   // картинка лишається й поруч із новою моделлю
    const res = await post("/prompt", { prompt: wf, client_id: clientId });
    running.id = res.prompt_id;
    running.started = Date.now();
    status("У черзі…");
    poll();
  } catch (e) {
    finish("Не вийшло доробити: " + e.message, true);
  }
}

/* ---------- перегляд ---------- */
const viewer = createViewer($("gl"));
let currentUrl = null, currentName = "model";

async function showBuffer(buffer, label, bytes) {
  window.faceAbort?.();
  const stats = await viewer.load(buffer);
  $("faceStart").disabled = false;
  $("empty").hidden = true;
  markAngle("0");
  $("info").textContent = `${label} · ${Math.round(stats.tris).toLocaleString("uk")} трикутників · ${(bytes / 1048576).toFixed(1)} МБ`;
}
async function openModel(m) {
  if (!viewer) return;
  currentName = m.name; currentModel = m; refinable = true; syncButtons();
  $("refineHint").textContent = m.src ? "Картинка моделі збережена, візьму її." : "Картинки цієї моделі нема: кинь у ліву рамку ту, з якої її зроблено.";
  $("blender").hidden = false;
  currentUrl = `/view?filename=${encodeURIComponent(m.name)}&subfolder=3d&type=output`;
  $("download").href = currentUrl; $("download").download = m.name; $("download").hidden = false;
  for (const b of $("list").children) b.classList.toggle("on", b.dataset.name === m.name);
  $("info").textContent = "Відкриваю…";
  try {
    const r = await fetch(currentUrl);
    if (!r.ok) throw new Error(r.status);
    await showBuffer(await r.arrayBuffer(), m.name, m.size);
    if (!m.thumb) saveThumb(m).catch(e => console.warn(e));
  } catch (e) {
    $("info").textContent = "Не вдалося відкрити модель: " + e.message;
  }
}
// картинка з тією ж назвою поруч із .glb: у папці одразу видно, де яка модель
async function saveThumb(m) {
  const png = await (await fetch(viewer.snapshot(512))).blob();
  await json("/3d/api/thumb?name=" + encodeURIComponent(m.name), { method: "POST", headers: { "X-Hero3D": "1", "Content-Type": "application/octet-stream" }, body: png });
  await refreshList();
}
function thumbUrl(name) {
  return `/view?filename=${encodeURIComponent(name.replace(/\.glb$/i, ".png"))}&subfolder=3d&type=output`;
}
async function openLocal(file) {
  if (!file || !viewer) return;
  if (!/\.glb$/i.test(file.name)) { setPicture(file); return; }
  try {
    $("download").hidden = $("blender").hidden = true;
    currentName = file.name; currentModel = null; refinable = false; syncButtons();
    $("refineHint").textContent = "Доробляти можна лише готову модель зі списку внизу.";
    await showBuffer(await file.arrayBuffer(), file.name, file.size);
  } catch (e) { $("info").textContent = e.message; }
}
async function refreshList() {
  const list = await json("/3d/api/models");
  $("list").replaceChildren(...list.map(m => {
    const b = document.createElement("button");
    b.type = "button"; b.dataset.name = m.name;
    if (m.thumb) b.append(Object.assign(document.createElement("img"), { src: thumbUrl(m.name), alt: "", loading: "lazy" }));
    b.append(m.name);
    b.classList.toggle("on", m.name === currentName);
    b.append(Object.assign(document.createElement("small"), { textContent: `${new Date(m.time * 1000).toLocaleString("uk")} · ${(m.size / 1048576).toFixed(1)} МБ` }));
    b.onclick = () => openModel(m);
    return b;
  }));
  return list;
}

function pick(group, button) { for (const b of group.children) b.classList.toggle("on", b === button); }
function markAngle(a) { for (const b of $("angles").children) b.classList.toggle("on", b.dataset.a === a); }

async function checkServer() {
  try {
    const s = await json("/system_stats");
    const d = s.devices[0];
    $("state").textContent = `ComfyUI працює · вільно відеопам’яті ${(d.vram_free / 1073741824).toFixed(1)} з ${(d.vram_total / 1073741824).toFixed(0)} ГБ`;
    $("state").className = "pc ok";
    const risky = s.system.argv?.includes("--disable-dynamic-vram");
    $("warn").hidden = !risky;
    if (risky) $("warn").textContent = "ComfyUI запущений з прапорцем --disable-dynamic-vram: з ним генерація 3D може впасти через нестачу пам’яті. Прибери його в налаштуваннях запуску Stability Matrix або запускай через батнік «Картинка_в_3D».";
  } catch {
    $("state").textContent = "ComfyUI не відповідає";
    $("state").className = "pc bad";
  }
}

/* ---------- кнопки ---------- */
buildSliders();
buildViews();
$("engine").onclick = e => { if (e.target.dataset.e) setEngine(e.target.dataset.e); };
restore();
dropZone($("drop"), setPicture);
dropZone($("view"), openLocal);
$("file").onchange = e => setPicture(e.target.files[0]);
document.addEventListener("paste", e => setPicture([...e.clipboardData.files][0]));
for (const el of ["removeBg", "randomSeed", "seed"]) $(el).addEventListener("change", save);
$("presets").onclick = e => {
  const p = PRESETS[e.target.dataset.p];
  if (!p) return;
  controls.faces.set(p.faces); controls.texture.set(p.texture); markPreset(); save();
};
$("dice").onclick = () => { $("seed").value = Math.floor(Math.random() * 1e9); save(); };
$("reset").onclick = () => {
  for (const k in controls) controls[k].set(SLIDERS[k].def);
  $("seed").value = 42; $("randomSeed").checked = false; markPreset(); save();
};
$("go").onclick = generate;
$("refine").onclick = refine;
$("stop").onclick = async () => {
  if (!running?.id) return;
  const id = running.id;
  await post("/queue", { delete: [id] });
  await post("/interrupt", { prompt_id: id });
  finish("Зупинено.");
};
$("btnFree").onclick = async () => {
  await post("/free", { unload_models: true, free_memory: true });
  status("Попросив ComfyUI звільнити відеопам’ять.");
  setTimeout(checkServer, 2500);
};
$("blender").onclick = async () => {
  status("Відкриваю Blender…");
  try {
    await json("/3d/api/blender?name=" + encodeURIComponent(currentName), { method: "POST", headers: { "X-Hero3D": "1" } });
    status("Blender запускається, зачекай кілька секунд.");
  } catch (e) { status(e.message, true); }
};
$("btnFolder").onclick = () => fetch("/3d/api/open-folder", { method: "POST", headers: { "X-Hero3D": "1" } });
if (viewer) {
  $("modes").onclick = e => { if (e.target.dataset.m !== undefined) { viewer.view.mode = +e.target.dataset.m; pick($("modes"), e.target); } };
  $("angles").onclick = e => {
    const a = e.target.dataset.a;
    if (a === undefined) return;
    viewer.view.spin = $("spin").checked = false;
    viewer.frame(a === "face" ? a : +a); markAngle(a);
  };
  $("spin").onchange = e => { viewer.view.spin = e.target.checked; };
  $("bright").oninput = e => { viewer.view.bright = +e.target.value; };
  $("shot").onclick = () => {
    viewer.draw();
    Object.assign(document.createElement("a"), { href: $("gl").toDataURL("image/png"), download: "3d-знімок.png" }).click();
  };
} else {
  $("empty").textContent = "Браузер не підтримує WebGL2, перегляд недоступний.";
}
listen();
checkServer();
setInterval(checkServer, 10000);
refreshList().then(list => { if (list.length) openModel(list[0]); }).catch(() => { });

// картинка, передана зі сторінки генерації
const fromGen = new URLSearchParams(location.search).get("input");
if (fromGen) {
  fetch(`/view?filename=${encodeURIComponent(fromGen)}&subfolder=hero3d&type=input`).then(r => r.blob())
    .then(blob => { setPicture(new File([blob], fromGen, { type: blob.type })); $("name").value = "character"; });
  history.replaceState(null, "", "/3d");
}
