if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
{
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64e = u => btoa(String.fromCharCode(...new Uint8Array(u)));
const LS = {
  get(k, d) { try { const v = localStorage.getItem('tcvc.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tcvc.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('tcvc.' + k); } catch {} }
};
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
const frDate = s => { if (!s) return ''; const [y,m,d] = s.slice(0,10).split('-'); return `${d}/${m}/${y}`; };
const JOURS = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
const longDate = d => `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

let KEY = null, DATA = null, META = null, FROM_CACHE = false, KEEP = false;
const app = $('#app');

// ---------- Chiffrement et réseau ----------
async function deriveKey(code, meta) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:b64d(meta.salt), iterations:meta.iter}, base, 256);
}
const importKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
async function decrypt(buf) { const u = new Uint8Array(buf); return crypto.subtle.decrypt({name:'AES-GCM', iv:u.slice(0,12)}, KEY, u.slice(12)); }
async function getMeta(fresh) {
  const r = await fetch('k.json' + (fresh ? '?t=' + Date.now() : ''), {cache: fresh ? 'no-store' : 'default'});
  if (!r.ok) throw new Error('k.json');
  FROM_CACHE = r.headers.get('x-tcvc-cache') === '1';
  return r.json();
}
async function loadData(fresh) {
  META = await getMeta(fresh);
  const r = await fetch('d.bin?r=' + META.rev);
  if (!r.ok) throw new Error('d.bin');
  DATA = JSON.parse(new TextDecoder().decode(await decrypt(await r.arrayBuffer())));
  DATA.planning = DATA.planning || []; DATA.taches = DATA.taches || [];
}
const photoCache = new Map();
function photoURL(id, thumb) {
  const k = id + (thumb ? '-t' : '');
  if (!photoCache.has(k)) {
    const p = (async () => {
      const r = await fetch(`p/${k}.bin?h=${(DATA.photos || {})[id] || ''}`);
      if (!r.ok) throw new Error('photo');
      return URL.createObjectURL(new Blob([await decrypt(await r.arrayBuffer())], {type:'image/jpeg'}));
    })();
    photoCache.set(k, p); p.catch(() => photoCache.delete(k));
  }
  return photoCache.get(k);
}
function hydrate(root) {
  root.querySelectorAll('img[data-ph]:not([src])').forEach(img => photoURL(img.dataset.ph, img.dataset.t === '1').then(u => { img.src = u; }).catch(() => {}));
}
async function precache() {
  if (!navigator.onLine || !DATA.photos || LS.get('precached') === META.rev) return;
  for (const [id, h] of Object.entries(DATA.photos)) for (const s of ['', '-t']) { try { await fetch(`p/${id}${s}.bin?h=${h}`); } catch { return; } }
  LS.set('precached', META.rev);
}

// ---------- Données dérivées ----------
const site = id => DATA.sites.find(s => s.id === id);
const openTasks = id => DATA.taches.filter(t => (!id || t.site === id) && t.statut !== 'Fait');
function itemsOn(day) {
  const ds = iso(day);
  const list = DATA.planning.filter(p => p.date === ds).slice();
  const r = DATA.reunion;
  if (r && day.getDay() === r.jour) list.push({id: 'reunion-' + ds, date: ds, debut: r.debut, fin: r.fin, titre: r.titre, reunion: true});
  return list.sort((a, b) => (a.debut || '99').localeCompare(b.debut || '99'));
}
const TYPE_CLS = {'Préventif':'t-mens', 'Visite mensuelle':'t-mens', 'Visite':'t-mens', 'Ronde':'t-mens', 'Curatif':'t-dep', 'Dépannage':'t-dep', 'Travaux':'t-prev', 'Divers':'t-div', 'Prise en charge':'t-div'};
function isDone(p) {
  if (p.reunion) return false;
  if (p.statut === 'Clôturé' || p.statut === 'Fait' || p.statut === 'Fait, bon à remplir') return true;
  if (p.statut === 'Ouvert' || p.statut === 'À replanifier') return false;
  return p.date < iso(new Date());
}
function visitPoints(p) {
  const s = site(p.site); if (!s) return [];
  const vs = s.visites || [];
  const v = vs.find(x => x.type === p.type) || (p.type === 'Préventif' ? vs[0] : null);
  return (p.points || (v ? v.points : [])).map(t => ({t})).concat(openTasks(p.site).map(t => ({t: t.titre, tache: true})));
}

// ---------- Interface commune ----------
const ICON = {
  plan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  sites: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-7h6v7"/></svg>',
  tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg>'
};
function shell(title, body, opts = {}) {
  const h = location.hash.slice(1);
  const tab = h.startsWith('site') || h.startsWith('contrat') ? 'sites' : h === 'taches' ? 'tasks' : 'plan';
  const n = openTasks().length;
  app.innerHTML = `
  <header class="top">${opts.back ? `<button class="back" aria-label="Retour" data-act="back">‹</button>` : ''}
    <div class="tt">${esc(title)}</div>
    <button class="st" data-act="sync" aria-label="Actualiser">${FROM_CACHE || !navigator.onLine ? 'Hors ligne' : 'À jour'} · ${esc(frDate(DATA.maj))} ⟳</button></header>
  <main>${body}<div class="end"></div></main>
  <nav class="bar">
    <a href="#" class="${tab==='plan'?'on':''}">${ICON.plan}Planning</a>
    <a href="#sites" class="${tab==='sites'?'on':''}">${ICON.sites}Sites</a>
    <a href="#taches" class="${tab==='tasks'?'on':''}">${ICON.tasks}Tâches${n ? `<span class="nb">${n}</span>` : ''}</a>
  </nav>`;
  hydrate(app);
  if (!KEEP && !opts.keepScroll) window.scrollTo(0, 0);
  KEEP = false;
}
function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }

// ---------- Planning ----------
function visitPers(p) {
  const txt = (p.gammes || []).map(g => g[1]).concat(p.perio || [], [p.objet || '', p.titre || '']);
  const out = [];
  [['Annuel', /annuel/i], ['Semestriel', /semestr/i], ['Trimestriel', /trimestr/i], ['Mensuel', /mensuel/i], ['Relevé', /relev/i], ['Ronde', /ronde|surveillance/i]]
    .forEach(([l, re]) => { if (txt.some(t => re.test(t))) out.push(l); });
  return out;
}
function visitCard(p) {
  if (p.reunion) return `<div class="vis reu"><div class="h">${esc(p.debut)}<small>${esc(p.fin)}</small></div><div><b>${esc(p.titre)}</b><div class="mut small">Rien d'autre sur ce créneau</div></div></div>`;
  const s = site(p.site) || {};
  const done = isDone(p);
  const pts = visitPoints(p).length + (p.gammes || []).reduce((n, g) => n + g[2].length, 0), st = LS.get('v.' + p.id, []).length + LS.get('g.' + p.id, []).length;
  return `<a class="vis ${TYPE_CLS[p.type] || ''}${done ? ' done' : ''}" href="#visite/${esc(p.id)}">
    <div class="h">${esc(p.debut || '—')}${p.fin ? `<small>${esc(p.fin)}</small>` : ''}</div>
    <div><b>${esc(s.nom || p.lieu || p.titre || 'Intervention')}</b>
      <div class="small vtype">${esc(p.type || '')}${visitPers(p).map(l => `<em class="per ${PER_CLS(l)}">${l}</em>`).join('')}${p.titre && (s.nom || p.lieu) ? ' · ' + esc(p.titre) : ''}</div>
      <div class="mut small">${esc([s.ville || p.ville, p.duree, p.ref ? 'Twimm ' + p.ref : ''].filter(Boolean).join(' · '))}</div></div>
    ${(() => { const o = crGet(p); return crFilled(o) && !o.envoye ? '<span class="badge w">CR à envoyer</span>' : ''; })()}${p.badge && !isDone(p) ? `<span class="badge w">${esc(p.badge)}</span>` : p.statut === 'À replanifier' ? '<span class="badge r">À replanifier</span>' : p.statut === 'Fait, bon à remplir' ? '<span class="badge r">Bon à remplir</span>' : done ? '<span class="badge ok">Fait ✓</span>' : (p.statut === 'Ouvert' && p.date < iso(new Date())) ? '<span class="badge r">Pas clôturé</span>' : pts ? `<span class="badge${st === pts ? ' ok' : ''}">${st}/${pts}</span>` : '<span class="chev">›</span>'}</a>`;
}
// Temps libre : trous d'au moins 30 min dans les horaires de travail (jours ouvrés, aujourd'hui et après)
const HORAIRES = () => DATA.horaires || [['08:00', '12:00'], ['13:00', '17:00']];
const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const toHM = n => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const durTxt = n => (n >= 60 ? Math.floor(n / 60) + ' h' + (n % 60 ? ' ' + String(n % 60).padStart(2, '0') : '') : n + ' min');
function freeSlots(day, its) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (day < today || day.getDay() === 0 || day.getDay() === 6) return [];
  let from = 0;
  if (iso(day) === iso(today)) { const n = new Date(); from = Math.ceil((n.getHours() * 60 + n.getMinutes()) / 15) * 15; }
  const busy = its.filter(p => p.debut && p.fin && p.statut !== 'À replanifier').map(p => [toMin(p.debut), toMin(p.fin)]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [ha, hb] of HORAIRES().map(x => x.map(toMin))) {
    let cur = Math.max(ha, from);
    for (const [a, b] of busy) { if (b <= cur || a >= hb) continue; if (a - cur >= 30) out.push([cur, a]); cur = Math.max(cur, b); }
    if (hb - cur >= 30) out.push([cur, hb]);
  }
  return out;
}
function dayCards(d) {
  const its = itemsOn(d), fr = freeSlots(d, its);
  const cards = its.map(p => [p.debut ? toMin(p.debut) : 9999, visitCard(p)])
    .concat(fr.map(([a, b]) => [a + 0.5, `<div class="vis libre"><div class="h">${toHM(a)}<small>${toHM(b)}</small></div><div><b>Libre · ${durTxt(b - a)}</b></div></div>`]))
    .sort((x, y) => x[0] - y[0]).map(x => x[1]);
  return {html: cards.join(''), libre: fr.reduce((n, [a, b]) => n + b - a, 0), n: its.length};
}
function viewPlanning() {
  const mode = LS.get('pv', 'jour');
  const today = new Date(); today.setHours(0,0,0,0);
  const cur = parse(LS.get('pd', iso(today)));
  let title = '', body = '';
  if (mode === 'jour') {
    title = cap(longDate(cur));
    const dc = dayCards(cur);
    body = `${dc.libre ? `<p class="mut small" style="margin:-6px 2px 10px">Temps libre : <b>${durTxt(dc.libre)}</b></p>` : ''}<div class="stack">${dc.html || '<div class="empty">Rien de prévu ce jour-là.</div>'}</div>`;
  } else if (mode === 'semaine') {
    const m = monday(cur);
    title = `Semaine du ${m.getDate()} ${MOIS[m.getMonth()]}`;
    body = [0,1,2,3,4,5,6].map(i => { const d = addDays(m, i), its = itemsOn(d); if (i > 4 && !its.length) return '';
      const dc = dayCards(d);
      return `<button class="day${iso(d) === iso(today) ? ' today' : ''}" data-goday="${iso(d)}">${cap(longDate(d))}<span>${dc.libre ? `<em class="lib">${durTxt(dc.libre)} libre</em>` : ''}${its.filter(x => !x.reunion).length || ''}</span></button><div class="stack">${dc.html || '<div class="empty sm">Rien de prévu</div>'}</div>`; }).join('');
  } else {
    title = cap(MOIS[cur.getMonth()]) + ' ' + cur.getFullYear();
    const start = monday(new Date(cur.getFullYear(), cur.getMonth(), 1));
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i); if (i % 7 === 0 && i >= 28 && d.getMonth() !== cur.getMonth()) break;
      const its = itemsOn(d).filter(x => !x.reunion);
      cells += `<button class="cell${d.getMonth() !== cur.getMonth() ? ' out' : ''}${iso(d) === iso(today) ? ' today' : ''}${iso(d) === iso(cur) ? ' sel' : ''}" data-pick="${iso(d)}"><span>${d.getDate()}</span><i>${its.slice(0,4).map(x => `<em class="${TYPE_CLS[x.type] || ''}"></em>`).join('')}</i></button>`;
    }
    body = `<div class="cal"><div class="cal-h">${['L','M','M','J','V','S','D'].map(x => `<span>${x}</span>`).join('')}</div><div class="cal-g">${cells}</div></div>
      <h2 class="dayt">${cap(longDate(cur))}</h2><div class="stack">${dayCards(cur).html || '<div class="empty sm">Rien de prévu</div>'}</div>`;
  }
  const empty = !DATA.planning.length ? `<div class="note">Planning pas encore recopié depuis Twimm. Demande à Claude : « recopie mon planning ».</div>` : (DATA.planningMaj ? `<p class="mut small" style="margin:-4px 2px 10px">Recopié de Twimm le ${esc(frDate(DATA.planningMaj))}</p>` : '');
  shell('Planning', `
  <div class="pnav"><div class="seg">${[['jour','Jour'],['semaine','Semaine'],['mois','Mois']].map(([k,l]) => `<button data-pv="${k}" class="${mode===k?'on':''}">${l}</button>`).join('')}</div>
  <div class="arrows"><button data-shift="-1" aria-label="Précédent">‹</button><button data-today>Auj.</button><button data-shift="1" aria-label="Suivant">›</button></div></div>
  <h1 class="ptitle">${esc(title)}</h1>${empty}${body}
  <div class="leg"><span><em class="t-mens"></em>Préventif</span><span><em class="t-dep"></em>Curatif</span><span><em class="t-prev"></em>Travaux</span><span><em class="t-div"></em>Divers</span><span><em class="t-lib"></em>Libre</span></div>`, {keepScroll: KEEP});
  app.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => { LS.set('pv', b.dataset.pv); viewPlanning(); });
  app.querySelectorAll('[data-shift]').forEach(b => b.onclick = () => { const k = +b.dataset.shift; LS.set('pd', iso(mode === 'jour' ? addDays(cur, k) : mode === 'semaine' ? addDays(cur, 7 * k) : new Date(cur.getFullYear(), cur.getMonth() + k, 1))); viewPlanning(); });
  app.querySelector('[data-today]').onclick = () => { LS.set('pd', iso(today)); viewPlanning(); };
  app.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { LS.set('pd', b.dataset.pick); KEEP = true; viewPlanning(); });
  app.querySelectorAll('[data-goday]').forEach(b => b.onclick = () => { LS.set('pd', b.dataset.goday); LS.set('pv', 'jour'); viewPlanning(); });
}

