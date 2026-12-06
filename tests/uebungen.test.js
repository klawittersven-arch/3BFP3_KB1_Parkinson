/* Automatischer Test aller Übungen in Handygröße und der Lehrerseiten (Playwright, Chromium).
 * Aufruf (im Repository-Ordner):  node tests/uebungen.test.js
 * Teil A: Übungen ohne Fortschrittsanzeige (serverAdresse leer) – Tipp, Zusammenfassung,
 *         Durchklicken, Zurücksetzen, kein waagerechtes Scrollen, keine fremden Anfragen.
 * Teil B: mit Fortschrittsanzeige – Namenseingabe, Senden des Fortschritts (nachgebildeter Server).
 * Teil C: Lehrerseiten – Schlüssel, Anzeige der Namen und Zahlen, Entfernen, Leeren. */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DOCS = path.join(__dirname, '..', 'docs');
const TYPEN = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const SERVER = 'https://fortschritt.test';
const SCHLUESSEL = 'test-schluessel';
const IDS = ['ab1a', 'ab1b', 'ab1c', 'ab2a', 'ab2b', 'ab2c'];

function webserver() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p.endsWith('/')) p += 'index.html';
      const f = path.join(DOCS, p);
      if (!f.startsWith(DOCS) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPEN[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    }).listen(0, () => ok(s));
  });
}

const fortschrittsServer = require('./server-nachbau');

