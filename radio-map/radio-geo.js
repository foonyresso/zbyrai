// Що тут: перевірка координат станцій за країною (рамки країн) без DOM: чи лежить точка в рамці своєї країни; якщо ні, пробуємо поміняти широту й довготу місцями або знак; інакше точка «сумнівна» (ставимо біля центру країни).
// Рамки: Natural Earth (суспільне надбання), вибірка sandstrom/country-bounding-boxes (Unlicense) для 173 країн + власні рамки малих країн, віддалених територій (США, Франція, Нідерланди тощо) і островів. Рамки грубі, тому є запас.
(function (root) {
  var DATA = `AE|United Arab Emirates|51.58,22.5,56.4,26.06
AF|Afghanistan|60.53,29.32,75.16,38.49
AL|Albania|19.3,39.62,21.02,42.69
AM|Armenia|43.58,38.74,46.51,41.25
AO|Angola|11.64,-17.93,24.08,-4.44
AQ|Antarctica|-180.0,-90.0,180.0,-63.27
AR|Argentina|-73.42,-55.25,-53.63,-21.83
AT|Austria|9.48,46.43,16.98,49.04
AU|Australia|113.34,-43.63,153.57,-10.67
AZ|Azerbaijan|44.79,38.27,50.39,41.86
BA|Bosnia and Herzegovina|15.75,42.65,19.6,45.23
BD|Bangladesh|88.08,20.67,92.67,26.45
BE|Belgium|2.51,49.53,6.16,51.48
BF|Burkina Faso|-5.47,9.61,2.18,15.12
BG|Bulgaria|22.38,41.23,28.56,44.23
BI|Burundi|29.02,-4.5,30.75,-2.35
BJ|Benin|0.77,6.14,3.8,12.24
BN|Brunei|114.2,4.01,115.45,5.45
BO|Bolivia|-69.59,-22.87,-57.5,-9.76
BR|Brazil|-73.99,-33.77,-34.73,5.24
BS|Bahamas|-78.98,23.71,-77.0,27.04
BT|Bhutan|88.81,26.72,92.1,28.3
BW|Botswana|19.9,-26.83,29.43,-17.66
BY|Belarus|23.2,51.32,32.69,56.17
BZ|Belize|-89.23,15.89,-88.11,18.5
CA|Canada|-141.0,41.68,-52.65,73.23
CD|Congo (Kinshasa)|12.18,-13.26,31.17,5.26
CF|Central African Republic|14.46,2.27,27.37,11.14
CG|Congo (Brazzaville)|11.09,-5.04,18.45,3.73
CH|Switzerland|6.02,45.78,10.44,47.83
CI|Ivory Coast|-8.6,4.34,-2.56,10.52
CL|Chile|-75.64,-55.61,-66.96,-17.58
CM|Cameroon|8.49,1.73,16.01,12.86
CN|China|73.68,18.2,135.03,53.46
CO|Colombia|-78.99,-4.3,-66.88,12.44
CR|Costa Rica|-85.94,8.23,-82.55,11.22
CU|Cuba|-84.97,19.86,-74.18,23.19
CY|Cyprus|32.26,34.57,34.0,35.17
CZ|Czech Republic|12.24,48.56,18.85,51.12
DE|Germany|5.99,47.3,15.02,54.98
DJ|Djibouti|41.66,10.93,43.32,12.7
DK|Denmark|8.09,54.8,12.69,57.73
DO|Dominican Republic|-71.95,17.6,-68.32,19.88
DZ|Algeria|-8.68,19.06,12.0,37.12
EC|Ecuador|-80.97,-4.96,-75.23,1.38
EE|Estonia|23.34,57.47,28.13,59.61
EG|Egypt|24.7,22.0,36.87,31.59
ER|Eritrea|36.32,12.46,43.08,18.0
ES|Spain|-9.39,35.95,3.04,43.75
ET|Ethiopia|32.95,3.42,47.79,14.96
FI|Finland|20.65,59.85,31.52,70.16
FJ|Fiji|-180.0,-18.29,180.0,-16.02
FK|Falkland Islands|-61.2,-52.3,-57.75,-51.1
FR|France|-5.0,42.5,9.56,51.15
GA|Gabon|8.8,-3.98,14.43,2.33
GB|United Kingdom|-7.57,49.96,1.68,58.64
GE|Georgia|39.96,41.06,46.64,43.55
GH|Ghana|-3.24,4.71,1.06,11.1
GL|Greenland|-73.3,60.04,-12.21,83.65
GM|Gambia|-16.84,13.13,-13.84,13.88
GN|Guinea|-15.13,7.31,-7.83,12.59
GQ|Equatorial Guinea|9.31,1.01,11.29,2.28
GR|Greece|20.15,34.92,26.6,41.83
GT|Guatemala|-92.23,13.74,-88.23,17.82
GW|Guinea Bissau|-16.68,11.04,-13.7,12.63
GY|Guyana|-61.41,1.27,-56.54,8.37
HN|Honduras|-89.35,12.98,-83.15,16.01
HR|Croatia|13.66,42.48,19.39,46.5
HT|Haiti|-74.46,18.03,-71.62,19.92
HU|Hungary|16.2,45.76,22.71,48.62
ID|Indonesia|95.29,-10.36,141.03,5.48
IE|Ireland|-9.98,51.67,-6.03,55.13
IL|Israel|34.27,29.5,35.84,33.28
IN|India|68.18,7.97,97.4,35.49
IQ|Iraq|38.79,29.1,48.57,37.39
IR|Iran|44.11,25.08,63.32,39.71
IS|Iceland|-24.33,63.5,-13.61,66.53
IT|Italy|6.75,36.62,18.48,47.12
JM|Jamaica|-78.34,17.7,-76.2,18.52
JO|Jordan|34.92,29.2,39.2,33.38
JP|Japan|129.41,31.03,145.54,45.55
KE|Kenya|33.89,-4.68,41.86,5.51
KG|Kyrgyzstan|69.46,39.28,80.26,43.3
KH|Cambodia|102.35,10.49,107.61,14.57
KP|North Korea|124.27,37.67,130.78,42.99
KR|South Korea|126.12,34.39,129.47,38.61
KW|Kuwait|46.57,28.53,48.42,30.06
KZ|Kazakhstan|46.47,40.66,87.36,55.39
LA|Laos|100.12,13.88,107.56,22.46
LB|Lebanon|35.13,33.09,36.61,34.64
LK|Sri Lanka|79.7,5.97,81.79,9.82
LR|Liberia|-11.44,4.36,-7.54,8.54
LS|Lesotho|27.0,-30.65,29.33,-28.65
LT|Lithuania|21.06,53.91,26.59,56.37
LU|Luxembourg|5.67,49.44,6.24,50.13
LV|Latvia|21.06,55.62,28.18,57.97
LY|Libya|9.32,19.58,25.16,33.14
MA|Morocco|-17.02,21.42,-1.12,35.76
MD|Moldova|26.62,45.49,30.02,48.47
ME|Montenegro|18.45,41.88,20.34,43.52
MG|Madagascar|43.25,-25.6,50.48,-12.04
MK|Macedonia|20.46,40.84,22.95,42.32
ML|Mali|-12.17,10.1,4.27,24.97
MM|Myanmar|92.3,9.93,101.18,28.34
MN|Mongolia|87.75,41.6,119.77,52.05
MR|Mauritania|-17.06,14.62,-4.92,27.4
MW|Malawi|32.69,-16.8,35.77,-9.23
MX|Mexico|-117.13,14.54,-86.81,32.72
MY|Malaysia|100.09,0.77,119.18,6.93
MZ|Mozambique|30.18,-26.74,40.78,-10.32
NA|Namibia|11.73,-29.05,25.08,-16.94
NC|New Caledonia|164.03,-22.4,167.12,-20.11
NE|Niger|0.3,11.66,15.9,23.47
NG|Nigeria|2.69,4.24,14.58,13.87
NI|Nicaragua|-87.67,10.73,-83.15,15.02
NL|Netherlands|3.31,50.8,7.09,53.51
NO|Norway|4.99,58.08,31.29,70.92
NP|Nepal|80.09,26.4,88.17,30.42
NZ|New Zealand|166.51,-46.64,178.52,-34.45
OM|Oman|52.0,16.65,59.81,26.4
PA|Panama|-82.97,7.22,-77.24,9.61
PE|Peru|-81.41,-18.35,-68.67,-0.06
PG|Papua New Guinea|141.0,-10.65,156.02,-2.5
PH|Philippines|117.17,5.58,126.54,18.51
PK|Pakistan|60.87,23.69,77.84,37.13
PL|Poland|14.07,49.03,24.03,54.85
PR|Puerto Rico|-67.24,17.95,-65.59,18.52
PS|West Bank|34.93,31.35,35.55,32.53
PT|Portugal|-9.53,36.84,-6.39,42.28
PY|Paraguay|-62.69,-27.55,-54.29,-19.34
QA|Qatar|50.74,24.56,51.61,26.11
RO|Romania|20.22,43.69,29.63,48.22
RS|Serbia|18.83,42.25,22.99,46.17
RU|Russia|-180.0,41.15,180.0,81.25
RW|Rwanda|29.02,-2.92,30.82,-1.13
SA|Saudi Arabia|34.63,16.35,55.67,32.16
SB|Solomon Islands|156.49,-10.83,162.4,-6.6
SD|Sudan|21.94,8.62,38.41,22.0
SE|Sweden|11.03,55.36,23.9,69.11
SI|Slovenia|13.7,45.45,16.56,46.85
SK|Slovakia|16.88,47.76,22.56,49.57
SL|Sierra Leone|-13.25,6.79,-10.23,10.05
SN|Senegal|-17.63,12.33,-11.47,16.6
SO|Somalia|40.98,-1.68,51.13,12.02
SR|Suriname|-58.04,1.82,-53.96,6.03
SS|South Sudan|23.89,3.51,35.3,12.25
SV|El Salvador|-90.1,13.15,-87.72,14.42
SY|Syria|35.7,32.31,42.35,37.23
SZ|Swaziland|30.68,-27.29,32.07,-25.66
TD|Chad|13.54,7.42,23.89,23.41
TF|French Southern Territories|68.72,-49.78,70.56,-48.63
TG|Togo|-0.05,5.93,1.87,11.02
TH|Thailand|97.38,5.69,105.59,20.42
TJ|Tajikistan|67.44,36.74,74.98,40.96
TL|East Timor|124.97,-9.39,127.34,-8.27
TM|Turkmenistan|52.5,35.27,66.55,42.75
TN|Tunisia|7.52,30.31,11.49,37.35
TR|Turkey|26.04,35.82,44.79,42.14
TT|Trinidad and Tobago|-61.95,10.0,-60.9,10.89
TW|Taiwan|120.11,21.97,121.95,25.3
TZ|Tanzania|29.34,-11.72,40.32,-0.95
UA|Ukraine|22.09,44.36,40.08,52.34
UG|Uganda|29.58,-1.44,35.04,4.25
US|United States|-125.0,25.0,-66.96,49.5
UY|Uruguay|-58.43,-34.95,-53.21,-30.11
UZ|Uzbekistan|55.93,37.14,73.06,45.59
VE|Venezuela|-73.3,0.72,-59.76,12.16
VN|Vietnam|102.17,8.6,109.34,23.35
VU|Vanuatu|166.63,-16.6,167.84,-14.63
YE|Yemen|42.6,12.59,53.11,19.0
ZA|South Africa|16.34,-34.82,32.83,-22.09
ZM|Zambia|21.89,-17.96,33.49,-8.24
ZW|Zimbabwe|25.26,-22.27,32.85,-15.51
AD|Andorra|1.40,42.42,1.79,42.66
AG|Antigua and Barbuda|-62.4,16.9,-61.6,17.8
AI|Anguilla|-63.2,18.1,-62.9,18.3
AS|American Samoa|-171,-14.6,-168,-14.1
AW|Aruba|-70.1,12.4,-69.85,12.65
AX|Aland Islands|19.5,59.8,21.2,60.5
BB|Barbados|-59.7,13,-59.4,13.35
BH|Bahrain|50.3,25.5,50.9,26.4
BL|Saint Barthelemy|-63,17.8,-62.7,18.0
BM|Bermuda|-65,32.2,-64.6,32.45
BQ|Bonaire|-68.5,12.0,-68.1,12.4
CK|Cook Islands|-160,-22,-157,-18.8
CV|Cape Verde|-25.4,14.7,-22.6,17.3
CW|Curacao|-69.2,12,-68.7,12.4
DM|Dominica|-61.5,15.15,-61.2,15.65
EH|Western Sahara|-17.2,20.7,-8.7,27.7
FM|Micronesia|137,5,164,10.2
FO|Faroe Islands|-7.8,61.3,-6.2,62.4
GD|Grenada|-61.85,11.9,-61.55,12.3
GF|French Guiana|-55,2,-51.5,6
GG|Guernsey|-2.7,49.4,-2.5,49.55
GI|Gibraltar|-5.4,36.1,-5.3,36.2
GP|Guadeloupe|-62,15.8,-61,16.6
GU|Guam|144.6,13.2,145,13.7
HK|Hong Kong|113.8,22.1,114.5,22.6
IM|Isle of Man|-4.9,54,-4.3,54.5
JE|Jersey|-2.3,49.1,-2.0,49.3
KI|Kiribati|-180,-12,180,5
KM|Comoros|43.2,-12.5,44.6,-11.3
KN|Saint Kitts and Nevis|-63,17.1,-62.5,17.45
KY|Cayman Islands|-81.5,19.2,-79.7,19.8
LC|Saint Lucia|-61.1,13.7,-60.8,14.15
LI|Liechtenstein|9.47,47.04,9.64,47.27
MC|Monaco|7.4,43.72,7.45,43.76
MF|Saint Martin|-63.2,18,-62.95,18.15
MH|Marshall Islands|160,4.5,172.5,14.8
MO|Macao|113.5,22.1,113.6,22.22
MP|Northern Mariana Islands|144.8,14,146.1,20.6
MQ|Martinique|-61.3,14.35,-60.8,14.9
MS|Montserrat|-62.3,16.6,-62.1,16.85
MT|Malta|14.1,35.75,14.6,36.1
MU|Mauritius|57.2,-20.6,63.6,-10.3
MV|Maldives|72.6,-0.8,73.8,7.2
NR|Nauru|166.9,-0.6,167,-0.5
NU|Niue|-170,-19.2,-169.7,-18.9
PF|French Polynesia|-155,-28,-134,-7
PM|Saint Pierre and Miquelon|-56.5,46.7,-56.1,47.15
PW|Palau|131,2.7,134.8,8.2
RE|Reunion|55.2,-21.4,55.9,-20.8
SC|Seychelles|46,-10.5,56,-3.5
SG|Singapore|103.6,1.15,104.1,1.5
SM|San Marino|12.4,43.89,12.52,43.99
ST|Sao Tome and Principe|6.4,0,7.5,1.8
SX|Sint Maarten|-63.15,18,-62.95,18.1
TC|Turks and Caicos Islands|-72.5,21,-71,22
TO|Tonga|-176.3,-22.4,-173.7,-15.5
TV|Tuvalu|176,-10.9,179.9,-5.6
VA|Vatican City|12.44,41.9,12.46,41.91
VC|Saint Vincent and the Grenadines|-61.5,12.5,-61.1,13.4
VG|British Virgin Islands|-64.8,18.3,-64.2,18.8
VI|US Virgin Islands|-65.1,17.6,-64.5,18.5
WS|Samoa|-172.9,-14.1,-171.4,-13.4
XK|Kosovo|20,41.85,21.85,43.3
YT|Mayotte|44.9,-13.1,45.4,-12.6
AU||105.5,-10.7,106,-10.3
AU||96.7,-12.3,97,-12
AU||159,-31.7,159.2,-31.4
BR||-32.5,-4,-32.3,-3.8
BR||-29.4,-20.6,-28.7,-20.4
CL||-110,-27.3,-109,-27
DK||-7.8,61.3,-6.2,62.4
DK||-73.3,60.04,-12.21,83.65
EC||-92,-1.5,-89,1.8
ES||-18.3,27.5,-13.3,29.5
ES||-5.4,35.8,-2.9,35.95
FR||-55,2,-51.5,6
FR||-62,14.3,-60.8,16.6
FR||55.2,-21.5,55.9,-20.8
FR||44.9,-13.1,45.4,-12.6
FR||-155,-28,-134,-7
FR||163.5,-23,168.2,-19.5
FR||-63.2,17.8,-62.7,18.2
FR||-56.5,46.7,-56.1,47.15
FR||-178.3,-14.4,-176,-13
GB||-61.5,-52.5,-57.5,-51
GB||-6,-16.1,-5.6,-15.9
GB||-5.4,36.1,-5.3,36.2
GB||-2.7,49.1,-2.0,49.6
GB||-4.9,54,-4.3,54.5
GB||-65,32.2,-64.6,32.45
GB||-81.5,19.2,-79.7,19.8
GB||-64.8,18.3,-64.2,18.8
IN||92,6,94.5,14
JP||141,26,142.5,27.5
MX||-118.5,28.8,-118.2,29.2
NL||-70.3,12,-62.9,18.1
NO||10,76,34,81
NO||-9.2,70.8,-7.8,71.2
NZ||-177,-44.5,-175.5,-43.5
NZ||-178.5,-31.6,-177,-28.5
PT||-31.5,36.8,-24.9,39.8
PT||-17.3,32.3,-16.2,33.2
US||-170,51,-129,72
US||-161,18.5,-154,22.5
US||-68,17.5,-64,18.7
US||144.6,13.2,146.1,20.6
US||-171,-14.6,-168,-14.1`;
  var BOX = {}, NAME = {};
  function nm(s) { return String(s || '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  DATA.split('\n').forEach(function (l) {
    var p = l.split('|'), cc = p[0], b = p[2].split(',').map(Number);
    (BOX[cc] || (BOX[cc] = [])).push(b);
    if (p[1]) NAME[nm(p[1])] = cc;
  });
  // поширені інші назви країн у базі
  var ALIAS = { 'united states of america': 'US', 'usa': 'US', 'united states': 'US', 'uk': 'GB', 'great britain': 'GB', 'england': 'GB', 'scotland': 'GB', 'wales': 'GB', 'northern ireland': 'GB',
    'russian federation': 'RU', 'czechia': 'CZ', 'czech republic': 'CZ', 'republic of korea': 'KR', 'south korea': 'KR', 'korea republic of': 'KR', 'netherlands': 'NL', 'holland': 'NL',
    'turkiye': 'TR', 'ivory coast': 'CI', 'cote d ivoire': 'CI', 'viet nam': 'VN', 'myanmar': 'MM', 'burma': 'MM', 'macedonia': 'MK', 'north macedonia': 'MK', 'swaziland': 'SZ', 'eswatini': 'SZ',
    'hong kong': 'HK', 'macau': 'MO', 'uae': 'AE', 'iran': 'IR', 'syria': 'SY', 'laos': 'LA', 'moldova': 'MD', 'bolivia': 'BO', 'venezuela': 'VE', 'tanzania': 'TZ', 'brunei': 'BN', 'palestine': 'PS' };
  var M = 1; // запас рамки, градуси

  function inBoxes(cc, lat, lng) {
    var bs = BOX[cc]; if (!bs) return false;
    for (var i = 0; i < bs.length; i++) { var b = bs[i], m = Math.max(M, Math.min(b[2] - b[0], b[3] - b[1]) * 0.03); if (lng >= b[0] - m && lng <= b[2] + m && lat >= b[1] - m && lat <= b[3] + m) return true; }
    return false;
  }
  // код країни: з countrycode, якщо відомий, інакше за назвою країни
  function resolve(cc, country) {
    cc = String(cc || '').toUpperCase();
    if (BOX[cc]) return cc;
    var n = nm(country); return ALIAS[n] || NAME[n] || '';
  }
  function hash(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  // перевірка точки: повертає { lat, lng, g } де g: 0 ок або країна невідома, 1 поміняли широту й довготу, 2 виправили знак, 3 сумнівна (біля центру країни), 4 відкинута
  function fix(id, cc0, country, lat, lng) {
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (Math.abs(lat) < 0.5 && Math.abs(lng) < 0.5)) return { lat: lat, lng: lng, g: 4 };
    var cc = resolve(cc0, country);
    if (!cc) return { lat: lat, lng: lng, g: 0 };
    if (inBoxes(cc, lat, lng)) return { lat: lat, lng: lng, g: 0 };
    var tries = [[lng, lat, 1], [-lat, lng, 2], [lat, -lng, 2], [-lat, -lng, 2], [-lng, lat, 2], [lng, -lat, 2], [-lng, -lat, 2]];
    for (var i = 0; i < tries.length; i++) { var t = tries[i]; if (Math.abs(t[0]) <= 90 && Math.abs(t[1]) <= 180 && inBoxes(cc, t[0], t[1])) return { lat: t[0], lng: t[1], g: t[2] }; }
    // не збіглось: біля центру головної рамки країни з невеликим розкидом, щоб точки не злипались
    var b = BOX[cc][0], h = hash(String(id)), a = (h % 3600) / 3600 * 6.2832, r = ((h >>> 12) % 1000) / 1000, sp = Math.min(1.2, Math.min(b[2] - b[0], b[3] - b[1]) * 0.08);
    return { lat: (b[1] + b[3]) / 2 + Math.sin(a) * r * sp, lng: (b[0] + b[2]) / 2 + Math.cos(a) * r * sp, g: 3 };
  }
  root.RadioGeo = { fix: fix, resolve: resolve, inBoxes: inBoxes, BOX: BOX };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.RadioGeo;
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : globalThis));