// ---------- Blocs communs ----------
function accesBox(s) {
  return `<div class="box blue">${s.acces.map(a => `<div class="row"><b>${esc(a.k)}</b><span>${a.code ? `<span class="code">${esc(a.code)}</span>${a.v ? '<br>' : ''}` : ''}${a.v ? esc(a.v) : (a.code ? '' : '<span class="vide">À compléter</span>')}${a.ph ? `<br><button type="button" class="ph-in" data-full="${esc(a.ph)}" data-cap="${esc(a.k)}"><img data-ph="${esc(a.ph)}" data-t="1" alt=""></button>` : ''}</span></div>`).join('')}</div>`;
}
const PER_CLS = l => /ronde|surveil/i.test(l) ? 'pro' : /analyse/i.test(l) ? 'px' : /mensuel/i.test(l) ? 'pm' : /relev/i.test(l) ? 'pr' : /trimestr/i.test(l) ? 'pt' : /semestr/i.test(l) ? 'ps' : /annuel/i.test(l) ? 'pa' : 'px';
function contratBox(c) {
  if (!c) return '';
  return `<section class="card ctr"><div class="sec-h"><h2>Contrat</h2><span class="mut small">visites prévues</span></div>
  ${c.notes && c.notes.length ? c.notes.map(n => `<div class="ctr-note">${esc(n)}</div>`).join('') : ''}
  ${c.lignes.map(l => `<div class="ctr-l"><span class="per ${PER_CLS(l[0])}">${esc(l[0])}</span><div class="eqt">${l[1].map(e => `<span>${esc(e)}</span>`).join('')}</div></div>`).join('')}
  <p class="mut small ctr-src">${esc(c.source)}.</p></section>`;
}
const normN = n => (n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\(.*?\)|crous|residence|sdc|lycee|ccas toulon|chaud|^\W+/g, ' ').replace(/\b(les|le|la|l|de|du|des)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function contratFor(name) {
  const n = normN(name); if (!n) return null;
  return (DATA.contrats || []).find(c => { const m = normN(c.nom); return m && (n === m || n.includes(m) || m.includes(n)); }) || null;
}
function viewContrat(id) {
  const c = (DATA.contrats || []).find(x => x.id === id); if (!c) { location.hash = 'sites'; return; }
  if (c.fiche) { location.hash = 'site/' + c.fiche; return; }
  const up = DATA.planning.filter(p => !p.reunion && contratFor(p.lieu) === c && p.date >= iso(new Date())).sort((a, b) => a.date.localeCompare(b.date))[0];
  shell(c.nom, `<div class="vhead"><h1>${esc(c.nom)}</h1>${c.ville ? `<div class="mut">${esc(c.ville)}</div>` : ''}</div>
  ${up ? `<a class="next" href="#visite/${esc(up.id)}"><span>Prochaine visite</span><b>${esc(cap(longDate(parse(up.date))))} · ${esc(up.type || '')}</b></a>` : ''}
  ${contratBox(c, {page: true})}
  ${histBlock(histMerged(c.id))}
  ${(() => { const m = mesuresBlock(c.id); return m ? `<section class="card"><h2>Mesures</h2><div class="msrs">${m}</div></section>` : ''; })()}
  <p class="mut small" style="margin:12px 2px">Pas encore de fiche complète : à ta prochaine visite, dis à Claude ce que tu vois (accès, équipements, photos) et il la crée.</p>`, {back: true});
}
const vigBox = s => s.vigilance.length ? `<div class="box red"><h3>Points de vigilance</h3><ul>${s.vigilance.map(v => `<li><b>${esc(v[0])}</b> ${esc(v[1])}</li>`).join('')}</ul></div>` : '';

// ---------- Visite ----------
const EQI = {
  feu: '<path d="M12 3c1 3 4 4.5 4 8.5A4 4 0 0 1 8 11.5c0-1.5.6-2.6 1.5-3.5 0 1.5.8 2.5 2 2.5C11 8 11 5.5 12 3Z"/><path d="M9.5 17.5h5"/>',
  eau: '<path d="M12 3.5c3 4 5.5 6.8 5.5 10a5.5 5.5 0 0 1-11 0c0-3.2 2.5-6 5.5-10Z"/>',
  sel: '<rect x="6" y="4" width="12" height="16" rx="3"/><path d="M9 9h6M9 13h6"/>',
  elec: '<path d="M13 3 6 13.5h5L10 21l7-10.5h-5z"/>',
  air: '<path d="M4 9h11a3 3 0 1 0-3-3"/><path d="M4 14h15a3 3 0 1 1-3 3"/>',
  fum: '<path d="M8 21V9h8v12"/><path d="M10 5c0-1 1-1.5 1-2.5M14 6c0-1 1-1.5 1-2.5"/>',
  pac: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><circle cx="10" cy="12" r="3.2"/><path d="M16 9.5h2M16 12h2M16 14.5h2"/>',
  oeil: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  outil: '<path d="M14.5 4.5a4 4 0 0 0-5 5L4 15l3 3 5.5-5.5a4 4 0 0 0 5-5L15 10l-2-2z"/>'
};
function eqIcon(n) {
  n = (n || '').toLowerCase();
  const k = /chaufferie|chaudi|bruleur|brûleur/.test(n) ? 'feu' : /conduit|fum/.test(n) ? 'fum' : /ecs|eau chaude|ballon/.test(n) ? 'eau'
    : /adouc|filmog|chlor|traitement|désemb|desemb/.test(n) ? 'sel' : /armoire|élec|elec|régul/.test(n) ? 'elec'
    : /cta|vmc|extract|caisson|tourelle|ventil/.test(n) ? 'air' : /pac|split|clim/.test(n) ? 'pac' : /surveil|ronde/.test(n) ? 'oeil' : 'outil';
  return `<span class="eqi i-${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${EQI[k]}</svg></span>`;
}
const perOf = g => (/mensuel/i.test(g) ? 'Mensuel' : /trimestr/i.test(g) ? 'Trimestriel' : /semestr/i.test(g) ? 'Semestriel' : /annuel/i.test(g) ? 'Annuel' : /relev/i.test(g) ? 'Relevé' : '');
const chk = (attr, on, txt) => `<label class="ck"><input type="checkbox" ${attr} ${on ? 'checked' : ''}><i></i><span>${txt}</span></label>`;
// ---------- Compte rendu terrain (hors ligne) ----------
const PDB = (() => { let db; return () => db || (db = new Promise((ok, ko) => { const r = indexedDB.open('tcvc-cr', 1); r.onupgradeneeded = () => r.result.createObjectStore('ph'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); })); })();
const pdb = (mode, fn) => PDB().then(db => new Promise((ok, ko) => { const tx = db.transaction('ph', mode); const r = fn(tx.objectStore('ph')); tx.oncomplete = () => ok(r && r.result); tx.onerror = () => ko(tx.error); }));
const phPut = (id, blob) => pdb('readwrite', st => st.put(blob, id));
const phGet = id => pdb('readonly', st => st.get(id));
const phDel = id => pdb('readwrite', st => st.delete(id));
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file); const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(b => ok(b || file), 'image/jpeg', 0.82));
  } catch (e) { return file; }
}

