// Що тут: математика експорту ділянки карти картинкою: координати → пікселі Web Mercator, список плиток, розбиття великої картинки на файли, оцінки пам'яті. Без DOM; працює в браузері й Node. Також список джерел карт (SOURCES, PROVIDERS) для «Карти світу» і «Радіокарти». Джерело: shared/map/, копії в інструментах робить node tools/sync-theme.mjs.
(function (root) {
  var TS = 256, MAXLAT = 85.05112878;
  // джерела плиток (ті самі адреси, що в app.js); maxTiles — запобіжник, щоб не навантажувати сервер
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var OSMF = 'OpenStreetMap contributors';
  // група: sat | scheme | topo; native — найбільший масштаб, де є плитки (вище картинка буде пустою); polite — сервер волонтерський: понад softTiles лише після підтвердження, качаємо обережно
  var SOURCES = {
    sat: { license: 'умови Esri: для особистого й некомерційного використання, потрібен підпис джерела', group: 'sat', name: 'Супутник Esri', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', credit: 'Знімки © Esri, Maxar, Earthstar Geographics', native: 19, maxTiles: 12000, bytesPx: 2.2, desc: 'Супутникові знімки Esri World Imagery: найбільше наближення' },
    osm: { license: 'ODbL: дані © учасники OpenStreetMap, підпис обов’язковий', group: 'scheme', name: 'Схема OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', credit: '© ' + OSMF, native: 19, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 0.3, desc: 'Схема OpenStreetMap: дороги, назви, будівлі' },
    osmfr: { license: 'ODbL: дані © учасники OpenStreetMap, підпис обов’язковий', group: 'scheme', name: 'Схема OpenStreetMap Франція', url: 'https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png', subdomains: 'abc', credit: '© OpenStreetMap France, © ' + OSMF, native: 19, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 0.3, desc: 'Інший стиль схеми OpenStreetMap (волонтерський сервер): підписи мовою місцевості' },
    street: { license: 'умови Esri: для особистого й некомерційного використання, потрібен підпис джерела', group: 'scheme', name: 'Вулиці Esri', url: ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', credit: 'Карта © Esri, HERE, Garmin, OpenStreetMap', native: 19, maxTiles: 12000, bytesPx: 0.6, desc: 'Вулична карта Esri: дороги, квартали, чіткі назви' },
    topo: { license: 'умови Esri: для особистого й некомерційного використання, потрібен підпис джерела', group: 'topo', name: 'Топо Esri', url: ESRI + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', credit: 'Карта © Esri, HERE, Garmin, FAO, NOAA, USGS, OpenStreetMap', native: 19, maxTiles: 12000, bytesPx: 1, desc: 'Топографічна карта Esri: рельєф, річки, озера, ліси, кордони' },
    natgeo: { license: 'умови Esri: для особистого й некомерційного використання, потрібен підпис джерела', group: 'topo', name: 'NatGeo (Esri)', url: ESRI + 'NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}', credit: 'Карта © National Geographic, Esri, Garmin, HERE, UNEP-WCMC, USGS, NASA, ESA, METI, NRCAN, GEBCO, NOAA, increment P Corp.', native: 16, maxTiles: 12000, bytesPx: 1, desc: 'Карта у стилі National Geographic (Esri): рельєф і природа, до масштабу 16' },
    otm: { license: 'CC-BY-SA: потрібен підпис і та сама ліцензія для похідних', group: 'topo', name: 'OpenTopoMap', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', subdomains: 'abc', credit: 'Карта © OpenTopoMap (CC-BY-SA), дані © ' + OSMF, native: 17, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 0.8, desc: 'Топокарта з горизонталями (OpenTopoMap, волонтерський сервер), до масштабу 17' },
    cyclo: { license: 'CC-BY-SA 2.0: потрібен підпис і та сама ліцензія для похідних', group: 'topo', name: 'Велокарта CyclOSM', url: 'https://{s}.tile.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', subdomains: 'abc', credit: '© CyclOSM, © ' + OSMF, native: 19, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 0.5, desc: 'Карта для велосипедистів CyclOSM: велодоріжки, рельєф (волонтерський сервер)' },
    relief: { license: 'умови Esri: для особистого й некомерційного використання, потрібен підпис джерела', group: 'topo', name: 'Рельєф Esri', url: ESRI + 'World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}', credit: 'Рельєф © Esri', native: 13, maxTiles: 12000, bytesPx: 0.8, desc: 'Тіньовий рельєф Esri без підписів, до масштабу 13' },
    eox: { license: 'CC BY-NC-SA 4.0: лише некомерційно (підходить для особистого використання), потрібен підпис і та сама ліцензія', provider: 'eox', kind: 'sat', name: 'Sentinel-2 EOX', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg', credit: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)', native: 14, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 1.5, desc: 'Супутник Sentinel-2 без хмар (EOX): знімки грубі, до масштабу 14; ліцензія CC BY-NC-SA, лише некомерційно' },
    eoxrel: { license: 'CC BY-NC-SA 4.0 (EOX): лише некомерційно, потрібен підпис', provider: 'eox', kind: 'relief', name: 'Рельєф EOX', url: 'https://tiles.maps.eox.at/wmts/1.0.0/terrain-light_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg', credit: 'Дані © учасники OpenStreetMap та інші, відтворення © EOX', native: 12, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 1, desc: 'Світлий рельєф EOX (OpenStreetMap + висоти): некомерційна ліцензія, до масштабу 12' },
    usgsimg: { license: 'суспільне надбання (USGS)', provider: 'usgs', kind: 'sat', name: 'USGS Супутник', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', credit: 'U.S. Geological Survey, The National Map: Orthoimagery', native: 16, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 2, desc: 'Супутникові й аерознімки USGS (суспільне надбання), лише територія США, до масштабу 16' },
    usgstopo: { license: 'суспільне надбання (USGS)', provider: 'usgs', kind: 'topo', name: 'USGS Топо', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', credit: 'U.S. Geological Survey, The National Map: US Topo', native: 16, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 1, desc: 'Топокарта USGS (суспільне надбання), лише територія США, до масштабу 16' },
    osmde: { license: 'ODbL: дані © учасники OpenStreetMap, підпис обов’язковий', provider: 'osmde', kind: 'scheme', name: 'Схема OSM Німеччина', url: 'https://tile.openstreetmap.de/{z}/{x}/{y}.png', credit: '© ' + OSMF, native: 18, polite: true, maxTiles: 2000, softTiles: 300, bytesPx: 0.3, desc: 'Німецький стиль схеми OpenStreetMap (волонтерський сервер), до масштабу 18' },
    hot: { license: 'ODbL: дані © учасники OpenStreetMap, підпис обов’язковий', provider: 'hot', kind: 'scheme', name: 'Схема Humanitarian', url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', subdomains: 'abc', credit: '© ' + OSMF + ', стиль Humanitarian OpenStreetMap Team, хостинг OpenStreetMap France', native: 19, polite: true, maxTiles: 500, softTiles: 150, bytesPx: 0.3, desc: 'Гуманітарний стиль OpenStreetMap (HOT, волонтерський сервер): масове завантаження від масштабу 17 заборонене, тож ліміт менший' },
    // небесні тіла: NASA Solar System Treks (рівнопрозірна проєкція, на нульовому масштабі 2×1 плитки, нумерація рядків згори); працюють без ключа, умови сервера явно не вказані
    moonwac: { body: 'moon', crs: 'eq', provider: 'trek_moon', kind: 'mosaic', name: 'Мозаїка LRO WAC', url: 'https://trek.nasa.gov/tiles/Moon/EQ/LRO_WAC_Mosaic_Global_303ppd_v02/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Місяць: NASA/GSFC/Arizona State University (LRO WAC), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Чорно-біла мозаїка знімків камери LRO WAC', native: 8, maxTiles: 4000, bytesPx: 0.5 },
    moonlola: { body: 'moon', crs: 'eq', provider: 'trek_moon', kind: 'relief', name: 'Висоти LRO LOLA', url: 'https://trek.nasa.gov/tiles/Moon/EQ/LRO_LOLA_ClrShade_Global_128ppd_v04/1.0.0/default/default028mm/{z}/{y}/{x}.png', credit: 'Місяць: NASA/GSFC/MIT (LRO LOLA), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Кольорові висоти з тінями за даними лазерного висотоміра LOLA', native: 5, maxTiles: 4000, bytesPx: 1 },
    marsviking: { body: 'mars', crs: 'eq', provider: 'trek_mars', kind: 'mosaic', name: 'Кольорова мозаїка Viking', url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Марс: NASA/JPL/USGS (Viking MDIM 2.1), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Кольорова мозаїка знімків апаратів Viking', native: 7, maxTiles: 4000, bytesPx: 0.5 },
    marsmola: { body: 'mars', crs: 'eq', provider: 'trek_mars', kind: 'relief', name: 'Висоти MOLA', url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_MGS_MOLA_ClrShade_merge_global_463m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Марс: NASA/GSFC (MGS MOLA), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Кольорові висоти з тінями за даними лазерного висотоміра MOLA', native: 7, maxTiles: 4000, bytesPx: 0.5 },
    merbdr: { body: 'mercury', crs: 'eq', provider: 'trek_mercury', kind: 'mosaic', name: 'Мозаїка MESSENGER', url: 'https://trek.nasa.gov/tiles/Mercury/EQ/Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Меркурій: NASA/JHU APL/Carnegie Institution (MESSENGER MDIS), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Чорно-біла мозаїка знімків MESSENGER', native: 7, maxTiles: 4000, bytesPx: 0.5 },
    mercol: { body: 'mercury', crs: 'eq', provider: 'trek_mercury', kind: 'color', name: 'Підсилений колір MESSENGER', url: 'https://trek.nasa.gov/tiles/Mercury/EQ/Mercury_MESSENGER_MDIS_Basemap_EnhancedColor_Mosaic_Global_665m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Меркурій: NASA/JHU APL/Carnegie Institution (MESSENGER MDIS), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Мозаїка з підсиленими кольорами: видно відмінності складу поверхні', native: 7, maxTiles: 4000, bytesPx: 0.5 },
    vesta: { body: 'vesta', crs: 'eq', provider: 'trek_vesta', kind: 'mosaic', name: 'Мозаїка Dawn', url: 'https://trek.nasa.gov/tiles/Vesta/EQ/Vesta_Dawn_FC_HAMO_Mosaic_Global_74ppd/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Веста: NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn FC), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Мозаїка знімків камери апарата Dawn', native: 6, maxTiles: 4000, bytesPx: 0.5 },
    ceres: { body: 'ceres', crs: 'eq', provider: 'trek_ceres', kind: 'relief', name: 'Висоти Dawn (DLR)', url: 'https://trek.nasa.gov/tiles/Ceres/EQ/Ceres_Dawn_FC_HAMO_ClrShade_DLR_Global_60ppd_Oct2016/1.0.0/default/default028mm/{z}/{y}/{x}.jpg', credit: 'Церера: NASA/JPL-Caltech/UCLA/MPS/DLR/IDA (Dawn FC), через NASA Solar System Treks', license: 'зображення NASA (зазвичай суспільне надбання), сервіс NASA Solar System Treks: окремих умов не вказано, підпис бажаний', desc: 'Кольорові висоти з тінями за знімками Dawn', native: 5, maxTiles: 4000, bytesPx: 0.5 },
    // шари поверх основної карти (прозорі плитки)
    bnd: { overlay: true, name: 'Кордони й місця', url: ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', credit: 'Кордони © Esri', maxTiles: 12000, bytesPx: 0.3 },
    road: { overlay: true, name: 'Дороги', url: ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', credit: 'Дороги © Esri', maxTiles: 12000, bytesPx: 0.3 },
    rail: { overlay: true, noExport: true, name: 'Залізниці (OpenRailwayMap)', url: 'https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', credit: '© ' + OSMF + ', стиль OpenRailwayMap (CC-BY-SA 2.0)', maxTiles: 300, bytesPx: 0.2 }, // лише на живій карті: OpenRailwayMap забороняє масові запити, у знімок не додається
    sea: { overlay: true, name: 'Назви морів', url: ESRI + 'Ocean/World_Ocean_Reference/MapServer/tile/{z}/{y}/{x}', credit: 'Моря © Esri', maxTiles: 12000, bytesPx: 0.2 }
  };
  // джерело (сайт) × тип карти: пара визначає шар. Нове джерело: рядок у SOURCES з provider і kind (або запис у MAP), провайдер у PROVIDERS, вид у KINDS
  var PROVIDERS = {
    esri: { name: 'Esri', desc: 'Esri ArcGIS Online: супутник, вулиці, топо, рельєф; великі ділянки без обмежень' },
    natgeo: { name: 'NatGeo (Esri)', desc: 'Карта у стилі National Geographic, хостить Esri' },
    osm: { name: 'OpenStreetMap', desc: 'Головний сервер OpenStreetMap (волонтерський: великі ділянки качаються обережно)' },
    osmfr: { name: 'OSM Франція', desc: 'Сервер OpenStreetMap Франція, інший стиль схеми (волонтерський)' },
    otm: { name: 'OpenTopoMap', desc: 'OpenTopoMap: топокарта з горизонталями (волонтерський сервер)' },
    cyclo: { name: 'CyclOSM', desc: 'CyclOSM: карта для велосипедистів (волонтерський сервер)' },
    eox: { name: 'EOX', desc: 'EOX: безхмарна мозаїка Sentinel-2 і світлий рельєф; некомерційна ліцензія, низька деталізація' },
    usgs: { name: 'USGS (лише США)', desc: 'Національна карта США (USGS), суспільне надбання; працює лише в США' },
    osmde: { name: 'OSM Німеччина', desc: 'Німецький стиль схеми OpenStreetMap (волонтерський)' },
    trek_moon: { name: 'NASA Trek', desc: 'NASA Solar System Treks: знімки й висоти Місяця без ключа' },
    trek_mars: { name: 'NASA Trek', desc: 'NASA Solar System Treks: знімки й висоти Марса без ключа' },
    trek_mercury: { name: 'NASA Trek', desc: 'NASA Solar System Treks: знімки й висоти Меркурія без ключа' },
    trek_vesta: { name: 'NASA Trek', desc: 'NASA Solar System Treks: знімки й висоти Вести без ключа' },
    trek_ceres: { name: 'NASA Trek', desc: 'NASA Solar System Treks: знімки й висоти Церери без ключа' },
    hot: { name: 'OSM Humanitarian', desc: 'Гуманітарний стиль OpenStreetMap (HOT, волонтерський)' }
  };
  var KINDS = { sat: 'Супутник', scheme: 'Схема', topo: 'Топо', relief: 'Рельєф', bike: 'Велокарта', mosaic: 'Мозаїка знімків', color: 'Кольорова мозаїка' };
  var MAP = { sat: ['esri', 'sat'], street: ['esri', 'scheme'], topo: ['esri', 'topo'], relief: ['esri', 'relief'], natgeo: ['natgeo', 'topo'], osm: ['osm', 'scheme'], osmfr: ['osmfr', 'scheme'], otm: ['otm', 'topo'], cyclo: ['cyclo', 'bike'] };
  Object.keys(MAP).forEach(function (k) { SOURCES[k].provider = MAP[k][0]; SOURCES[k].kind = MAP[k][1]; });
  // порядок «найближчого» типу, якщо в обраного джерела немає потрібного
  // небесні тіла: радіус (м) для відстаней і площ, проєкція карти (merc — Web Mercator, eq — рівнопрозірна 2×1 плитки на нульовому масштабі)
  var BODIES = {
    earth: { name: 'Земля', R: 6371008.8, crs: 'merc', view: [48.5, 31.2, 5] },
    moon: { name: 'Місяць', R: 1737400, crs: 'eq', view: [0, 0, 1] },
    mars: { name: 'Марс', R: 3389500, crs: 'eq', view: [0, 0, 1] },
    mercury: { name: 'Меркурій', R: 2439400, crs: 'eq', view: [0, 0, 1] },
    vesta: { name: 'Веста', R: 262700, crs: 'eq', view: [0, 0, 1] },
    ceres: { name: 'Церера', R: 469700, crs: 'eq', view: [0, 0, 1] }
  };
  function bodyOf(k) { return SOURCES[k] && SOURCES[k].body || 'earth'; }
  var NEAR = { mosaic: ['color', 'relief'], color: ['mosaic', 'relief'], sat: ['scheme', 'topo', 'relief', 'bike'], scheme: ['topo', 'bike', 'sat', 'relief'], topo: ['relief', 'scheme', 'bike', 'sat'], relief: ['topo', 'scheme', 'bike', 'sat'], bike: ['scheme', 'topo', 'relief', 'sat'] };
  function baseKeys() { return Object.keys(SOURCES).filter(function (k) { return !SOURCES[k].overlay && !SOURCES[k].exportOnly; }); }
  function providersList(body) { var seen = {}; return baseKeys().filter(function (k) { return bodyOf(k) === (body || 'earth'); }).map(function (k) { return SOURCES[k].provider; }).filter(function (p) { return !seen[p] && (seen[p] = 1); }); }
  function kindsOf(p) { return Object.keys(KINDS).filter(function (kd) { return layerFor(p, kd); }); }
  function layerFor(p, kd) { return baseKeys().filter(function (k) { return SOURCES[k].provider === p && SOURCES[k].kind === kd; })[0] || ''; }
  function nearestKind(p, kd) { var list = [kd].concat(NEAR[kd] || []); for (var i = 0; i < list.length; i++) if (layerFor(p, list[i])) return list[i]; return kindsOf(p)[0]; }

  // пресети розміру однієї картинки: сторона й площа (канвас браузера: до ~16к по стороні, ~268 Мпкс у Chrome, менше в Safari/на телефонах)
  var SIZES = { safe: 4096, mid: 8192, max: 16384 };
  var FMT = { png: { mime: 'image/png', ext: 'png', k: 1 }, jpg: { mime: 'image/jpeg', ext: 'jpg', k: 0.13 }, webp: { mime: 'image/webp', ext: 'webp', k: 0.1 } };

  function clampLat(l, crs) { var m = crs === 'eq' ? 90 : MAXLAT; return Math.max(-m, Math.min(m, l)); }
  function worldSize(z) { return TS * Math.pow(2, z); }
  function worldW(z, crs) { return crs === 'eq' ? 2 * worldSize(z) : worldSize(z); } // рівнопрозірна: світ удвічі ширший за висоту
  function lngToX(lng, z, crs) { return (lng + 180) / 360 * worldW(z, crs); }
  function latToY(lat, z, crs) {
    if (crs === 'eq') return (90 - clampLat(lat, crs)) / 180 * worldSize(z);
    var r = clampLat(lat) * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * worldSize(z);
  }
  function xToLng(x, z, crs) { return x / worldW(z, crs) * 360 - 180; }
  function yToLat(y, z, crs) {
    if (crs === 'eq') return 90 - y / worldSize(z) * 180;
    var n = Math.PI - 2 * Math.PI * y / worldSize(z); return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  // нормалізація прямокутника: south<north, west<east, ширина ≤ 360°, центр у межах [-180;180]
  function normBounds(b, crs) {
    var s = clampLat(Math.min(b.south, b.north), crs), n = clampLat(Math.max(b.south, b.north), crs);
    var w = Math.min(b.west, b.east), e = Math.max(b.west, b.east);
    if (e - w > 360) e = w + 360;
    var shift = Math.round(((w + e) / 2) / 360) * 360; w -= shift; e -= shift;
    return { south: s, west: w, north: n, east: e };
  }

  // розмір картинки в пікселях на масштабі z, зсув у світових пікселях і діапазон плиток
  function area(b, z, scale, crs) {
    b = normBounds(b, crs); scale = scale || 1; var ts = TS * scale; // scale 2: плитки 512 пкс, картинка вдвічі більша
    var px0 = Math.round(lngToX(b.west, z, crs) * scale), px1 = Math.round(lngToX(b.east, z, crs) * scale);
    var py0 = Math.round(latToY(b.north, z, crs) * scale), py1 = Math.round(latToY(b.south, z, crs) * scale);
    var w = Math.max(1, px1 - px0), h = Math.max(1, py1 - py0);
    var tx0 = Math.floor(px0 / ts), tx1 = Math.floor((px0 + w - 1) / ts), ty0 = Math.floor(py0 / ts), ty1 = Math.floor((py0 + h - 1) / ts);
    return { z: z, crs: crs || 'merc', ts: ts, scale: scale, px0: px0, py0: py0, w: w, h: h, tx0: tx0, tx1: tx1, ty0: ty0, ty1: ty1, tiles: (tx1 - tx0 + 1) * (ty1 - ty0 + 1) };
  }

  // розбиття w×h на сітку частин: кожна сторона ≤ side, площа ≤ side²
  function grid(w, h, side) {
    var cols = Math.ceil(w / side), rows = Math.ceil(h / side), maxPx = side * side;
    while (Math.ceil(w / cols) * Math.ceil(h / rows) > maxPx) { if (w / cols >= h / rows) cols++; else rows++; }
    var pw = Math.ceil(w / cols), ph = Math.ceil(h / rows), parts = [];
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
      var ox = c * pw, oy = r * ph;
      parts.push({ r: r, c: c, ox: ox, oy: oy, w: Math.min(pw, w - ox), h: Math.min(ph, h - oy) });
    }
    return { cols: cols, rows: rows, pw: pw, ph: ph, parts: parts };
  }

  // плитки однієї частини (індекси x можуть виходити за межі світу: їх загортає wrapX)
  function tilesOf(a, part) {
    var ts = a.ts || TS, x0 = a.px0 + part.ox, y0 = a.py0 + part.oy, out = [];
    var tx0 = Math.floor(x0 / ts), tx1 = Math.floor((x0 + part.w - 1) / ts), ty0 = Math.floor(y0 / ts), ty1 = Math.floor((y0 + part.h - 1) / ts);
    for (var ty = ty0; ty <= ty1; ty++) for (var tx = tx0; tx <= tx1; tx++) out.push({ tx: tx, ty: ty, dx: tx * ts - x0, dy: ty * ts - y0 });
    return out;
  }
  function wrapX(tx, z, crs) { var n = Math.pow(2, z) * (crs === 'eq' ? 2 : 1); return ((tx % n) + n) % n; }
  function tileUrl(src, z, x, y) { return SOURCES[src].url.replace('{s}', 'a').replace('{z}', z).replace('{x}', x).replace('{y}', y); }

  // найбільший масштаб (між minZ і maxZ), за якого вся ділянка вміщується в одну картинку
  function fitZoom(b, minZ, maxZ, side, scale, crs) {
    for (var z = maxZ; z > minZ; z--) { var a = area(b, z, scale, crs); if (a.w <= side && a.h <= side) return z; }
    return minZ;
  }

  // повний план: масштаб, розміри, сітка частин, оцінки
  function plan(b, opt) {
    var src = SOURCES[opt.src] && !SOURCES[opt.src].overlay ? opt.src : 'sat', scale = SOURCES[src].scale || 1, crs = SOURCES[src].crs || 'merc', ovs = (opt.overlays || []).filter(function (k) { return crs !== 'eq' && SOURCES[k] && SOURCES[k].overlay && !SOURCES[k].noExport; }), layers = [src].concat(ovs), side = opt.side || SIZES.mid, fmt = FMT[opt.fmt] ? opt.fmt : 'png';
    if (fmt === 'webp') side = Math.min(side, 16383);
    var natMax = Math.min(19, layers.reduce(function (m, l) { return Math.min(m, SOURCES[l].native || 19); }, 19));
    var cap = layers.reduce(function (m, l) { return Math.min(m, SOURCES[l].maxTiles); }, 1e9), z;
    if (opt.zoom === 'auto') z = fitZoom(b, crs === 'eq' ? 0 : opt.minZoom || 10, Math.min(opt.maxZoom || 19, natMax), side, scale, crs);
    else if (opt.zoom === 'max') { var minZ = crs === 'eq' ? 0 : opt.minZoom || 3; z = minZ; for (var zz = Math.min(opt.maxZoom || 19, natMax); zz >= minZ; zz--) if (area(b, zz, scale, crs).tiles <= cap) { z = zz; break; } } // найбільший масштаб у ліміті плиток цього типу карти
    else z = +opt.zoom;
    var zWant = z; z = Math.min(z, natMax); // вище, ніж є плитки, не качаємо
    var a = area(b, z, scale, crs), g = grid(a.w, a.h, side);
    var polite = layers.some(function (l) { return SOURCES[l].polite; }), k = FMT[fmt].k * layers.reduce(function (m, l) { return Math.max(m, SOURCES[l].bytesPx); }, 0) * (fmt === 'png' && ovs.length ? 1.2 : 1);
    return {
      zClamped: zWant > z ? natMax : 0, src: src, crs: crs, body: bodyOf(src), scale: scale, layers: layers, fmt: fmt, side: side, zoom: z, area: a, grid: g, pieces: g.parts.length,
      pixels: a.w * a.h, tilesUnique: a.tiles, tilesTotal: layers.length * g.parts.reduce(function (s, p) { return s + tilesOf(a, p).length; }, 0),
      partRamBytes: g.pw * g.ph * 4 * 2, // полотно RGBA + буфер кодування (з запасом)
      estBytes: a.w * a.h * k,
      overLimit: a.tiles > cap, maxTiles: cap,
      polite: polite, soft: a.tiles <= cap && layers.some(function (l) { return SOURCES[l].softTiles && a.tiles > SOURCES[l].softTiles; }),
      softTiles: layers.reduce(function (m, l) { return SOURCES[l].softTiles ? Math.min(m, SOURCES[l].softTiles) : m; }, 1e9)
    };
  }

  // назви файлів: map-area_z19.png або map-area_z19_r1c2.png (з вирівнюванням за кількістю)
  function fileName(base, pl, part) {
    var ext = FMT[pl.fmt].ext;
    if (pl.pieces === 1) return base + '_z' + pl.zoom + '.' + ext;
    var rw = String(pl.grid.rows).length, cw = String(pl.grid.cols).length;
    return base + '_z' + pl.zoom + '_r' + String(part.r + 1).padStart(rw, '0') + 'c' + String(part.c + 1).padStart(cw, '0') + '.' + ext;
  }

  function fmtBytes(n) {
    if (n < 1048576) return Math.max(1, Math.round(n / 1024)) + ' КБ';
    if (n < 1073741824) return Math.round(n / 1048576) + ' МБ';
    return (n / 1073741824).toFixed(1).replace('.', ',') + ' ГБ';
  }
  function fmtPx(n) { return n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace('.', ',') + ' Мпкс' : n + ' пкс'; }

  root.ExportCore = { BODIES: BODIES, bodyOf: bodyOf, PROVIDERS: PROVIDERS, KINDS: KINDS, providersList: providersList, kindsOf: kindsOf, layerFor: layerFor, nearestKind: nearestKind, TS: TS, SOURCES: SOURCES, SIZES: SIZES, FMT: FMT, lngToX: lngToX, latToY: latToY, xToLng: xToLng, yToLat: yToLat, normBounds: normBounds, area: area, grid: grid, tilesOf: tilesOf, wrapX: wrapX, tileUrl: tileUrl, fitZoom: fitZoom, plan: plan, fileName: fileName, fmtBytes: fmtBytes, fmtPx: fmtPx };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ExportCore;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