(async () => {
  global.window = {};
  eval(fs.readFileSync(path.join(DOCS, 'inhalte.js'), 'utf8') + ';global.I = INHALTE;');
  const s = await webserver();
  const basis = `http://127.0.0.1:${s.address().port}/`;
  const browser = await chromium.launch();
  let ok = 0, nok = 0;
  const pruefe = (bed, text) => { if (bed) ok++; else { nok++; console.log('  ✗ ' + text); } };

  function beobachte(page, fehler, erlaubt) {
    page.on('console', m => { if (m.type() === 'error') fehler.push(m.text()); });
    page.on('pageerror', e => fehler.push(String(e)));
    page.on('request', r => { if (!r.url().startsWith(basis) && !(erlaubt && r.url().startsWith(erlaubt))) fehler.push('fremde Anfrage: ' + r.url()); });
  }

  /* ---------------- Teil A: Übungen ohne Fortschrittsanzeige ---------------- */
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    // Teil A prüft die Übungen ohne Server – die eingetragene Adresse wird hier geleert.
    await ctx.route('**/einstellungen.js', async route => {
      const antwort = await route.fetch();
      const text = (await antwort.text()).replace(/serverAdresse: '[^']*'/, "serverAdresse: ''");
      await route.fulfill({ response: antwort, body: text });
    });
    const page = await ctx.newPage();
    const fehler = [];
    beobachte(page, fehler);
    for (const id of IDS) {
      const U = I[id];
      await page.goto(basis + id + '.html');
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      pruefe(await page.locator('#name-bereich').isHidden(), `${id}: ohne Server keine Namenseingabe`);
      const karten = page.locator('.karte');
      pruefe(await karten.count() === U.karten.length, `${id}: Anzahl Karten`);
      pruefe(!(await page.locator('#merksatz-bereich').isVisible()), `${id}: Zusammenfassung anfangs verborgen`);
      pruefe(!(await page.content()).includes(U.merksatz.slice(0, 40)), `${id}: Zusammenfassung steht nicht vorab im Text`);

      const k0 = U.karten[0];
      const falsch0 = U.knoepfe.map(b => b.kuerzel).find(k => ![].concat(k0.richtig).includes(k));
      await karten.nth(0).locator(`button[data-kuerzel="${falsch0}"]`).click();
      pruefe((await karten.nth(0).locator('.rueckmeldung').innerText()).includes('Tipp'), `${id}: Tipp nach falscher Antwort`);

      for (let i = 0; i < U.karten.length; i++) {
        const r = [].concat(U.karten[i].richtig)[0];
        await karten.nth(i).locator(`button[data-kuerzel="${r}"]`).click();
      }
      const bereich = page.locator('#merksatz-bereich');
      pruefe(await bereich.isVisible(), `${id}: Zusammenfassung sichtbar`);
      pruefe((await bereich.innerText()).includes('Das Wichtigste in Kürze'), `${id}: Zusammenfassung erscheint (bei 1 Fehler)`);
      pruefe((await bereich.innerText()).includes(U.danach.replace(/\*\*/g, '').slice(0, 25)), `${id}: Hinweis, wie es weitergeht`);
      pruefe(await page.locator('.weiter').first().isVisible() && (await page.locator('.weiter').innerText()).includes('Übung abgeschlossen!'), `${id}: Kasten „Übung abgeschlossen!“ steht oben`);
      const vorMerksatz = await page.evaluate(() => { const w = document.querySelector('.weiter'), m = document.querySelector('.abschluss .merksatz'); return !!(w && m && (w.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING)); });
      pruefe(vorMerksatz, `${id}: Weiter-Hinweis steht vor der Zusammenfassung`);
      pruefe(await page.locator('a[href]').count() === 0, `${id}: keine Links zu anderen Seiten`);

      await page.reload();
      pruefe((await page.locator('#fortschritt-text').innerText()).startsWith(`${U.karten.length} von`), `${id}: Stand nach Neuladen erhalten`);
      await page.click('#noch-einmal');
      pruefe((await page.locator('#fortschritt-text').innerText()).startsWith('0 von'), `${id}: Zurücksetzen`);

      for (let i = 0; i < U.karten.length; i++) {
        const richtige = [].concat(U.karten[i].richtig);
        for (const b of U.knoepfe.map(x => x.kuerzel)) {
          if (richtige.includes(b)) continue;
          const btn = karten.nth(i).locator(`button[data-kuerzel="${b}"]`);
          if (await btn.isEnabled()) await btn.click();
        }
        await karten.nth(i).locator(`button[data-kuerzel="${richtige[0]}"]`).click();
      }
      pruefe((await bereich.innerText()).includes('nicht einfach durchklicken'), `${id}: Durchklicken erkannt`);
      const breit = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      pruefe(breit, `${id}: kein waagerechtes Scrollen bei 360 px`);
      // Knöpfe überlappen nicht
      const ueberlapp = await page.evaluate(() => {
        const b = [...document.querySelectorAll('.karte')[0].querySelectorAll('.antwort')].map(x => x.getBoundingClientRect());
        for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
          const a = b[i], c = b[j];
          if (a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1) return true;
        }
        return false;
      });
      pruefe(!ueberlapp, `${id}: Antwortknöpfe überlappen nicht`);
      await page.click('#noch-einmal');
    }
    await page.goto(basis + 'index.html');
    pruefe(await page.locator('a[href]').count() === 0, 'Startseite: keine Links zu den Übungen');
    pruefe((await page.locator('main').innerText()).includes('QR-Code'), 'Startseite: Hinweis auf den QR-Code');
    await page.goto(basis + 'lehrer-ab1.html');
    pruefe((await page.locator('#l-inhalt').innerText()).includes('Noch nicht eingerichtet'), 'Lehrerseite ohne Server: Hinweis zur Einrichtung');
    pruefe(fehler.length === 0, 'Teil A: keine Konsolenfehler / fremden Anfragen: ' + fehler.join(' | '));
    await ctx.close();
  }

  /* ---------------- Teil B: Namenseingabe und Fortschritt senden ---------------- */
  const fs1 = await fortschrittsServer(SCHLUESSEL);
  async function kontextMitServer(optionen) {
    const ctx = await browser.newContext(optionen);
    await ctx.route('**/einstellungen.js', async route => {
      const antwort = await route.fetch();
      const text = (await antwort.text()).replace(/serverAdresse: '[^']*'/, `serverAdresse: '${SERVER}/'`);
      await route.fulfill({ response: antwort, body: text });
    });
    await ctx.route(SERVER + '/**', r => fs1.route(r));
    return ctx;
  }
  const schueler = [];
  {
    const ctx = await kontextMitServer({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const fehler = [];
    beobachte(page, fehler, SERVER);
    await page.goto(basis + 'ab1a.html');
    pruefe(await page.locator('#name-bereich').isVisible(), 'B: Namenseingabe erscheint');
    pruefe(await page.locator('#uebung-teil').isHidden(), 'B: Karten erst nach dem Namen');
    for (const falscherName of ['L', 'L K.', 'Arsch K.', '<b>x</b> K.', 'Lena 2']) {
      await page.fill('#name-feld', falscherName);
      await page.click('#name-form button[type=submit]');
      pruefe(await page.locator('#name-fehler').isVisible() && await page.locator('#uebung-teil').isHidden(), `B: ungültiger Name abgelehnt: ${falscherName}`);
    }
    await page.fill('#name-feld', '  lena   kraus ');
    await page.click('#name-form button[type=submit]');
    await page.waitForTimeout(200);
    pruefe(await page.locator('#uebung-teil').isVisible(), 'B: Karten nach gültigem Namen sichtbar');
    pruefe((await page.locator('#name-zeile').innerText()).includes('Lena K.'), 'B: Name wird zu „Lena K.“');
    await page.waitForTimeout(200);
    pruefe(fs1.posts.length >= 1 && fs1.posts[fs1.posts.length - 1].name === 'Lena K.' && fs1.posts[fs1.posts.length - 1].geloest === 0, 'B: Anmeldung wird gesendet (0 gelöst)');
    const U = I.ab1a;
    const karten = page.locator('.karte');
    const falsch0 = U.knoepfe.map(b => b.kuerzel).find(k => ![].concat(U.karten[1].richtig).includes(k));
    await karten.nth(1).locator(`button[data-kuerzel="${falsch0}"]`).click();
    for (let i = 0; i < 6; i++) await karten.nth(i).locator(`button[data-kuerzel="${[].concat(U.karten[i].richtig)[0]}"]`).click();
    await page.waitForTimeout(200);
    const letzter = fs1.posts[fs1.posts.length - 1];
    pruefe(letzter.geloest === 6 && letzter.raum === 'ab1' && letzter.uebung === 'ab1a' && letzter.gesamt === 10, 'B: Fortschritt 6/10 gesendet');
    pruefe(JSON.stringify(letzter.falsch) === JSON.stringify(['2-' + falsch0]) && letzter.erster === 5, 'B: Fehler beim ersten Versuch (Karte 2, gewählte Antwort) gesendet: ' + JSON.stringify(letzter.falsch));
    pruefe(/^[a-f0-9]{32}$/.test(letzter.geraet), 'B: zufällige Geräte-Kennung');
    // Neu laden: kein erneutes Fragen nach dem Namen
    await page.goto(basis + 'ab1b.html');
    pruefe(await page.locator('#name-bereich').isHidden() && (await page.locator('#name-zeile').innerText()).includes('Lena K.'), 'B: Name bleibt gespeichert');
    // Name ändern
    await page.click('#name-aendern');
    pruefe(await page.locator('#name-bereich').isVisible(), 'B: Name lässt sich ändern');
    await page.fill('#name-feld', 'Anna-Lena K.');
    await page.click('#name-form button[type=submit]');
    await page.waitForTimeout(200);
    pruefe((await page.locator('#name-zeile').innerText()).includes('Anna-Lena K.'), 'B: geänderter Name');
    for (let i = 0; i < 10; i++) await page.locator('.karte').nth(i).locator(`button[data-kuerzel="${[].concat(I.ab1b.karten[i].richtig)[0]}"]`).click();
    await page.waitForTimeout(200);
    pruefe(fs1.posts[fs1.posts.length - 1].geloest === 10, 'B: fertige Übung gesendet');
    const breit = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    pruefe(breit, 'B: kein waagerechtes Scrollen');
    pruefe(fehler.length === 0, 'Teil B: keine Konsolenfehler / fremden Anfragen: ' + fehler.join(' | '));
    await page.screenshot({ path: path.join(__dirname, 'handy-name.png') });
    await ctx.close();

    // Weitere Schüler (für die Lehreransicht)
    const namen = [['Tim B.', 10, []], ['Mia S.', 3, [1, 2]], ['Jonas W.', 10, [1, 2, 3, 4, 5, 6]]];
    for (const [n, anzahl, falsch] of namen) {
      const c = await kontextMitServer({ viewport: { width: 360, height: 740 } });
      const p = await c.newPage();
      await p.goto(basis + 'ab1a.html');
      await p.fill('#name-feld', n);
      await p.click('#name-form button[type=submit]');
      for (let i = 0; i < anzahl; i++) {
        const k = p.locator('.karte').nth(i);
        if (falsch.includes(I.ab1a.karten[i].nummer)) {
          const f = I.ab1a.knoepfe.map(b => b.kuerzel).find(x => ![].concat(I.ab1a.karten[i].richtig).includes(x));
          await k.locator(`button[data-kuerzel="${f}"]`).click();
        }
        await k.locator(`button[data-kuerzel="${[].concat(I.ab1a.karten[i].richtig)[0]}"]`).click();
      }
      await p.waitForTimeout(150);
      schueler.push(n);
      await c.close();
    }
  }

  /* ---------------- Teil C: Lehrerseite ---------------- */
  {
    const ctx = await kontextMitServer({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const fehler = [];
    beobachte(page, fehler, SERVER);
    page.on('dialog', d => d.accept());
    // ohne Schlüssel → Eingabe
    await page.goto(basis + 'lehrer-ab1.html');
    pruefe(await page.locator('#l-feld').isVisible(), 'C: ohne Schlüssel erscheint die Eingabe');
    await page.fill('#l-feld', 'falsch');
    await page.click('#l-form button');
    await page.waitForTimeout(300);
    pruefe((await page.locator('#l-inhalt').innerText()).includes('stimmt nicht'), 'C: falscher Schlüssel wird gemeldet');
    // mit Schlüssel in der Adresse
    await page.goto(basis + 'lehrer-ab1.html#k=' + SCHLUESSEL);
    await page.waitForSelector('.l-karte[data-uebung="ab1a"]');
    pruefe(!page.url().includes(SCHLUESSEL), 'C: Schlüssel verschwindet aus der Adresszeile');
    pruefe(await page.locator('.l-spalte').count() === 3 && await page.locator('.l-ziel').count() === 1, 'C: drei Übungen für AB 1 und Spalte „Ziel“');
    const sp = (id) => page.locator('.l-spalte[data-uebung="' + id + '"]');
    const namenIn = async (loc) => (await loc.locator('.l-pille .l-name').allInnerTexts());
    const a = sp('ab1a');
    pruefe(JSON.stringify(await namenIn(a)) === '["Anna-Lena K.","Mia S."]' && (await a.locator('.l-pille').allInnerTexts()).join(' ').includes('3/10'), 'C: Übung 1: nur wer gerade dort ist, Weiteste oben: ' + (await namenIn(a)).join(' | '));
    pruefe(/^2 gerade hier · 2 fertig/.test(await a.locator('.l-zahl').innerText()), 'C: Übung 1: „2 gerade hier · 2 fertig“: ' + await a.locator('.l-zahl').innerText());
    const b = sp('ab1b');
    pruefe(JSON.stringify((await namenIn(b)).sort()) === '["Jonas W.","Tim B."]' && await b.locator('.l-offen').count() === 2, 'C: Übung 2: Jonas W. und Tim B., noch nicht begonnen');
    pruefe((await sp('ab1c').innerText()).includes('Niemand'), 'C: Übung 3: niemand');
    pruefe(await page.locator('.l-pille').count() === 4, 'C: jeder Name nur einmal');
    const oftBlock = page.locator('.l-oft-block').first();
    const oft = await oftBlock.locator('.l-oft li').allInnerTexts();
    pruefe(oft.length === 3 && oft[0].startsWith('Karte 2 · 3×'), 'C: häufigster Fehler Karte 2: ' + oft.join(' | '));
    // Besprechen: Karte groß anzeigen, gewählte falsche Antwort mit Anzahl, Lösung erst nach „Auflösen“
    await oftBlock.locator('.l-oft-knopf').first().click();
    const ansicht = page.locator('.l-besprechen');
    pruefe(await ansicht.isVisible(), 'C: Besprechen-Ansicht öffnet sich');
    pruefe((await ansicht.locator('.l-b-aussage').innerText()).includes('Glas Milch'), 'C: Besprechen zeigt Karte 2');
    const gew = ansicht.locator('.l-b-gewaehlt');
    pruefe(await gew.count() === 1 && (await gew.innerText()).includes('R – richtig gehandelt') && (await gew.innerText()).includes('3× zuerst gewählt'), 'C: gewählte falsche Antwort mit Anzahl');
    pruefe(await ansicht.locator('.l-b-erklaerung').isHidden(), 'C: Erklärung vor dem Auflösen verborgen');
    pruefe(!(await ansicht.innerText()).includes('Lena') && !(await ansicht.innerText()).includes('Mia'), 'C: Besprechen ohne Namen');
    await page.screenshot({ path: path.join(__dirname, 'lehrer-besprechen.png') });
    await page.click('#l-b-auf');
    pruefe(await ansicht.locator('.l-b-erklaerung').isVisible() && await page.locator('.l-aufgeloest .l-b-loesung').count() === 1, 'C: Auflösen zeigt Lösung und Erklärung');
    await page.screenshot({ path: path.join(__dirname, 'lehrer-aufgeloest.png') });
    await page.click('#l-b-weiter');
    pruefe((await ansicht.locator('.l-b-kopf').innerText()).includes('Karte 1'), 'C: Nächste Karte');
    await page.keyboard.press('Escape');
    pruefe(await page.locator('.l-besprechen').count() === 0, 'C: Besprechen schließen mit Esc');
    pruefe((await page.locator('#l-status').innerText()).includes('4 angemeldet'), 'C: Statuszeile');
    // Aktualisierung: neuer Fortschritt erscheint ohne Neuladen
    fs1.setze('ab1', 'Paul F.', { ab1a: { geloest: 10, gesamt: 10, erster: 10, falsch: [], t: Date.now() } });
    await page.waitForTimeout(5600);
    pruefe((await namenIn(b)).includes('Paul F.'), 'C: Anzeige aktualisiert sich selbst (Paul F. bei Übung 2)');
    // Entfernen eines Namens
    await b.locator('.l-pille', { hasText: 'Paul F.' }).locator('.l-weg').click({ force: true });
    await page.waitForTimeout(400);
    pruefe(!(await namenIn(b)).includes('Paul F.'), 'C: Name entfernt');
    // Ziel und Siegerehrung
    const t0 = new Date(2026, 11, 8, 10, 0).getTime();
    const alles = (min, erster) => {
      const f = t0 + min * 60000, u = {};
      for (const id of ['ab1a', 'ab1b', 'ab1c']) u[id] = { geloest: 10, gesamt: I[id].karten.length, erster: erster, falsch: [], t: f, fertig: f };
      for (const id of ['ab1a', 'ab1b', 'ab1c']) u[id].geloest = u[id].gesamt;
      return u;
    };
    fs1.setze('ab1', 'Zweiter', alles(9, 10));
    fs1.setze('ab1', 'Erster', alles(5, 10));
    fs1.setze('ab1', 'Klicker', alles(3, 2));   // am schnellsten, aber durchgeklickt (⚠)
    await page.waitForTimeout(5600);
    const rang = await page.locator('.l-rang .l-platz').allInnerTexts();
    pruefe(rang.length === 3 && rang[0].includes('Erster') && rang[0].includes('10:05') && rang[0].includes('🏆') && rang[1].includes('Zweiter') && rang[2].includes('Klicker'),
      'C: Ziel in Reihenfolge des Fertigwerdens, Durchgeklickte (⚠) dahinter: ' + rang.map(x => x.replace(/\s+/g, ' ')).join(' | '));
    pruefe(await page.locator('.l-rang .l-platz').nth(2).locator('.l-warn').count() === 1 && (await page.locator('.l-rang .l-preis').nth(2).innerText()) === '',
      'C: Durchklicken (⚠) in der Rangliste markiert, ohne Siegeremoji');
    await page.screenshot({ path: path.join(__dirname, 'lehrer-ab1.png') });
    await page.click('#l-sieger');
    pruefe((await page.locator('#l-s-weiter').innerText()).includes('Platz 2') && await page.locator('.l-sieger .l-verdeckt').count() === 2, 'C: Siegerehrung mit zwei Plätzen, zuerst Platz 2');
    await page.keyboard.press('Space'); await page.keyboard.press('Space');
    pruefe((await page.locator('.l-stufe-1 .l-s-name').innerText()) === 'Erster' && await page.locator('.l-sieger .l-verdeckt').count() === 0, 'C: Platz 1 aufgedeckt');
    await page.keyboard.press('Escape');
    // AB 2 ist getrennt
    await page.goto(basis + 'lehrer-ab2.html');
    await page.waitForSelector('.l-spalte');
    pruefe(await page.locator('.l-spalte').count() === 3 && (await page.locator('.l-spalte').first().innerText()).includes('Noch niemand'), 'C: AB 2 eigene Seite, noch leer (Schlüssel gemerkt)');
    // Leeren
    await page.goto(basis + 'lehrer-ab1.html');
    await page.waitForSelector('.l-pille');
    await page.click('#l-leeren');
    await page.waitForTimeout(400);
    pruefe(await page.locator('.l-pille').count() === 0, 'C: Liste geleert');
    const breit = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    pruefe(breit, 'C: kein waagerechtes Scrollen');
    const echteFehler = fehler.filter(f => !/status of 401/.test(f)); // 401 beim absichtlich falschen Schlüssel
    pruefe(echteFehler.length === 0, 'Teil C: keine Konsolenfehler / fremden Anfragen: ' + echteFehler.join(' | '));
    await ctx.close();
  }

  /* ---------------- Teil D: Vorname reicht, Rückfragen, kein Doppelter, fertig bleibt fertig ---------------- */
  {
    const R = 'ab2', UE = 'ab2a', UD = I[UE];
    const personen = () => fs1.L.stand(fs1.raeume[R] || fs1.L.leer(), Date.now()).eintraege;
    const handy = async (opt = {}) => {
      const c = await kontextMitServer({ viewport: { width: 360, height: 740 } });
      if (opt.ohneSpeicher) await c.addInitScript(() => {
        for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new Error('blockiert'); } });
      });
      const p = await c.newPage();
      const fehler = []; beobachte(p, fehler, SERVER);
      await p.goto(basis + UE + '.html');
      return { c, p, fehler };
    };
    const melden = async (p, n) => { await p.fill('#name-feld', n); await p.click('#name-form button[type=submit]'); await p.waitForTimeout(150); };
    const loese = async (p, anzahl) => {
      for (let i = 0; i < anzahl; i++) await p.locator('.karte').nth(i).locator(`button[data-kuerzel="${[].concat(UD.karten[i].richtig)[0]}"]`).click();
      await p.waitForTimeout(150);
    };
    // nur Vorname
    const ben = await handy();
    await melden(ben.p, 'ben');
    pruefe(await ben.p.locator('#uebung-teil').isVisible() && (await ben.p.locator('#name-zeile').innerText()).includes('Ben'), 'D: nur Vorname „Ben“ wird angenommen');
    await loese(ben.p, UD.karten.length);
    // QR-Code noch einmal gescannt (neuer Tab, Stand 0) → am Beamer weiter fertig
    const tab2 = await ben.c.newPage();
    await tab2.goto(basis + UE + '.html'); await tab2.waitForTimeout(200);
    let st = personen();
    pruefe(st.length === 1 && st[0].uebungen[UE].geloest === UD.karten.length, 'D: neuer Tab mit 0 – am Beamer bleibt „fertig“');
    // zweiter Browser derselben Person
    const ben2 = await handy();
    await melden(ben2.p, 'Ben');
    pruefe((await ben2.p.locator('#name-bereich').innerText()).includes('gibt es hier schon') && await ben2.p.locator('#uebung-teil').isHidden(), 'D: gleicher Name → Rückfrage „Sind Sie das?“');
    pruefe(personen().length === 1, 'D: Rückfrage legt keinen zweiten Eintrag an');
    await ben2.p.screenshot({ path: path.join(__dirname, 'handy-rueckfrage.png') });
    await ben2.p.locator('.konflikt-ja').click(); await ben2.p.waitForTimeout(150);
    pruefe(await ben2.p.locator('#uebung-teil').isVisible() && personen().length === 1, 'D: „Ja, das bin ich“ → derselbe Eintrag');
    // andere Person mit gleichem Vornamen
    const ben3 = await handy();
    await melden(ben3.p, 'Ben');
    await ben3.p.click('#konflikt-nein');
    pruefe((await ben3.p.locator('.name-hinweis').innerText()).includes('ersten Buchstaben Ihres Nachnamens') && (await ben3.p.inputValue('#name-feld')) === 'Ben ', 'D: „Nein“ → Hinweis auf den Nachnamen-Buchstaben, Feld mit „Ben “');
    await ben3.p.screenshot({ path: path.join(__dirname, 'handy-nachname.png') });
    await melden(ben3.p, 'Ben S');
    st = personen();
    pruefe(await ben3.p.locator('#uebung-teil').isVisible() && st.length === 2 && st.some(x => x.name === 'Ben S.'), 'D: „Ben S.“ neben „Ben“');
    // gleicher Name mit Buchstabe → zweiter Buchstabe
    const ben4 = await handy();
    await melden(ben4.p, 'Ben S.');
    await ben4.p.click('#konflikt-nein');
    pruefe((await ben4.p.locator('.name-hinweis').innerText()).includes('zweiten Buchstaben') && (await ben4.p.inputValue('#name-feld')) === 'Ben S', 'D: gleicher Name mit Buchstabe → zweiter Buchstabe');
    await melden(ben4.p, 'Ben Sa');
    pruefe(personen().some(x => x.name === 'Ben Sa.'), 'D: „Ben Sa.“ angenommen');
    // nur Vorname, den es mit Buchstaben schon gibt → Auswahl
    const ole = await handy();
    await melden(ole.p, 'Ole K.');
    const ole2 = await handy();
    await melden(ole2.p, 'Ole');
    pruefe((await ole2.p.locator('.konflikt-ja').innerText()).includes('Ole K.'), 'D: nur „Ole“ bei vorhandenem „Ole K.“ → „Ja, ich bin Ole K.“');
    await ole2.p.locator('.konflikt-ja').click(); await ole2.p.waitForTimeout(150);
    pruefe((await ole2.p.locator('#name-zeile').innerText()).includes('Ole K.') && personen().filter(x => x.name.startsWith('Ole')).length === 1, 'D: danach angemeldet als „Ole K.“, ein Eintrag');
    // Browser ohne Speicher: trotzdem nur ein Eintrag
    const ida = await handy({ ohneSpeicher: true });
    await melden(ida.p, 'Ida M.');
    await loese(ida.p, 4);
    st = personen().filter(x => x.name === 'Ida M.');
    pruefe(st.length === 1 && st[0].uebungen[UE].geloest === 4, 'D: Browser ohne Speicher → ein Eintrag mit 4 gelöst (vorher 5 Einträge)');
    // gespeicherter Name trifft in einem anderen Raum auf denselben Namen → Rückfrage erst dort
    await ben3.p.goto(basis + 'ab1a.html');
    pruefe(await ben3.p.locator('#uebung-teil').isVisible(), 'D: anderer Raum ohne Konflikt → keine Rückfrage');
    for (const h of [ben, ben2, ben3, ben4, ole, ole2, ida]) {
      const echt = h.fehler.filter(f => !/status of 409/.test(f));
      pruefe(echt.length === 0, 'D: keine Konsolenfehler: ' + echt.join(' | '));
      await h.c.close();
    }
  }

  await browser.close();
  s.close();
  console.log(`${ok} Prüfungen bestanden, ${nok} fehlgeschlagen`);
  process.exit(nok ? 1 : 0);
})();