const CHAT_URL = 'https://claude.ai/code/session_01RCiSYtv2JGdV3xQpsANqLZ';
const MES = {
  dep: ['Départ primaire', '°C'], ret: ['Retour primaire', '°C'], pres: ['Pression réseau', 'bar'], sdep: ['Départ secondaire', '°C'],
  ecs: ['Stockage ECS', '°C'], bcl: ['Retour boucle ECS', '°C'], th: ['TH eau adoucie', '°f'],
  pdep: ['Départ PAC', '°C'], pret: ['Retour PAC', '°C'], cuve: ['Niveau cuve fioul', 'cm'], gaz: ['Index compteur gaz', 'm³']
};
const crKey = p => p.id + (String(p.id).startsWith('site:') ? ':' + p.date : '');
const crGet = p => LS.get('cr.' + crKey(p), {});
const crSet = (p, o) => { o.maj = new Date().toISOString(); o.sk = siteKey(p); o.date = p.date; o.pid = p.id; LS.set('cr.' + crKey(p), o); };
const crFilled = o => !!(o && ((o.note || '').trim() || Object.values(o.v || {}).some(x => x !== '' && x != null) || (o.ph || []).length));
function siteKey(p) { if (p.site) return p.site; const c = contratFor(p.lieu); return c ? c.id : normN(p.lieu || p.titre || ''); }
function allCR() { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('tcvc.cr.')) { try { out.push([k.slice(8), JSON.parse(localStorage.getItem(k))]); } catch (e) {} } } return out; }
function mesFields(p) {
  if (p.type === 'Travaux' || p.type === 'Prise en charge') return []; // travaux : pas de relevés, tout va dans le texte du CR
  const s = site(p.site), c = s ? s.contrat : contratFor(p.lieu);
  const txt = [(p.gammes || []).map(g => g[0] + ' ' + g[1]).join(' '), c ? c.lignes.map(l => l[1].join(' ')).join(' ') : '', s ? JSON.stringify(s.groupes || s.equipements || '') : '', p.objet || '', s ? (s.energie || '') + ' ' + (s.resume || '') : ''].join(' ').toLowerCase();
  const f = [];
  const chauf = /chaufferie|chaudi/.test(txt);
  if (chauf) f.push('dep', 'ret', 'pres');
  if (/sous.station/.test(txt)) f.push('sdep', 'pres');
  if (/pac|pompe à chaleur/.test(txt)) f.push('pdep', 'pret');
  if (/ecs|eau chaude/.test(txt)) f.push('ecs', 'bcl');
  if (/adouc/.test(txt)) f.push('th');
  if (/fioul|fuel/.test(txt)) f.push('cuve');
  if (c && (c.notes || []).some(n => /P1/.test(n))) f.push('gaz');
  if (!f.length) f.push('dep', 'ret', 'pres');
  return [...new Set(f)];
}
function mesHist(sk, exceptKey) {
  const h = ((DATA.mesures || {})[sk] || []).map(m => ({d: m.d, v: m.v}));
  allCR().forEach(([k, o]) => { if (o.sk === sk && k !== exceptKey && o.v) h.push({d: o.date, v: o.v, loc: 1}); });
  const by = {};
  h.forEach(m => { const v = {}; Object.entries(m.v || {}).forEach(([k, x]) => { if (x !== '' && x != null) v[k] = x; }); by[m.d] = m.loc ? Object.assign(by[m.d] || {}, v) : Object.assign(v, by[m.d] || {}); });
  return Object.keys(by).sort().map(d => ({d, v: by[d]}));
}
const num = x => { if (x === '' || x == null) return null; const n = parseFloat(String(x).replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? null : n; };
const fmtN = n => String(Math.round(n * 100) / 100).replace('.', ',');
function lastOf(hist, k, before) { for (let i = hist.length - 1; i >= 0; i--) if (hist[i].d < before && num(hist[i].v[k]) != null) return {d: hist[i].d, n: num(hist[i].v[k])}; return null; }
function mesAlert(k, n, last, p) {
  if (n == null) return '';
  if (k === 'ecs' && n < 55) return ['r', 'Sous 55 °C : risque légionelle'];
  if (k === 'bcl' && n < 50) return ['r', 'Sous 50 °C : risque légionelle'];
  if (k === 'pres' && n < 1) return ['r', 'Pression basse'];
  if (k === 'pres' && last && last.n - n >= 0.3) return ['o', `En baisse depuis le ${frDate(last.d)} (${fmtN(last.n)} bar) : fuite ou appoint ?`];
  if (k === 'th' && n > 5) return ['o', 'TH élevé : vérifier la régénération'];
  if (k === 'gaz' && last) {
    if (n < last.n) return ['r', `Index plus bas que le ${frDate(last.d)} : à vérifier`];
    const j = Math.max(1, Math.round((parse(p.date) - parse(last.d)) / 864e5));
    return ['i', `${fmtN(n - last.n)} m³ depuis le ${frDate(last.d)} (${j} j, ${fmtN((n - last.n) / j)} m³/j)`];
  }
  return '';
}
function crSection(p) {
  const o = crGet(p), sk = siteKey(p), hist = mesHist(sk, crKey(p)), fs = mesFields(p);
  const row = k => { const [lab, u] = MES[k], v = (o.v || {})[k] ?? '', last = lastOf(hist, k, p.date), a = mesAlert(k, num(v), last, p);
    return `<label class="mes"><span class="mes-l">${esc(lab)}</span><span class="mes-i"><input inputmode="decimal" data-mes="${k}" value="${esc(v)}" placeholder="—"><em>${esc(u)}</em></span>
      <small class="mes-d" data-mesd="${k}">${a ? `<b class="al ${a[0]}">${esc(a[1])}</b>` : last ? `Dernier : ${esc(fmtN(last.n))} ${esc(u)} · ${esc(frDate(last.d))}` : 'Pas de relevé précédent'}</small></label>`; };
  return `<section class="card cr" id="cr"><div class="sec-h"><h2>Compte rendu</h2><span class="crst ${o.envoye ? 'ok' : crFilled(o) ? 'w' : ''}" data-crst>${o.envoye ? 'Envoyé ✓' : crFilled(o) ? 'À envoyer' : 'Hors ligne OK'}</span></div>
  ${p.crFinal ? `<div class="crfinal"><h3 class="crh">Compte rendu prêt pour Twimm</h3><pre class="twprev" data-crfp>${esc(p.crFinal)}</pre><button class="btn wide" data-crf>Copier pour Twimm</button></div>` : ''}
  ${(p.ph || []).length ? `<h3 class="crh">Photos de l'intervention</h3><div class="tph">${p.ph.map(([id, c]) => `<button type="button" class="ph-in" data-full="${esc(id)}" data-cap="${esc(c || '')}"><img data-ph="${esc(id)}" data-t="1" alt=""></button>`).join('')}</div>` : ''}
  ${fs.length ? `<h3 class="crh">Relevés</h3><div class="mesg">${fs.map(row).join('')}</div>` : ''}
  <h3 class="crh">Ce que tu as fait</h3>
  <textarea data-note rows="5" placeholder="Dicte en vrac avec le micro du clavier : constat, ce que tu as fait, ce qui reste à faire, pièces à commander…">${esc(o.note || '')}</textarea>
  <button class="btn wide send" data-send>Envoyer à Claude</button>
  <button class="btn ghost wide" data-tw>Copier pour Twimm (sans réseau)</button>
  <div class="twbox" data-twbox hidden><pre class="twprev" data-twprev></pre><button class="btn sm" data-twcp>Copier</button></div>
  <p class="mut small crinfo">Tout est gardé sur le téléphone, même sans réseau. Avec du réseau : « Envoyer à Claude » copie le compte rendu et ouvre la conversation du projet ; colle et envoie, Claude te renvoie le texte propre pour Twimm. Sans réseau : « Copier pour Twimm » fait un compte rendu brut tout de suite. Les photos : prends-les avec l'appareil photo du téléphone et envoie-les à Claude quand tu veux, elles servent pour les fiches.</p></section>`;
}
function crText(p) {
  const o = crGet(p), s = site(p.site), nom = s ? s.nom : (p.lieu || p.titre || 'Intervention');
  const gst = new Set(LS.get('g.' + p.id, [])), ops = [], miss = [];
  (p.gammes || []).forEach((g, gi) => g[2].forEach((op, oi) => (gst.has(gi + '.' + oi) ? ops : miss).push(`${g[0]} : ${op}`)));
  const pst = new Set(LS.get('v.' + p.id, [])), pts = s ? visitPoints(p) : [];
  const hist = mesHist(siteKey(p), crKey(p));
  const mes = Object.entries(o.v || {}).filter(([k, v]) => num(v) != null && MES[k]).map(([k, v]) => { const a = mesAlert(k, num(v), lastOf(hist, k, p.date), p); return `- ${MES[k][0]} : ${v} ${MES[k][1]}${a ? ' (' + a[1] + ')' : ''}`; });
  const L = [`Compte rendu terrain · ${nom} · ${cap(longDate(parse(p.date)))}${p.ref ? ' · Twimm ' + p.ref : ''}${p.type ? ' · ' + p.type : ''}${visitPers(p).length ? ' ' + visitPers(p).join('/').toLowerCase() : ''}`, ''];
  if (ops.length) { L.push(`Gamme Twimm : ${ops.length}/${ops.length + miss.length} faites.`); if (miss.length) L.push('Pas cochées :', ...miss.map(x => '- ' + x)); L.push(''); }
  if (pts.length && pst.size) { const pd = pts.filter((x, i) => pst.has(i)).map(x => x.t), pn = pts.filter((x, i) => !pst.has(i)).map(x => x.t); if (pd.length) L.push('Points du site faits :', ...pd.map(x => '- ' + x)); if (pn.length) L.push('Points du site pas faits :', ...pn.map(x => '- ' + x)); L.push(''); }
  if (mes.length) L.push('Relevés :', ...mes, '');
  L.push('Dictée :', (o.note || '').trim() || '(rien)', '');
  L.push('Claude : fais le compte rendu Twimm, mets la fiche et les relevés à jour.');
  return L.join('\n');
}
function cleanDict(t) {
  t = (t || '').replace(/\b(bon ben|ben|euh+|bah|du coup|voilà|en fait)\b[ ,]*/gi, '').replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').trim();
  t = t.replace(/(^|[.!?]\s+)([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  return t && !/[.!?]$/.test(t) ? t + '.' : t;
}
function twimmText(p) {
  const o = crGet(p), hist = mesHist(siteKey(p), crKey(p));
  const lc = x => x.charAt(0).toLowerCase() + x.slice(1);
  const mes = Object.entries(o.v || {}).filter(([k, v]) => num(v) != null && MES[k]);
  const rel = mes.map(([k, v]) => { let t = `${lc(MES[k][0])} ${v} ${MES[k][1]}`; if (k === 'pres') { const l = lastOf(hist, k, p.date); if (l && Math.abs(l.n - num(v)) >= 0.3) t += ` (${fmtN(l.n)} bar au dernier passage)`; } return t; });
  const gst = new Set(LS.get('g.' + p.id, [])), eqs = [];
  (p.gammes || []).forEach((g, gi) => { if (g[2].some((x, oi) => gst.has(gi + '.' + oi))) eqs.push(lc(g[0].replace(/\s*\(.*?\)/g, ''))); });
  const per = visitPers(p).filter(x => !/Relevé|Ronde/.test(x)).map(x => x.toLowerCase().replace(/el$/, 'elle'));
  const head = per.length ? `Visite ${per.join(' / ')} selon gamme${eqs.length ? ' : ' + eqs.join(', ') : ''}.` : (p.type === 'Préventif' ? 'Visite selon gamme.' : '');
  const pts = cleanDict(o.note).split(/(?<=[.!?])\s+/).map(x => x.trim()).filter(Boolean);
  const L = [];
  if (head) L.push(head);
  pts.forEach(x => L.push('- ' + x));
  if (o.v && num(o.v.gaz) != null) L.push(`- Relevé compteur gaz : ${o.v.gaz} m³.`);
  const rel2 = mes.filter(([k]) => k !== 'gaz').length ? rel.filter((x, i) => mes[i][0] !== 'gaz') : [];
  if (rel2.length) L.push('- Relevés : ' + rel2.join(', ') + '.');
  L.push('Fonctionnement général de l\'installation : correct.');
  return L.join('\n');
}
function bindCR(p) {
  const box = app.querySelector('#cr'); if (!box) return;
  const st = () => { const o = crGet(p), b = box.querySelector('[data-crst]'); b.textContent = o.envoye ? 'Envoyé ✓' : crFilled(o) ? 'À envoyer' : 'Hors ligne OK'; b.className = 'crst ' + (o.envoye ? 'ok' : crFilled(o) ? 'w' : ''); };
  const upd = f => { const o = crGet(p); f(o); if (o.envoye) delete o.envoye; crSet(p, o); st(); };
  const hist = mesHist(siteKey(p), crKey(p));
  box.querySelectorAll('[data-mes]').forEach(i => i.oninput = () => {
    upd(o => { (o.v = o.v || {})[i.dataset.mes] = i.value.trim(); });
    const k = i.dataset.mes, last = lastOf(hist, k, p.date), a = mesAlert(k, num(i.value), last, p), d = box.querySelector(`[data-mesd="${k}"]`);
    d.innerHTML = a ? `<b class="al ${a[0]}">${esc(a[1])}</b>` : last ? `Dernier : ${esc(fmtN(last.n))} ${esc(MES[k][1])} · ${esc(frDate(last.d))}` : 'Pas de relevé précédent';
  });
  const ta = box.querySelector('[data-note]'); let tmo;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(120, ta.scrollHeight + 2) + 'px'; }; grow();
  ta.oninput = () => { grow(); clearTimeout(tmo); tmo = setTimeout(() => upd(o => { o.note = ta.value; }), 300); };
  ta.onblur = () => upd(o => { o.note = ta.value; });
  const phs = box.querySelector('[data-phs]') || document.createElement('div');
  const drawPh = async () => {
    const ids = crGet(p).ph || []; phs.innerHTML = ids.map(id => `<div class="pht" data-ph="${esc(id)}"><img alt=""><button data-phx="${esc(id)}" aria-label="Supprimer">×</button></div>`).join('');
    for (const id of ids) { const b = await phGet(id).catch(() => null), im = phs.querySelector(`[data-ph="${id}"] img`); if (b && im) im.src = URL.createObjectURL(b); }
    phs.querySelectorAll('[data-phx]').forEach(x => x.onclick = async () => { if (!confirmDel(x)) return; await phDel(x.dataset.phx).catch(() => {}); upd(o => { o.ph = (o.ph || []).filter(i => i !== x.dataset.phx); }); drawPh(); });
  };
  const confirmDel = x => { if (x.dataset.arm) return true; x.dataset.arm = 1; x.textContent = 'Suppr ?'; x.classList.add('arm'); setTimeout(() => { delete x.dataset.arm; x.textContent = '×'; x.classList.remove('arm'); }, 2500); return false; };
  drawPh();
  const phin = box.querySelector('[data-phin]'); if (phin) phin.onchange = async e => {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    for (const f of e.target.files) { const id = 'ph' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); await phPut(id, await shrink(f)); upd(o => { (o.ph = o.ph || []).push(id); }); }
    e.target.value = ''; drawPh();
  };
  box.querySelector('[data-tw]').onclick = async () => {
    upd(o => { o.note = ta.value; });
    const t = twimmText(p), pre = box.querySelector('[data-twprev]'); pre.textContent = t; box.querySelector('[data-twbox]').hidden = false;
    try { await navigator.clipboard.writeText(t); toast('Copié : colle-le dans le bon Twimm.'); }
    catch (e) { const r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Texte sélectionné : fais Copier.'); }
  };
  const crf = box.querySelector('[data-crf]');
  if (crf) crf.onclick = async () => {
    try { await navigator.clipboard.writeText(p.crFinal); toast('Copié : colle-le dans le bon Twimm.'); }
    catch (e) { const pre = box.querySelector('[data-crfp]'), r = document.createRange(); r.selectNodeContents(pre); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Texte sélectionné : fais Copier.'); }
  };
  box.querySelector('[data-twcp]').onclick = async () => {
    try { await navigator.clipboard.writeText(box.querySelector('[data-twprev]').textContent); toast('Copié : colle-le dans le bon Twimm.'); } catch (e) { toast('Copie impossible : sélectionne le texte.'); }
  };
  box.querySelector('[data-send]').onclick = async () => {
    upd(o => { o.note = ta.value; });
    const text = crText(p);
    try { await navigator.clipboard.writeText(text); } catch (e) { toast('Copie impossible ici.'); return; }
    const x = crGet(p); x.envoye = new Date().toISOString(); LS.set('cr.' + crKey(p), x); st();
    toast('Copié : colle-le dans la conversation Claude et envoie.');
    setTimeout(() => window.open(CHAT_URL, '_blank'), 600);
  };
}
function toast(m) { let t = document.getElementById('toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); } t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 3500); }
function pendingCR() { return allCR().filter(([k, o]) => crFilled(o) && !o.envoye).map(([k, o]) => ({k, o, p: DATA.planning.find(x => x.id === o.pid) || (String(o.pid).startsWith('site:') ? {id: o.pid, site: o.pid.slice(5), date: o.date} : null)})).filter(x => x.p); }
function sparkSVG(pts) {
  const W = 260, H = 54, xs = pts.map(q => +parse(q.d)), ys = pts.map(q => q.n), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = x => 6 + (x1 > x0 ? (x - x0) / (x1 - x0) : .5) * (W - 12), Y = y => H - 8 - (y1 > y0 ? (y - y0) / (y1 - y0) : .5) * (H - 16);
  const d = pts.map((q, i) => `${i ? 'L' : 'M'}${X(+parse(q.d)).toFixed(1)},${Y(q.n).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${pts.map(q => `<circle cx="${X(+parse(q.d)).toFixed(1)}" cy="${Y(q.n).toFixed(1)}" r="2.6" fill="currentColor"/>`).join('')}</svg>`;
}
function mesuresBlock(sk) {
  const h = mesHist(sk), out = [];
  Object.keys(MES).forEach(k => { const pts = h.filter(q => num(q.v[k]) != null).map(q => ({d: q.d, n: num(q.v[k])})); if (!pts.length) return;
    const l = pts[pts.length - 1], [lab, u] = MES[k];
    let conso = '';
    if (k === 'gaz' && pts.length > 1) { const per = (a, b) => { const j = Math.max(1, Math.round((parse(b.d) - parse(a.d)) / 864e5)); return {m: b.n - a.n, j, r: (b.n - a.n) / j}; };
      const c1 = per(pts[pts.length - 2], l), c0 = pts.length > 2 ? per(pts[pts.length - 3], pts[pts.length - 2]) : null, ev = c0 && c0.r > 0 ? Math.round(100 * (c1.r / c0.r - 1)) : null;
      conso = `<div class="small" style="margin-top:6px">Conso : <b>${esc(fmtN(c1.m))} m³</b> en ${c1.j} j (${esc(fmtN(c1.r))} m³/j)${ev != null ? ` · <b class="al ${ev > 30 ? 'o' : 'i'}">${ev > 0 ? '+' : ''}${ev} %</b> par rapport à la période d'avant` : ''}</div>`;
      pts.forEach((q, i) => { if (i) q.c = q.n - pts[i - 1].n; }); }
    out.push(`<div class="msr"><div class="msr-h"><span>${esc(lab)}</span><b>${esc(fmtN(l.n))} ${esc(u)}</b></div>${conso}${pts.length > 1 && k !== 'gaz' ? sparkSVG(pts.slice(-12)) : ''}${k === 'gaz' && pts.length > 2 ? sparkSVG(pts.slice(1).map(q => ({d: q.d, n: q.c})).slice(-12)) : ''}<small class="mut">${pts.length > 1 ? `${pts.length} relevés, du ${esc(frDate(pts[Math.max(0, pts.length - 12)].d))} au ${esc(frDate(l.d))}` : 'Relevé du ' + esc(frDate(l.d))}</small></div>`); });
  return out.join('');
}

function histMerged(sk) {
  const tw = ((DATA.historique || {})[sk] || []).map(h => Object.assign({}, h));
  (DATA.interventions || []).filter(i => i.site === sk).forEach(i => {
    const same = tw.find(h => h.r && h.d === i.date && !h.n && (h.t === i.type || (h.t === 'Préventif') === /Préventif|Visite/.test(i.type)));
    if (same) same.n = i.cr; else tw.push({d: i.date, r: '', t: i.type, o: i.titre, c: i.cr, w: 'Mathieu'});
  });
  return tw.sort((a, b) => (b.d || '0').localeCompare(a.d || '0'));
}
function histFor(p) { return histMerged(siteKey(p)).filter(h => !h.r || h.r !== p.ref); }
function histBlock(list, n = 5) {
  if (!list.length) return '';
  const row = h => { const per = h.t === 'Préventif' ? '' : ''; const txt = h.c || (h.t === 'Préventif' ? 'Visite faite, pas de commentaire.' : '');
    return `<div class="hrow"><div class="hrow-h"><b>${esc(h.d ? frDate(h.d) : 'Date ?')}</b><span class="badge ${TYPE_CLS[h.t] || (/(Dépannage|Astreinte)/.test(h.t) ? 't-dep' : /Travaux/.test(h.t) ? 't-prev' : 't-div')}">${esc(h.t)}</span><span class="mut small">${esc(h.w || '')}</span></div>${h.o ? `<div class="small hobj">${esc(h.o)}</div>` : ''}${txt ? `<div class="htxt${h.c ? '' : ' mut'}">${esc(txt)}</div>` : ''}${h.n && h.n !== h.c ? `<div class="hnote"><b>Tes notes :</b> ${esc(h.n)}</div>` : ''}${h.r ? `<small class="mut">${esc(h.r)}</small>` : ''}</div>`; };
  return `<section class="card hist2"><div class="sec-h"><h2>Historique du site</h2></div>
  ${list.slice(0, n).map(row).join('')}${list.length > n ? `<details class="hmore"><summary>Voir les ${list.length - n} autres</summary>${list.slice(n).map(row).join('')}</details>` : ''}</section>`;
}
function viewVisite(id) {
  let p = DATA.planning.find(x => x.id === id);
  if (!p && id.startsWith('site:')) { const s = site(id.slice(5)); if (s) p = {id, site: s.id, type: ((s.visites || [])[0] || {}).type || 'Visite', date: iso(new Date())}; }
  if (!p) { location.hash = ''; return; }
  const s = site(p.site);
  const when = `${cap(longDate(parse(p.date)))}${p.debut ? ' · ' + p.debut + (p.fin ? '–' + p.fin : '') : ''}${p.ref ? ' · Twimm ' + p.ref : ''}`;
  const done = isDone(p);
  const late = !done && p.statut === 'Ouvert' && p.date < iso(new Date());
  const doneBox = p.statut === 'Fait, bon à remplir' ? `<div class="box red"><b>Intervention faite, bon Twimm pas encore rempli</b><p class="small" style="margin:4px 0 0">Dicte à Claude ce que tu as fait : il remplit le bon avec toi.</p></div>` : late ? `<div class="box red"><b>Bon encore ouvert dans Twimm</b><p class="small" style="margin:4px 0 0">La date est passée mais l'intervention n'est pas clôturée.</p></div>` : done ? `<div class="donebox"><b>Intervention faite ✓</b>${p.cr ? `<p class="small" style="margin:6px 0 0">${esc(p.cr)}</p>` : '<p class="small mut" style="margin:4px 0 0">Clôturée dans Twimm.</p>'}</div>` : '';
  const gst = new Set(LS.get('g.' + p.id, []));
  const nOps = (p.gammes || []).reduce((n, g) => n + g[2].length, 0);
  const twimm = (p.objet || nOps) ? `<section class="todo"><div class="todo-h"><h2>À faire selon le bon Twimm</h2>${nOps ? `<span class="cnt${gst.size === nOps ? ' ok' : ''}" data-gcount>${gst.size}/${nOps}</span>` : ''}</div>
    ${nOps ? `<div class="prog"><i data-gbar style="width:${Math.round(100 * gst.size / nOps)}%"></i></div>` : ''}
    ${p.objet ? `<p class="obj">${esc(p.objet)}</p>` : ''}
    ${(p.gammes || []).map((g, gi) => { const n = g[2].length, k = g[2].filter((o, oi) => gst.has(gi + '.' + oi)).length, per = perOf(g[1]);
      return `<div class="eqc${n && k === n ? ' full' : ''}" data-eqc="${gi}"><div class="eqc-h">${eqIcon(g[0] + ' ' + g[1])}<div class="eqc-t"><b>${esc(g[0])}</b><span>${per ? `<em class="per ${PER_CLS(per)}">${per}</em>` : ''}${esc(g[1].replace(/^Visite (mensuelle|trimestrielle|semestrielle|annuelle)\s*/i, '') || g[1])}</span></div><span class="eqc-n" data-eqn="${gi}">${k}/${n}</span></div>
      <div class="cks">${g[2].map((o, oi) => chk(`data-op="${gi}.${oi}"`, gst.has(gi + '.' + oi), esc(o))).join('')}</div></div>`; }).join('')}
    </section>` : '';
  const autres = p.autres && p.autres.length && !done ? `<section class="card"><h2>Autres bons ouverts sur ce site</h2>${p.autres.map(o => `<p class="small" style="margin:6px 0"><b>${esc(o[0])}</b><br>${esc(o[1])}</p>`).join('')}</section>` : '';
  if (!s) { shell(p.lieu || p.titre || 'Intervention', `<div class="vhead ${TYPE_CLS[p.type] || ''}"><span class="vtype"><span class="badge">${esc(p.type || 'Intervention')}</span>${visitPers(p).map(l => `<em class="per ${PER_CLS(l)}">${l}</em>`).join('')}</span><h1>${esc(p.lieu || p.titre || '')}</h1><div class="mut">${esc(when)}</div>${p.lieu && p.titre ? `<p>${esc(p.titre)}</p>` : ''}${p.ville ? `<p class="small mut">${esc(p.ville)}</p>` : ''}${p.detail ? `<p class="small">${esc(p.detail)}</p>` : ''}</div>${doneBox}${(() => { const lt = DATA.taches.filter(t => t.lieu === p.lieu && t.statut !== 'Fait'); return lt.length ? `<section class="card"><h2>Tâches en cours</h2>${lt.map(t => `<div class="trow"><b>${esc(t.titre)}</b>${tPh(t)}</div>`).join('')}</section>` : ''; })()}${twimm || (done ? '' : '<div class="note">Rien de plus dans Twimm pour cette intervention.</div>')}${crSection(p)}${autres}${histBlock(histFor(p))}${contratBox(contratFor(p.lieu))}<p class="mut small" style="margin:12px 2px">Pas encore de fiche pour ce site : après ta visite, dis à Claude ce que tu as vu (accès, équipements, photos) et il la crée.</p>`, {back: true}); bindOps(p); bindCR(p); return; }
  const pts = visitPoints(p), st = new Set(LS.get('v.' + p.id, []));
  const last = DATA.interventions.filter(i => i.site === s.id).sort((a, b) => b.date.localeCompare(a.date))[0];
  const dkey = x => x.split('/').reverse().join('');
  const rel = s.releves.map(r => { const l = r.lignes.slice().sort((x, y) => dkey(y[0]).localeCompare(dkey(x[0])))[0]; return l ? `<div class="kv"><span>${esc(r.titre)}</span><b>${esc(l[2])}</b><small>${esc(l[1] !== 'Index' ? l[1] + ' · ' : '')}${esc(l[0])}</small></div>` : ''; }).join('');
  shell(s.nom, `
  <div class="vhead ${TYPE_CLS[p.type] || ''}"><span class="vtype"><span class="badge">${esc(p.type)}</span>${visitPers(p).map(l => `<em class="per ${PER_CLS(l)}">${l}</em>`).join('')}</span><h1>${esc(s.nom)}</h1>
    <div class="mut">${esc(when)}</div>${p.titre ? `<p>${esc(p.titre)}</p>` : ''}${p.detail ? `<p class="small">${esc(p.detail)}</p>` : ''}</div>
  ${doneBox}
  ${accesBox(s)}
  ${vigBox(s)}
  ${twimm}
  <section class="card"><div class="sec-h"><h2>${twimm ? 'Points propres au site' : 'À faire sur place'}</h2><span data-pcount class="badge${st.size === pts.length && pts.length ? ' ok' : ''}">${st.size}/${pts.length}</span></div>
    <div class="cks">${pts.map((x, i) => chk(`data-pt="${i}"`, st.has(i), esc(x.t) + (x.tache ? ' <em class="tag">tâche en cours</em>' : ''))).join('') || '<p class="mut">Rien de noté pour ce type de visite.</p>'}</div>
    </section>
  ${crSection(p)}
  ${autres}
  ${rel ? `<section class="card"><h2>Derniers relevés</h2><div class="kvs">${rel}</div></section>` : ''}
  ${histFor(p).length ? histBlock(histFor(p)) : last ? `<section class="card"><h2>Dernier passage</h2><p class="small"><b>${esc(frDate(last.date))}</b> · ${esc(last.type)}${last.titre !== last.type ? ' : ' + esc(last.titre) : ''}</p><p class="small" style="margin:4px 0 0">${esc(last.cr)}</p></section>` : ''}
  <a class="btn wide" href="#site/${esc(s.id)}">Fiche complète du site ›</a>`, {back: true});
  bindOps(p); bindCR(p);
  app.querySelectorAll('[data-pt]').forEach(b => b.onchange = () => { const x = new Set(LS.get('v.' + p.id, [])); b.checked ? x.add(+b.dataset.pt) : x.delete(+b.dataset.pt); LS.set('v.' + p.id, [...x]); const bd = app.querySelector('[data-pcount]'); bd.textContent = `${x.size}/${pts.length}`; bd.classList.toggle('ok', x.size === pts.length); });
}

function bindOps(p) {
  const all = app.querySelectorAll('[data-op]');
  all.forEach(b => b.onchange = () => {
    const x = new Set(LS.get('g.' + p.id, [])); b.checked ? x.add(b.dataset.op) : x.delete(b.dataset.op); LS.set('g.' + p.id, [...x]);
    const bd = app.querySelector('[data-gcount]'); if (bd) { bd.textContent = `${x.size}/${all.length}`; bd.classList.toggle('ok', x.size === all.length); }
    const bar = app.querySelector('[data-gbar]'); if (bar) bar.style.width = Math.round(100 * x.size / all.length) + '%';
    const gi = b.dataset.op.split('.')[0], box = app.querySelector(`[data-eqc="${gi}"]`);
    if (box) { const bs = box.querySelectorAll('[data-op]'), k = [...bs].filter(i => i.checked).length; box.querySelector('[data-eqn]').textContent = `${k}/${bs.length}`; box.classList.toggle('full', k === bs.length); }
  });
}

// ---------- Sites ----------
function viewSites() {
  const q = (LS.get('q', '') || '').toLowerCase();
  const list = DATA.sites.filter(s => !q || (s.nom + ' ' + s.ville + ' ' + s.resume).toLowerCase().includes(q));
  shell('Sites', `<input class="search" id="q" type="search" placeholder="Chercher un site" value="${esc(LS.get('q',''))}" autocomplete="off">
  <div class="stack" style="margin-top:12px">${list.map(s => { const n = openTasks(s.id).length; return `<a class="card site" href="#site/${esc(s.id)}">
    <div class="ic">${s.photo ? `<img data-ph="${esc(s.photo[0])}" data-t="1" alt="">` : esc(s.nom.replace(/^(Les |Le |La |L')/, '').charAt(0))}</div>
    <div><div class="n">${esc(s.nom)}</div><div class="mut small">${esc([s.ville, s.energie, s.frequence].filter(Boolean).join(' · ') || 'À compléter')}</div></div>
    ${n ? `<span class="badge r">${n}</span>` : '<span class="chev">›</span>'}</a>`; }).join('') || '<div class="empty">Aucun site trouvé.</div>'}</div>
  ${(() => { const o = (DATA.contrats || []).filter(c => !c.fiche && (!q || (c.nom + ' ' + c.ville).toLowerCase().includes(q))); return o.length ? `<h2 class="sect">Autres sites · contrat seulement</h2><div class="stack">${o.map(c => `<a class="card site small-site" href="#contrat/${esc(c.id)}"><div class="ic">${esc(c.nom.replace(/^(Les |Le |La |L')/, '').charAt(0))}</div><div><div class="n">${esc(c.nom)}</div><div class="mut small">${esc(c.lignes.map(l => l[0].split(' ')[0]).filter((x, i, a) => a.indexOf(x) === i).join(' · '))}</div></div><span class="chev">›</span></a>`).join('')}</div>` : ''; })()}`);
  const qi = $('#q'); qi.addEventListener('input', () => { LS.set('q', qi.value); const pos = qi.selectionStart; viewSites(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); });
}
function eqCard(e) {
  return `<div class="eq"><h4>${esc(e.t)}</h4><div class="m">${esc(e.m)}</div>
  ${e.d.length ? `<dl>${e.d.map(x => `<div><dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl>` : ''}
  ${e.tag ? `<span class="badge${e.off ? ' g' : ''}">${esc(e.tag)}</span>` : ''}
  ${e.ph && e.ph.length ? `<div class="th">${e.ph.map(p => `<button type="button" data-full="${esc(p[0])}" data-cap="${esc(p[1])}"><img data-ph="${esc(p[0])}" data-t="1" alt="${esc(p[1])}"></button>`).join('')}</div>` : ''}</div>`;
}
function paramList(P, q) {
  q = q.toLowerCase().trim(); let out = '', pend = '';
  for (const p of P) {
    if (p[0] === 'G') { pend = `<h4 class="pg">${esc(p[1])}</h4>`; continue; }
    if (q && !p.join(' ').toLowerCase().includes(q)) continue;
    const set = p[3] && !/non utilisé|ne pas|réglées/.test(p[3]);
    out += pend; pend = '';
    out += `<div class="prow${set ? ' set' : ''}"><span class="n">${esc(p[0])}</span><span>${esc(p[1])}${p[2] ? `<br><span class="r">${esc(p[2])}</span>` : ''}${p[3] ? `<br><span class="v">${esc(p[3])}</span>` : ''}</span></div>`;
  }
  return out || '<p class="mut">Aucun paramètre trouvé.</p>';
}
function regBlock(r, i) {
  let h = `<h3 class="sub">${esc(r.titre)}</h3>`;
  if (r.intro) h += `<p class="mut small">${esc(r.intro)}</p>`;
  if (r.reglages) h += r.reglages.map(x => `<div class="prow set"><span class="n">${esc(x[0])}</span><span>${esc(x[1])}<br><span class="v">${esc(x[2])}</span>${x[3] ? ` <span class="w">avant : ${esc(x[3])}</span>` : ''}</span></div>`).join('');
  if (r.touches) h += `<div class="keys">${r.touches.map(x => `<div><b>${esc(x[0])}</b>${esc(x[1])}</div>`).join('')}</div>`;
  if (r.etapes) h += `${r.etapes_titre ? `<h4>${esc(r.etapes_titre)}</h4>` : ''}<ol>${r.etapes.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  if (r.puces) h += `<ul>${r.puces.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  if (r.params) h += `${r.lien ? `<p class="small"><a href="${esc(r.lien[1])}" target="_blank" rel="noopener">${esc(r.lien[0])}</a></p>` : ''}
    <button class="btn ghost sm" data-showparams="${i}">Afficher les ${r.params.filter(p => p[0] !== 'G').length} paramètres</button>
    <div data-params="${i}" hidden><input class="inp" type="search" data-pfilter="${i}" placeholder="Chercher un n° ou un mot (ex. 154, pompe)"><div data-plist="${i}">${paramList(r.params, '')}</div></div>`;
  return h;
}
function viewSite(id) {
  const s = site(id); if (!s) { location.hash = 'sites'; return; }
  const open = {};
  const todo = openTasks(id);
  const hist = DATA.interventions.filter(i => i.site === id).sort((a, b) => b.date.localeCompare(a.date));
  const nbEq = s.equipements.reduce((n, g) => n + g.items.length, 0);
  const sec = (k, title, count, inner, def) => `<details class="acc" data-k="${k}"${(k in open ? open[k] : def) ? ' open' : ''}><summary><span>${esc(title)}</span>${count != null ? `<span class="badge${k === 'taches' && count ? ' r' : ' g'}">${count}</span>` : ''}</summary><div class="in">${inner}</div></details>`;
  const upcoming = DATA.planning.filter(p => p.site === id && p.date >= iso(new Date())).sort((a, b) => a.date.localeCompare(b.date))[0];
  const nextLink = upcoming ? `<a class="next" href="#visite/${esc(upcoming.id)}"><span>Prochaine visite</span><b>${esc(cap(longDate(parse(upcoming.date))))} · ${esc(upcoming.type || '')}</b></a>`
    : (s.visites && s.visites.length ? `<a class="next" href="#visite/site:${esc(s.id)}"><span>Ce qu'il y a à faire</span><b>${esc(s.visites[0].type)} ›</b></a>` : '');
  shell(s.nom, `
  <div class="hero${s.photo ? '' : ' nophoto'}" ${s.photo ? `data-full="${esc(s.photo[0])}" data-cap="${esc(s.photo[1])}"` : ''}>
    ${s.photo ? `<img data-ph="${esc(s.photo[0])}" data-t="0" alt="${esc(s.photo[1])}">` : ''}
    <div class="ov"><h1>${esc(s.nom)}</h1><div class="chips">${[s.ville || 'Ville ?', s.energie || 'Énergie ?', s.frequence].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}<span>Astreinte : ${esc(s.astreinte)}</span></div></div>
  </div>
  <p class="lead">${esc(s.resume)}</p>
  ${nextLink}
  ${accesBox(s)}
  ${vigBox(s)}
  ${contratBox(s.contrat)}
  <div class="accs">
  ${sec('taches', 'Tâches en cours', todo.length, todo.map(t => `<div class="trow"><b>${esc(t.titre)}</b><div class="mut small">${esc(t.priorite || '')}${t.echeance ? ' · avant le ' + esc(frDate(t.echeance)) : ''}</div></div>`).join('') || '<p class="mut">Aucune tâche en cours.</p>', false)}
  ${sec('schema', 'Schéma de principe', null, s.schema ? `<div class="fig">${s.schema}</div>${s.schemaNote ? `<p class="mut small">${esc(s.schemaNote)}</p>` : ''}` : '<p class="mut">Pas encore de schéma : envoie des photos de la chaufferie à Claude.</p>', false)}
  ${sec('eq', 'Équipements', nbEq, s.equipements.map(g => `<h3 class="sub">${esc(g.groupe)}</h3>${g.items.length ? `<div class="eqs">${g.items.map(eqCard).join('')}</div>` : '<p class="mut small none">Rien de noté</p>'}`).join('') + (s.remarque ? `<p class="mut small">${esc(s.remarque)}</p>` : ''), false)}
  ${sec('reg', 'Régulation et réglages', null, s.regulation.length ? s.regulation.map(regBlock).join('') : '<p class="mut">À compléter.</p>', false)}
  ${(() => { const m = mesuresBlock(s.id); return m ? sec('mes', 'Mesures et courbes', null, `<div class="msrs">${m}</div>`, false) : ''; })()}
  ${sec('rel', 'Relevés', null, s.releves.length ? s.releves.map(r => `<h3 class="sub">${esc(r.titre)}</h3>${r.lignes.map(l => `<div class="rl"><span>${esc(l[0])}</span><span>${l[1] !== 'Index' ? esc(l[1]) + ' : ' : ''}<b>${esc(l[2])}</b></span></div>`).join('')}`).join('') : '<p class="mut">Aucun relevé.</p>', false)}
  ${(() => { const h = histMerged(id); return sec('hist', 'Historique', h.length, h.length ? histBlock(h, 8).replace('<section class="card hist2">', '<div class="hist2">').replace(/<\/section>$/, '</div>').replace(/<div class="sec-h"><h2>Historique du site<\/h2><\/div>/, '') : '<p class="mut">Aucune intervention.</p>', false); })()}
  ${sec('contacts', 'Contacts', null, s.contacts.length ? s.contacts.map(c => `<div class="rl"><span>${esc(c[0])}</span><span>${esc(c[1])}${c[2] ? `<br><b>${esc(c[2])}</b>` : ''}</span></div>`).join('') : '<p class="mut">À compléter.</p>', false)}
  ${s.aCompleter && s.aCompleter.length ? sec('todo', 'Reste à compléter', s.aCompleter.length, `<ul>${s.aCompleter.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, false) : ''}
  </div>`, {back: true});
  app.querySelectorAll('details.acc').forEach(d => {
    let user = false;
    d.querySelector('summary').addEventListener('click', () => { user = true; });
    d.addEventListener('toggle', () => {
      if (d.open) { hydrate(d); if (user) { const top = d.getBoundingClientRect().top; if (top < 56) window.scrollBy({top: top - 64, behavior: 'smooth'}); } }
      user = false;
    });
  });
  window.scrollTo(0, 0); requestAnimationFrame(() => window.scrollTo(0, 0));
  app.querySelectorAll('[data-showparams]').forEach(b => b.onclick = () => { const box = app.querySelector(`[data-params="${b.dataset.showparams}"]`); box.hidden = !box.hidden; b.textContent = box.hidden ? b.textContent.replace('Masquer', 'Afficher') : b.textContent.replace('Afficher', 'Masquer'); });
  app.querySelectorAll('[data-pfilter]').forEach(f => f.oninput = () => { app.querySelector(`[data-plist="${f.dataset.pfilter}"]`).innerHTML = paramList(s.regulation[f.dataset.pfilter].params, f.value); });
}

// ---------- Tâches ----------
const tPh = t => (t.ph || []).length ? `<div class="tph">${t.ph.map(id => `<button type="button" class="ph-in" data-full="${esc(id)}" data-cap="${esc(t.lieu || '')}"><img data-ph="${esc(id)}" data-t="1" alt=""></button>`).join('')}</div>` : '';
function viewTasks() {
  const f = LS.get('tf', 'todo');
  const tasks = DATA.taches.filter(t => f === 'done' ? t.statut === 'Fait' : t.statut !== 'Fait');
  const by = DATA.sites.map(s => [s, tasks.filter(t => t.site === s.id)]).filter(x => x[1].length);
  const lieux = [...new Set(tasks.filter(t => !site(t.site)).map(t => t.lieu || 'Autres'))].map(l => [{nom: l, id: ''}, tasks.filter(t => !site(t.site) && (t.lieu || 'Autres') === l)]);
  by.push(...lieux);
  const pend = pendingCR();
  shell('Tâches', `${pend.length ? `<section class="card pend"><h2>Comptes rendus à envoyer</h2>${pend.map(x => { const s = site(x.p.site); return `<a class="trow" href="#visite/${esc(x.p.id)}"><b>${esc(s ? s.nom : x.p.lieu || 'Intervention')}</b><div class="mut small">${esc(frDate(x.o.date))}${x.p.ref ? ' · ' + esc(x.p.ref) : ''} · pas encore envoyé ›</div></a>`; }).join('')}</section>` : ''}<div class="seg" style="margin-bottom:12px">${[['todo','À faire'],['done','Faites']].map(([k,l]) => `<button data-tf="${k}" class="${f===k?'on':''}">${l}</button>`).join('')}</div>
  ${by.map(([s, ts]) => `<h2 class="dayt">${s.id ? `<a href="#site/${esc(s.id)}">${esc(s.nom)} ›</a>` : esc(s.nom)}</h2><div class="card">${ts.map(t => `<div class="trow"><b>${esc(t.titre)}</b><div class="mut small">${esc(t.priorite || '')}${t.echeance ? ' · avant le ' + esc(frDate(t.echeance)) : ''}${t.statut === 'En cours' ? ' · en cours' : ''}</div>${tPh(t)}</div>`).join('')}</div>`).join('') || '<div class="empty">Aucune tâche.</div>'}
  <p class="mut small" style="margin:14px 2px">Pour ajouter, terminer ou modifier une tâche, dis-le à Claude.</p>`);
  app.querySelectorAll('[data-tf]').forEach(b => b.onclick = () => { LS.set('tf', b.dataset.tf); viewTasks(); });
}

// ---------- Routeur et événements ----------
function route() {
  if (!DATA) return;
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('site/')) viewSite(h.slice(5));
  else if (h.startsWith('visite/')) viewVisite(h.slice(7));
  else if (h.startsWith('contrat/')) viewContrat(h.slice(8));
  else if (h === 'sites') viewSites();
  else if (h === 'taches') viewTasks();
  else viewPlanning();
}
let LB = [], LBI = 0;
function lbShow() {
  const [id, capt] = LB[LBI]; const img = $('#lbi'); img.removeAttribute('src');
  $('#lbc').textContent = capt + (LB.length > 1 ? `  ·  ${LBI + 1}/${LB.length}` : '');
  photoURL(id, false).then(u => img.src = u).catch(() => photoURL(id, true).then(u => img.src = u).catch(() => {}));
  $('#lbp').hidden = $('#lbn').hidden = LB.length < 2;
}
document.addEventListener('click', async e => {
  const f = e.target.closest('[data-full]');
  if (f && !$('#lb').contains(f)) {
    const scope = f.closest('.eq, .box') || f;
    LB = (scope === f ? [f] : [...scope.querySelectorAll('[data-full]')]).map(x => [x.dataset.full, x.dataset.cap || '']);
    LBI = Math.max(0, LB.findIndex(x => x[0] === f.dataset.full)); $('#lb').classList.add('on'); lbShow(); return;
  }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'back') { history.length > 1 ? history.back() : (location.hash = ''); }
  if (a.dataset.act === 'sync') { toast('Actualisation…'); await refresh(true); }
});
$('#lbx').onclick = () => $('#lb').classList.remove('on');
$('#lbp').onclick = e => { e.stopPropagation(); LBI = (LBI + LB.length - 1) % LB.length; lbShow(); };
$('#lbn').onclick = e => { e.stopPropagation(); LBI = (LBI + 1) % LB.length; lbShow(); };
$('#lb').addEventListener('click', e => { if (e.target.id === 'lb') $('#lb').classList.remove('on'); });
let tx = null;
$('#lb').addEventListener('touchstart', e => { tx = e.touches.length === 1 ? e.touches[0].clientX : null; }, {passive: true});
$('#lb').addEventListener('touchend', e => { if (tx == null || LB.length < 2) return; const dx = e.changedTouches[0].clientX - tx; if (Math.abs(dx) > 60) { LBI = (LBI + (dx < 0 ? 1 : LB.length - 1)) % LB.length; lbShow(); } tx = null; });
document.addEventListener('keydown', e => { if (!$('#lb').classList.contains('on')) return; if (e.key === 'Escape') $('#lb').classList.remove('on'); if (e.key === 'ArrowRight') $('#lbn').click(); if (e.key === 'ArrowLeft') $('#lbp').click(); });
window.addEventListener('hashchange', route);
window.addEventListener('online', () => refresh(false));
window.addEventListener('offline', () => { KEEP = true; route(); });

async function refresh(fresh) {
  try {
    const before = META && META.rev;
    await loadData(fresh);
    if (fresh || before !== META.rev) { KEEP = !fresh; route(); if (fresh) toast(before !== META.rev ? 'Fiches mises à jour' : 'Déjà à jour'); }
    precache();
  } catch { if (fresh) toast('Pas de réseau : tu as la dernière version enregistrée'); }
}
function lockScreen(msg) {
  app.innerHTML = `<div class="lock"><form class="card" id="lf"><h1>Terrain CVC</h1>
  <p class="mut">Entre ton code d'accès. Il n'est demandé qu'une fois sur cet appareil.</p>
  <input class="inp" name="c" type="password" autocomplete="current-password" placeholder="Code d'accès" required autofocus>
  ${msg ? `<div class="err">${esc(msg)}</div>` : ''}<button class="btn wide">Ouvrir</button></form></div>`;
  $('#lf').addEventListener('submit', async e => {
    e.preventDefault(); const code = e.target.c.value.trim().toLowerCase(); e.target.querySelector('button').textContent = 'Vérification…';
    try {
      const meta = await getMeta(true); const raw = await deriveKey(code, meta); KEY = await importKey(raw);
      const chk = b64d(meta.check); await crypto.subtle.decrypt({name:'AES-GCM', iv:chk.slice(0,12)}, KEY, chk.slice(12));
      LS.set('key', b64e(raw)); await start();
    } catch { KEY = null; lockScreen(navigator.onLine ? 'Code incorrect.' : 'Il faut du réseau pour la première ouverture.'); }
  });
}
async function start() {
  try { await loadData(false); } catch { app.innerHTML = `<div class="lock"><div class="card"><h2>Pas encore de données sur cet appareil</h2><p class="mut">Ouvre l'appli une fois avec du réseau.</p><button class="btn wide" onclick="location.reload()">Réessayer</button></div></div>`; return; }
  route(); refresh(false);
}
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const k = LS.get('key', null);
  if (!k) return lockScreen();
  try { KEY = await importKey(b64d(k)); await start(); } catch { lockScreen(); }
})();
}
