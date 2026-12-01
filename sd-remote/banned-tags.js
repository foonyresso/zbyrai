'use strict';
// Заборонені теги: «ламають» зображення (кадрування, фон, водяні знаки, цензура тощо). Тегер за замовчуванням їх прибирає з результату.
// Порівняння без урахування регістру, підкреслення = пробіл. Тест: test/banned-tags.test.js
(function () {
  var LIST = ["photorealistic", "realistic", "patreon username", "twitter username", "web address", "watermark", "artist name", "text", "signature", "full body", "cowboy shot", "close-up", "portrait", "upper body", "arm support", "all fours", "multiple boys", "multiple girls", "multiple others", "leotard", "highleg leotard", "black leotard", "strapless leotard", "strapless", "covered navel", "underbust", "highleg", "mole", "mole under eye", "pubic hair", "female pubic hair", "simple background", "dark background", "black background", "white background", "red background", "grey background", "gradient background", "monochrome", "letterboxed", "painting", "faux traditional media", "traditional media", "painterly", "fine art parody", "parody", "painting (medium)", "watercolor (medium)", "crylic paint (medium)", "acrylic paint (medium)", "real life insert", "graphite (medium)", "tripod", "camera", "muzzle", "colossal", "iphone", "phone", "cellphone", "holding phone", "selfie", "looking at camera", "mirror", "smartphone", "censored", "censoring", "mosaic censoring", "border", "black border", "white border", "bar censor", "subtitled", "transparent background", "sample watermark", "blur censor", "name tag"];
  function norm(t) { return String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function mk(list) { var s = {}; (list || LIST).forEach(function (t) { s[norm(t)] = 1; }); return s; }
  var def = mk();
  // Власний список (масив рядків) або стандартний, якщо не передано: так тегер зберігає зміни користувача поруч зі своїми налаштуваннями
  function pick(list) { return Array.isArray(list) ? mk(list) : def; }
  // Рядок «a, b_c, A» → унікальні нормалізовані теги (порожні відкидаються)
  function parse(str) { var seen = {}, out = []; String(str || '').split(/[,\n]/).forEach(function (x) { var t = norm(x); if (t && !seen[t]) { seen[t] = 1; out.push(t); } }); return out; }
  var api = { LIST: LIST, norm: norm, parse: parse, isBanned: function (t, list) { return !!pick(list)[norm(t)]; },
    filter: function (tags, list) { var set = pick(list); return tags.filter(function (t) { return !set[norm(Array.isArray(t) ? t[0] : t)]; }); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.SDBanned = api;
})();
