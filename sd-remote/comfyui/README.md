# SD і 3D на ComfyUI (без Forge)

Те саме, що «Віддалений SD», але картинки робить **ComfyUI**, а не Forge. Плюс 3D-моделювання з картинки (TRELLIS.2, Pixal3D) у тому самому інтерфейсі.

## Що це дає
- **`http://127.0.0.1:8188/sd`**: сторінка сайту (`sd-remote`) на ПК: вкладки Генерація, Перемалювання, LoRA, Шаблони, Тегер, Ідеї, Інструкції ШІ, Посилання, Історія, заборонені теги, черга, скасування. Збирається з файлів сайту скриптом `sync_site.py`, тож сторінка завжди та сама, що на сайті.
- **Вкладка «🧊 3D»** на цій сторінці (і кнопка «У 3D» на картинці): сторінка `/3d` у кадрі. Окремо вона відкривається за `http://127.0.0.1:8188/3d`.
- **Задачі з сайту** (`zbyrai.pages.dev`) виконує той самий ComfyUI: `remote.py` говорить із сайтом протоколом воркера (`next`, `progress`, `result`, `stats`, `loras-sync`), тож `sd_worker.py` і Forge не потрібні. Вмикається, коли в `custom_nodes\hero3d_ui\worker.json` є `token` (`site` типово `https://zbyrai.pages.dev`). `"remote": false` вимикає. Тегер сайту працює тим самим кодом, що й воркер (моделі беруться з `forge-neo\models`, якщо вони там є).
- Генерація, Hires (RealESRGAN + другий прохід), ADetailer для облич (`face_yolov8n`), перемалювання за маскою, LoRA з `<lora:назва:сила>`, моделі Anima (звичайна й turbo) і Z-Image.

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

## Куди зберігаються картинки
Як у Forge: копія кожної картинки лягає в `Matrix\Images\Text2Img\РРРР-ММ-ДД\00000-сід.png` (генерація) або `Matrix\Images\Img2Img\РРРР-ММ-ДД\...` (перемалювання й виправлення обличчя). Номер на 1 більший за найбільший у папці дати, у PNG є метадані `parameters` (читає PNG Info). Сітки (`Text2ImgGrids`) сайт не робить, тож ця папка не змінюється. Наявні файли не чіпаються. Папку `Images` знаходить сам (батько `Text2Img`, куди ComfyUI кладе output, або `Matrix\Images`); свою задай `"images_dir"` у `worker.json`, вимкни `"forge_save": false`. Службові файли сторінки лишаються в `output\gen`.

## Чого немає порівняно з Forge
- Пошук Ідей за словами потребує ключа Civitai (`civitai_key` у `worker.json`); картки моделей і галереї працюють без нього.
- Самооновлення воркера не потрібне: код оновлює `Запуск_SD_і_3D.bat` через `git pull`.
- Пам'ять: SD і 3D ділять відеокарту; перед 3D сторінка вивантажує моделі. Якщо Windows не вистачає пам'яті, зроби файл підкачки «за вибором системи».

## Перевірки
- `python3 -m unittest sd-remote/test/test_comfy_sync.py`: збирання сторінки й установлення (без ComfyUI).
- `sd-remote/comfyui/test/e2e_site.py`: наскрізна перевірка з імітацією сайту на справжньому ComfyUI (інструкція у файлі).

## Файли
`hero3d_ui/`: вузол (`sdserver.py` API сторінки, `remote.py` задачі з сайту, `sdengine.py` граф ComfyUI, `forgesave.py` копія в Images як у Forge, `sdnodes.py` і `sdface.py` перемалювання й обличчя, `web/` сторінка 3D, `local/` відмінності сторінки від сайту, `sync_site.py`). `install.py`, `make_face_model.py`, `Запуск_SD_і_3D.bat`.
