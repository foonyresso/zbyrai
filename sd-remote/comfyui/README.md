# SD і 3D на ComfyUI (без Forge)

Те саме, що «Віддалений SD», але картинки робить **ComfyUI**, а не Forge. Плюс 3D-моделювання з картинки (TRELLIS.2, Pixal3D) у тому самому інтерфейсі.

## Що це дає
- **`http://127.0.0.1:8188/sd`**: сторінка сайту (`sd-remote`) на ПК: вкладки Генерація, Перемалювання, LoRA, Шаблони, Тегер, Ідеї, Інструкції ШІ, Посилання, Історія, заборонені теги, черга, скасування. Збирається з файлів сайту скриптом `sync_site.py`, тож сторінка завжди та сама, що на сайті.
- **Вкладка «🧊 3D»** на цій сторінці (і кнопка «У 3D» на картинці): сторінка `/3d` у кадрі. Окремо вона відкривається за `http://127.0.0.1:8188/3d`.
- **Задачі з сайту** (`zbyrai.pages.dev`) виконує той самий ComfyUI: `remote.py` говорить із сайтом протоколом воркера (`next`, `progress`, `result`, `stats`, `loras-sync`), тож `sd_worker.py` і Forge не потрібні. Вмикається, коли в `custom_nodes\hero3d_ui\worker.json` є `token` (`site` типово `https://zbyrai.pages.dev`). `"remote": false` вимикає. Тегер сайту працює тим самим кодом, що й воркер (моделі беруться з `forge-neo\models`, якщо вони там є).
- Генерація, Hires (2x-AnimeSharpV4_RCAN, а без нього RealESRGAN; другий прохід 0.35), ADetailer для облич (`face_yolov8n`), перемалювання за маскою, LoRA з `<lora:назва:сила>`, моделі Anima (звичайна й turbo) і BONYE_LUST_sem-real (типова: 8 кроків, CFG 1, euler/simple, 896×1536, Hires 1.5×, ADetailer вимкнено) і Z-Image.

## Встановлення й запуск
1. Файл `Запуск_SD_і_3D.bat` поклади в папку `Matrix` (поруч із `Packages`). Він сам клонує цей репозиторій у `Matrix\zbyrai` (потрібен `PortableGit`, він є в Stability Matrix), оновлює вузол командою `install.py`, запускає ComfyUI й відкриває сторінку.
2. Вручну: `Packages\ComfyUI\venv\Scripts\python.exe sd-remote\comfyui\install.py Packages\ComfyUI`, потім запусти ComfyUI. Консоль друкує адреси `/sd` і `/3d`.
3. `install.py` бере `site` і `token` зі старого `Packages\forge-neo\worker.json` (лише їх), якщо в вузла ще нема свого `worker.json`. **Вимкни старий воркер Forge**: два воркери з одним токеном не потрібні.
4. Виправлення облич потребує `face_yolov8n.torchscript` у `custom_nodes\hero3d_ui`. Зроби його один раз: `venv Forge\Scripts\python.exe sd-remote\comfyui\make_face_model.py Models\AfterDetailer\face_yolov8n.pt Packages\ComfyUI\custom_nodes\hero3d_ui` (потрібен `ultralytics`).
5. **Моделі 3D.** Вузли TRELLIS.2 і Pixal3D вбудовані в ComfyUI з версії 0.34, окремі custom nodes не потрібні (старіший ComfyUI онови в Stability Matrix). Потрібні лише файли. `Запуск_SD_і_3D.bat` і `install.py` перевіряють їх і пропонують докачати відсутні (`install.py <ComfyUI> --download`, продовжує обірване). Вручну:
   - `trellis_2_int8_convrot.safetensors` (5,3 ГБ): https://huggingface.co/Comfy-Org/TRELLIS.2/resolve/main/diffusion_models/trellis_2_int8_convrot.safetensors. Поклади в `Matrix\Models\DiffusionModels\3D`.
   - `trellis_2_shape_vae_bf16.safetensors` і `trellis_2_texture_vae_bf16.safetensors`: https://huggingface.co/Comfy-Org/TRELLIS.2/tree/main/vae. Поклади в `Matrix\Models\VAE`.
   - `dino_v3_L_naf_fp32.safetensors` у `Matrix\Models\ClipVision` і `birefnet.safetensors` у `Matrix\Models\BackgroundRemoval`.
   - Для кількох ракурсів (Pixal3D) ще `pixal3d_multiview_int8_convrot.safetensors` (5,6 ГБ): https://huggingface.co/Comfy-Org/Pixal3D/resolve/main/diffusion_models/pixal3d_multiview_int8_convrot.safetensors, туди ж, у `DiffusionModels\3D`.
   Після копіювання натисни R у ComfyUI. Сторінка шукає файл за назвою в будь-якій підпапці, а якщо чогось нема, пише, що докачати.

