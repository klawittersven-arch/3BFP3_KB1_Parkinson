// Lokaler Test des Workers mit nachgebildeter Cloudflare-Umgebung (ohne Abhängigkeiten).
// Aufruf im Ordner server/:  node test/worker.test.js
import worker, { Raum } from '../src/index.js';
import { AUFBEWAHRUNG_MS } from '../src/logik.js';

let ok = 0, nok = 0;
const pruefe = (bed, text) => { if (bed) ok++; else { nok++; console.log('  ✗ ' + text); } };

function umgebung(schluessel) {
  const raeume = new Map();
  return {
    LEHRER_SCHLUESSEL: schluessel,
    RAUM: {
      idFromName: (n) => n,
      get(id) {
        if (!raeume.has(id)) {
          const speicher = new Map();
          const state = { storage: { get: async (k) => structuredClone(speicher.get(k)), put: async (k, v) => { speicher.set(k, structuredClone(v)); } } };
          raeume.set(id, { raum: new Raum(state, {}), speicher });
        }
        const r = raeume.get(id);
        return { fetch: (url, init) => r.raum.fetch(new Request(url, init)), _r: r };
      }
    },
    _raeume: raeume
  };
}

const B = 'https://w.test';
const post = (env, pfad, daten) => worker.fetch(new Request(B + pfad, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: typeof daten === 'string' ? daten : JSON.stringify(daten) }), env);
const get = (env, pfad) => worker.fetch(new Request(B + pfad), env);

const eintrag = (o = {}) => Object.assign({ raum: 'ab1', uebung: 'ab1a', geraet: 'a'.repeat(32), name: 'Lena K.', geloest: 3, gesamt: 10, erster: 2, falsch: ['2-R', '5-F'] }, o);

const env = umgebung('geheim-123');

// CORS und Gesundheitscheck
let r = await worker.fetch(new Request(B + '/fortschritt', { method: 'OPTIONS' }), env);
pruefe(r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === '*', 'OPTIONS mit CORS');
r = await get(env, '/');
pruefe(r.status === 200, 'Startseite antwortet');

// Fortschritt senden
r = await post(env, '/fortschritt', eintrag());
pruefe(r.status === 204 && r.headers.get('Access-Control-Allow-Origin') === '*', 'Fortschritt angenommen (204, CORS)');
r = await post(env, '/fortschritt', eintrag({ geraet: 'b'.repeat(32), name: 'Tim B.', geloest: 10, erster: 9, falsch: ['3-R'] }));
r = await post(env, '/fortschritt', eintrag({ geraet: 'b'.repeat(32), name: 'Tim B.', uebung: 'ab1b', geloest: 4, erster: 4, falsch: [] }));
pruefe(r.status === 204, 'zweite Übung desselben Geräts');

// Ungültige Daten
const ungueltig = [
  ['kein JSON', 'xyz'], ['Raum', eintrag({ raum: 'AB 1' })], ['Name leer', eintrag({ name: '' })], ['Name 1 Buchstabe', eintrag({ name: 'L' })],
  ['Name mit Zeichen', eintrag({ name: '<script>' })], ['Name zu lang', eintrag({ name: 'A'.repeat(30) + ' K.' })],
  ['Gerät', eintrag({ geraet: 'xyz' })], ['geloest > gesamt', eintrag({ geloest: 11 })],
  ['falsch-Liste', eintrag({ falsch: ['a'] })], ['falsch als Zahl', eintrag({ falsch: [2] })], ['falsch mit HTML', eintrag({ falsch: ['2-<b>'] })], ['zu groß', JSON.stringify(eintrag({ name: 'Lena K.', x: 'y'.repeat(5000) }))]
];
for (const [t, d] of ungueltig) {
  r = await post(env, '/fortschritt', d);
  pruefe(r.status === 400, 'abgelehnt: ' + t + ' (' + r.status + ')');
}

