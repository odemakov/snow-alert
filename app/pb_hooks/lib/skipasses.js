// Seed catalogue for multi-resort ski passes, with their member resorts.
// Source: official pass pages, checked 2026-12-21. Membership is seasonal: the lists below describe the
// 2026/27 winter season where the operator published it, otherwise the last
// published 2025/26 list. Each entry only names resorts that exist in the
// resorts.js seed catalogue, so the migration can link them by slug.
//
// A pass earns a row when it combines at least two resorts from our catalogue:
// a filter that selects one resort is just a label, not a pass filter.
// St. Anton am Arlberg is intentionally not in Snow Card Tirol (Ski Arlberg
// stays outside it); Samnaun is not linked to Snow Card Tirol because the pass
// covers the Ischgl side of the Silvretta Arena, not the Swiss lifts.

const SEED_NOTES = 'official pass page, season 2026/27, unreviewed';

const PASSES = [
  {
    slug: 'magic-pass',
    name: 'Magic Pass',
    countries: 'CH,FR,IT',
    website: 'https://www.magicpass.ch/',
    notes: 'official stations list, 2026/27; ~95 stations, only catalogue matches linked',
    resorts: [
      'anzere',
      'arolla',
      'bernex',
      'blatten-belalp',
      'devero',
      'domobianca',
      'evolene',
      'glacier-3000',
      'grimentz-zinal',
      'gstaad',
      'hirmentaz',
      'jura-sur-leman',
      'klewenalp-stockhutte',
      'lauchernalp',
      'le-grand-bornand',
      'les-diablerets',
      'les-haberes',
      'les-mosses',
      'leysin',
      'leukerbad',
      'massif-des-brasses',
      'meiringen-hasliberg',
      'melchsee-frutt',
      'metabief',
      'monts-jura',
      'praz-de-lys-sommand',
      'saas-fee',
      'saint-luc-anniviers',
      'san-domenico-alpe-ciamporino',
      'sorenberg',
      'thollon-les-memises',
    ],
  },
  {
    slug: 'top4',
    name: 'Top4 Ski Region',
    countries: 'CH',
    website: 'https://www.top4.ch/',
    notes: 'Bernese Oberland season pass: Adelboden-Lenk, Gstaad, Jungfrau, Meiringen-Hasliberg; 2026/27',
    resorts: [
      'adelboden-lenk',
      'gstaad',
      'grindelwald',
      'meiringen-hasliberg',
      'murren-schilthorn',
    ],
  },
  {
    slug: 'snow-card-tirol',
    name: 'Snow Card Tirol',
    countries: 'AT',
    website: 'https://www.snowcard.tirol.at/',
    notes: 'official partner list; excludes Ski Arlberg (St. Anton) and Swiss lifts in Samnaun/Ischgl; 2026/27',
    resorts: [
      'axamer-lizum',
      'galtur',
      'hintertux-glacier',
      'hochzeiger',
      'hochzillertal',
      'ischgl',
      'kaunertal-glacier',
      'kitzbuhel',
      'kuhtai',
      'mayrhofen',
      'obergurgl-hochgurgl',
      'pitztal-glacier',
      'serfaus-fiss-ladis',
      'skiwelt-wilder-kaiser-brixental',
      'solden',
      'stubai',
      'zillertal-arena',
    ],
  },
  {
    slug: 'ski-amade',
    name: 'Ski amadé',
    countries: 'AT',
    website: 'https://www.skiamade.com/',
    notes: '5 regions, 25 resorts in Salzburg/Styria; catalogue rows for its four named regions; 2026/27',
    resorts: [
      'gastein',
      'hochkoenig',
      'schladming-dachstein',
      'snow-space-salzburg',
    ],
  },
  {
    slug: 'superskicard',
    name: 'SuperSkiCard',
    countries: 'AT,DE',
    website: 'https://www.superskicard.com/',
    notes: 'former Salzburger Super Ski Card: 23 regions across Salzburg, Tyrol, Carinthia, Upper Austria, Styria and Bavaria; 2026/27',
    resorts: [
      'dachstein-west',
      'gastein',
      'hochkoenig',
      'kitzbuhel',
      'kitzsteinhorn',
      'moelltaler-glacier',
      'obertauern',
      'saalbach-hinterglemm',
      'schladming-dachstein',
      'skiwelt-wilder-kaiser-brixental',
      'snow-space-salzburg',
      'zell-am-see',
      'zillertal-arena',
    ],
  },
  {
    slug: 'zillertal-superskipass',
    name: 'Zillertaler Superskipass',
    countries: 'AT',
    website: 'https://www.zillertal.at/en/your-winter/lets-hit-the-slopes/zillertal-superskipass',
    notes: 'all four Zillertal ski areas: Hochzillertal-Hochfügen-Spieljoch, Zillertal Arena, Mayrhofen, Zillertal 3000; 2026/27',
    resorts: [
      'hintertux-glacier',
      'hochzillertal',
      'mayrhofen',
      'zillertal-arena',
    ],
  },
  {
    slug: 'oetztal-superskipass',
    name: 'Ötztaler Superskipass',
    countries: 'AT',
    website: 'https://www.oetztal.com/',
    notes: 'Sölden, Obergurgl-Hochgurgl, Hochoetz, Niederthai; only two of those have catalogue rows; 2026/27',
    resorts: [
      'obergurgl-hochgurgl',
      'solden',
    ],
  },
  {
    slug: 'dolomiti-superski',
    name: 'Dolomiti Superski',
    countries: 'IT',
    website: 'https://www.dolomitisuperski.com/',
    notes: '12 ski areas in the UNESCO Dolomites; 2026/27',
    resorts: [
      '3-zinnen-dolomites',
      'alpe-di-siusi',
      'alta-badia',
      'arabba-marmolada',
      'carezza',
      'civetta',
      'cortina-d-ampezzo',
      'gitschberg-jochtal',
      'kronplatz',
      'obereggen',
      'passo-san-pellegrino',
      'plose-brixen',
      'san-martino-di-castrozza',
      'val-di-fassa',
      'val-gardena',
    ],
  },
  {
    slug: 'skirama-dolomiti',
    name: 'Skirama Dolomiti',
    countries: 'IT',
    website: 'https://www.skirama.it/',
    notes: '8 west-Trentino areas: Madonna di Campiglio, Pinzolo, Folgarida-Marilleva, Pejo, Tonale, Paganella, Monte Bondone, Folgaria; 2026/27',
    resorts: [
      'folgaria-fiorentini',
      'madonna-di-campiglio',
      'paganella-andalo',
      'ponte-di-legno-tonale',
    ],
  },
  {
    slug: 'mont-blanc-unlimited',
    name: 'Mont Blanc Unlimited',
    countries: 'FR,IT,CH',
    website: 'https://www.montblancnaturalresort.com/en/ticketing/montblanc-unlimited',
    notes: 'Chamonix, Les Houches/Saint-Gervais, Megève Evasion Mont Blanc, Courmayeur, Crans-Montana; Grands Montets summit excluded; 2026/27',
    resorts: [
      'courmayeur',
      'crans-montana',
      'grands-montets-chamonix',
      'megve-saint-gervais',
    ],
  },
  {
    slug: 'espace-killy',
    name: 'Espace Killy',
    countries: 'FR',
    website: 'https://www.valdisere.com/',
    notes: 'single pass for Tignes and Val d\'Isère; 2026/27',
    resorts: [
      'tignes',
      'val-disere',
    ],
  },
  {
    slug: 'paradiski',
    name: 'Paradiski',
    countries: 'FR',
    website: 'https://www.paradiski.com/',
    notes: 'single pass for Les Arcs and La Plagne (linked by the Vanoise Express); 2026/27',
    resorts: [
      'la-plagne',
      'les-arcs',
    ],
  },
  {
    slug: 'portes-du-soleil',
    name: 'Portes du Soleil',
    countries: 'FR,CH',
    website: 'https://www.portesdusoleil.com/',
    notes: 'cross-border domain pass covering Morzine and the Swiss Portes du Soleil sector; 2026/27',
    resorts: [
      'les-portes-du-soleil',
      'morzine',
    ],
  },
];

function all() {
  const out = [];
  for (let i = 0; i < PASSES.length; i++) {
    const p = PASSES[i];
    out.push({
      slug: p.slug,
      name: p.name,
      countries: p.countries,
      website: p.website,
      notes: p.notes || SEED_NOTES,
      resorts: p.resorts.slice(),
    });
  }
  return out;
}

module.exports = { PASSES: PASSES, all: all, SEED_NOTES: SEED_NOTES };
