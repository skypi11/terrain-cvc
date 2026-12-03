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
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const frDate = s => { if (!s) return ''; const [y,m,d] = s.slice(0,10).split('-'); return `${d}/${m}/${y}`; };

let KEEP = false, KEY = null, DATA = null, META = null, ONLINE = navigator.onLine, FROM_CACHE = false;
const app = $('#app');

// ---------- Chiffrement ----------
async function deriveKey(code, meta) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:b64d(meta.salt), iterations:meta.iter}, base, 256);
  return bits;
}
async function importKey(raw) { return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']); }
async function decrypt(buf) {
  const u = new Uint8Array(buf);
  return crypto.subtle.decrypt({name:'AES-GCM', iv:u.slice(0,12)}, KEY, u.slice(12));
}

// ---------- Réseau ----------
async function getMeta(fresh) {
  const r = await fetch('k.json' + (fresh ? '?t=' + Date.now() : ''), {cache: fresh ? 'no-store' : 'default'});
  if (!r.ok) throw new Error('k.json ' + r.status);
  FROM_CACHE = r.headers.get('x-tcvc-cache') === '1';
  return r.json();
}
async function loadData(fresh) {
  META = await getMeta(fresh);
  const r = await fetch('d.bin?r=' + META.rev);
  if (!r.ok) throw new Error('d.bin ' + r.status);
  DATA = JSON.parse(new TextDecoder().decode(await decrypt(await r.arrayBuffer())));
  LS.set('rev', META.rev);
}
const photoCache = new Map();
async function photoURL(id, thumb) {
  const k = id + (thumb ? '-t' : '');
  if (photoCache.has(k)) return photoCache.get(k);
  const p = (async () => {
    const h = DATA.photos && DATA.photos[id] || '';
    const r = await fetch(`p/${k}.bin?h=${h}`);
    if (!r.ok) throw new Error('photo');
    return URL.createObjectURL(new Blob([await decrypt(await r.arrayBuffer())], {type:'image/jpeg'}));
  })();
  photoCache.set(k, p);
  p.catch(() => photoCache.delete(k));
  return p;
}
function hydratePhotos(root) {
  root.querySelectorAll('img[data-ph]').forEach(img => {
    photoURL(img.dataset.ph, img.dataset.t === '1').then(u => { img.src = u; }).catch(() => { img.alt = 'Photo indisponible hors ligne'; });
  });
}
async function precachePhotos() {
  if (!navigator.onLine || !DATA.photos) return;
  if (LS.get('precached') === META.rev) return;
  for (const [id, h] of Object.entries(DATA.photos)) {
    for (const s of ['', '-t']) { try { await fetch(`p/${id}${s}.bin?h=${h}`); } catch { return; } }
  }
  LS.set('precached', META.rev);
}

// ---------- Modifs locales ----------
const local = () => LS.get('local', {status:{}, tasks:[], notes:[]});
const saveLocal = l => { LS.set('local', l); };
function allTasks() {
  const l = local();
  const base = DATA.taches.map(t => ({...t, statut: l.status[t.id] || t.statut, edited: !!l.status[t.id] && l.status[t.id] !== t.statut}));
  return base.concat(l.tasks.map(t => ({...t, local: true, statut: l.status[t.id] || t.statut})));
}
function pendingCount() {
  const l = local(); const orig = Object.fromEntries(DATA.taches.map(t => [t.id, t.statut]));
  return l.notes.length + l.tasks.length + Object.entries(l.status).filter(([id, s]) => orig[id] && orig[id] !== s).length;
}
function siteName(id) { const s = DATA.sites.find(x => x.id === id); return s ? s.nom : ''; }

// ---------- Interface ----------
const ICON = {
  sites: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-7h6v7"/></svg>',
  tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg>',
  cl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/></svg>',
  notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/></svg>'
};
function shell(title, body, opts = {}) {
  const route = location.hash.slice(1) || '';
  const tab = route.startsWith('site') || route === '' ? 'sites' : route.startsWith('checklist') ? 'cl' : route.startsWith('notes') ? 'notes' : 'tasks';
  const pend = pendingCount();
  const st = ONLINE ? (FROM_CACHE ? 'Hors ligne' : 'À jour') : 'Hors ligne';
  app.innerHTML = `
  <header class="top">${opts.back ? `<button class="back" aria-label="Retour" data-act="back">‹</button>` : ''}
    <div class="tt">${esc(title)}</div>
    <button class="st" data-act="sync" title="Actualiser">${st}${DATA.maj ? ' · ' + esc(frDate(DATA.maj)) : ''} ⟳</button></header>
  <main>${body}</main>
  <nav class="bar">
    <a href="#" class="${tab==='sites'?'on':''}">${ICON.sites}Sites</a>
    <a href="#taches" class="${tab==='tasks'?'on':''}">${ICON.tasks}Tâches</a>
    <a href="#checklists" class="${tab==='cl'?'on':''}">${ICON.cl}Checklists</a>
    <a href="#notes" class="${tab==='notes'?'on':''}">${ICON.notes}Notes${pend ? `<span class="badge r nb">${pend}</span>` : ''}</a>
  </nav>`;
  hydratePhotos(app);
  if (!opts.keepScroll && !KEEP) window.scrollTo(0, 0);
  KEEP = false;
}

function taskRow(t, showSite) {
  const done = t.statut === 'Fait';
  return `<div class="task${done ? ' done' : ''}"><input type="checkbox" data-task="${esc(t.id)}" ${done ? 'checked' : ''} aria-label="Fait">
    <div><div class="tt">${esc(t.titre)}</div><div class="meta">${showSite ? esc(siteName(t.site)) + ' · ' : ''}${esc(t.priorite || '')}${t.echeance ? ' · avant le ' + esc(frDate(t.echeance)) : ''}${t.statut === 'En cours' ? ' · en cours' : ''}${t.local ? ' · ajoutée sur l\'appareil' : ''}</div></div></div>`;
}

function viewHome() {
  const q = (LS.get('q', '') || '').toLowerCase();
  const tasks = allTasks().filter(t => t.statut !== 'Fait');
  const sites = DATA.sites.filter(s => !q || (s.nom + ' ' + s.ville + ' ' + s.resume).toLowerCase().includes(q));
  const body = `
  <input class="search" id="q" type="search" placeholder="Chercher un site" value="${esc(LS.get('q',''))}" autocomplete="off">
  <h2 class="sec-t">Sites (${DATA.sites.length})</h2>
  <div class="stack">${sites.map(s => {
    const n = tasks.filter(t => t.site === s.id).length;
    return `<a class="card site" href="#site/${esc(s.id)}">
      <div class="ic">${s.photo ? `<img data-ph="${esc(s.photo[0])}" data-t="1" alt="">` : esc(s.nom.replace(/^(Les |Le |La |L')/, '').charAt(0))}</div>
      <div><div class="n">${esc(s.nom)}</div><div class="mut small">${esc([s.ville, s.energie, s.frequence].filter(Boolean).join(' · ') || 'À compléter')}</div></div>
      <div>${n ? `<span class="badge r">${n} tâche${n > 1 ? 's' : ''}</span>` : ''}</div></a>`; }).join('') || '<p class="mut">Aucun site trouvé.</p>'}</div>
  <h2 class="sec-t">Tâches à faire (${tasks.length})</h2>
  <div class="card">${tasks.map(t => taskRow(t, true)).join('') || '<p class="mut">Rien à faire.</p>'}</div>`;
  shell('Terrain CVC', body);
  const qi = $('#q'); qi.addEventListener('input', () => { LS.set('q', qi.value); const pos = qi.selectionStart; viewHome(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); });
}

function eqCard(e) {
  return `<div class="eq"><h3>${esc(e.t)}</h3><div class="m">${esc(e.m)}</div>
  ${e.d.length ? `<dl>${e.d.map(x => `<div><dt>${esc(x[0])} : </dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl>` : ''}
  ${e.tag ? `<div style="margin-top:6px"><span class="badge${e.off ? ' g' : ''}">${esc(e.tag)}</span></div>` : ''}
  ${e.ph && e.ph.length ? `<div class="th">${e.ph.map(p => `<button type="button" data-full="${esc(p[0])}" data-cap="${esc(p[1])}"><img data-ph="${esc(p[0])}" data-t="1" alt="${esc(p[1])}"></button>`).join('')}</div>` : ''}</div>`;
}
function regBlock(r) {
  let h = '';
  if (r.intro) h += `<p class="mut small" style="margin:4px 0 8px">${esc(r.intro)}</p>`;
  if (r.lien) h += `<p class="small"><a href="${esc(r.lien[1])}" target="_blank" rel="noopener">${esc(r.lien[0])}</a></p>`;
  if (r.reglages) h += r.reglages.map(x => `<div class="prow set"><span class="n">${esc(x[0])}</span><span>${esc(x[1])}<br><span class="v">${esc(x[2])}</span>${x[3] ? ` <span class="w">(avant : ${esc(x[3])})</span>` : ''}</span></div>`).join('');
  if (r.touches) h += `<div class="keys">${r.touches.map(x => `<div><b>${esc(x[0])}</b>${esc(x[1])}</div>`).join('')}</div>`;
  if (r.etapes) h += `${r.etapes_titre ? `<h3 style="margin-top:12px">${esc(r.etapes_titre)}</h3>` : ''}<ol>${r.etapes.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
  if (r.puces) h += `<ul>${r.puces.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  if (r.params) h += `<input class="inp" type="search" data-pfilter placeholder="Chercher un n° ou un mot (ex. 154, pompe)" style="margin:6px 0"><div data-plist>${paramList(r.params, '')}</div>`;
  return h;
}
function paramList(P, q) {
  q = q.toLowerCase().trim(); let out = '', pend = '';
  for (const p of P) {
    if (p[0] === 'G') { pend = `<h3 style="margin:14px 0 4px">${esc(p[1])}</h3>`; continue; }
    if (q && !p.join(' ').toLowerCase().includes(q)) continue;
    const set = p[3] && !/non utilisé|ne pas|réglées/.test(p[3]);
    out += pend; pend = '';
    out += `<div class="prow${set ? ' set' : ''}"><span class="n">${esc(p[0])}</span><span>${esc(p[1])}${p[2] ? `<br><span class="r">${esc(p[2])}</span>` : ''}${p[3] ? `<br><span class="v">${esc(p[3])}</span>` : ''}</span></div>`;
  }
  return out || '<p class="mut">Aucun paramètre trouvé.</p>';
}

function viewSite(id) {
  const s = DATA.sites.find(x => x.id === id);
  if (!s) { location.hash = ''; return; }
  const open = LS.get('open.' + id, {});
  const isOpen = (k, d) => (k in open ? open[k] : d) ? ' open' : '';
  const tasks = allTasks().filter(t => t.site === id);
  const todo = tasks.filter(t => t.statut !== 'Fait'), done = tasks.filter(t => t.statut === 'Fait');
  const hist = DATA.interventions.filter(i => i.site === id).sort((a, b) => b.date.localeCompare(a.date));
  const notes = local().notes.filter(n => n.site === id);
  const acc = (k, title, inner, def, count) => `<details class="acc" data-k="${k}"${isOpen(k, def)}><summary>${esc(title)}${count != null ? ` <span class="badge${k === 'taches' && count ? ' r' : ' g'}">${count}</span>` : ''}</summary><div class="in">${inner}</div></details>`;
  const accesRows = s.acces.map(a => `<div class="row"><b>${esc(a.k)}</b><span>${a.code ? `<span class="code">${esc(a.code)}</span>${a.v ? '<br>' : ''}` : ''}${a.v ? esc(a.v) : (a.code ? '' : '<span class="vide">À compléter</span>')}${a.ph ? `<br><button type="button" class="ph-in" data-full="${esc(a.ph)}" data-cap="${esc(a.k)}"><img data-ph="${esc(a.ph)}" data-t="1" alt="${esc(a.k)}"></button>` : ''}</span></div>`).join('');
  const body = `
  ${s.photo ? `<div class="hero" data-full="${esc(s.photo[0])}" data-cap="${esc(s.photo[1])}"><img data-ph="${esc(s.photo[0])}" data-t="1" alt="${esc(s.photo[1])}"></div>` : ''}
  <div style="margin:12px 2px 10px"><h1>${esc(s.nom)}</h1>
    <div class="chips">${[s.ville, s.energie, s.frequence].filter(Boolean).map(x => `<span class="badge">${esc(x)}</span>`).join('')}<span class="badge${s.astreinte === 'Oui' ? ' r' : ' g'}">Astreinte : ${esc(s.astreinte)}</span></div>
    <p class="mut" style="margin:8px 0 0">${esc(s.resume)}</p></div>
  <div class="box blue">${accesRows}</div>
  ${s.vigilance.length ? `<div class="box red" style="margin-top:10px"><h3>Points de vigilance</h3><ul>${s.vigilance.map(v => `<li><b>${esc(v[0])}</b> ${esc(v[1])}</li>`).join('')}</ul></div>` : ''}
  ${acc('taches', 'Tâches', `${todo.map(t => taskRow(t)).join('') || '<p class="mut">Rien à faire.</p>'}
     ${done.length ? `<details class="sub"><summary>Faites (${done.length})</summary>${done.map(t => taskRow(t)).join('')}</details>` : ''}
     <form data-addtask style="display:flex;gap:8px;margin-top:10px"><input class="inp" name="t" placeholder="Nouvelle tâche" required><button class="btn sm">Ajouter</button></form>`, todo.length > 0, todo.length)}
  ${acc('eq', 'Équipements', s.equipements.map((g, i) => `<details class="sub" data-k="eq${i}"${isOpen('eq' + i, false)}><summary>${esc(g.groupe)} <span class="badge g">${g.items.length}</span></summary><div class="eqs">${g.items.map(eqCard).join('')}</div></details>`).join('') + (s.remarque ? `<p class="mut small">${esc(s.remarque)}</p>` : ''), false)}
  ${s.regulation.length ? acc('reg', 'Régulation et réglages', s.regulation.map((r, i) => `<details class="sub" data-k="reg${i}"${isOpen('reg' + i, i === 0)}><summary>${esc(r.titre)}</summary>${regBlock(r)}</details>`).join(''), false) : ''}
  ${acc('rel', 'Relevés', s.releves.length ? s.releves.map(r => `<div class="rel"><h3 style="margin:12px 0 4px">${esc(r.titre)}</h3>${r.lignes.map(l => `<div class="l"><span>${esc(l[0])}</span><span>${esc(l[1])} : <b>${esc(l[2])}</b></span></div>`).join('')}</div>`).join('') : '<p class="mut">Aucun relevé.</p>', false)}
  ${acc('hist', 'Historique', hist.map(i => `<div class="hist"><span class="d">${esc(frDate(i.date))}</span> · <span class="badge">${esc(i.type)}</span><div style="font-weight:600;margin-top:4px">${esc(i.titre)}</div><div class="small" style="margin-top:2px">${esc(i.cr)}</div></div>`).join('') || '<p class="mut">Aucune intervention.</p>', false, hist.length)}
  ${acc('contacts', 'Contacts', s.contacts.length ? s.contacts.map(c => `<div class="rel"><div class="l"><span>${esc(c[0])}</span><span>${esc(c[1])}${c[2] ? `<br><a href="tel:${esc(c[2].replace(/\s/g, ''))}"><b>${esc(c[2])}</b></a>` : ''}</span></div></div>`).join('') : '<p class="mut">À compléter.</p>', false)}
  ${acc('notes', 'Mes notes', `${notes.map(n => `<div class="note"><small>${esc(frDate(n.date))}</small>${esc(n.text)}</div>`).join('')}
     <form data-addnote><textarea name="t" placeholder="Une info, un relevé, un réglage… (gardé sur l'appareil, à transmettre à Claude)"></textarea><button class="btn sm" style="margin-top:8px">Enregistrer la note</button></form>`, notes.length > 0, notes.length || null)}
  ${s.aCompleter && s.aCompleter.length ? acc('todo', 'Reste à compléter', `<ul class="todo">${s.aCompleter.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, false, s.aCompleter.length) : ''}
  ${s.fichePhotos ? `<p class="small" style="margin:14px 2px"><a href="${esc(s.fichePhotos)}" target="_blank" rel="noopener">Ancienne fiche avec photos et schéma</a> <span class="mut">(en ligne)</span></p>` : ''}`;
  shell(s.nom, body, {back: true});
  app.querySelectorAll('details[data-k]').forEach(d => d.addEventListener('toggle', () => { const o = LS.get('open.' + id, {}); o[d.dataset.k] = d.open; LS.set('open.' + id, o); }));
  const pf = app.querySelector('[data-pfilter]');
  if (pf) { const reg = s.regulation.find(r => r.params); pf.addEventListener('input', () => { app.querySelector('[data-plist]').innerHTML = paramList(reg.params, pf.value); }); }
  const ft = app.querySelector('[data-addtask]');
  ft.addEventListener('submit', e => { e.preventDefault(); const v = ft.t.value.trim(); if (!v) return; const l = local(); l.tasks.push({id: 'l' + Date.now(), site: id, titre: v, statut: 'À faire', priorite: 'Normale', echeance: '', date: today()}); saveLocal(l); KEEP = true; toast('Tâche ajoutée'); viewSite(id); });
  const fn = app.querySelector('[data-addnote]');
  fn.addEventListener('submit', e => { e.preventDefault(); const v = fn.t.value.trim(); if (!v) return; const l = local(); l.notes.push({id: 'n' + Date.now(), site: id, date: today(), text: v}); saveLocal(l); KEEP = true; toast('Note enregistrée'); const o = LS.get('open.' + id, {}); o.notes = true; LS.set('open.' + id, o); viewSite(id); });
}

function viewTasks() {
  const f = LS.get('tf', 'todo');
  const tasks = allTasks().filter(t => f === 'all' ? true : f === 'done' ? t.statut === 'Fait' : t.statut !== 'Fait');
  const bySite = DATA.sites.map(s => [s, tasks.filter(t => t.site === s.id)]).filter(x => x[1].length);
  const body = `<div class="seg">${[['todo', 'À faire'], ['done', 'Faites'], ['all', 'Toutes']].map(([k, l]) => `<button data-tf="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${bySite.map(([s, ts]) => `<h2 class="sec-t"><a href="#site/${esc(s.id)}" style="color:inherit">${esc(s.nom)}</a></h2><div class="card">${ts.map(t => taskRow(t)).join('')}</div>`).join('') || '<div class="card"><p class="mut">Aucune tâche.</p></div>'}`;
  shell('Tâches', body);
  app.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => { LS.set('tf', b.dataset.tf); viewTasks(); }));
}

function viewChecklists() {
  const body = `<div class="stack">${DATA.checklists.map(c => { const st = LS.get('cl.' + c.id, []); return `<a class="card site" href="#checklist/${esc(c.id)}" style="grid-template-columns:minmax(0,1fr) auto"><div><div class="n">${esc(c.nom)}</div><div class="mut small">${c.items.length} points</div></div>${st.length ? `<span class="badge">${st.length}/${c.items.length}</span>` : ''}</a>`; }).join('')}</div>
  <p class="mut small" style="margin:12px 2px">Modèles de départ : dis à Claude ce qu'il faut ajouter ou retirer.</p>`;
  shell('Checklists', body);
}
function viewChecklist(id) {
  const c = DATA.checklists.find(x => x.id === id); if (!c) { location.hash = 'checklists'; return; }
  const st = LS.get('cl.' + id, []);
  const body = `<h1 style="margin:4px 2px 10px">${esc(c.nom)}</h1><div class="card cl">${c.items.map((x, i) => `<label><input type="checkbox" data-cl="${i}" ${st.includes(i) ? 'checked' : ''}><span>${esc(x)}</span></label>`).join('')}</div>
  <p style="margin-top:12px"><button class="btn ghost" data-act="clreset">Tout décocher</button></p>`;
  shell(c.nom, body, {back: true, keepScroll: true});
  app.querySelectorAll('[data-cl]').forEach(b => b.addEventListener('change', () => { const s = new Set(LS.get('cl.' + id, [])); const i = +b.dataset.cl; b.checked ? s.add(i) : s.delete(i); LS.set('cl.' + id, [...s]); }));
  app.querySelector('[data-act=clreset]').addEventListener('click', () => { LS.set('cl.' + id, []); viewChecklist(id); });
}

function pendingText() {
  const l = local(); const lines = [];
  const orig = Object.fromEntries(DATA.taches.map(t => [t.id, t]));
  for (const [tid, s] of Object.entries(l.status)) { const t = orig[tid]; if (t && t.statut !== s) lines.push(`- ${siteName(t.site)} : tâche « ${t.titre} » → ${s}`); }
  for (const t of l.tasks) lines.push(`- ${siteName(t.site)} : nouvelle tâche « ${t.titre} »${t.statut === 'Fait' ? ' (déjà faite)' : ''}`);
  for (const n of l.notes) lines.push(`- ${siteName(n.site)} (${frDate(n.date)}) : ${n.text}`);
  return lines.length ? 'Notes de terrain à intégrer dans l\'appli :\n' + lines.join('\n') : '';
}
function viewNotes() {
  const txt = pendingText();
  const body = `<div class="card"><h2>À transmettre à Claude</h2>
  <p class="mut small">Ce que tu as noté ou coché sur cet appareil. Copie-le et colle-le dans la conversation : Claude met les fiches à jour pour tous tes appareils.</p>
  ${txt ? `<div class="note" style="margin:10px 0">${esc(txt)}</div>
  <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="copy">Copier</button><button class="btn ghost" data-act="clear">C'est transmis, vider</button></div>` : '<p>Rien en attente.</p>'}</div>
  <div class="card" style="margin-top:12px"><h2>Appli</h2>
  <p class="small mut">Données du ${esc(frDate(DATA.maj))}. ${navigator.serviceWorker && navigator.serviceWorker.controller ? 'Disponible hors ligne.' : 'Hors ligne pas encore prêt : rouvre l\'appli une fois.'}</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost" data-act="sync">Actualiser</button><button class="btn ghost" data-act="install" ${window.__bip ? '' : 'hidden'}>Installer l'appli</button><button class="btn ghost" data-act="logout">Verrouiller</button></div></div>`;
  shell('Notes', body);
}

function toast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }

function route() {
  if (!DATA) return;
  const h = location.hash.slice(1);
  if (h.startsWith('site/')) viewSite(decodeURIComponent(h.slice(5)));
  else if (h === 'taches') viewTasks();
  else if (h === 'checklists') viewChecklists();
  else if (h.startsWith('checklist/')) viewChecklist(h.slice(10));
  else if (h === 'notes') viewNotes();
  else viewHome();
}

// ---------- Événements globaux ----------
document.addEventListener('change', e => {
  const cb = e.target.closest('[data-task]'); if (!cb) return;
  const id = cb.dataset.task, l = local();
  const base = DATA.taches.find(t => t.id === id) || l.tasks.find(t => t.id === id);
  const s = cb.checked ? 'Fait' : 'À faire';
  if (base && base.statut === s && !id.startsWith('l')) delete l.status[id]; else l.status[id] = s;
  saveLocal(l); toast(cb.checked ? 'Tâche faite' : 'Tâche rouverte'); setTimeout(() => { KEEP = true; route(); }, 250);
});
document.addEventListener('click', async e => {
  const f = e.target.closest('[data-full]');
  if (f && !$('#lb').contains(f)) { const lbi = $('#lbi'); lbi.removeAttribute('src'); $('#lbc').textContent = f.dataset.cap || ''; $('#lb').classList.add('on'); photoURL(f.dataset.full, false).then(u => lbi.src = u).catch(() => photoURL(f.dataset.full, true).then(u => lbi.src = u)); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act;
  if (act === 'back') { history.length > 1 ? history.back() : (location.hash = ''); }
  if (act === 'sync') { toast('Actualisation…'); await refresh(true); }
  if (act === 'copy') { try { await navigator.clipboard.writeText(pendingText()); toast('Copié'); } catch { toast('Copie impossible : sélectionne le texte'); } }
  if (act === 'clear') { const l = local(); l.notes = []; l.tasks = []; l.status = {}; saveLocal(l); toast('Vidé'); route(); }
  if (act === 'logout') { LS.del('key'); location.reload(); }
  if (act === 'install' && window.__bip) { window.__bip.prompt(); window.__bip = null; }
});
$('#lbx').addEventListener('click', () => $('#lb').classList.remove('on'));
$('#lb').addEventListener('click', e => { if (e.target.id === 'lb') $('#lb').classList.remove('on'); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#lb').classList.remove('on'); });
window.addEventListener('hashchange', route);
window.addEventListener('online', () => { ONLINE = true; refresh(false); });
window.addEventListener('offline', () => { ONLINE = false; route(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.__bip = e; });

async function refresh(fresh) {
  try {
    const before = META && META.rev;
    await loadData(fresh);
    ONLINE = navigator.onLine;
    if (fresh || before !== META.rev) { KEEP = true; route(); if (fresh) toast(before !== META.rev ? 'Fiches mises à jour' : 'Déjà à jour'); }
    precachePhotos();
  } catch (err) { if (fresh) toast('Pas de réseau : données gardées sur l\'appareil'); }
}

// ---------- Déverrouillage ----------
function lockScreen(msg) {
  app.innerHTML = `<div class="lock"><form class="card" id="lf"><h1 style="color:var(--blue)">Terrain CVC</h1>
  <p class="mut">Entre ton code d'accès. Il est demandé une seule fois sur cet appareil.</p>
  <input class="inp" name="c" type="password" autocomplete="current-password" placeholder="Code d'accès" required autofocus>
  ${msg ? `<div class="err">${esc(msg)}</div>` : ''}
  <button class="btn" style="width:100%;margin-top:12px">Ouvrir</button></form></div>`;
  $('#lf').addEventListener('submit', async e => {
    e.preventDefault(); const code = e.target.c.value.trim(); e.target.querySelector('button').textContent = 'Vérification…';
    try {
      const meta = await getMeta(true);
      const raw = await deriveKey(code, meta);
      KEY = await importKey(raw);
      const chk = b64d(meta.check);
      await crypto.subtle.decrypt({name:'AES-GCM', iv:chk.slice(0,12)}, KEY, chk.slice(12));
      LS.set('key', b64e(raw));
      await start();
    } catch (err) { KEY = null; lockScreen(navigator.onLine ? 'Code incorrect.' : 'Il faut du réseau pour la première ouverture.'); }
  });
}
async function start() {
  try { await loadData(false); } catch (e) {
    app.innerHTML = `<div class="lock"><div class="card"><h2>Pas encore de données sur cet appareil</h2><p class="mut">Ouvre l'appli une fois avec du réseau.</p><button class="btn" onclick="location.reload()">Réessayer</button></div></div>`; return;
  }
  route();
  refresh(false);
}
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const k = LS.get('key', null);
  if (!k) return lockScreen();
  try { KEY = await importKey(b64d(k)); await start(); } catch { lockScreen(); }
})();
}