// Stand abrufen
r = await get(env, '/stand?raum=ab1&k=falsch');
pruefe(r.status === 401, 'falscher Schlüssel → 401');
r = await get(env, '/stand?raum=ab1');
pruefe(r.status === 401, 'ohne Schlüssel → 401');
r = await get(env, '/stand?raum=ab1&k=geheim-123');
let s = await r.json();
pruefe(r.status === 200 && s.eintraege.length === 2, 'Stand: 2 Einträge');
const tim = s.eintraege.find((e) => e.name === 'Tim B.');
pruefe(tim && tim.uebungen.ab1a.geloest === 10 && tim.uebungen.ab1b.geloest === 4, 'Stand: Übungen je Gerät');
pruefe(!JSON.stringify(s).includes('a'.repeat(32)), 'Stand enthält keine Geräte-Kennungen');
pruefe(typeof tim.id === 'string' && /^[a-z0-9]{4,16}$/.test(tim.id), 'Stand: kurze Kennung zum Entfernen');

// Namensänderung: alter Name verschwindet
await post(env, '/fortschritt', eintrag({ name: 'Lena M.' }));
s = await (await get(env, '/stand?raum=ab1&k=geheim-123')).json();
pruefe(s.eintraege.some((e) => e.name === 'Lena M.') && !s.eintraege.some((e) => e.name === 'Lena K.'), 'Name wird aktualisiert');

// Räume getrennt
await post(env, '/fortschritt', eintrag({ raum: 'ab2', uebung: 'ab2a' }));
s = await (await get(env, '/stand?raum=ab2&k=geheim-123')).json();
pruefe(s.eintraege.length === 1, 'Räume sind getrennt');

// Entfernen
r = await post(env, '/entfernen', { raum: 'ab1', k: 'falsch', id: tim.id });
pruefe(r.status === 401, 'Entfernen mit falschem Schlüssel → 401');
r = await post(env, '/entfernen', { raum: 'ab1', k: 'geheim-123', id: tim.id });
s = await (await get(env, '/stand?raum=ab1&k=geheim-123')).json();
pruefe(r.status === 204 && s.eintraege.length === 1, 'Entfernen eines Namens');

// Leeren
r = await post(env, '/leeren', { raum: 'ab1', k: 'geheim-123' });
s = await (await get(env, '/stand?raum=ab1&k=geheim-123')).json();
pruefe(r.status === 204 && s.eintraege.length === 0, 'Liste leeren');

// Automatisches Löschen nach 12 Stunden
await post(env, '/fortschritt', eintrag());
const echtJetzt = Date.now;
Date.now = () => echtJetzt() + AUFBEWAHRUNG_MS + 1000;
s = await (await get(env, '/stand?raum=ab1&k=geheim-123')).json();
Date.now = echtJetzt;
pruefe(s.eintraege.length === 0, 'Einträge nach 12 Stunden gelöscht');

// Ohne eingerichteten Schlüssel
const env2 = umgebung(undefined);
r = await get(env2, '/stand?raum=ab1&k=x');
pruefe(r.status === 503, 'ohne LEHRER_SCHLUESSEL → 503');

// Obergrenze Personen
const env3 = umgebung('k');
let letzte;
const buchst = 'abcdefghijklmnopqrstuvwxyz';
for (let i = 0; i < 125; i++) {
  letzte = await post(env3, '/fortschritt', eintrag({ geraet: i.toString(16).padStart(32, '0'), name: 'N' + buchst[i % 26] + buchst[Math.floor(i / 26)] + 'x K.' }));
}
pruefe(letzte.status === 429, 'Obergrenze von 120 Personen pro Raum');

// Daten werden im Durable-Object-Speicher gesichert
await post(env, '/fortschritt', eintrag({ name: 'Mia S.' }));
const gespeichert = env._raeume.get('ab1').speicher.get('daten');
pruefe(gespeichert && gespeichert.v === 2 && Object.keys(gespeichert.personen).length === 1, 'Daten im Speicher gesichert');

