// Seed resort catalogue. Source: snowstash.com, 161 Alpine resorts from its Sanity CMS
// (project 4qa68ipr, dataset production; resort docs updated 2026-11-25, snapshot taken
// 2026-12-21), plus 13 hand-added Magic Pass rows.
//
// Filter: location.country in CH/FR/IT/AT/DE/LI, lat 43.8-48.3, lon 5.8-16.6 (Alps), minus
// the non-Alpine outliers snowstash also lists inside that box: the Apennines (Abetone,
// Cimone) and the Black Forest (Feldberg, Todtnauberg, Muenstertal-Wieden, Belchen).
//
// Fields: lat/lon are snowstash's own coordinates (resort point, EPSG:4326); baseM/peakM are
// snowstash's elevation.base/summit in metres. Names are snowstash's, with zero-width
// characters stripped; slug fixes: evolne -> evolene, alpe-d'huez -> alpe-d-huez, and the
// name fix 'St. Anton am Alberg' -> 'St. Anton am Arlberg'. region is empty: snowstash has
// no admin region (canton/department).
// Nothing here has been reviewed by hand yet -- treat coordinates and elevations as
// third-party data, not ground truth.
//
// Seeding is additive only -- ensureResorts() inserts missing slugs and never touches or
// deletes a row.
//
// Scope rule: whole Alps; a resort earns a row when it is a
// plausible powder target in the Alps, not when it is famous. No drive times.

const SEED_NOTES = 'snowstash 2026-11-25, unreviewed';

