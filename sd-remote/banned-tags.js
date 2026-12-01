'use strict';
// Заборонені теги: «ламають» зображення (кадрування, фон, водяні знаки, цензура тощо). Тегер за замовчуванням їх прибирає з результату.
// Порівняння без урахування регістру, підкреслення = пробіл. Тест: test/banned-tags.test.js
(function () {
  var LIST = ["photorealistic", "realistic", "patreon username", "twitter username", "web address", "watermark", "artist name", "text", "signature", "full body", "cowboy shot", "close-up", "portrait", "upper body", "arm support", "all fours", "multiple boys", "multiple girls", "multiple others", "leotard", "highleg leotard", "black leotard", "strapless leotard", "strapless", "covered navel", "underbust", "highleg", "mole", "mole under eye", "pubic hair", "female pubic hair", "simple background", "dark background", "black background", "white background", "red background", "grey background", "gradient background", "monochrome", "letterboxed", "painting", "faux traditional media", "traditional media", "painterly", "fine art parody", "parody", "painting (medium)", "watercolor (medium)", "crylic paint (medium)", "acrylic paint (medium)", "real life insert", "graphite (medium)", "tripod", "camera", "muzzle", "colossal", "iphone", "phone", "cellphone", "holding phone", "selfie", "looking at camera", "mirror", "smartphone", "censored", "censoring", "mosaic censoring", "border", "black border", "white border", "bar censor", "subtitled", "transparent background", "sample watermark", "blur censor", "name tag"];
  var set = {}; LIST.forEach(function (t) { set[t] = 1; });
  function norm(t) { return String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); }
  var api = { LIST: LIST, norm: norm, isBanned: function (t) { return !!set[norm(t)]; },
    filter: function (tags) { return tags.filter(function (t) { return !set[norm(Array.isArray(t) ? t[0] : t)]; }); } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else window.SDBanned = api;
})();