/* ---------- Neu: Einträge nach Name, Stand nie rückwärts, Rückfrage bei gleichem Namen ---------- */
const G = (c) => c.repeat(32);
const standVon = async (e, raum = 'r1') => (await (await get(e, '/stand?raum=' + raum + '&k=k')).json()).eintraege;
const neu = (o) => eintrag(Object.assign({ raum: 'r1', v: 2, falsch: [] }, o));
{
  const e = umgebung('k');
  // fertig – dann QR-Code noch einmal gescannt (0 von 10): bleibt fertig
  await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Lena K.', geloest: 10, erster: 9, falsch: ['2-R'] }));
  r = await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Lena K.', geloest: 0, erster: 0 }));
  let st = await standVon(e);
  pruefe(r.status === 204 && st.length === 1 && st[0].uebungen.ab1a.geloest === 10 && st[0].uebungen.ab1a.falsch.includes('2-R'), 'fertig bleibt fertig (neuer Tab mit 0 von 10)');
  // ältere Handys (v1): gleicher Name von einem zweiten Browser → derselbe Eintrag
  r = await post(e, '/fortschritt', eintrag({ raum: 'r1', geraet: G('2'), name: 'Lena K.', uebung: 'ab1b', geloest: 3, erster: 3, falsch: [] }));
  st = await standVon(e);
  pruefe(r.status === 204 && st.length === 1 && st[0].uebungen.ab1b.geloest === 3 && st[0].uebungen.ab1a.geloest === 10, 'v1: gleicher Name, zweiter Browser → ein Eintrag');
  // neue Handys: gleicher Name auf anderem Gerät → Rückfrage
  r = await post(e, '/fortschritt', neu({ geraet: G('3'), name: 'Lena K.', geloest: 0, erster: 0 }));
  let j = await r.json();
  pruefe(r.status === 409 && j.konflikt.art === 'gleich' && j.konflikt.namen[0] === 'Lena K.', 'v2: gleicher Name → 409 „gleich“');
  pruefe((await standVon(e)).length === 1, 'Rückfrage legt keinen Eintrag an');
  r = await post(e, '/fortschritt', neu({ geraet: G('3'), name: 'Lena K.', geloest: 2, erster: 2, bestaetigt: true }));
  st = await standVon(e);
  pruefe(r.status === 204 && st.length === 1 && st[0].uebungen.ab1a.geloest === 10, '„Das bin ich“ → derselbe Eintrag, Stand bleibt 10');
  // nur Vorname, den es mit Nachnamen-Buchstaben schon gibt → Rückfrage „vorname“
  r = await post(e, '/fortschritt', neu({ geraet: G('4'), name: 'Lena', geloest: 0, erster: 0 }));
  j = await r.json();
  pruefe(r.status === 409 && j.konflikt.art === 'vorname' && JSON.stringify(j.konflikt.namen) === '["Lena K."]', 'nur Vorname „Lena“ bei vorhandener „Lena K.“ → 409 „vorname“');
  r = await post(e, '/fortschritt', neu({ geraet: G('4'), name: 'Lena M.', geloest: 1, erster: 1 }));
  pruefe(r.status === 204 && (await standVon(e)).length === 2, 'mit anderem Buchstaben („Lena M.“) → eigener Eintrag');
  r = await post(e, '/fortschritt', neu({ geraet: G('9'), name: 'Bo', geloest: 1, erster: 1 }));
  pruefe(r.status === 204, 'kurzer Vorname „Bo“ wird angenommen');
  // nur Vorname ohne Konflikt
  r = await post(e, '/fortschritt', neu({ geraet: G('5'), name: 'Tim', geloest: 1, erster: 1 }));
  pruefe(r.status === 204, 'nur Vorname „Tim“ wird angenommen');
  r = await post(e, '/fortschritt', neu({ geraet: G('6'), name: 'Tim', geloest: 0, erster: 0 }));
  pruefe(r.status === 409 && (await r.json()).konflikt.art === 'gleich', 'zweiter „Tim“ → Rückfrage');
  r = await post(e, '/fortschritt', neu({ geraet: G('6'), name: 'Tim B.', geloest: 0, erster: 0 }));
  st = await standVon(e);
  pruefe(r.status === 204 && st.some((x) => x.name === 'Tim') && st.some((x) => x.name === 'Tim B.'), '„Tim B.“ neben „Tim“');
  // Name geändert (Tippfehler): alter Name verschwindet, Stand wird übernommen
  await post(e, '/fortschritt', neu({ geraet: G('7'), name: 'Jonsa', geloest: 4, erster: 4 }));
  await post(e, '/fortschritt', neu({ geraet: G('7'), name: 'Jonas', geloest: 0, erster: 0 }));
  st = await standVon(e);
  pruefe(!st.some((x) => x.name === 'Jonsa') && st.find((x) => x.name === 'Jonas').uebungen.ab1a.geloest === 4, 'Namensänderung: alter Name weg, Stand übernommen');
  // Browser ohne Speicher: jede Meldung mit neuer Kennung, aber bestätigt → ein Eintrag
  for (let i = 0; i < 5; i++) await post(e, '/fortschritt', neu({ geraet: (i + 10).toString(16).padStart(32, 'c'), name: 'Mia S.', geloest: i, erster: i, bestaetigt: true }));
  st = await standVon(e);
  pruefe(st.filter((x) => x.name === 'Mia S.').length === 1 && st.find((x) => x.name === 'Mia S.').uebungen.ab1a.geloest === 4, 'ohne Speicher: neue Kennungen, trotzdem ein Eintrag');
  // Groß-/Kleinschreibung egal
  r = await post(e, '/fortschritt', eintrag({ raum: 'r1', geraet: G('8'), name: 'mia s.', geloest: 1, erster: 1, falsch: [] }));
  pruefe(r.status === 204 && (await standVon(e)).filter((x) => x.name.toLowerCase() === 'mia s.').length === 1, 'Groß-/Kleinschreibung egal');
  // Entfernen löscht auch die Verknüpfungen
  const mia = (await standVon(e)).find((x) => x.name.toLowerCase() === 'mia s.');
  await post(e, '/entfernen', { raum: 'r1', k: 'k', id: mia.id });
  const d = e._raeume.get('r1').speicher.get('daten');
  pruefe(!Object.values(d.geraete).includes('mia s.') && !d.personen['mia s.'], 'Entfernen löscht Person und Geräte');
}
{
  // Alte Daten (ein Eintrag je Gerät, doppelte Namen) werden beim Laden zusammengeführt
  const e = umgebung('k');
  e.RAUM.get('r1');
  const t = Date.now();
  e._raeume.get('r1').speicher.set('daten', {
    [G('a')]: { id: 'x1', name: 'Lena K.', t, uebungen: { ab1a: { geloest: 10, gesamt: 10, erster: 10, falsch: [], t } } },
    [G('b')]: { id: 'x2', name: 'Lena K.', t, uebungen: { ab1a: { geloest: 2, gesamt: 10, erster: 2, falsch: ['1-R'], t } } },
    [G('c')]: { id: 'x3', name: 'Tim B.', t, uebungen: { ab1a: { geloest: 5, gesamt: 10, erster: 5, falsch: [], t } } }
  });
  const st = await standVon(e);
  const lena = st.filter((x) => x.name === 'Lena K.');
  pruefe(st.length === 2 && lena.length === 1 && lena[0].uebungen.ab1a.geloest === 10, 'alte Daten: doppelte Namen zusammengeführt, höchster Stand');
  r = await post(e, '/fortschritt', eintrag({ raum: 'r1', geraet: G('b'), name: 'Lena K.', geloest: 3, erster: 3, falsch: [] }));
  pruefe(r.status === 204 && (await standVon(e)).length === 2, 'altes Gerät meldet weiter in denselben Eintrag');
}
{
  // Zeitpunkt „fertig“ bleibt, auch wenn später noch Meldungen kommen
  const e = umgebung('k');
  const echt = Date.now;
  let uhr = 1_000_000_000_000;
  Date.now = () => uhr;
  await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Zoe', geloest: 5, erster: 5 }));
  pruefe(!(await standVon(e))[0].uebungen.ab1a.fertig, 'noch nicht fertig → kein Zeitpunkt');
  uhr += 60000;
  await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Zoe', geloest: 10, erster: 9 }));
  uhr += 600000;
  await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Zoe', geloest: 0, erster: 0 }));
  await post(e, '/fortschritt', neu({ geraet: G('1'), name: 'Zoe', geloest: 10, erster: 10 }));
  const u = (await standVon(e))[0].uebungen.ab1a;
  Date.now = echt;
  pruefe(u.fertig === 1_000_000_060_000 && u.geloest === 10, 'Zeitpunkt „fertig“ = erstes Fertigwerden, bleibt danach gleich');
}
{
  // Gleichzeitige Meldungen direkt nach einem Neustart des Servers gehen nicht verloren
  const e = umgebung('k');
  await Promise.all([1, 2, 3, 4].map((i) => post(e, '/fortschritt', neu({ geraet: G(String(i)), name: 'Kind' + 'abcd'[i - 1], geloest: i, erster: i }))));
  pruefe((await standVon(e)).length === 4, 'gleichzeitige Meldungen nach Neustart: alle gespeichert');
}

console.log(`${ok} Prüfungen bestanden, ${nok} fehlgeschlagen`);
process.exit(nok ? 1 : 0);