const RESORTS = [
  // Switzerland
  { slug: 'adelboden-lenk', name: 'Adelboden/Lenk', region: '', country: 'CH', lat: 46.4715, lon: 7.5183, baseM: 1260, peakM: 2200 },
  { slug: 'aletsch-arena', name: 'Aletsch Arena', region: '', country: 'CH', lat: 46.4022, lon: 8.0727, baseM: 1845, peakM: 2869 },
  { slug: 'andermatt', name: 'Andermatt', region: '', country: 'CH', lat: 46.6747, lon: 8.6422, baseM: 1444, peakM: 2961 },
  { slug: 'anzere', name: 'Anzère', region: '', country: 'CH', lat: 46.3131, lon: 7.3910, baseM: 1516, peakM: 2420 },
  { slug: 'arolla', name: 'Arolla', region: '', country: 'CH', lat: 46.0280, lon: 7.4760, baseM: 1982, peakM: 2880 },
  { slug: 'arosa-lenzerheide', name: 'Arosa Lenzerheide', region: '', country: 'CH', lat: 46.7672, lon: 9.6215, baseM: 1229, peakM: 2865 },
  { slug: 'betelberg', name: 'Betelberg', region: '', country: 'CH', lat: 46.4413, lon: 7.4101, baseM: 1083, peakM: 2001 },
  { slug: 'blatten-belalp', name: 'Blatten Belalp', region: '', country: 'CH', lat: 46.3954, lon: 7.9631, baseM: 1322, peakM: 3118 },
  { slug: 'brigels', name: 'Brigels (Waltensburg/Andiast)', region: '', country: 'CH', lat: 46.8070, lon: 9.0611, baseM: 1102, peakM: 2418 },
  { slug: 'chaeserrugg-unterwasser', name: 'Chäserrugg - Unterwasser (Toggenburg)', region: '', country: 'CH', lat: 47.1554, lon: 9.3129, baseM: 900, peakM: 2262 },
  { slug: 'corvatsch', name: 'Corvatsch', region: '', country: 'CH', lat: 46.4167, lon: 9.8167, baseM: 1797, peakM: 3303 },
  { slug: 'crans-montana', name: 'Crans Montana', region: '', country: 'CH', lat: 46.3167, lon: 7.4667, baseM: 1510, peakM: 2927 },
  { slug: 'davos', name: 'Davos', region: '', country: 'CH', lat: 46.7947, lon: 9.8328, baseM: 810, peakM: 2844 },
  { slug: 'diavolezza', name: 'Diavolezza', region: '', country: 'CH', lat: 46.4097, lon: 9.9675, baseM: 2093, peakM: 3006 },
  { slug: 'disentis', name: 'Disentis', region: '', country: 'CH', lat: 46.7091, lon: 8.7933, baseM: 1227, peakM: 2833 },
  { slug: 'elm-im-sernftal', name: 'Elm im Sernftal', region: '', country: 'CH', lat: 46.9260, lon: 9.1494, baseM: 1020, peakM: 2105 },
  { slug: 'evolene', name: 'Evolène', region: '', country: 'CH', lat: 46.1061, lon: 7.4736, baseM: 1404, peakM: 2632 },
  { slug: 'flumserberg', name: 'Flumserberg', region: '', country: 'CH', lat: 47.0843, lon: 9.2813, baseM: 665, peakM: 2222 },
  { slug: 'glacier-3000', name: 'Glacier 3000', region: '', country: 'CH', lat: 46.3333, lon: 7.2000, baseM: 1350, peakM: 3016 },
  { slug: 'grimentz-zinal', name: 'Grimentz/Zinal', region: '', country: 'CH', lat: 46.1840, lon: 7.5483, baseM: 1570, peakM: 2900 },
  { slug: 'grindelwald', name: 'Grindelwald', region: '', country: 'CH', lat: 46.6074, lon: 7.9524, baseM: 796, peakM: 2400 },
  { slug: 'grachen', name: 'Grächen', region: '', country: 'CH', lat: 46.2057, lon: 7.8696, baseM: 1619, peakM: 2864 },
  { slug: 'gstaad', name: 'Gstaad', region: '', country: 'CH', lat: 46.4523, lon: 7.2128, baseM: 948, peakM: 2011 },
  { slug: 'hoch-ybrig', name: 'Hoch-Ybrig', region: '', country: 'CH', lat: 47.0135, lon: 8.7887, baseM: 1040, peakM: 1831 },
  { slug: 'klewenalp-stockhutte', name: 'Klewenalp Stockhütte', region: '', country: 'CH', lat: 46.9400, lon: 8.4754, baseM: 1199, peakM: 1938 },
  { slug: 'laax', name: 'LAAX', region: '', country: 'CH', lat: 46.8333, lon: 9.2667, baseM: 1100, peakM: 3018 },
  { slug: 'lauchernalp', name: 'Lauchernalp', region: '', country: 'CH', lat: 46.4156, lon: 7.7734, baseM: 1403, peakM: 3091 },
  { slug: 'les-diablerets', name: 'Les Diablerets', region: '', country: 'CH', lat: 46.3312, lon: 7.1327, baseM: 1224, peakM: 2120 },
  { slug: 'les-mosses', name: 'Les Mosses', region: '', country: 'CH', lat: 46.3626, lon: 7.0041, baseM: 1379, peakM: 1874 },
  { slug: 'les-portes-du-soleil', name: 'Les Portes du Soleil', region: '', country: 'CH', lat: 46.2077, lon: 6.8071, baseM: 985, peakM: 2254 },
  { slug: 'leukerbad', name: 'Leukerbad', region: '', country: 'CH', lat: 46.3744, lon: 7.6625, baseM: 1411, peakM: 2610 },
  { slug: 'leysin', name: 'Leysin', region: '', country: 'CH', lat: 46.3594, lon: 7.0028, baseM: 1250, peakM: 2198 },
  { slug: 'meiringen-hasliberg', name: 'Meiringen-Hasliberg', region: '', country: 'CH', lat: 46.7497, lon: 8.2378, baseM: 1065, peakM: 2433 },
  { slug: 'melchsee-frutt', name: 'Melchsee-Frutt', region: '', country: 'CH', lat: 46.7869, lon: 8.2796, baseM: 1080, peakM: 2255 },
  { slug: 'mythenregion', name: 'Mythenregion', region: '', country: 'CH', lat: 47.0207, lon: 8.7037, baseM: 1070, peakM: 1593 },
  { slug: 'murren-schilthorn', name: 'Mürren Schilthorn', region: '', country: 'CH', lat: 46.5616, lon: 7.8575, baseM: 796, peakM: 2970 },
  { slug: 'obersaxen-mundaun', name: 'Obersaxen Mundaun', region: '', country: 'CH', lat: 46.7235, lon: 9.0692, baseM: 1201, peakM: 2310 },
  { slug: 'pizol-bad-ragaz', name: 'Pizol Bad Ragaz', region: '', country: 'CH', lat: 46.9794, lon: 9.4277, baseM: 509, peakM: 2250 },
  { slug: 'saas-fee', name: 'Saas Fee', region: '', country: 'CH', lat: 46.1083, lon: 7.9283, baseM: 1800, peakM: 3573 },
  { slug: 'saint-luc-anniviers', name: 'Saint Luc (Anniviers)', region: '', country: 'CH', lat: 46.2401, lon: 7.6234, baseM: 1680, peakM: 2980 },
  { slug: 'samnaun-silvretta-arena', name: 'Samnaun - Silvretta Arena', region: '', country: 'CH', lat: 46.9666, lon: 10.3292, baseM: 1360, peakM: 2872 },
  { slug: 'savognin', name: 'Savognin', region: '', country: 'CH', lat: 46.5861, lon: 9.5544, baseM: 1168, peakM: 2713 },
  { slug: 'scuol', name: 'Scuol', region: '', country: 'CH', lat: 46.8177, lon: 10.2626, baseM: 1250, peakM: 2785 },
  { slug: 'st-moritz', name: 'St Moritz - Corviglia', region: '', country: 'CH', lat: 46.5049, lon: 9.8067, baseM: 1735, peakM: 3057 },
  { slug: 'stoos', name: 'Stoos Ski Resort', region: '', country: 'CH', lat: 46.9749, lon: 8.6659, baseM: 1300, peakM: 1935 },
  { slug: 'sorenberg', name: 'Sörenberg', region: '', country: 'CH', lat: 46.7953, lon: 8.0067, baseM: 1110, peakM: 2298 },
  { slug: 'titlis-engelberg', name: 'Titlis Engelberg', region: '', country: 'CH', lat: 46.7731, lon: 8.4241, baseM: 1003, peakM: 3020 },
  { slug: 'verbier', name: 'Verbier 4 Vallées', region: '', country: 'CH', lat: 46.0972, lon: 7.2741, baseM: 1350, peakM: 3300 },
  { slug: 'zermatt', name: 'Zermatt', region: '', country: 'CH', lat: 45.9567, lon: 7.7325, baseM: 1562, peakM: 3899 },

  // France
  { slug: 'alpe-d-huez', name: "Alpe d'Huez", region: '', country: 'FR', lat: 45.1184, lon: 6.1122, baseM: 1125, peakM: 3330 },
  { slug: 'auron', name: 'Auron', region: '', country: 'FR', lat: 44.2154, lon: 6.9214, baseM: 1600, peakM: 2450 },
  { slug: 'bernex', name: 'Bernex', region: '', country: 'FR', lat: 46.36195, lon: 6.67789, baseM: 1100, peakM: 2000 },
  { slug: 'grands-montets-chamonix', name: 'Grands Montets (Chamonix)', region: '', country: 'FR', lat: 45.9636, lon: 6.9396, baseM: 1252, peakM: 2765 },
  { slug: 'hirmentaz', name: 'Hirmentaz', region: '', country: 'FR', lat: 46.24592, lon: 6.50578, baseM: 1050, peakM: 1650 },
  { slug: 'isola-2000', name: 'Isola 2000', region: '', country: 'FR', lat: 44.1855, lon: 7.1576, baseM: 1800, peakM: 2603 },
  { slug: 'jura-sur-leman', name: 'Jura-sur-Léman (Transfrontalier)', region: '', country: 'FR', lat: 46.4406, lon: 6.0828, baseM: 1090, peakM: 1678 },
  { slug: 'la-clusaz', name: 'La Clusaz', region: '', country: 'FR', lat: 45.9034, lon: 6.4306, baseM: 1050, peakM: 2485 },
  { slug: 'la-plagne', name: 'La Plagne', region: '', country: 'FR', lat: 45.4936, lon: 6.7360, baseM: 1207, peakM: 3167 },
  { slug: 'le-grand-bornand', name: 'Le Grand-Bornand', region: '', country: 'FR', lat: 45.9422, lon: 6.4289, baseM: 1000, peakM: 2100 },
  { slug: 'le-grand-massif', name: 'Le Grand Massif', region: '', country: 'FR', lat: 46.0337, lon: 6.6979, baseM: 697, peakM: 2480 },
  { slug: 'les-2-alpes', name: 'Les 2 Alpes', region: '', country: 'FR', lat: 44.9981, lon: 6.2041, baseM: 1280, peakM: 3523 },
  { slug: 'les-arcs', name: 'Les Arcs', region: '', country: 'FR', lat: 45.5606, lon: 6.8184, baseM: 1200, peakM: 3226 },
  { slug: 'les-haberes', name: 'Les Habères', region: '', country: 'FR', lat: 46.2520, lon: 6.5120, baseM: 1000, peakM: 1650 },
  { slug: 'massif-des-brasses', name: 'Massif des Brasses', region: '', country: 'FR', lat: 46.1467, lon: 6.4078, baseM: 900, peakM: 1500 },
  { slug: 'megve-saint-gervais', name: 'Megève / Saint-Gervais', region: '', country: 'FR', lat: 45.8465, lon: 6.6765, baseM: 850, peakM: 2353 },
  { slug: 'metabief', name: 'Métabief', region: '', country: 'FR', lat: 46.7730, lon: 6.3510, baseM: 900, peakM: 1420 },
  { slug: 'monts-jura', name: 'Monts Jura', region: '', country: 'FR', lat: 46.3666, lon: 5.9966, baseM: 900, peakM: 1680 },
  { slug: 'morzine', name: 'Morzine', region: '', country: 'FR', lat: 46.1386, lon: 6.6963, baseM: 950, peakM: 2000 },
  { slug: 'praz-de-lys-sommand', name: 'Praz de Lys - Sommand', region: '', country: 'FR', lat: 46.1550, lon: 6.5800, baseM: 1450, peakM: 2000 },
  { slug: 'serre-chevalier', name: 'Serre Chevalier', region: '', country: 'FR', lat: 44.9107, lon: 6.5500, baseM: 1200, peakM: 2800 },
  { slug: 'thollon-les-memises', name: 'Thollon-les-Mémises', region: '', country: 'FR', lat: 46.3897, lon: 6.7140, baseM: 1000, peakM: 1800 },
  { slug: 'tignes', name: 'Tignes', region: '', country: 'FR', lat: 45.4513, lon: 6.8974, baseM: 1550, peakM: 3456 },
  { slug: 'val-disere', name: "Val d'Isère", region: '', country: 'FR', lat: 45.4456, lon: 6.9503, baseM: 1850, peakM: 3204 },
  { slug: 'valberg-beuil-les-launes', name: 'Valberg / Beuil les Launes', region: '', country: 'FR', lat: 44.0954, lon: 6.9312, baseM: 1412, peakM: 2020 },

  // Austria
  { slug: 'axamer-lizum', name: 'Axamer Lizum', region: '', country: 'AT', lat: 47.1830, lon: 11.2812, baseM: 1560, peakM: 2340 },
  { slug: 'dachstein-west', name: 'Dachstein West', region: '', country: 'AT', lat: 47.5674, lon: 13.4794, baseM: 745, peakM: 1617 },
  { slug: 'galtur', name: 'Galtur Ski Resort', region: '', country: 'AT', lat: 46.9604, lon: 10.1397, baseM: 1600, peakM: 2300 },
  { slug: 'gastein', name: 'Gastein', region: '', country: 'AT', lat: 47.1117, lon: 13.0990, baseM: 860, peakM: 2300 },
  { slug: 'golm', name: 'Golm Ski Resort', region: '', country: 'AT', lat: 47.0703, lon: 9.8609, baseM: 650, peakM: 2100 },
  { slug: 'hintertux-glacier', name: 'Hintertux Glacier', region: '', country: 'AT', lat: 47.0667, lon: 11.6667, baseM: 1500, peakM: 3250 },
  { slug: 'hochkoenig', name: 'Hochkönig', region: '', country: 'AT', lat: 47.3695, lon: 13.0190, baseM: 800, peakM: 1900 },
  { slug: 'hochzeiger', name: 'Hochzeiger', region: '', country: 'AT', lat: 47.1605, lon: 10.7879, baseM: 1450, peakM: 2488 },
  { slug: 'hochzillertal', name: 'Hochzillertal / Hochfügen', region: '', country: 'AT', lat: 47.2654, lon: 11.8173, baseM: 600, peakM: 2378 },
  { slug: 'ischgl', name: 'Ischgl', region: '', country: 'AT', lat: 46.9629, lon: 10.3186, baseM: 1360, peakM: 2872 },
  { slug: 'kaunertal-glacier', name: 'Kaunertal Glacier', region: '', country: 'AT', lat: 46.8514, lon: 10.7063, baseM: 2150, peakM: 3113 },
  { slug: 'kitzbuhel', name: 'Kitzski / Kitzbühel', region: '', country: 'AT', lat: 47.4177, lon: 12.3588, baseM: 800, peakM: 2000 },
  { slug: 'kitzsteinhorn', name: 'Kitzsteinhorn Resort', region: '', country: 'AT', lat: 47.2007, lon: 12.6812, baseM: 766, peakM: 3028 },
  { slug: 'kuhtai', name: 'Kühtai', region: '', country: 'AT', lat: 47.2223, lon: 11.0245, baseM: 1938, peakM: 2520 },
  { slug: 'mayrhofen', name: 'Mayrhofen', region: '', country: 'AT', lat: 47.1739, lon: 11.8120, baseM: 630, peakM: 2500 },
  { slug: 'moelltaler-glacier', name: 'Mölltaler Glacier', region: '', country: 'AT', lat: 47.0342, lon: 13.0086, baseM: 2108, peakM: 3122 },
  { slug: 'obergurgl-hochgurgl', name: 'Obergurgl-Hochgurgl', region: '', country: 'AT', lat: 46.8584, lon: 11.0467, baseM: 1793, peakM: 3030 },
  { slug: 'obertauern', name: 'Obertauern', region: '', country: 'AT', lat: 47.2654, lon: 13.5496, baseM: 1630, peakM: 2313 },
  { slug: 'pitztal-glacier', name: 'Pitztal Glacier', region: '', country: 'AT', lat: 46.9147, lon: 10.8618, baseM: 2685, peakM: 3440 },
  { slug: 'saalbach-hinterglemm', name: 'Saalbach-Hinterglemm', region: '', country: 'AT', lat: 47.3598, lon: 12.5694, baseM: 830, peakM: 2096 },
  { slug: 'schladming-dachstein', name: 'Schladming Dachstein', region: '', country: 'AT', lat: 47.3727, lon: 13.7221, baseM: 728, peakM: 2015 },
  { slug: 'serfaus-fiss-ladis', name: 'Serfaus / Fiss / Ladis', region: '', country: 'AT', lat: 47.0377, lon: 10.5643, baseM: 1200, peakM: 2828 },
  { slug: 'silvretta-montafon', name: 'Silvretta Montafon', region: '', country: 'AT', lat: 47.0654, lon: 9.9889, baseM: 700, peakM: 2430 },
  { slug: 'skiwelt-wilder-kaiser-brixental', name: 'SkiWelt Wilder (Kaiser-Brixental)', region: '', country: 'AT', lat: 47.4820, lon: 12.2507, baseM: 620, peakM: 1869 },
  { slug: 'snow-space-salzburg', name: 'Snow Space Salzburg', region: '', country: 'AT', lat: 47.3262, lon: 13.3464, baseM: 740, peakM: 1980 },
  { slug: 'st-anton', name: 'St. Anton am Arlberg', region: '', country: 'AT', lat: 47.1472, lon: 10.2095, baseM: 1304, peakM: 2811 },
  { slug: 'stubai', name: 'Stubai', region: '', country: 'AT', lat: 46.9869, lon: 11.1153, baseM: 1697, peakM: 3212 },
  { slug: 'solden', name: 'Sölden', region: '', country: 'AT', lat: 46.9552, lon: 10.9416, baseM: 1350, peakM: 3340 },
  { slug: 'zell-am-see', name: 'Zell Am See', region: '', country: 'AT', lat: 47.3292, lon: 12.7372, baseM: 760, peakM: 2000 },
  { slug: 'zillertal-arena', name: 'Zillertal Arena', region: '', country: 'AT', lat: 47.2534, lon: 11.9771, baseM: 580, peakM: 2500 },

  // Italy
  { slug: '3-zinnen-dolomites', name: '3 Zinnen Dolomites', region: '', country: 'IT', lat: 46.7170, lon: 12.3619, baseM: 1130, peakM: 2200 },
  { slug: 'alpe-di-siusi', name: 'Alpe di Siusi (Seiser Alm)', region: '', country: 'IT', lat: 46.5369, lon: 11.6667, baseM: 1227, peakM: 2220 },
  { slug: 'alta-badia', name: 'Alta Badia', region: '', country: 'IT', lat: 46.5647, lon: 11.9102, baseM: 1324, peakM: 2778 },
  { slug: 'aprica', name: 'Aprica', region: '', country: 'IT', lat: 46.1288, lon: 10.1645, baseM: 1162, peakM: 2270 },
  { slug: 'arabba-marmolada', name: 'Arabba Marmolada', region: '', country: 'IT', lat: 46.4731, lon: 11.8683, baseM: 1446, peakM: 3269 },
  { slug: 'bardonecchia', name: 'Bardonecchia', region: '', country: 'IT', lat: 45.0453, lon: 6.7077, baseM: 1312, peakM: 2800 },
  { slug: 'belpiano-schoeneben', name: 'Belpiano (Schöneben)', region: '', country: 'IT', lat: 46.7824, lon: 10.5030, baseM: 1460, peakM: 2390 },
  { slug: 'bormio', name: 'Bormio', region: '', country: 'IT', lat: 46.4322, lon: 10.3997, baseM: 1200, peakM: 3017 },
  { slug: 'carezza', name: 'Carezza', region: '', country: 'IT', lat: 46.4103, lon: 11.5868, baseM: 1182, peakM: 2337 },
  { slug: 'civetta', name: 'Civetta', region: '', country: 'IT', lat: 46.3925, lon: 12.0586, baseM: 1000, peakM: 2100 },
  { slug: 'cortina-d-ampezzo', name: 'Cortina d’Ampezzo', region: '', country: 'IT', lat: 46.5414, lon: 12.1015, baseM: 1217, peakM: 2828 },
  { slug: 'courmayeur', name: 'Courmayeur', region: '', country: 'IT', lat: 45.7878, lon: 6.9337, baseM: 1205, peakM: 2755 },
  { slug: 'devero', name: 'Devero', region: '', country: 'IT', lat: 46.3167, lon: 8.2500, baseM: 1630, peakM: 2300 },
  { slug: 'domobianca', name: 'Domobianca', region: '', country: 'IT', lat: 46.1480, lon: 8.3130, baseM: 1200, peakM: 1900 },
  { slug: 'folgaria-fiorentini', name: 'Folgaria Fiorentini', region: '', country: 'IT', lat: 45.8810, lon: 11.2001, baseM: 1238, peakM: 1824 },
  { slug: 'gitschberg-jochtal', name: 'Gitschberg Jochtal', region: '', country: 'IT', lat: 46.8149, lon: 11.6605, baseM: 1307, peakM: 2510 },
  { slug: 'klausberg', name: 'Klausberg', region: '', country: 'IT', lat: 46.9783, lon: 11.9887, baseM: 1050, peakM: 2510 },
  { slug: 'kronplatz', name: 'Kronplatz', region: '', country: 'IT', lat: 46.7388, lon: 11.9583, baseM: 973, peakM: 2275 },
  { slug: 'la-thuile', name: 'La Thuile', region: '', country: 'IT', lat: 45.6878, lon: 6.9228, baseM: 1190, peakM: 2800 },
  { slug: 'limone-piemonte', name: 'Limone Piemonte', region: '', country: 'IT', lat: 44.2027, lon: 7.5763, baseM: 1046, peakM: 2060 },
  { slug: 'livigno', name: 'Livigno', region: '', country: 'IT', lat: 46.5382, lon: 10.1360, baseM: 1816, peakM: 2798 },
  { slug: 'macugnaga', name: 'Macugnaga', region: '', country: 'IT', lat: 45.9684, lon: 7.9673, baseM: 1347, peakM: 2900 },
  { slug: 'madonna-di-campiglio', name: 'Madonna di Campiglio', region: '', country: 'IT', lat: 46.2270, lon: 10.8270, baseM: 852, peakM: 2504 },
  { slug: 'meran-2000', name: 'Meran 2000', region: '', country: 'IT', lat: 46.6857, lon: 11.2713, baseM: 1609, peakM: 2350 },
  { slug: 'monterosa-ski', name: 'Monterosa Ski', region: '', country: 'IT', lat: 45.8518, lon: 7.8723, baseM: 1212, peakM: 3275 },
  { slug: 'obereggen', name: 'Obereggen', region: '', country: 'IT', lat: 46.3707, lon: 11.5326, baseM: 1540, peakM: 2388 },
  { slug: 'paganella-andalo', name: 'Paganella - Andalo', region: '', country: 'IT', lat: 46.1431, lon: 11.0350, baseM: 1040, peakM: 2125 },
  { slug: 'passo-san-pellegrino', name: 'Passo San Pellegrino', region: '', country: 'IT', lat: 46.3665, lon: 11.7953, baseM: 1190, peakM: 2513 },
  { slug: 'piani-di-bobbio', name: 'Piani di Bobbio', region: '', country: 'IT', lat: 45.9609, lon: 9.4959, baseM: 1340, peakM: 1950 },
  { slug: 'pila', name: 'Pila Italy Ski Resort', region: '', country: 'IT', lat: 45.6694, lon: 7.3081, baseM: 1540, peakM: 2740 },
  { slug: 'plose-brixen', name: 'Plose Brixen', region: '', country: 'IT', lat: 46.6950, lon: 11.7336, baseM: 1039, peakM: 2505 },
  { slug: 'ponte-di-legno-tonale', name: 'Ponte di Legno Tonale', region: '', country: 'IT', lat: 46.2730, lon: 10.5805, baseM: 1121, peakM: 3000 },
  { slug: 'mondole-ski', name: 'Prato Nevoso Mondolè Ski', region: '', country: 'IT', lat: 44.2363, lon: 7.7509, baseM: 807, peakM: 2085 },
  { slug: 'rosskopf-monte-cavallo', name: 'Rosskopf (Monte Cavallo)', region: '', country: 'IT', lat: 46.9138, lon: 11.3933, baseM: 960, peakM: 2120 },
  { slug: 'san-domenico-alpe-ciamporino', name: 'San Domenico', region: '', country: 'IT', lat: 46.2642, lon: 8.2003, baseM: 1420, peakM: 2500 },
  { slug: 'san-martino-di-castrozza', name: 'San Martino di Castrozza', region: '', country: 'IT', lat: 46.2441, lon: 11.7678, baseM: 1404, peakM: 2357 },
  { slug: 'sangia-comocardini', name: 'Sangiacomo Cardini', region: '', country: 'IT', lat: 44.2730, lon: 7.8902, baseM: 1098, peakM: 1611 },
  { slug: 'schnalstal-glacier', name: 'Schnalstal Glacier', region: '', country: 'IT', lat: 46.7700, lon: 10.7978, baseM: 2011, peakM: 3212 },
  { slug: 'speikboden', name: 'Speikboden', region: '', country: 'IT', lat: 46.9182, lon: 11.8903, baseM: 950, peakM: 2400 },
  { slug: 'sulden-am-ortler', name: 'Sulden am Ortler', region: '', country: 'IT', lat: 46.5091, lon: 10.5968, baseM: 1900, peakM: 3250 },
  { slug: 'val-di-fassa', name: 'Val di Fassa', region: '', country: 'IT', lat: 46.4952, lon: 11.7482, baseM: 1320, peakM: 2485 },
  { slug: 'val-gardena', name: 'Val Gardena (Gröden)', region: '', country: 'IT', lat: 46.5549, lon: 11.7615, baseM: 1236, peakM: 2518 },
  { slug: 'valchiavenna', name: 'Valchiavenna', region: '', country: 'IT', lat: 46.4240, lon: 9.3791, baseM: 1550, peakM: 2948 },
  { slug: 'via-lattea', name: 'Via Lattea', region: '', country: 'IT', lat: 44.9765, lon: 6.8597, baseM: 1538, peakM: 2789 },

  // Germany
  { slug: 'adelharz-und-breitensteinlifte', name: 'Adelharz und Breitensteinlifte', region: '', country: 'DE', lat: 47.5816, lon: 10.3352, baseM: 979, peakM: 1320 },
  { slug: 'balderschwang', name: 'Balderschwang', region: '', country: 'DE', lat: 47.4496, lon: 10.1114, baseM: 1000, peakM: 1500 },
  { slug: 'brauneck', name: 'Brauneck', region: '', country: 'DE', lat: 47.6700, lon: 11.5449, baseM: 700, peakM: 1712 },
  { slug: 'fellhorn-kanzelwand', name: 'Fellhorn Kanzelwand Resort', region: '', country: 'DE', lat: 47.3493, lon: 10.2279, baseM: 920, peakM: 1967 },
  { slug: 'garmisch-partenkirchen', name: 'Garmisch Partenkirchen', region: '', country: 'DE', lat: 47.4526, lon: 11.0802, baseM: 740, peakM: 2050 },
  { slug: 'grasgehren', name: 'Grasgehren', region: '', country: 'DE', lat: 47.4433, lon: 10.1742, baseM: 1438, peakM: 1655 },
  { slug: 'goetschen', name: 'Götschen', region: '', country: 'DE', lat: 47.6496, lon: 12.9381, baseM: 880, peakM: 1280 },
  { slug: 'hindelang-oberjoch', name: 'Hindelang Oberjoch', region: '', country: 'DE', lat: 47.5115, lon: 10.4173, baseM: 1130, peakM: 1559 },
  { slug: 'hinterstaufen', name: 'Hinterstaufen', region: '', country: 'DE', lat: 47.5456, lon: 10.0668, baseM: 745, peakM: 1170 },
  { slug: 'hocheck', name: 'Hocheck', region: '', country: 'DE', lat: 47.6277, lon: 12.2009, baseM: 490, peakM: 852 },
  { slug: 'hoernerbahn-bolsterlang', name: 'Hörnerbahn – Bolsterlang', region: '', country: 'DE', lat: 47.4634, lon: 10.2279, baseM: 894, peakM: 1665 },
  { slug: 'hoernle-bad-kohlgrub', name: 'Hörnle – Bad Kohlgrub', region: '', country: 'DE', lat: 47.6388, lon: 11.0745, baseM: 915, peakM: 1400 },
  { slug: 'imberg-steibis', name: 'Imberg - Steibis', region: '', country: 'DE', lat: 47.5162, lon: 10.0148, baseM: 859, peakM: 1338 },
  { slug: 'immenstadt', name: 'Immenstadt', region: '', country: 'DE', lat: 47.5544, lon: 10.2189, baseM: 750, peakM: 1416 },
  { slug: 'kranzberg', name: 'Kranzberg', region: '', country: 'DE', lat: 47.4514, lon: 11.2286, baseM: 980, peakM: 1350 },
  { slug: 'nebelhorn', name: 'Nebelhorn', region: '', country: 'DE', lat: 47.4219, lon: 10.3423, baseM: 828, peakM: 2224 },
  { slug: 'nesselwang-alpspitzbahn', name: 'Nesselwang Alpspitzbahn', region: '', country: 'DE', lat: 47.6095, lon: 10.5013, baseM: 900, peakM: 1463 },
  { slug: 'ofterschwang', name: 'Ofterschwang', region: '', country: 'DE', lat: 47.5055, lon: 10.2142, baseM: 880, peakM: 1405 },
  { slug: 'rossfeld', name: 'Rossfeld', region: '', country: 'DE', lat: 47.6513, lon: 13.0591, baseM: 1300, peakM: 1554 },
  { slug: 'spitzingsee-tegernsee', name: 'Spitzingsee-Tegernsee', region: '', country: 'DE', lat: 47.6619, lon: 11.8593, baseM: 980, peakM: 1580 },
  { slug: 'steinplatte-winklmoosalm', name: 'Steinplatte-Winklmoosalm', region: '', country: 'DE', lat: 47.6295, lon: 12.5737, baseM: 740, peakM: 1860 },
  { slug: 'sudelfeld-bayrischzell', name: 'Sudelfeld – Bayrischzell', region: '', country: 'DE', lat: 47.6717, lon: 12.0416, baseM: 850, peakM: 1563 },
  { slug: 'soellereck', name: 'Söllereck', region: '', country: 'DE', lat: 47.3717, lon: 10.2357, baseM: 820, peakM: 1450 },
  { slug: 'wendelstein', name: 'Wendelstein', region: '', country: 'DE', lat: 47.6974, lon: 12.0151, baseM: 791, peakM: 1723 },
  { slug: 'zugspitze', name: 'Zugspitze', region: '', country: 'DE', lat: 47.4208, lon: 10.9847, baseM: 2000, peakM: 2720 },

  // Liechtenstein
  { slug: 'malbun', name: 'Malbun Ski Resort', region: '', country: 'LI', lat: 47.0958, lon: 9.6078, baseM: 1474, peakM: 1991 },
];

function all() {
  const out = [];
  for (let i = 0; i < RESORTS.length; i++) {
    const r = RESORTS[i];
    out.push({
      slug: r.slug,
      name: r.name,
      region: r.region,
      country: r.country,
      lat: r.lat,
      lon: r.lon,
      baseM: r.baseM,
      peakM: r.peakM,
      notes: SEED_NOTES,
    });
  }
  return out;
}

module.exports = { RESORTS: RESORTS, all: all, SEED_NOTES: SEED_NOTES };