## Доробити модель (Direct3D-V3)
Кнопка «Доробити модель» у вкладці 3D бере відкриту готову модель і картинку, з якої її зроблено, та перебудовує **форму** детальніше (моделі Direct3D-V3, вузли й INT8-ваги Mostafa Awad, MIT: https://github.com/Mstafa-awad/Direct3D-V3_Comfyui_Nodes). Кольорів результат не має: Direct3D-V3 рахує лише геометрію. Це новий файл `…_refined_00001_.glb` у `output\3d`, старий лишається. Картинка, з якої зроблено модель, зберігається поруч (`…src.png`), тож доробляти можна й пізніше; для старих моделей без неї кинь потрібну картинку в ліву рамку.
- **Сила** це не денойз: у Direct3D-V3 такого повзунка нема. Сила обирає, з якого етапу стартує каскад 512 → 1024 → 1536: «лише дрібні деталі» (один етап, форма майже та сама), «помірно» (1024 → 1536), «сильно» (усі етапи, форма міняється найбільше). **Деталізація доробки**: 1024 або 1536. На 10 ГБ починай з 1024. Кількість трикутників бере повзунок «Трикутники».
- **Встановлення.** `Запуск_SD_і_3D.bat` сам питає (Y/N, за 20 с «N»), або вручну `venv\Scripts\python.exe sd-remote\comfyui\install.py Packages\ComfyUI --refine`. Потрібно близько 12 ГБ місця й інтернет. Скрипт качає вузли (1,3 МБ, закріплено на комміт, архів звіряється за SHA-256), складає в `custom_nodes\ComfyUI-Direct3D-V3`, а `setup_windows.py` з архіву створює окреме середовище `.runtime` (Python 3.13, torch 2.12 cu130, ComfyUI не чіпається) і докачує моделі INT8 `MostAadTech/Direct3D-V3-INT8` (три етапи по 1,3 ГБ і image encoder). Python 3.13 береться з `py -3.13`, а якщо його нема, його сам докачає `uv` з venv ComfyUI. Обірване докачується повторним запуском. Щоб бат не питав, створи порожній файл `no-refine.txt` поруч із ним. Після встановлення перезапусти ComfyUI.
- **Чому саме збірка cu130.** У збірці cu128 розширення `cudavoxelize` зібране лише для RTX 50 (sm_120), на RTX 3080 (sm_86) воно не запуститься. У cu130 є sm_75, sm_86, sm_89 і sm_120. Потрібен драйвер NVIDIA з CUDA 13, як і для твого ComfyUI з torch cu130.
- **Як це працює.** Граф: LoadImage → RemoveBackground (birefnet) → Direct3DMeshPathClean (шлях до `.glb`) → Direct3DRefineFileClean → Hero3DLoadMesh (наш вузол, читає результат) → DecimateMesh → SaveGLB. Direct3D-V3 віддає сиру сітку на мільйони трикутників у `output\Direct3D-V3\hero_*.glb` (кожне доробляння лишає там файл, чисть вручну). DecimateMesh це вбудований вузол ComfyUI, на великій сітці йому потрібна відеопам'ять: якщо падає з нестачею пам'яті, постав деталізацію 1024. Обмеження: максимум 120 000 патчів (3080 з 10 ГБ), перед запуском моделі ComfyUI вивантажуються з відеокарти. Модель має бути зроблена цією сторінкою (вісі як у TRELLIS.2): чужий `.glb` з іншою орієнтацією доробиться криво.
- **Чого нема.** Кольори й текстура не переносяться (потім можна розфарбувати знову в Blender чи через «Обличчя з картинки»). Повзунка «сила» як у img2img нема.
- **Не підійшли.** Вузол «Mesh Refiner» у ComfyUI-Trellis2 (visualbruno) і його ж ComfyUI-Direct3D-V3 потребують `flash-attn` та готових wheel для Python 3.13 з torch 2.10/2.11 у самому ComfyUI, а тут Python 3.12 і torch 2.14.1. Вбудовані вузли TRELLIS.2 у ComfyUI беруть лише картинку, готову сітку на вхід вони не приймають.

## Куди зберігаються картинки
Як у Forge: копія кожної картинки лягає в `Matrix\Images\Text2Img\РРРР-ММ-ДД\00000-сід.webp` (генерація) або `Matrix\Images\Img2Img\РРРР-ММ-ДД\...` (перемалювання й виправлення обличчя). Номер на 1 більший за найбільший у папці дати, файл WebP якості 100, параметри генерації в EXIF UserComment (читає PNG Info). Сітки (`Text2ImgGrids`) сайт не робить, тож ця папка не змінюється. Наявні файли не чіпаються. Папку `Images` знаходить сам (батько `Text2Img`, куди ComfyUI кладе output, або `Matrix\Images`); свою задай `"images_dir"` у `worker.json`, вимкни `"forge_save": false`. Службові файли сторінки лишаються в `output\gen`.

## Чого немає порівняно з Forge
- Пошук Ідей за словами потребує ключа Civitai (`civitai_key` у `worker.json`); картки моделей і галереї працюють без нього.
- Самооновлення воркера не потрібне: код оновлює `Запуск_SD_і_3D.bat` через `git pull`.
- Пам'ять: SD і 3D ділять відеокарту; перед 3D сторінка вивантажує моделі. Якщо Windows не вистачає пам'яті, зроби файл підкачки «за вибором системи».

## Перевірки
- `python3 -m unittest sd-remote/test/test_comfy_sync.py`: збирання сторінки й установлення (без ComfyUI).
- `sd-remote/comfyui/test/e2e_site.py`: наскрізна перевірка з імітацією сайту на справжньому ComfyUI (інструкція у файлі).

## Файли
`hero3d_ui/`: вузол (`refine.py` перевірка й картинка для доробки, `meshload.py` і `glbmesh.py` читання .glb у MESH, `sdserver.py` API сторінки, `remote.py` задачі з сайту, `sdengine.py` граф ComfyUI, `forgesave.py` копія в Images як у Forge, `sdnodes.py` і `sdface.py` перемалювання й обличчя, `web/` сторінка 3D (`refine.js` граф доробки), `local/` відмінності сторінки від сайту, `sync_site.py`). `install.py`, `make_face_model.py`, `Запуск_SD_і_3D.bat`.
