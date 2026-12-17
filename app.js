/* Zuhanykabinszerviz ügybejelentő – az űrlap működése.
 * Háttér: Apps Script Web App (címe a config.js-ben). Kapcsolat leírása: TERV.md 10. pont.
 * A szabályok (kötelező mezők, fájlkorlátok) a háttérben is ellenőrzöttek – itt a vásárló
 * kényelméért ellenőrzünk előre.
 */
(function () {
  'use strict';

  var API = window.KONFIG && window.KONFIG.API_URL;

  // ── Típusonkénti beállítások (egyezzenek a Code.gs TIPUSOK-kal) ──────────
  var TIPUSOK = {
    altalanos:  { cim: 'A megkeresés részletei',  nyilatkozat: 'Elküldöm az általános megkeresésemet.',              megjegyzesKotelezo: true,  aszf: false },
    beuzemeles: { cim: 'A beüzemelés részletei',  nyilatkozat: 'Megrendelem a zuhanykabin beszerelését.',              megjegyzesKotelezo: true,  aszf: true  },
    felmeres:   { cim: 'A felmérés részletei',    nyilatkozat: 'Megrendelem az egyedi méretű termék helyszíni felmérését.', megjegyzesKotelezo: false, aszf: false },
    reklamacio: { cim: 'A reklamáció részletei',  nyilatkozat: 'Beküldöm a reklamációs/garanciális bejelentést.',      megjegyzesKotelezo: false, aszf: false },
    javitas:    { cim: 'A javítás részletei',     nyilatkozat: 'Elküldöm a javítási igényemet.',                       megjegyzesKotelezo: false, aszf: false }
  };

  // ── Fájlkorlátok (TERV.md 8/3) ───────────────────────────────────────────
  var MAX_FAJL_DB = 3;
  var MAX_FAJL_MERET = 10 * 1024 * 1024;
  var MAX_OSSZES_MERET = 25 * 1024 * 1024;
  var ENGEDETT = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'pdf'];

  var $ = function (sel, gyoker) { return (gyoker || document).querySelector(sel); };
  var $$ = function (sel, gyoker) { return Array.prototype.slice.call((gyoker || document).querySelectorAll(sel)); };

  var urlap = $('#urlap');
  var mezok = $('#mezok');
  var fajlInput = $('#fajlok');
  var feltolto = $('#feltolto');
  var fajlLista = $('#fajllista');
  var gomb = $('#kuldes-gomb');
  var ablak = $('#ablak');

  var kivalasztottFajlok = [];
  var aktivTipus = '';


  // ═════════════════════════════════════════════════════════════════════════
  // Típusváltás
  // ═════════════════════════════════════════════════════════════════════════

  $$('input[name="tipus"]').forEach(function (radio) {
    radio.addEventListener('change', function () { tipusBeallit(radio.value); });
  });

  function tipusBeallit(tipus) {
    var t = TIPUSOK[tipus];
    if (!t) return;
    var elsoValasztas = !aktivTipus;
    aktivTipus = tipus;

    // Csak az aktív típus mezői látszanak; a rejtett fieldset "disabled", így nem kerül a beküldésbe
    $$('.tipusresz').forEach(function (fs) {
      var aktiv = fs.getAttribute('data-tipus') === tipus;
      fs.hidden = !aktiv;
      fs.disabled = !aktiv;
    });

    $$('[data-figyelem]').forEach(function (p) { p.hidden = p.getAttribute('data-figyelem') !== tipus; });

    $('#reszletek-cim').textContent = t.cim;
    $('#megjegyzes-csillag').hidden = !t.megjegyzesKotelezo;
    $('#nyilatkozat-szoveg').textContent = t.nyilatkozat;
    $('#aszf-sor').hidden = !t.aszf;

    hibaTorol('tipus');
    mezok.hidden = false;
    if (elsoValasztas) {
      $('#nev').focus({ preventScroll: true });
      mezok.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }


  // ═════════════════════════════════════════════════════════════════════════
  // Beépítés típusa (Beüzemelés): csak a választott kártya méretmezői aktívak
  // ═════════════════════════════════════════════════════════════════════════

  function beepitesMeretekBeallit() {
    var valasztott = urlap.querySelector('input[name="beepites_tipusa"]:checked');
    $$('.beepites__meretek').forEach(function (fs) {
      var aktiv = !!valasztott && fs.getAttribute('data-beepites') === valasztott.value;
      fs.hidden = !aktiv;
      fs.disabled = !aktiv;
    });
  }
  $$('input[name="beepites_tipusa"]').forEach(function (r) {
    r.addEventListener('change', function () { hibaTorol('beepites_tipusa'); beepitesMeretekBeallit(); });
  });
  // A képre kattintva is kiválasztható a típus
  $$('.beepites__kep').forEach(function (kep) {
    kep.addEventListener('click', function () {
      var r = kep.closest('.beepites').querySelector('input[name="beepites_tipusa"]');
      if (r && !r.matches(':disabled')) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); }
    });
  });
  urlap.addEventListener('reset', function () { setTimeout(beepitesMeretekBeallit, 0); });

  /** A választott beépítési típus a megadott méretekkel, egy szövegben – így a háttér változtatás nélkül menti
   *  (a táblázat „Beépítés típusa” oszlopába és az e-mailekbe kerül). Pl. „zuhanytálcára – L1: 90 cm, L2: 85 cm” */
  function beepitesSzoveg() {
    var valasztott = mezoKeres('beepites_tipusa') && urlap.querySelector('input[name="beepites_tipusa"]:checked');
    if (!valasztott) return '';
    var fs = $('.beepites__meretek[data-beepites="' + valasztott.value + '"]');
    var meretek = fs ? $$('input[data-meret]', fs).filter(function (i) { return i.value.trim(); })
      .map(function (i) { return i.getAttribute('data-meret') + ': ' + i.value.trim(); }) : [];
    return valasztott.value + (meretek.length ? ' – ' + meretek.join(', ') : '');
  }


  // ═════════════════════════════════════════════════════════════════════════
  // Fájlok
  // ═════════════════════════════════════════════════════════════════════════

  fajlInput.addEventListener('change', function () {
    fajlokHozzaad(Array.prototype.slice.call(fajlInput.files));
    fajlInput.value = '';   // ugyanaz a fájl újra kiválasztható legyen
  });

  ['dragenter', 'dragover'].forEach(function (esemeny) {
    feltolto.addEventListener(esemeny, function () { feltolto.classList.add('feltolto--huzas'); });
  });
  ['dragleave', 'drop'].forEach(function (esemeny) {
    feltolto.addEventListener(esemeny, function () { feltolto.classList.remove('feltolto--huzas'); });
  });

  function kiterjesztes(nev) {
    var reszek = String(nev).toLowerCase().split('.');
    return reszek.length > 1 ? reszek.pop() : '';
  }

  function fajlokHozzaad(ujak) {
    var hibak = [];
    ujak.forEach(function (f) {
      if (kivalasztottFajlok.length >= MAX_FAJL_DB) {
        hibak.push('Legfeljebb ' + MAX_FAJL_DB + ' fájlt csatolhat.');
        return;
      }
      if (ENGEDETT.indexOf(kiterjesztes(f.name)) === -1) {
        hibak.push('Nem engedélyezett fájltípus: ' + f.name + '. Elfogadott: JPG, PNG, HEIC, PDF.');
        return;
      }
      if (f.size === 0) { hibak.push('Üres fájl: ' + f.name + '.'); return; }
      if (f.size > MAX_FAJL_MERET) { hibak.push('Túl nagy fájl (max. 10 MB): ' + f.name + '.'); return; }
      if (osszMeret() + f.size > MAX_OSSZES_MERET) { hibak.push('A fájlok együttes mérete legfeljebb 25 MB lehet.'); return; }
      kivalasztottFajlok.push(f);
    });
    fajlListaRajzol();
    // ismétlődő üzenetek kiszűrése
    hibak = hibak.filter(function (h, i) { return hibak.indexOf(h) === i; });
    if (hibak.length) hibaMutat('fajlok', hibak.join(' ')); else hibaTorol('fajlok');
  }

  function osszMeret() {
    return kivalasztottFajlok.reduce(function (s, f) { return s + f.size; }, 0);
  }

  function meretSzoveg(bajt) {
    if (bajt < 1024 * 1024) return Math.max(1, Math.round(bajt / 1024)) + ' kB';
    return (bajt / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
  }

  function fajlListaRajzol() {
    fajlLista.innerHTML = '';
    kivalasztottFajlok.forEach(function (f, i) {
      var li = document.createElement('li');
      var nev = document.createElement('span');
      nev.className = 'fajllista__nev';
      nev.textContent = f.name;
      var meret = document.createElement('span');
      meret.className = 'fajllista__meret';
      meret.textContent = meretSzoveg(f.size);
      nev.appendChild(meret);
      var torles = document.createElement('button');
      torles.type = 'button';
      torles.textContent = 'Eltávolítás';
      torles.setAttribute('aria-label', f.name + ' eltávolítása');
      torles.addEventListener('click', function () {
        kivalasztottFajlok.splice(i, 1);
        fajlListaRajzol();
        hibaTorol('fajlok');
      });
      li.appendChild(nev);
      li.appendChild(torles);
      fajlLista.appendChild(li);
    });
    feltolto.hidden = kivalasztottFajlok.length >= MAX_FAJL_DB;
  }

  function fajlBase64(f) {
    return new Promise(function (ok, hiba) {
      var olvaso = new FileReader();
      olvaso.onload = function () { ok({ nev: f.name, mime: f.type || '', adat: olvaso.result }); };
      olvaso.onerror = function () { hiba(new Error('A fájl nem olvasható: ' + f.name)); };
      olvaso.readAsDataURL(f);
    });
  }


  // ═════════════════════════════════════════════════════════════════════════
  // Ellenőrzés
  // ═════════════════════════════════════════════════════════════════════════

  function hibaMutat(kulcs, uzenet) {
    var p = $('[data-hiba="' + kulcs + '"]:not([disabled] *)') || $('[data-hiba="' + kulcs + '"]');
    if (p) { p.textContent = uzenet; p.hidden = false; }
    var mezo = mezoKeres(kulcs);
    if (mezo) mezo.setAttribute('aria-invalid', 'true');
  }

  function hibaTorol(kulcs) {
    $$('[data-hiba="' + kulcs + '"]').forEach(function (p) { p.hidden = true; p.textContent = ''; });
    var mezo = mezoKeres(kulcs);
    if (mezo) mezo.removeAttribute('aria-invalid');
  }

  /** Az aktív (nem letiltott) mező a megadott névvel. */
  function mezoKeres(nev) {
    // :disabled a letiltott fieldsetben lévő mezőkre is igaz (az el.disabled nem)
    return $$('[name="' + nev + '"]').filter(function (el) { return !el.matches(':disabled'); })[0] || null;
  }

  function ertek(nev) {
    var el = mezoKeres(nev);
    return el ? el.value.trim() : '';
  }

  // Gépelés közben eltűnik a mező hibája
  urlap.addEventListener('input', function (e) {
    if (e.target.name) hibaTorol(e.target.name);
    if (/^el_/.test(e.target.name || '')) hibaTorol('elfogadasok');
  });

  function ellenoriz() {
    var hibak = [];
    var t = TIPUSOK[aktivTipus];
    if (!t) { hibaMutat('tipus', 'Kérjük, válassza ki a bejelentés típusát.'); return ['tipus']; }

    function kotelezo(nev, uzenet) {
      if (!ertek(nev)) { hibaMutat(nev, uzenet); hibak.push(nev); return false; }
      return true;
    }

    kotelezo('nev', 'Kérjük, adja meg a nevét.');
    if (kotelezo('email', 'Kérjük, adja meg az e-mail címét.') &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ertek('email'))) {
      hibaMutat('email', 'Kérjük, érvényes e-mail címet adjon meg.'); hibak.push('email');
    }
    if (kotelezo('telefon', 'Kérjük, adja meg a telefonszámát.') &&
        (ertek('telefon').match(/\d/g) || []).length < 8) {
      hibaMutat('telefon', 'Kérjük, érvényes telefonszámot adjon meg.'); hibak.push('telefon');
    }
    if (kotelezo('irsz', 'Kérjük, adja meg az irányítószámot.') && !/^\d{4}$/.test(ertek('irsz'))) {
      hibaMutat('irsz', 'Az irányítószám 4 számjegyből áll.'); hibak.push('irsz');
    }
    kotelezo('varos', 'Kérjük, adja meg a várost.');
    kotelezo('cim', 'Kérjük, adja meg a címet.');

    if (aktivTipus === 'javitas') kotelezo('hibaleiras', 'Kérjük, írja le a tapasztalt hibát.');
    if (aktivTipus === 'beuzemeles' && !urlap.querySelector('input[name="beepites_tipusa"]:checked')) {
      hibaMutat('beepites_tipusa', 'Kérjük, válassza ki a beépítés típusát.'); hibak.push('beepites_tipusa');
    }
    if (t.megjegyzesKotelezo) kotelezo('megjegyzes', 'Kérjük, írja le röviden, miben segíthetünk.');

    var elfogadasOk = urlap.el_nyilatkozat.checked && urlap.el_adatkezeles.checked &&
      (!t.aszf || urlap.el_aszf.checked);
    if (!elfogadasOk) {
      hibaMutat('elfogadasok', 'A beküldéshez kérjük, fogadja el az összes nyilatkozatot.');
      hibak.push('elfogadasok');
    }
    return hibak;
  }


  // ═════════════════════════════════════════════════════════════════════════
  // Beküldés
  // ═════════════════════════════════════════════════════════════════════════

  urlap.addEventListener('submit', function (e) {
    e.preventDefault();
    var osszesito = $('#osszesito-hiba');
    osszesito.hidden = true;

    var hibak = ellenoriz();
    if (hibak.length) {
      var elso = hibak[0] === 'elfogadasok' ? urlap.el_nyilatkozat
        : hibak[0] === 'tipus' ? $('input[name="tipus"]') : mezoKeres(hibak[0]);
      if (elso) { elso.focus({ preventScroll: true }); elso.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      return;
    }

    var t = TIPUSOK[aktivTipus];
    var fd = new FormData(urlap);   // a letiltott (rejtett típusú) mezők kimaradnak
    var adat = {
      tipus: aktivTipus,
      nev: ertek('nev'), email: ertek('email'), telefon: ertek('telefon'),
      irsz: ertek('irsz'), varos: ertek('varos'), cim: ertek('cim'),
      megjegyzes: ertek('megjegyzes'),
      termekek: fd.get('termekek') || '',
      beepites_tipusa: beepitesSzoveg(),
      ellenorzo_lista: fd.getAll('ellenorzo_lista'),
      vizvezetek: fd.getAll('vizvezetek'),
      felmerendo: fd.get('felmerendo') || '',
      gyarto: fd.get('gyarto') || '',
      termektipus: fd.get('termektipus') || '',
      termekazonosito: fd.get('termekazonosito') || '',
      vasarlas: fd.get('vasarlas') || '',
      hibaleiras: fd.get('hibaleiras') || '',
      elfogadasok: {
        nyilatkozat: urlap.el_nyilatkozat.checked,
        adatkezeles: urlap.el_adatkezeles.checked,
        aszf: t.aszf ? urlap.el_aszf.checked : false
      },
      weboldal: urlap.weboldal.value,
      fajlok: []
    };

    gomb.disabled = true;
    ablakToltes(kivalasztottFajlok.length ? 'Fájlok feltöltése folyamatban. Kérjük, ne zárja be az oldalt.' : 'Kérjük, ne zárja be az oldalt.');
    var kezdes = Date.now();

    Promise.all(kivalasztottFajlok.map(fajlBase64))
      .then(function (fajlok) {
        adat.fajlok = fajlok;
        return fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // így nincs CORS-előkérés
          body: JSON.stringify(adat)
        });
      })
      .then(function (valasz) { return valasz.json(); })
      .then(function (v) {
        if (!v || !v.ok) throw new Error((v && v.hiba) || 'Váratlan hiba történt. Kérjük, próbálja újra később.');
        // Az animáció legalább egy rövid ideig látsszon, ne villanjon
        var hatra = Math.max(0, 1200 - (Date.now() - kezdes));
        setTimeout(function () { sikerMutat(v.azonosito, adat.email); }, hatra);
      })
      .catch(function (err) {
        var uzenet = err && err.message && !/fetch|network|json|load failed/i.test(err.message)
          ? err.message
          : 'Nem sikerült elküldeni a bejelentést. Kérjük, ellenőrizze az internetkapcsolatot, és próbálja újra.';
        ablakBezar();
        osszesito.textContent = uzenet;
        osszesito.hidden = false;
        osszesito.scrollIntoView({ behavior: 'smooth', block: 'center' });
      })
      .then(function () { gomb.disabled = false; });
  });

  // ── Beküldés ablak ──────────────────────────────────────────────────────
  function ablakToltes(szoveg) {
    $('#ablak-toltes-szoveg').textContent = szoveg;
    $('#ablak-toltes').hidden = false;
    $('#ablak-siker').hidden = true;
    ablak.hidden = false;
    document.body.classList.add('ablak-nyitva');
    $('.ablak__doboz').focus({ preventScroll: true });
  }

  function sikerMutat(azonosito, email) {
    $('#siker-kod').textContent = azonosito || '–';
    $('#siker-email').textContent = email;
    $('#ablak-toltes').hidden = true;
    $('#ablak-siker').hidden = false;
    $('#uj-bejelentes').focus({ preventScroll: true });
  }

  function ablakBezar() {
    ablak.hidden = true;
    document.body.classList.remove('ablak-nyitva');
  }

  function sikerBezar() {
    urlap.reset();
    kivalasztottFajlok = [];
    fajlListaRajzol();
    $$('.hiba').forEach(function (p) { p.hidden = true; });
    $$('[aria-invalid]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    aktivTipus = '';
    mezok.hidden = true;
    ablakBezar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('#uj-bejelentes').addEventListener('click', sikerBezar);
  // Esc csak a visszaigazolásnál zár (küldés közben nem)
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !ablak.hidden && !$('#ablak-siker').hidden) sikerBezar();
  });


  // ═════════════════════════════════════════════════════════════════════════
  // Árlista + jogi linkek (a táblázat Árak / Beállítások lapjáról)
  // ═════════════════════════════════════════════════════════════════════════

  function linkBeallit(link, url) {
    if (/^https?:\/\//i.test(url || '')) {
      link.href = url;
    } else {
      // Nincs (még) érvényes link: sima szövegként jelenik meg
      var span = document.createElement('span');
      span.textContent = link.textContent;
      link.replaceWith(span);
    }
  }

  function arlistaBetolt() {
    var allapot = $('#arlista-allapot');
    fetch(API + '?action=arak')
      .then(function (v) { return v.json(); })
      .then(function (v) {
        if (!v || !v.ok) throw new Error();
        var lista = $('#arlista-sorok');
        (v.arak || []).forEach(function (a) {
          var li = document.createElement('li');
          li.className = 'arlista__sor';
          var fej = document.createElement('div');
          fej.className = 'arlista__fej';
          var nev = document.createElement('span');
          nev.className = 'arlista__nev';
          nev.textContent = a.megnevezes;
          var ar = document.createElement('span');
          ar.className = 'arlista__ar';
          // A „Ft” mindig az ár után áll; ha a táblázatban az árban vagy az egységben is szerepel, kiszedjük
          var arSzoveg = String(a.ar || '').replace(/\s*Ft\s*$/i, '').trim();
          ar.textContent = arSzoveg ? arSzoveg + ' Ft' : '';
          var egysegSzoveg = String(a.egyseg || '').replace(/^\s*Ft\b\s*/i, '').trim();
          if (egysegSzoveg) {
            var egyseg = document.createElement('span');
            egyseg.className = 'arlista__egyseg';
            egyseg.textContent = egysegSzoveg;
            ar.appendChild(egyseg);
          }
          fej.appendChild(nev);
          fej.appendChild(ar);
          li.appendChild(fej);
          if (a.reszletek) {
            var r = document.createElement('p');
            r.className = 'arlista__reszlet';
            r.textContent = a.reszletek;
            li.appendChild(r);
          }
          lista.appendChild(li);
        });
        var b = v.beallitasok || {};
        if (b.arlista_labjegyzet) { $('#arlista-labjegyzet').textContent = b.arlista_labjegyzet; $('#arlista-labjegyzet').hidden = false; }
        if (b.arlista_ervenyesseg) { $('#arlista-ervenyesseg').textContent = b.arlista_ervenyesseg; $('#arlista-ervenyesseg').hidden = false; }
        allapot.hidden = true;
        if (b.adatkezeles_url) linkBeallit($('#adatkezeles-link'), b.adatkezeles_url);
        linkBeallit($('#aszf-link'), b.aszf_url);
      })
      .catch(function () {
        allapot.textContent = 'Az árlista most nem érhető el. Kérjük, érdeklődjön a szervizben.';
        linkBeallit($('#aszf-link'), '');
      });
  }

  if (!API) {
    $('#arlista-allapot').textContent = 'Hiányzik a háttér címe (config.js).';
  } else {
    arlistaBetolt();
  }
})();
