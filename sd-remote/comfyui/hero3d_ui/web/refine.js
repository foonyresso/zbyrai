"use strict";
// Граф ComfyUI для «Доробити модель»: Direct3D-V3 (Mostafa Awad, MIT) перебудовує форму готової моделі за картинкою,
// потім вбудований DecimateMesh зменшує кількість трикутників, SaveGLB зберігає файл у output\3d.
// Вузли: Direct3DMeshPathClean і Direct3DRefineFileClean (custom_nodes\ComfyUI-Direct3D-V3), Hero3DLoadMesh (цей вузол).
(function (root) {
  // «Сила»: з якого етапу починається каскад 512 -> 1024 -> 1536. Чим нижчий старт, тим більше форма перебудовується
  // (це не денойз з повзунком: Direct3D-V3 сам такої сили не має).
  const STRENGTH = {
    1: { stage_mode: "single_stage", start_resolution: "auto" },   // один етап: форма лишається майже такою самою, додаються дрібні деталі
    2: { stage_mode: "cascade", start_resolution: "1024" },        // 1024 -> 1536
    3: { stage_mode: "cascade", start_resolution: "512" },         // 512 -> 1024 -> 1536: повний каскад, змінюється найбільше
  };
  const NODES = { image: "801", bgLoader: "802", mask: "803", path: "804", refine: "805", load: "806", decimate: "807", save: "808" };
  const STAGES = {
    801: "Читаю картинку", 802: "Готую прибирання фону", 803: "Прибираю фон", 804: "Беру модель", 805: "Доробляю форму",
    806: "Читаю результат", 807: "Зменшую кількість трикутників", 808: "Зберігаю файл",
  };

  function prefix(name) {
    // без номера й «_refined» від минулої доробки, щоб назви не розросталися
    const base = String(name).replace(/\.glb$/i, "").replace(/(_refined)?_\d{5}_?$/i, "").replace(/(_refined)+$/i, "");
    return (base.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40) || "model") + "_refined";
  }
  function raw(name) {
    // назва для файла проміжного результату Direct3D-V3: лише безпечні символи
    return "hero_" + String(name).replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 24);
  }

  function graph(o) {
    const s = STRENGTH[o.strength] || STRENGTH[2];
    const N = NODES;
    return {
      [N.image]: { class_type: "LoadImage", inputs: { image: o.image } },
      [N.bgLoader]: { class_type: "LoadBackgroundRemovalModel", inputs: { bg_removal_name: o.bgModel || "birefnet.safetensors" } },
      [N.mask]: { class_type: "RemoveBackground", inputs: { bg_removal_model: [N.bgLoader, 0], image: [N.image, 0] } },
      [N.path]: { class_type: "Direct3DMeshPathClean", inputs: { absolute_or_input_relative_path: o.meshPath } },
      [N.refine]: {
        class_type: "Direct3DRefineFileClean",
        inputs: {
          coarse_mesh_path: [N.path, 0], image: [N.image, 0], foreground_mask: [N.mask, 0],
          resolution: o.resolution, steps: 8, guidance: 4.0,
          max_tokens: 120000, token_fit: "shrink_to_fit",   // 3080 з 10 ГБ: ліміт патчів нижчий за типові 150000
          seed: o.seed, model: "wushuang98/Direct3D-V3", dtype: "fp16", offline: true, use_alpha: true,
          output_prefix: raw(o.run), file_format: "glb", stage_mode: s.stage_mode, start_resolution: s.start_resolution,
          accel_mode: "lossless",
        },
      },
      [N.load]: { class_type: "Hero3DLoadMesh", inputs: { path: [N.refine, 1] } },
      [N.decimate]: { class_type: "DecimateMesh", inputs: { mesh: [N.load, 0], target_face_count: o.faces, placement_mode: "midpoint" } },
      [N.save]: { class_type: "SaveGLB", inputs: { mesh: [N.decimate, 0], filename_prefix: "3d/" + prefix(o.name) } },
    };
  }

  const api = { STRENGTH, NODES, STAGES, graph, prefix };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Refine = api;
})(typeof window !== "undefined" ? window : globalThis);
