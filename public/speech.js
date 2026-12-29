// How things are said. Follows the habits of human narrators (Learning Ally's audio
// conventions and the US National Library Service narrator notes): translate print into
// the way people talk, and never name the formatting itself.

const MONTHS = {
  en: 'January February March April May June July August September October November December'.split(' '),
  de: 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' '),
};
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const UNITS = { hr: 'hour', h: 'hour', hour: 'hour', day: 'day', week: 'week', wk: 'week', mo: 'month', month: 'month', yr: 'year', year: 'year', min: 'minute', s: 'second', sec: 'second', user: 'user', person: 'person', kg: 'kilogram' };
const host = (m, dot) => m.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0].replace(/\.$/, '').replace(/\./g, ` ${dot} `);

// [pattern, what to say]. Patterns must not contain capturing groups.
const SHARED = (w) => [
  [/(?:https?:\/\/|www\.)[^\s)>\]]*[^\s)>\].,;:!?]/, (m) => host(m, w.dot)],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/, (m) => m.replace('@', ` ${w.at} `).replace(/\./g, ` ${w.dot} `)],
  [/\[\d{1,3}\]|[↑↩]\uFE0E?/, () => ''], // reference markers
  [/(?<![\w-])\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\w-])/, (m) => w.date(...m.split('-').map(Number))],
  [/(?<=\d)\s?–\s?(?=[$€£]?\d)|(?<=\b(?:1\d|20)\d\d)-(?=(?:1\d|20)\d\d\b)/, () => ` ${w.to} `],
  [/<?[-=]+>|[→⇒➜]/, () => ` ${w.to} `],
  [/[✓✔✅☑]\uFE0F?/, () => ` ${w.yes} `],
  [/[✗✘❌☒]\uFE0F?/, () => ` ${w.no} `],
  [/\s[–—]\s|—/, () => ', '],
  [/\n+/, () => ', '],
  [/[•▪◦‣©®™]/, () => ' '],
  [/(?![#*\d])\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}]*/, () => ' '],
  [/[_*#|~`=.\-–—]{4,}|[_*#|~`]{2,}/, () => ' '],
  [/(?<=\w)_(?=\w)/, () => ' '],
];
const ENGLISH = [
  [/\be\.g\.,?/, () => 'for example,'],
  [/\bi\.e\.,?/, () => 'that is,'],
  [/\bvs\.?(?=\s)/, () => 'versus'],
  [/\bapprox\.(?=\s)/, () => 'approximately'],
  [/\bw\/o(?=\s)/, () => 'without'],
  [/\bw\/(?=\s)/, () => 'with'],
  [/\bFigs?\.(?=\s?\d)/, () => 'Figure'],
  [/\bNo\.(?=\s?\d)/, () => 'Number'],
  [/\bpp\.(?=\s?\d)/, () => 'pages'],
  [/\bp\.(?=\s?\d)/, () => 'page'],
  [/(?<=\bpp?\.\s?\d+|\b[Pp]ages\s\d+)-(?=\d)/, () => ' to '],
  [/(?<=\d)\/(?:hr|h|hour|day|week|wk|mo|month|yr|year|min|sec|s|user|person|kg)\b/, (m) => ' per ' + UNITS[m.slice(1)]],
  [/\b(?:he\/she|she\/he|him\/her|his\/her|his\/hers)\b/i, (m) => m.replace('/', ' or ')],
  [/\band\/or\b/i, () => 'and or'],
  [/(?<![\w/.\\])[A-Za-z]{2,}\/[A-Za-z]{2,}(?![\w/.\\])/, (m) => m.replace('/', /^[A-Z/]+$/.test(m) ? ' ' : ', ')],
  [/(?<=\s|^)&(?=\s)/, () => 'and'],
  [/(?<=\s|^|\()[~≈](?=\s?[$€£]?\d)/, () => 'about '],
  [/(?<=\s|^)#(?=\d)/, () => 'number '],
  [/(?<=\d)x(?=\s|[.,;)[]|$)/u, () => ' times'],
  [/(?<=\d\s?)×(?=\s?\d)/, () => ' by '],
  [/≥|>=/, () => ' at least '],
  [/≤|<=/, () => ' at most '],
  [/(?<=^|[\s(])[-−](?=[$€£]?\d)/, () => 'minus '],
];

const isPlural = (name) => /^(?:[\p{L}-]+ )?[\p{L}-]{2,}[^sui\W]s$/iu.test(name);

export const LANGS = {
  en: {
    words: /\b(?:the|and|of|to|is|in|that|for|with|are|this|it)\b/gi,
    rules: [...ENGLISH, ...SHARED({ dot: 'dot', at: 'at', to: 'to', yes: 'yes', no: 'no', date: (y, m, d) => `${MONTHS.en[m - 1]} ${ordinal(d)}, ${y}` })],
    and: ', and ',
    label: (name) => name.replace(/\b[A-Z](?=[a-z])/g, (c) => c.toLowerCase()),
    tableStart: (title) => (title ? `This table, ${title}, shows ` : 'This table shows '),
    tablePlain: (title, n) => (title ? `Here's a table: ${title}.` : `Here's a table with ${n} columns.`),
    tableLong: (n) => `, in ${n} rows`,
    tableSkip: (title) => (title ? `There's a table here, ${title}. Moving on.` : "There's a table here. Moving on."),
    missing: (name) => (isPlural(name) ? `no ${name}` : `no ${name} given`),
    unit: (name, value) => (isPlural(name) ? ` ${value === '1' ? name.replace(/ies$/, 'y').replace(/s$/, '') : name}` : null),
    total: 'In total',
    up: 'up ', down: 'down ', change: /\b(?:change|growth|difference|diff|trend|delta)\b/i,
    code: (n, lang) => `There's ${n > 15 ? 'a longer' : 'a short'} ${lang ? lang + ' ' : ''}code example here.`,
    image: (alt) => `There's an image here: ${alt}.`,
    done: ', done.', todo: ', still to do.',
  },
  de: {
    words: /\b(?:der|die|das|und|ist|von|zu|den|mit|für|nicht|ein|eine|im|auf)\b/gi,
    rules: [
      [/\bz\.\s?B\./, () => 'zum Beispiel'], [/\bd\.\s?h\./, () => 'das heißt'], [/\bbzw\./, () => 'beziehungsweise'],
      [/\bca\./, () => 'circa'], [/\bAbb\./, () => 'Abbildung'], [/\bNr\./, () => 'Nummer'], [/\bS\.(?=\s?\d)/, () => 'Seite'],
      [/(?<=\s|^)&(?=\s)/, () => 'und'], [/(?<=^|[\s(])[-−](?=\d)/, () => 'minus '],
      ...SHARED({ dot: 'Punkt', at: 'ät', to: 'bis', yes: 'ja', no: 'nein', date: (y, m, d) => `${d}. ${MONTHS.de[m - 1]} ${y}` }),
    ],
    and: ' und ',
    label: (name) => name,
    tableStart: (title) => (title ? `Diese Tabelle, ${title}, zeigt ` : 'Diese Tabelle zeigt '),
    tablePlain: (title, n) => (title ? `Hier ist eine Tabelle: ${title}.` : `Hier ist eine Tabelle mit ${n} Spalten.`),
    tableLong: (n) => `, in ${n} Zeilen`,
    tableSkip: (title) => (title ? `Hier steht eine Tabelle, ${title}.` : 'Hier steht eine Tabelle.'),
    missing: (name) => `keine Angabe zu ${name}`,
    unit: () => null,
    up: 'plus ', down: 'minus ', change: /änderung|wachstum|differenz/i,
    code: (n, lang) => `Hier steht ein ${lang ? lang + '-' : ''}Codebeispiel.`,
    image: (alt) => `Hier ist ein Bild: ${alt}.`,
    done: ', erledigt.', todo: ', noch offen.',
  },
};
// For any other language, say only what the document itself contains.
LANGS.other = {
  rules: SHARED({ dot: '.', at: '@', to: '-', yes: '✓', no: '✗', date: (y, m, d) => `${d}.${m}.${y}` }),
  and: ', ', label: (name) => name,
  tableStart: (title) => (title ? `${title}. ` : ''), tablePlain: (title) => title || '', tableLong: () => '', tableSkip: (title) => title || '',
  missing: () => '', unit: () => null, up: '+', down: '-', change: /$^/,
  code: () => '', image: (alt) => alt, done: '', todo: '',
};
for (const lang of Object.values(LANGS)) lang.rule = new RegExp(lang.rules.map(([r]) => `(${r.source})`).join('|'), 'gu');

export function detectLanguage(text) {
  const sample = text.slice(0, 20000);
  const letters = sample.match(/\p{L}+/gu)?.length || 0;
  const share = (code) => (sample.match(LANGS[code].words)?.length || 0) / (letters || 1);
  const en = share('en'), de = share('de');
  if (de > en && de > 0.05) return 'de';
  // Short or list-like text has few common words, so plain Latin letters count as English.
  const accented = (sample.match(/[^\x00-\x7F\P{L}]/gu)?.length || 0) / (sample.length || 1);
  return en > 0.05 || (accented < 0.01 && letters < 200) ? 'en' : 'other';
}

// Returns what is said and, per spoken character, the matching index in the original.
export function speakable(raw, offset, lang) {
  let spoken = '', last = 0;
  const map = [];
  const copy = (to) => { for (; last < to; last++) { spoken += raw[last]; map.push(offset + last); } };
  for (const m of raw.matchAll(lang.rule)) {
    copy(m.index);
    const said = lang.rules[m.slice(1).findIndex((g) => g !== undefined)][1](m[0]);
    for (let i = 0; i < said.length; i++) map.push(offset + m.index);
    spoken += said;
    last = m.index + m[0].length;
  }
  copy(raw.length);
  return { spoken, map };
}

