# Що тут: TensorFlow.js для нейромереж апскейлера

Файли взято без змін з npm-пакетів TensorFlow.js **4.22.0** (ліцензія Apache-2.0, текст і посилання в шапці кожного файлу; авторські права Google LLC):
- `tf.min.js`: пакет `@tensorflow/tfjs` (`dist/tf.min.js`: ядро, конвертер моделей, шари, рушії WebGL і JS);
- `tf-backend-wasm.min.js` і `tfjs-backend-wasm*.wasm`: пакет `@tensorflow/tfjs-backend-wasm`;
- `tf-backend-webgpu.min.js`: пакет `@tensorflow/tfjs-backend-webgpu`.

Контрольні суми:
- `tf.min.js`: 300dfae273d20b4046f46a06d735688f03675a807561e9bcb5f664eb2f3d2831
- `tf-backend-wasm.min.js`: 691bbec0ef8b5a7f17f212e9c5d85832030f90d030b46e99acb4dea1fb16f009
- `tf-backend-webgpu.min.js`: c02ae6ef5e7fff6dc9cec8b14b45e36e8894614f3ef006973e98f7568b590f3f

Вантажаться лише коли користувач запускає апскейл нейромережею (`up-nn.js`), WebGPU і WASM окремо, за потреби рушія. Оновлення: замінити файли тієї ж версії з npm і оновити цей файл.
