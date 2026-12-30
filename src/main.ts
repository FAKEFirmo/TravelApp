// App shell: state, side panel, forms. Globe drawing lives in globe.ts, storage in store.ts.
import { version } from '../package.json';
import placesUrl from './data/places.json?url';
import satelliteUrl from './assets/earth-blue-marble.jpg';
import { isTauri } from '@tauri-apps/api/core';
import {
  MODES, KINDS, AIRLINES, AIRCRAFT, CLASSES, view, cityOf, cityKey,
  type Aircraft, type Activity, type Kind, type Leg, type LegView, type Library, type Mode, type Place, type Stop, type Trip, type TripView,
} from './model';
import { load, save, addPhoto, deletePhoto, photoUrl, fullPhotoUrl, saveFile, updateWidget, android } from './store';
import { createGlobe, THEMES, ACCENTS } from './globe';
import { icon, esc, units, len, unit, dist, dfmt, hm, ask, enableSwipe, validate, toast } from './ui';
import { exportBackup, readBackup, restoreBackup, deletePhotos, summary, backupName } from './backup';

const n = (k: number, one: string, many = one + 's') => `${k} ${k === 1 ? one : many}`;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const list = $('#list');

// ---------- State ----------
let lib: Library = { version: 1, trips: [] };
let trips: TripView[] = [];
let current: TripView | null = null, focused: LegView | null = null, detail = false;
let tab: 'timeline' | 'photos' = 'timeline', query = '';
let visited = new Set<string>();
let canSave = false; // stays false if the library failed to load, so we never overwrite it

const globe = createGlobe($('#globe'), () => ({ trips, current, focused, detail, visited }), {
  trip: t => select(t),
  place: p => current ? globe.fly([p]) : select(trips.find(t => t.places.some(q => q.id === p.id)) ?? null),
  act: a => globe.fly([a], 0.07),
});

function rebuild() {
  trips = lib.trips.map(view).sort((a, b) => a.start.localeCompare(b.start));
  current = trips.find(t => t.trip === current?.trip) ?? null;
  focused = current?.legs.find(l => l.i === focused?.i) ?? null;
  if (!current) detail = false;
  visited = new Set(trips.flatMap(t => [...t.countries]));
  $('#stats').innerHTML = [
    [trips.length, 'trips'], [trips.reduce((n, t) => n + t.legs.length, 0), 'legs'],
    [visited.size, 'countries'], [len(trips.reduce((n, t) => n + t.km, 0)), unit()],
  ].map(([v, k]) => `<div class="stat"><b>${v}</b><small>${k}</small></div>`).join('');
}

/** Summary for the macOS widget: visited countries, every route, every place, totals */
function sendWidget() {
  const legs = trips.flatMap(t => t.legs);
  updateWidget({
    visited: [...visited],
    arcs: legs.map(l => [l.from.lat, l.from.lng, l.to.lat, l.to.lng]),
    colors: legs.map(l => MODES[l.mode].color),
    dots: [...new Map(legs.flatMap(l => [l.from, l.to]).map(p => [p.id, [p.lat, p.lng]])).values()],
    countries: visited.size, km: Math.round(trips.reduce((n, t) => n + t.km, 0)), trips: trips.length,
  });
}

/** Apply a change: recompute, redraw, persist */
async function commit() {
  rebuild(); render(true); globe.refresh(true);
  if (!canSave) return showError('Changes are not being saved because the library could not be loaded.');
  try { await save(lib); } catch (e) { showError(`Could not save: ${e}`); }
  sendWidget();
}

const showError = (msg: string) => toast(msg, 'err', 8000);

function select(t: TripView | null) {
  if (t && t !== current) navMark();
  if (t !== current) detail = false;
  current = t; focused = null; tab = 'timeline';
  if (t) sheet('half');
  render(true); globe.refresh();
  showSelected('smooth');
}
/** Keep the selected trip's card in view */
const showSelected = (behavior: ScrollBehavior = 'instant') =>
  list.querySelector('.trip.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });

function fly(points: { lat: number; lng: number }[], leg: LegView | null = null, min?: number) {
  focused = leg;
  globe.fly(points, min);
  render(true);
}

// ---------- Panel ----------
function render(keepScroll = false) {
  const top = list.scrollTop, left = list.scrollLeft;
  if (!current) detail = false;
  $('aside').classList.toggle('detail', detail);
  list.innerHTML = detail && current ? renderDetail(current) : renderList();
  list.scrollTop = keepScroll ? top : 0; list.scrollLeft = keepScroll ? left : 0;
}

const modeIcons = (t: TripView) => [...new Set(t.legs.map(l => l.mode))].map(m => icon(MODES[m].icon)).join('');
const tripDates = (t: TripView) => t.start ? dfmt(t.start, { month: 'short', year: 'numeric' }) : '';
const code = (p: Place) => esc(p.iata || p.name);

function renderList() {
  if (!trips.length) return `<div class="empty"><b>No trips yet</b>Add your first one with “New trip”.</div>`;
  const q = norm(query.trim());
  const shown = q ? trips.filter(t => norm([t.trip.name, ...t.places.map(p => `${p.name} ${p.city?.name ?? ''} ${p.country}`)].join(' ')).includes(q)) : trips;
  if (!shown.length) return `<div class="empty"><b>No matches</b>No trip or place matches “${esc(query)}”.</div>`;
  return shown.map(t => `
    <div class="trip swipeable ${t === current ? 'on' : ''}" data-id="${t.trip.id}">
      <div class="swipe">
        <div class="top"><span class="name">${esc(t.trip.name)}</span><span class="modes">${modeIcons(t)}</span></div>
        <div class="meta">${tripDates(t)} · ${n(t.legs.length, 'leg')} · ${dist(t.km)}</div>
        <ul class="legs">${t.legs.map(l => `
          <li data-i="${l.i}" class="${l === focused ? 'on' : ''}"><span class="dot" style="background:${MODES[l.mode].color}26;color:${MODES[l.mode].color}">${icon(MODES[l.mode].icon)}</span>
            <span>${code(l.from)} → ${code(l.to)}<small>${dfmt(l.date)}${l.info ? ' · ' + esc(l.info) : ''}</small></span>
            <span class="km">${dist(l.km)}</span></li>`).join('')}
        </ul>
        <button class="open" data-open>Open trip${icon('ChevronRight')}</button>
      </div>
      <div class="swipe-actions"><button class="danger" data-del-trip="${t.trip.id}">${icon('Trash2')}Delete</button></div>
    </div>`).join('');
}

function stopWhen(s: Stop) {
  if (!s.arrive) return `Start · ${dfmt(s.depart!.date)}`;
  if (!s.depart) return `End · ${dfmt(s.arrive.date)}`;
  if (s.transit) return `Transit · ${dfmt(s.arrive.date)}`;
  return `${dfmt(s.arrive.date)} – ${dfmt(s.depart.date)} · ${esc(s.place.country)}`;
}

function renderDetail(t: TripView) {
  const stops = t.stops.filter(s => s.arrive && s.depart && !s.transit);
  return `
    <div class="dh"><button class="back" data-back title="Back">${icon('ArrowLeft')}</button>
      <div><h2>${esc(t.trip.name)}</h2><div class="meta">${tripDates(t)}</div></div>
      <details class="menu"><summary title="More">${icon('Ellipsis')}</summary>
        <div><button data-edit-trip>${icon('Pencil')}Edit trip</button>
          <button class="del" data-del-trip="${t.trip.id}">${icon('Trash2')}Delete trip</button></div></details></div>
    <div class="stats">${[[stops.length, 'stops'], [t.trip.activities.length, 'activities'], [t.countries.size, 'countries'], [len(t.km), unit()]]
      .map(([v, k]) => `<div class="stat"><b>${v}</b><small>${k}</small></div>`).join('')}</div>
    <div class="seg"><button class="${tab === 'timeline' ? 'on' : ''}" data-tab="timeline">Timeline</button>
      <button class="${tab === 'photos' ? 'on' : ''}" data-tab="photos">Photos · ${tripPhotos(t).length}</button></div>
    ${tab === 'photos' ? renderPhotos(t) : `<ol class="tl">${t.stops.map((s, i) => {
      const l = s.depart;
      return `
      <li class="stop ${s.transit ? 'transit' : ''}"><span class="pin"></span>
        <div class="sh" data-stop="${i}"><b>${esc(s.place.name)}</b><small>${stopWhen(s)}</small></div>
        ${s.transfers.map(l => `<div class="xfer" data-i="${l.i}"><span style="color:${MODES[l.mode].color}">${icon(MODES[l.mode].icon)}</span>
          ${MODES[l.mode].label} · ${code(l.from)} → ${code(l.to)}${l.info ? ' · ' + esc(l.info) : ''} · ${dfmt(l.date)}</div>`).join('')}
        ${s.acts.map(a => `
          <div class="act swipeable">
            <div class="swipe" data-act="${a.id}"><span class="ic">${icon(KINDS[a.kind].icon)}</span>
              <span>${esc(a.title)}<small>${dfmt(a.date)} · ${KINDS[a.kind].label}${a.note ? ' · ' + esc(a.note) : ''}</small>${a.photos.length ? `
                <span class="ph">${a.photos.slice(0, 4).map(p => `<img src="${photoUrl(p, true)}" alt="" data-photo="${p}">`).join('')}${
                  a.photos.length > 4 ? `<em>+${a.photos.length - 4}</em>` : ''}</span>` : ''}</span></div>
            <div class="swipe-actions"><button class="edit" data-edit-act="${a.id}">${icon('Pencil')}Edit</button>
              <button class="danger" data-del-act="${a.id}">${icon('Trash2')}Delete</button></div>
          </div>`).join('')}
        ${s.arrive && s.depart && !s.transit ? `<button class="add" data-add="${i}">${icon('Plus')}Add activity</button>` : ''}
      </li>${l ? `
      <li class="leg ${l === focused ? 'on' : ''}" data-i="${l.i}"><span class="ic" style="color:${MODES[l.mode].color}">${icon(MODES[l.mode].icon)}</span>
        <span>${MODES[l.mode].label}${l.info ? ' · ' + esc(l.info) : ''}${l.aircraft && AIRCRAFT[l.aircraft] ? ' · ' + AIRCRAFT[l.aircraft].short : ''} · ${dfmt(l.date)}</span>
        <span class="km">${dist(l.km)}</span></li>${l === focused && l.mode === 'flight' ? `<li class="fcw">${flightCard(l)}</li>` : ''}` : ''}`;
    }).join('')}
    </ol>`}`;
}

/** Every photo of a trip in timeline order, with the activity it belongs to */
const tripPhotos = (t: TripView) => t.stops.flatMap(s => s.acts.flatMap(a => a.photos.map(id => ({ id, a }))));
function renderPhotos(t: TripView) {
  const ps = tripPhotos(t);
  if (!ps.length) return `<div class="empty"><b>No photos yet</b>Add photos to an activity and they'll show up here.</div>`;
  return `<div class="pgrid">${ps.map(p => `<img src="${photoUrl(p.id, true)}" alt="${esc(p.a.title)}" data-photo="${p.id}">`).join('')}</div>`;
}

// Top-down silhouette from length / wingspan / engines; fixed 84 m frame so planes compare to scale
function planeSvg(a: Aircraft) {
  const L = a.len, S = a.span, d = Math.max(3, L * 0.075), le = L * 0.06, root = L * 0.2;
  const sw = a.prop ? 0 : S / 2 * 0.55, tip = L * 0.05, hs = S * 0.34, ht = -L * 0.4;
  const wing = (k: number) => `${le},${k * d / 2} ${le - sw},${k * S / 2} ${le - sw - tip},${k * S / 2} ${le - root},${k * d / 2}`;
  const tail = (k: number) => `${ht + L * 0.06},${k * d / 3} ${ht - hs * 0.35},${k * hs / 2} ${ht - hs * 0.35 - L * 0.04},${k * hs / 2} ${ht - L * 0.04},${k * d / 3}`;
  const engines = (a.eng === 4 ? [0.2, 0.36] : [0.3]).flatMap(f => [1, -1].map(k =>
    `<ellipse cx="${le - sw * f + L * 0.04}" cy="${k * S / 2 * f}" rx="${L * 0.04}" ry="${d * 0.32}"/>`)).join('');
  return `<svg class="plane" viewBox="-42 -42 84 84" preserveAspectRatio="xMidYMid meet">
    <g fill="rgba(255,246,220,.9)"><polygon points="${wing(1)}"/><polygon points="${wing(-1)}"/>
      <polygon points="${tail(1)}"/><polygon points="${tail(-1)}"/>
      <rect x="${-L / 2}" y="${-d / 2}" width="${L}" height="${d}" rx="${d / 2}"/>
      <g fill="rgba(255,209,102,.9)">${engines}</g></g></svg>`;
}

function flightCard(l: LegView) {
  const al = l.info?.match(/^([A-Z0-9]{2})\s?\d+/)?.[1], airline = al && AIRLINES[al], a = l.aircraft ? AIRCRAFT[l.aircraft] : undefined;
  return `<div class="fc">
    <div class="fc-top"><span class="al">${al || icon('Plane')}</span>
      <div><b>${airline ? airline + ' · ' : ''}${esc(l.info || 'Flight')}</b>
        <small>${code(l.from)} → ${code(l.to)} · ${dfmt(l.date)} · ${dist(l.km)}${a ? ' · ≈ ' + hm(l.km / a.cruise * 60 + 30) : ''}</small></div></div>
    ${a ? `${planeSvg(a)}
    <div class="ac">${a.name}<small>drawn to scale</small></div>
    <dl><div><dt>Seats</dt><dd>${a.seats}</dd></div><div><dt>Range</dt><dd>${dist(a.range)}</dd></div>
      <div><dt>Cruise</dt><dd>${units.miles ? `${len(a.cruise)} mph` : `${a.cruise} km/h`}</dd></div><div><dt>Length</dt><dd>${a.len} m</dd></div>
      <div><dt>Wingspan</dt><dd>${a.span} m</dd></div><div><dt>Engines</dt><dd>${a.eng}${a.prop ? ' · turboprop' : ''}</dd></div></dl>`
      : `<div class="seat" style="color:var(--muted)">No aircraft set — edit the trip to add one</div>`}
    ${l.seat || l.cls ? `<div class="seat">${icon('Armchair')} ${[l.seat && 'Seat ' + esc(l.seat), l.cls && esc(l.cls)].filter(Boolean).join(' · ')}</div>` : ''}
  </div>`;
}

// ---------- Panel events ----------
const findAct = (id: string) => current!.trip.activities.find(a => a.id === id)!;

list.addEventListener('click', async e => {
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => (e.target as Element).closest<T>(sel);
  let el: HTMLElement | null;
  if ((el = q('[data-del-trip]'))) return deleteTrip(lib.trips.find(t => t.id === el!.dataset.delTrip)!);
  if (q('[data-edit-trip]')) { q('details')?.removeAttribute('open'); return openTrip(current!.trip); }
  if ((el = q('[data-del-act]'))) return deleteAct(findAct(el.dataset.delAct!));
  if ((el = q('[data-edit-act]'))) return openAct(current!.stops.find(s => s.acts.some(a => a.id === el!.dataset.editAct))!, findAct(el.dataset.editAct!));
  if ((el = q('[data-photo]'))) return openGallery(el.dataset.photo!);
  if ((el = q('[data-add]'))) return openAct(current!.stops[+el.dataset.add!]);
  if (q('[data-open]')) { navMark(); detail = true; sheet('full'); render(); return globe.refresh(true); }
  if ((el = q('[data-tab]'))) { tab = el.dataset.tab as typeof tab; return render(); }
  if (q('[data-back]')) return back();
  if ((el = q('[data-act]'))) return fly([findAct(el.dataset.act!)], null, 0.07);
  if ((el = q('[data-stop]'))) {
    const s = current!.stops[+el.dataset.stop!];
    return s.acts.length ? fly([s.place, ...s.acts], null, 0.1) : fly([s.place]);
  }
  if ((el = q('[data-i]'))) { const l = current!.legs[+el.dataset.i!]; return fly([l.from, l.to], l === focused ? null : l); }
  if ((el = q('.trip'))) { const t = trips.find(t => t.trip.id === el!.dataset.id)!; return select(t === current ? null : t); }
  if (!detail && current && !held) select(null); // tap on empty space deselects
  held = false;
});
enableSwipe(list);

function back() { detail = false; focused = null; tab = 'timeline'; sheet('half'); render(); showSelected(); globe.refresh(true); }
$('#all').onclick = () => select(null);
$<HTMLInputElement>('#search').addEventListener('input', e => {
  query = (e.target as HTMLInputElement).value;
  if (detail) back(); else render();
  if (query) sheet('half');
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) detail ? back() : select(null);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b' && !document.querySelector('dialog[open]')) { e.preventDefault(); openBackup(); }
});

// ---------- Pull up past the end of the trip list and hold → backup page ----------
// Hidden until you overscroll (like pull-to-refresh): the list stretches, an icon rises with a ring that fills
// while you keep holding. A full ring only means "ready": the page opens when you let go there, so it can't open
// by accident. Sliding back down or letting go early cancels. Touch and mouse drag both work.
const pullEl = $('#pull');
pullEl.querySelector('span')!.innerHTML = icon('Archive');
let held = false; // swallow the click that ends a pull
{
  const ARM = 64, MAX = 110, FILL = 750; // px of pull before the ring starts filling, rubber-band cap, ms to fill
  let x0 = 0, y0: number | null = null, pulling = false, armed = false, ready = false, timer = 0;
  const atBottom = () => list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
  const set = (pull: number) => {
    list.style.transform = pull ? `translateY(${-pull}px)` : '';
    pullEl.style.opacity = String(Math.min(1, pull / ARM));
    pullEl.style.transform = `translateX(-50%) translateY(${Math.max(0, ARM - pull) * 0.4}px) scale(${0.6 + 0.4 * Math.min(1, pull / ARM)})`;
    if (pull >= ARM && !armed) {
      armed = true; pullEl.classList.add('go');
      timer = setTimeout(() => { ready = true; pullEl.classList.add('ready'); navigator.vibrate?.(15); }, FILL);
    } else if (pull < ARM && armed) {
      armed = ready = false; clearTimeout(timer); pullEl.classList.remove('go', 'ready');
    }
  };
  const release = () => {
    const open = ready; // only a release while the ring is full opens the page
    y0 = null; pulling = false; armed = ready = false; clearTimeout(timer);
    pullEl.classList.remove('go', 'ready');
    if (open) { held = true; openBackup(); }
    list.classList.add('springback'); set(0);
    setTimeout(() => list.classList.remove('springback'), 250);
  };
  const start = (x: number, y: number, target: EventTarget | null) => {
    if (detail || (target as Element).closest?.('input, .swipe-actions')) return;
    x0 = x; y0 = y; pulling = false; held = false;
    // + the part of a half-open phone sheet that sits below the screen, so the ring stays visible
    pullEl.style.bottom = `${aside.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 14 + (phone.matches ? detentY(detent) : 0)}px`;
  };
  /** Returns true while the gesture is a pull (caller then stops the native scroll) */
  const move = (x: number, y: number) => {
    if (y0 === null) return false;
    if (!pulling) {
      if (strip.matches && Math.abs(x - x0) >= y0 - y) { if (x !== x0) y0 = null; return false; } // sideways: scroll the cards
      if (!(atBottom() && y < y0)) { if (!atBottom()) y0 = y; return false; } // keep scrolling normally until the end
      pulling = true; y0 = y;
    }
    const raw = y0 - y;
    if (raw < 0) { set(0); pulling = false; return false; } // moved back down past the start: normal scrolling again
    set(MAX * (1 - Math.exp(-raw / MAX))); // rubber band: easy at first, harder near the cap
    return true;
  };
  list.addEventListener('touchstart', e => { if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY, e.target); }, { passive: true });
  list.addEventListener('touchmove', e => { if (e.touches.length === 1 && move(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault(); }, { passive: false });
  list.addEventListener('touchend', () => y0 !== null && release());
  list.addEventListener('touchcancel', () => y0 !== null && release());
  // Mouse: drag the list upward with the button held
  list.addEventListener('mousedown', e => { if (e.button === 0) start(e.clientX, e.clientY, e.target); });
  addEventListener('mousemove', e => { if (y0 !== null && e.buttons === 1 && move(e.clientX, e.clientY)) e.preventDefault(); });
  addEventListener('mouseup', () => { if (y0 !== null) { if (pulling) held = true; release(); } });
}
// ---------- Photo viewer: arrows, keys or swipe through the whole trip ----------
const lightbox = $<HTMLDialogElement>('#lightbox');
let gallery: { id: string; a: Activity }[] = [], gi = 0, swipeX: number | null = null, swiped = false;
function showPhoto(i: number) {
  gi = (i + gallery.length) % gallery.length;
  const { id, a } = gallery[gi];
  const img = lightbox.querySelector('img')!, i0 = gi;
  fullPhotoUrl(id).then(url => { if (gi === i0) img.src = url; });
  lightbox.querySelector('.cap')!.textContent = `${a.title} · ${dfmt(a.date)}${gallery.length > 1 ? ` · ${gi + 1}/${gallery.length}` : ''}`;
}
function openGallery(id: string) {
  gallery = current ? tripPhotos(current) : [];
  if (!gallery.some(p => p.id === id)) return;
  lightbox.toggleAttribute('data-single', gallery.length < 2);
  showPhoto(gallery.findIndex(p => p.id === id));
  lightbox.showModal();
}
lightbox.querySelector('.prev')!.innerHTML = icon('ChevronLeft');
lightbox.querySelector('.next')!.innerHTML = icon('ChevronRight');
lightbox.addEventListener('click', e => {
  const nav = (e.target as Element).closest<HTMLElement>('[data-step]');
  if (nav) showPhoto(gi + +nav.dataset.step!);
  else if (!swiped) lightbox.close();
  swiped = false;
});
lightbox.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') showPhoto(gi + (e.key === 'ArrowRight' ? 1 : -1));
});
lightbox.addEventListener('pointerdown', e => { swipeX = e.clientX; });
lightbox.addEventListener('pointerup', e => {
  if (swipeX === null) return;
  const dx = e.clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 50 && gallery.length > 1) { swiped = true; showPhoto(gi + (dx < 0 ? 1 : -1)); }
});

// ---------- Bottom sheet (phones): collapsed / half / full, dragged by the grabber or header ----------
const aside = $('aside'), phone = matchMedia('(max-width: 700px)');
// iPad: upright the panel is a strip of trip cards along the bottom, sideways it stays on the left (see styles.css)
const tablet = matchMedia('(pointer: coarse) and (min-width: 701px)');
const strip = matchMedia('(pointer: coarse) and (min-width: 701px) and (orientation: portrait)');
type Detent = 'collapsed' | 'half' | 'full';
let detent: Detent = 'collapsed';
function detentY(d: Detent) {
  const h = aside.offsetHeight;
  const peek = $('#grab').offsetHeight + $('header').offsetHeight + 8; // grabber + title + stats + search
  return d === 'full' ? 0 : d === 'half' ? Math.round(h * 0.42) : Math.max(0, h - peek);
}
function placeSheet(y: number) {
  aside.style.setProperty('--sheet-y', y + 'px');
  // keep the globe centred in the space above the sheet
  // (sheet top on screen = offsetTop + y; free area is [0, top], its centre vs. the screen centre)
  globe.offset(0, Math.min(0, (aside.offsetTop + y) / 2 - innerHeight / 2));
}
/** Same for the iPad panel; on a computer the globe stays in the middle of the window */
function placeGlobe() {
  if (phone.matches) return;
  const r = aside.getBoundingClientRect();
  globe.offset(tablet.matches && !strip.matches ? r.right / 2 : 0, strip.matches ? (r.top - innerHeight) / 2 : 0);
}
function sheet(d: Detent) {
  detent = d;
  if (phone.matches) placeSheet(detentY(d));
}
{
  let y0 = 0, start = 0, dragging = false;
  const down = (e: PointerEvent) => {
    if ((e.target as Element).closest('input, button, #stats') || !phone.matches) return;
    dragging = true; y0 = e.clientY; start = detentY(detent);
    aside.classList.add('dragging');
  };
  $('#grab').addEventListener('pointerdown', down);
  $('header').addEventListener('pointerdown', down);
  addEventListener('pointermove', e => { if (dragging) placeSheet(Math.max(0, start + e.clientY - y0)); });
  addEventListener('pointerup', e => {
    if (!dragging) return;
    dragging = false; aside.classList.remove('dragging');
    const y = start + e.clientY - y0;
    if (Math.abs(e.clientY - y0) < 6) return sheet(detent === 'collapsed' ? 'half' : detent); // tap on grabber opens
    // snap to the nearest detent (detail view can't collapse below half)
    const ds: Detent[] = detail ? ['half', 'full'] : ['collapsed', 'half', 'full'];
    sheet(ds.reduce((a, b) => Math.abs(detentY(b) - y) < Math.abs(detentY(a) - y) ? b : a));
  });
  addEventListener('resize', () => { sheet(detent); placeGlobe(); });
  new ResizeObserver(placeGlobe).observe(aside); // the panel grows when a trip is selected or opened
  phone.addEventListener('change', () => { aside.style.removeProperty('--sheet-y'); sheet(detent); });
}

async function deleteTrip(trip: Trip) {
  const photos = trip.activities.reduce((s, a) => s + a.photos.length, 0);
  if (!await ask(`Delete “${trip.name}”? Its ${n(trip.legs.length, 'leg')}, ${n(trip.activities.length, 'activity', 'activities')} and ${n(photos, 'photo')} will be removed. This can't be undone.`)) return;
  lib.trips = lib.trips.filter(t => t !== trip);
  if (current?.trip === trip) select(null);
  await commit();
  for (const a of trip.activities) for (const p of a.photos) deletePhoto(p).catch(console.error);
}

async function deleteAct(a: Activity) {
  if (!await ask(`Delete “${a.title}”${a.photos.length ? ` and its ${n(a.photos.length, 'photo')}` : ''}?`)) return;
  current!.trip.activities = current!.trip.activities.filter(x => x !== a);
  await commit();
  for (const p of a.photos) deletePhoto(p).catch(console.error);
}

// ---------- Place catalog + search ----------
const known = new Map<string, Place>(); // catalog + every place already used in the library
// n: searchable name; alt: other-language names as "|cracow|krakau|"
let index: { p: Place; n: string; alt: string }[] = [];
const byIata = new Map<string, Place>();
// First two letters of every word (any language) → index positions, in size order. A query only looks at the
// places one of whose words starts like it, instead of scanning all ~230k.
const byStart = new Map<string, number[]>();
// Accents fold away with NFD, but letters like ł, ø, ß are separate letters in Unicode: map them by hand
const LETTERS: Record<string, string> = { ł: 'l', đ: 'd', ð: 'd', ø: 'o', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe', þ: 'th', ħ: 'h' };
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[łđðøıßæœþħ]/g, c => LETTERS[c]);
const label = (p: Place) => p.name + (p.iata ? ` (${p.iata})` : '');

// Loaded on first use (only the trip form needs it), so it doesn't slow down startup
let catalog: Promise<void> | null = null;
const ensureCatalog = () => catalog ??= loadCatalog().catch(e => { catalog = null; showError(`Could not load the place catalog: ${e}`); });
async function loadCatalog() {
  type Row = [number | string, string, number, number, number, number, string?, number?, number?, string?];
  const { countries, regions, rows }: { countries: string[]; regions: string[]; rows: Row[] } = await (await fetch(placesUrl)).json();
  for (const r of rows) r[0] = typeof r[0] === 'number' ? 'g' + r[0] : r[0]; // cities are stored as bare GeoNames ids
  const byId = new Map(rows.map(([id, name, c, lat, lng, , iata, , region]) =>
    [id as string, { id, name, country: countries[c], lat, lng, ...(iata && { iata }), ...(region && { region: regions[region] }) } as Place]));
  for (const [id, , , , , , , city] of rows) if (city) byId.get(id as string)!.city = byId.get('g' + city);
  const rank = new Map(rows.map(r => [r[0] as string, r[5]])), alts = new Map(rows.map(r => [r[0] as string, r[9]]));
  // Cities by population first, then airports (large before medium): search scans in this order
  index = [...byId.values()].sort((a, b) => +!!a.iata - +!!b.iata || rank.get(b.id)! - rank.get(a.id)!).map(p => ({
    p,
    n: norm(p.city && !p.name.includes(p.city.name) ? `${p.name} ${p.city.name}` : p.name), // "tokyo" finds Narita
    alt: alts.get(p.id) ? `|${norm(alts.get(p.id)!)}|` : '',
  }));
  index.forEach((e, i) => {
    for (const k of new Set(`${e.n} ${e.alt}`.split(/[\s|'’-]+/).filter(w => w.length > 1).map(w => w.slice(0, 2)))) {
      const list = byStart.get(k);
      if (list) list.push(i); else byStart.set(k, [i]);
    }
  });
  for (const p of byId.values()) { known.set(p.id, p); if (p.iata) byIata.set(p.iata.toLowerCase(), p); }
}

/**
 * Best 8 places for a query, in this order: exact airport code; exact name in any language ("Roma" → Rome before
 * Roman); name starts with it; another-language name starts with it ("Londr" → London); a later word starts with it
 * ("york" → New York City). Bigger places first within each group. Candidates come from the first-two-letters
 * table, already in size order, so the scan can stop once 8 names start with the query.
 */
function search(q: string) {
  const n = norm(q.trim());
  if (n.length < 2) return [];
  const tiers: Place[][] = [[], [], [], []], LIMIT = 8;
  for (const i of byStart.get(n.slice(0, 2)) ?? []) {
    const e = index[i];
    if (e.n === n || e.alt.includes(`|${n}|`)) tiers[0].push(e.p);
    else if (e.n.startsWith(n)) { if (tiers[1].push(e.p) >= LIMIT) break; }
    else if (tiers[2].length < LIMIT && e.alt.includes('|' + n)) tiers[2].push(e.p);
    else if (tiers[3].length < LIMIT && (e.n.includes(' ' + n) || e.alt.includes(' ' + n))) tiers[3].push(e.p);
  }
  const air = byIata.get(n);
  return [...new Set([...(air ? [air] : []), ...tiers.flat()])].slice(0, LIMIT);
}

// One dropdown, shared by every place input in the trip form
const suggest = $('#suggest');
let sugInput: HTMLInputElement | null = null, sugItems: Place[] = [], sugOn = 0;
function pick(input: HTMLInputElement, p: Place) {
  input.value = label(p); input.dataset.id = p.id; input.setCustomValidity('');
  suggest.hidden = true;
  // Where a leg ends is where the next one starts, if that's still empty
  const next = input.name === 'to' && input.closest('.leg-edit')?.nextElementSibling?.querySelector<HTMLInputElement>('[name=from]');
  if (next && !next.value) pick(next, p);
  updateLegs();
}
function showSuggest(input: HTMLInputElement) {
  sugInput = input; sugItems = search(input.value); sugOn = 0;
  const r = input.getBoundingClientRect();
  Object.assign(suggest.style, { left: r.left + 'px', top: r.bottom + 4 + 'px', width: Math.max(r.width, 260) + 'px' });
  if (!index.length && input.value.trim().length > 1) { // catalog still loading: say so, then refresh
    suggest.innerHTML = '<li class="wait">Loading places…</li>'; suggest.hidden = false;
    ensureCatalog()?.then(() => { if (sugInput === input && document.activeElement === input) showSuggest(input); });
    return;
  }
  if (!sugItems.length) { suggest.hidden = true; return; }
  suggest.innerHTML = sugItems.map((p, i) => `<li data-k="${i}" class="${i ? '' : 'on'}">${icon(p.iata ? 'Plane' : 'Map')}
    <span>${esc(label(p))}</span><small>${esc(p.city && p.city.name !== p.name ? p.city.name : [p.region, p.country].filter(Boolean).join(', '))}</small></li>`).join('');
  suggest.hidden = false;
}
suggest.addEventListener('pointerdown', e => {
  e.preventDefault(); // keep focus in the input
  const li = (e.target as Element).closest<HTMLElement>('li');
  if (li && sugInput) pick(sugInput, sugItems[+li.dataset.k!]);
});

// ---------- Trip form ----------
const tripForm = $<HTMLDialogElement>('#tripForm');
const legRows = $('#legRows');
let editing: Trip | null = null, legN = 0;
const field = (row: Element, name: string) => row.querySelector<HTMLInputElement>(`[name=${name}]`)!;

function addLeg(leg?: Leg, before: Element | null = null) {
  const n = legN++, prev = before ? before.previousElementSibling : legRows.lastElementChild;
  const tpl = document.createElement('template');
  tpl.innerHTML = `<div class="leg-edit">
    <div class="chips"><span class="grip" title="Drag to reorder">${icon('GripVertical')}</span>${Object.entries(MODES).map(([k, m]) => `
      <label title="${m.label}"><input type="radio" name="mode${n}" value="${k}" ${k === (leg?.mode ?? 'flight') ? 'checked' : ''}>${icon(m.icon)}</label>`).join('')}
      <button type="button" class="rm" title="Remove leg">${icon('X')}</button></div>
    <div class="row"><input name="from" placeholder="From" required autocomplete="off" data-place>
      <input name="to" placeholder="To" required autocomplete="off" data-place></div>
    <div class="row"><input name="date" type="date" required><input name="info" maxlength="40" placeholder="Flight no., operator… (optional)"></div>
    <div class="row fl"><input name="aircraft" list="aircraftList" placeholder="Aircraft (optional)" autocomplete="off" style="flex:2">
      <input name="seat" maxlength="6" placeholder="Seat" style="flex:1"></div>
    <div class="row fl"><select name="cls" style="flex:1">${CLASSES.map(c => `<option>${c}</option>`).join('')}</select></div>
    <div class="hints"></div>
  </div>`;
  const row = tpl.content.firstElementChild!;
  legRows.insertBefore(row, before);
  const setPlace = (name: string, p?: Place) => { if (p) { known.set(p.id, p); pick(field(row, name), p); } };
  if (leg) {
    setPlace('from', leg.from); setPlace('to', leg.to);
    field(row, 'date').value = leg.date; field(row, 'info').value = leg.info ?? '';
    field(row, 'aircraft').value = leg.aircraft ? AIRCRAFT[leg.aircraft]?.name ?? '' : '';
    field(row, 'seat').value = leg.seat ?? ''; field(row, 'cls').value = leg.cls ?? 'Economy';
  } else if (prev) { // next leg starts where the previous one ended
    setPlace('from', known.get(field(prev, 'to').dataset.id ?? ''));
    field(row, 'date').value = field(prev, 'date').value;
  }
  updateLegs();
}

/**
 * Keep leg labels numbered, and suggest airport ↔ city transfers: a leg landing at MXP offers "MXP → Milan"
 * unless the next leg already leaves from MXP (a connection) or from Milan; a first leg leaving from MXP offers
 * "Milan → MXP" before it, likewise.
 */
function updateLegs() {
  const rows = [...legRows.children];
  const at = (r: Element | null | undefined, name: string) => r ? known.get(field(r, name).dataset.id ?? '') : undefined;
  rows.forEach((r, i) => {
    for (const name of ['from', 'to', 'date']) field(r, name).setAttribute('aria-label', `Leg ${i + 1} ${name}`);
    const hints: string[] = [], to = at(r, 'to'), from = at(r, 'from');
    const hint = (dir: string, a: Place, b: Place) =>
      `<button type="button" class="xfer-hint" data-dir="${dir}" data-from="${a.id}" data-to="${b.id}">${icon('Plus')}Transfer ${esc(placeShort(a))} → ${esc(placeShort(b))}</button>`;
    // After landing: unless the next leg is a connecting flight from this airport or already the transfer
    if (to?.iata && to.city) {
      const next = rows[i + 1], nFrom = at(next, 'from'), nTo = at(next, 'to');
      const fromHere = nFrom?.id === to.id && !!nTo;
      const connection = fromHere && next!.querySelector<HTMLInputElement>('[type=radio]:checked')?.value === 'flight';
      if (!(fromHere && (connection || cityKey(nTo!) === cityKey(to)))) hints.push(hint('after', to, to.city));
    }
    // Before departing: unless the previous leg already arrives at this airport
    if (from?.iata && from.city && at(rows[i - 1], 'to')?.id !== from.id) hints.unshift(hint('before', from.city, from));
    r.querySelector('.hints')!.innerHTML = hints.join('');
  });
}
const placeShort = (p: Place) => p.iata ?? p.name;
/** Put legs in date order; legs on the same day keep the order they're in (stable sort) */
function sortLegs(moved?: Element) {
  const rows = [...legRows.children], date = (r: Element) => field(r, 'date').value || '9999';
  const sorted = [...rows].sort((a, b) => date(a).localeCompare(date(b)));
  if (sorted.some((r, i) => r !== rows[i])) { legRows.append(...sorted); moved?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}
legRows.addEventListener('change', e => {
  const t = e.target as HTMLInputElement;
  if (t.name === 'date') sortLegs(t.closest('.leg-edit')!);
  if (t.type === 'radio' || t.name === 'date') updateLegs();
});

// Drag a leg by its handle to reorder (pointer events, so it works with touch too). A leg dropped between two
// dates takes the nearest one, so the date order still holds: dragging is for same-day order or fixing a date.
legRows.addEventListener('pointerdown', e => {
  const grip = (e.target as Element).closest('.grip');
  if (!grip) return;
  e.preventDefault();
  const row = grip.closest('.leg-edit')!;
  grip.setPointerCapture(e.pointerId);
  row.classList.add('dragging');
  // Near the top or bottom edge of the form, keep scrolling while the finger stays there
  const box = row.closest('dialog')!;
  let y = e.clientY, raf = 0;
  const place = () => {
    const after = [...legRows.children].find(r => r !== row && y < r.getBoundingClientRect().top + r.getBoundingClientRect().height / 2);
    if (after !== row.nextElementSibling) legRows.insertBefore(row, after ?? null);
  };
  const tick = () => {
    const r = box.getBoundingClientRect(), EDGE = 70;
    const v = y < r.top + EDGE ? -(r.top + EDGE - y) : y > r.bottom - EDGE ? y - (r.bottom - EDGE) : 0;
    if (v) { box.scrollTop += v / 4; place(); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const move = (ev: PointerEvent) => { y = ev.clientY; place(); };
  const up = () => {
    cancelAnimationFrame(raf);
    grip.removeEventListener('pointermove', move as EventListener);
    row.classList.remove('dragging');
    const d = field(row, 'date'), prev = row.previousElementSibling, next = row.nextElementSibling;
    if (prev && d.value < field(prev, 'date').value) d.value = field(prev, 'date').value;
    if (next && d.value > field(next, 'date').value) d.value = field(next, 'date').value;
    updateLegs();
  };
  grip.addEventListener('pointermove', move as EventListener);
  grip.addEventListener('lostpointercapture', up, { once: true });
});
legRows.addEventListener('input', e => {
  const t = e.target as HTMLInputElement;
  if (t.dataset.place === undefined) return;
  delete t.dataset.id;
  t.setCustomValidity('Pick a place from the suggestions');
  showSuggest(t);
});
legRows.addEventListener('keydown', e => {
  if (suggest.hidden || e.target !== sugInput) return;
  const lis = suggest.querySelectorAll('li');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sugOn = (sugOn + (e.key === 'ArrowDown' ? 1 : lis.length - 1)) % lis.length;
    lis.forEach((li, i) => li.classList.toggle('on', i === sugOn));
  } else if (e.key === 'Enter') { e.preventDefault(); pick(sugInput!, sugItems[sugOn]); }
  else if (e.key === 'Escape') { e.preventDefault(); suggest.hidden = true; }
});
// Typed a place but didn't tap a suggestion? Take the best match when leaving the field
const autoPick = (t: HTMLInputElement) => {
  if (t.dataset.place === undefined || t.dataset.id || !t.value.trim()) return;
  const best = search(t.value)[0];
  if (best) pick(t, best);
};
legRows.addEventListener('focusout', e => {
  autoPick(e.target as HTMLInputElement);
  setTimeout(() => { if (!legRows.contains(document.activeElement)) suggest.hidden = true; });
});
legRows.addEventListener('click', e => {
  const rm = (e.target as Element).closest('.rm');
  if (rm && legRows.children.length > 1) { rm.closest('.leg-edit')!.remove(); updateLegs(); }
  const x = (e.target as Element).closest<HTMLElement>('.xfer-hint');
  if (x) {
    const row = x.closest('.leg-edit')!, after = x.dataset.dir === 'after';
    const leg: Leg = { from: known.get(x.dataset.from!)!, to: known.get(x.dataset.to!)!, mode: 'train', date: field(row, 'date').value };
    const next = row.nextElementSibling;
    addLeg(leg, after ? next : row);
    // The leg after the airport now starts from the city
    if (after && next && field(next, 'from').dataset.id === leg.from.id) pick(field(next, 'from'), leg.to);
  }
});
$('#addLeg').onclick = () => addLeg();

function openTrip(trip?: Trip) {
  ensureCatalog();
  editing = trip ?? null;
  tripForm.querySelector('form')!.reset();
  $('#tripTitle').textContent = trip ? 'Edit trip' : 'New trip';
  field(tripForm, 'name').value = trip?.name ?? '';
  legRows.innerHTML = '';
  if (trip) trip.legs.forEach(l => addLeg(l));
  else { addLeg(); field(legRows, 'date').value = new Date().toLocaleDateString('sv'); addLeg(); } // today, YYYY-MM-DD
  tripForm.querySelector<HTMLElement>('.formerr')!.hidden = true;
  tripForm.showModal();
}
$('#newTrip').onclick = () => openTrip();

tripForm.querySelector('form')!.addEventListener('submit', e => {
  if (e.submitter?.getAttribute('value') !== 'save') return;
  sortLegs();
  const rows = [...legRows.children];
  legRows.querySelectorAll<HTMLInputElement>('[data-place]').forEach(autoPick);
  if (!validate(e.target as HTMLFormElement)) return e.preventDefault();
  const legs: Leg[] = rows.map(r => {
    const mode = r.querySelector<HTMLInputElement>('[type=radio]:checked')!.value as Mode;
    const leg: Leg = { from: known.get(field(r, 'from').dataset.id!)!, to: known.get(field(r, 'to').dataset.id!)!, mode, date: field(r, 'date').value };
    const info = field(r, 'info').value.trim();
    if (info) leg.info = mode === 'flight' ? info.toUpperCase() : info;
    if (mode === 'flight') {
      const ac = Object.keys(AIRCRAFT).find(k => AIRCRAFT[k].name === field(r, 'aircraft').value);
      Object.assign(leg, ac && { aircraft: ac }, field(r, 'seat').value && { seat: field(r, 'seat').value.toUpperCase() }, { cls: field(r, 'cls').value });
    }
    return leg;
  });
  const name = field(tripForm, 'name').value.trim();
  if (editing) Object.assign(editing, { name, legs });
  else lib.trips.push(editing = { id: crypto.randomUUID(), name, legs, activities: [] });
  const trip = editing;
  commit().then(() => select(trips.find(t => t.trip === trip) ?? null));
});

// ---------- Activity form ----------
const actForm = $<HTMLDialogElement>('#actForm');
let actStop: Stop | null = null, actEditing: Activity | null = null, removed = new Set<string>();
$('#kinds').innerHTML = Object.entries(KINDS).map(([k, m], i) =>
  `<label><input type="radio" name="kind" value="${k}" ${i ? '' : 'checked'}>${icon(m.icon)}${m.label}</label>`).join('');

function thumbs(files: FileList | null) {
  const old = (actEditing?.photos ?? []).map(p => `<div class="old ${removed.has(p) ? 'gone' : ''}"><img src="${photoUrl(p, true)}" alt="">
    <button type="button" data-rm="${p}" title="${removed.has(p) ? 'Keep' : 'Remove'}">${icon(removed.has(p) ? 'Plus' : 'X')}</button></div>`);
  $('#thumbs').innerHTML = [...old, ...[...files ?? []].map(f => `<img src="${URL.createObjectURL(f)}" alt="">`)].join('');
}
function openAct(stop: Stop, a?: Activity) {
  actStop = stop; actEditing = a ?? null; removed = new Set();
  const f = actForm.querySelector('form')!;
  f.reset();
  $('#actTitle').textContent = a ? 'Edit activity' : 'Add activity';
  $('#actStop').textContent = ' · ' + stop.place.name;
  $('#dropLabel').innerHTML = `${icon('ImagePlus')} Add photos`;
  field(f, 'title').value = a?.title ?? '';
  field(f, 'date').value = a?.date ?? stop.arrive?.date ?? '';
  f.querySelector<HTMLTextAreaElement>('[name=note]')!.value = a?.note ?? '';
  f.querySelector<HTMLInputElement>(`[name=kind][value=${a?.kind ?? 'museum'}]`)!.checked = true;
  thumbs(null);
  f.querySelector<HTMLElement>('.formerr')!.hidden = true;
  actForm.showModal();
}
field(actForm, 'photos').onchange = e => thumbs((e.target as HTMLInputElement).files);
$('#thumbs').addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-rm]');
  if (!b) return;
  removed.has(b.dataset.rm!) ? removed.delete(b.dataset.rm!) : removed.add(b.dataset.rm!);
  thumbs(field(actForm, 'photos').files);
});

actForm.querySelector('form')!.addEventListener('submit', async e => {
  if (e.submitter?.getAttribute('value') !== 'save') return;
  e.preventDefault(); // close only once photos are stored
  if (!validate(e.target as HTMLFormElement)) return;
  // Snapshot inputs now: photo processing is async and the form may be reset before it finishes
  const f = new FormData(e.target as HTMLFormElement), files = [...field(actForm, 'photos').files ?? []], gone = new Set(removed);
  const stop = actStop!, editingAct = actEditing, trip = current!.trip, btn = $<HTMLButtonElement>('#actSave');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const added: string[] = [];
    for (const file of files) added.push(await addPhoto(file));
    const a: Activity = editingAct ?? { id: crypto.randomUUID(), stop: '', kind: 'museum', title: '', date: '', lat: 0, lng: 0, photos: [] };
    // ponytail: activities sit on their stop's city until offline maps allow dropping a precise pin
    const city = cityOf(stop.place);
    Object.assign(a, {
      stop: city.id, lat: city.lat, lng: city.lng, kind: f.get('kind') as Kind,
      title: String(f.get('title')).trim(), date: String(f.get('date')), note: String(f.get('note')).trim(),
      photos: [...a.photos.filter(p => !gone.has(p)), ...added],
    });
    if (!editingAct) trip.activities.push(a);
    actForm.close();
    await commit();
    for (const p of gone) deletePhoto(p).catch(console.error);
  } catch (err) {
    showError(`Could not save the activity: ${err}`);
  } finally {
    btn.disabled = false; btn.textContent = 'Save';
  }
});

// ---------- Backup page ----------
const backupDlg = $<HTMLDialogElement>('#backup'), bkErr = backupDlg.querySelector<HTMLElement>('.formerr')!;
let pending: Awaited<ReturnType<typeof readBackup>> | null = null;
const bkFail = (e: unknown) => { bkErr.textContent = e instanceof Error ? e.message : String(e); bkErr.hidden = false; };
function openBackup() {
  const photos = lib.trips.reduce((n, t) => n + t.activities.reduce((m, a) => m + a.photos.length, 0), 0);
  $('#bkInfo').textContent = `Saves your ${n(lib.trips.length, 'trip')} and ${n(photos, 'photo')} in one file you can keep or move to another device.`;
  $<HTMLInputElement>('#bkFile').value = ''; $('#bkPick').textContent = 'Choose backup file…';
  $('#bkPreview').hidden = true; bkErr.hidden = true; pending = null;
  backupDlg.showModal();
}
$('#bkExport').onclick = async () => {
  const btn = $<HTMLButtonElement>('#bkExport');
  btn.disabled = true; btn.textContent = 'Preparing…'; bkErr.hidden = true;
  try {
    const where = await saveFile(backupName(), await exportBackup(lib, $<HTMLInputElement>('#bkPhotos').checked));
    // Native returns a path: name the place people know instead
    toast(`Backup saved to ${where.includes('/Downloads') ? 'your Downloads folder'
      : where.startsWith('/') ? 'the Files app (On My iPhone › Little Prince)' : where}`);
  } catch (e) { if ((e as Error).name !== 'AbortError') bkFail(e); }
  finally { btn.disabled = false; btn.textContent = 'Export backup'; }
};
$<HTMLInputElement>('#bkFile').onchange = async e => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  bkErr.hidden = true; $('#bkPreview').hidden = true;
  try {
    pending = await readBackup(file);
    const s = summary(pending);
    $('#bkPick').textContent = file.name;
    $('#bkSummary').textContent = `${n(s.trips, 'trip')}, ${n(s.activities, 'activity', 'activities')} and ${n(s.photos, 'photo')}${s.date ? `, saved ${dfmt(s.date, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}.`;
    $('#bkPreview').hidden = false;
  } catch (err) { bkFail(err); }
};
async function applyBackup(mode: 'merge' | 'replace') {
  if (!pending || !canSave) return bkFail('Nothing to import.');
  if (mode === 'replace' && !await ask(`Replace all ${n(lib.trips.length, 'trip')} on this device with the backup? Trips that aren't in the backup will be deleted.`, 'Replace')) return;
  try {
    const unused = await restoreBackup(lib, pending, mode);
    learnPlaces();
    await commit();
    await deletePhotos(unused);
    backupDlg.close();
    toast(mode === 'replace' ? 'Backup restored' : `Added ${n(pending.library.trips.length, 'trip')} from the backup`);
    select(null);
  } catch (e) { bkFail(e); }
}
$('#bkMerge').onclick = () => applyBackup('merge');
$('#bkReplace').onclick = () => applyBackup('replace');

// ---------- Static bits ----------
$('#all').innerHTML = `${icon('Globe')}All trips`;
$('#newTrip').innerHTML = `${icon('Plus')}New trip`;
$('#fab').innerHTML = icon('Plus');
$('#fab').onclick = () => openTrip();
$('#layers').innerHTML = icon('Layers');
$('#addLeg').innerHTML = `${icon('Plus')}Add leg`;
$('#legend').innerHTML = Object.values(MODES)
  .map(m => `<span style="color:${m.color}">${icon(m.icon)} <span style="color:var(--text)">${m.label}</span></span>`).join('');
document.body.insertAdjacentHTML('beforeend', `<datalist id="aircraftList">${
  Object.values(AIRCRAFT).map(a => `<option value="${a.name}">`).join('')}</datalist>`);
$('.views').addEventListener('click', e => {
  const v = (e.target as HTMLElement).dataset.view;
  if (!v) return;
  setView(v === 'satellite');
});
let satellite = false;
function setView(sat: boolean) {
  satellite = sat;
  document.querySelectorAll<HTMLElement>('.views button').forEach(b => b.classList.toggle('on', (b.dataset.view === 'satellite') === sat));
  globe.satellite(sat);
}
$('#layers').onclick = () => setView(!satellite);

// ---------- Settings (per device) ----------
const settings = { relief: true, sea: false, spin: true, names: true, theme: 'night', accent: 'gold', units: 'km' };
try { Object.assign(settings, JSON.parse(localStorage.getItem('lp-settings') ?? '{}')); } catch { /* defaults */ }
if (!Object.hasOwn(THEMES, settings.theme)) settings.theme = 'night';
if (!Object.hasOwn(ACCENTS, settings.accent)) settings.accent = 'gold';
const chips = (name: string, items: { value: string; label: string; dot?: string }[]) => items.map(i =>
  `<label><input type="radio" name="${name}" value="${i.value}">${i.dot ? `<i style="background:${i.dot}"></i>` : ''}${i.label}</label>`).join('');
$('#setTheme').innerHTML = chips('theme', Object.entries(THEMES).map(([value, t]) => ({ value, label: t.label, dot: t.land })));
$('#setAccent').innerHTML = chips('accent', Object.entries(ACCENTS).map(([value, a]) => ({ value, label: a.label, dot: a.ui })));
$('#setUnits').innerHTML = chips('units', [{ value: 'km', label: 'Kilometres' }, { value: 'mi', label: 'Miles' }]);
// Sea depth is for computers only for now: phones and tablets don't get the switch and don't download the picture
const seaOk = matchMedia('(pointer: fine)').matches;
$('#seaRow').hidden = !seaOk;
function applySettings() {
  const accent = settings.accent as keyof typeof ACCENTS;
  document.documentElement.style.setProperty('--gold-rgb', ACCENTS[accent].ui.slice(1).match(/../g)!.map(h => parseInt(h, 16)).join(', '));
  units.miles = settings.units === 'mi';
  globe.look(settings.theme as keyof typeof THEMES, accent);
  globe.relief(settings.relief);
  globe.sea(seaOk && settings.sea);
  globe.spin(settings.spin);
  globe.names(settings.names);
}
applySettings();
// Every control's name is its key in `settings`
const setInputs = [...document.querySelectorAll<HTMLInputElement>('#settings input')];
for (const i of setInputs) {
  const v = settings[i.name as keyof typeof settings];
  i.checked = i.type === 'radio' ? i.value === v : !!v;
}
$('#settings').onchange = e => {
  const i = e.target as HTMLInputElement, before = settings.units;
  Object.assign(settings, { [i.name]: i.type === 'radio' ? i.value : i.checked });
  try { localStorage.setItem('lp-settings', JSON.stringify(settings)); } catch { /* private mode: not remembered */ }
  applySettings();
  if (settings.units !== before) { rebuild(); render(true); globe.refresh(true); }
};
$('#version').textContent = `Little Prince ${version}`;
$('#gear').innerHTML = icon('Settings');
$('#gear').onclick = () => $<HTMLDialogElement>('#settings').showModal();

// ---------- Stats: tap the numbers in the header ----------
function renderStats() {
  const years = new Map<string, { trips: Set<Trip>; km: number; countries: Set<string> }>();
  const first = new Map<string, string>(), tripsIn = new Map<string, number>();
  for (const t of trips) {
    for (const l of t.legs) {
      const y = years.get(l.date.slice(0, 4)) ?? years.set(l.date.slice(0, 4), { trips: new Set(), km: 0, countries: new Set() }).get(l.date.slice(0, 4))!;
      y.trips.add(t.trip); y.km += l.km;
      for (const p of [l.from, l.to]) {
        y.countries.add(p.country);
        if (!first.has(p.country) || l.date < first.get(p.country)!) first.set(p.country, l.date);
      }
    }
    for (const c of t.countries) tripsIn.set(c, (tripsIn.get(c) ?? 0) + 1);
  }
  if (!trips.length) return `<p class="m">Add a trip to see your stats.</p>`;
  const rows = [...years].sort((a, b) => b[0].localeCompare(a[0]));
  const countries = [...first].sort((a, b) => a[1].localeCompare(b[1]));
  return `<table class="sx"><tr><th>Year</th><th class="r">Trips</th><th class="r">Countries</th><th class="r">${unit()}</th></tr>${
    rows.map(([y, v]) => `<tr><td>${y}</td><td class="r">${v.trips.size}</td><td class="r">${v.countries.size}</td><td class="r">${len(v.km)}</td></tr>`).join('')}</table>
    <p class="sh2">Countries · ${countries.length}</p>
    <table class="sx"><tr><th>Country</th><th>First visit</th><th class="r">Trips</th></tr>${
    countries.map(([c, d]) => `<tr><td>${esc(c)}</td><td>${dfmt(d, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td class="r">${tripsIn.get(c) ?? 0}</td></tr>`).join('')}</table>`;
}
$('#stats').title = 'Your travels by year and country';
$('#stats').onclick = () => { $('#statsBody').innerHTML = renderStats(); $<HTMLDialogElement>('#statsDlg').showModal(); };

// Static starfield behind the globe
function stars() {
  const c = $<HTMLCanvasElement>('#stars'), x = c.getContext('2d')!;
  c.width = innerWidth * devicePixelRatio; c.height = innerHeight * devicePixelRatio;
  for (let i = 0; i < 260; i++) {
    x.globalAlpha = Math.random() * 0.7 + 0.1; x.fillStyle = i % 9 ? '#cfd8ff' : '#ffe2a0';
    x.beginPath(); x.arc(Math.random() * c.width, Math.random() * c.height, Math.random() * 1.2 * devicePixelRatio, 0, 7); x.fill();
  }
}
stars(); addEventListener('resize', stars);

document.querySelectorAll('form').forEach(f => {
  f.noValidate = true;
  f.addEventListener('input', e => (e.target as Element).classList?.remove('invalid'));
  // Return/Go on a keyboard submits without a button: it would close the dialog and lose the input
  f.addEventListener('submit', e => { if (!e.submitter) e.preventDefault(); });
});

// Shortcut label for this keyboard (⌘ on Mac, Ctrl elsewhere)
const mac = /Mac/i.test(navigator.platform);
document.querySelectorAll('.kbd').forEach(el => el.textContent = mac ? '⌘B' : 'Ctrl+B');

// ---------- Android Back button ----------
// Back walks back through what's open (a form or photo, then the trip page, then the selected trip) instead of
// quitting: every one of those adds a history entry, and Back pops it.
function navMark() { if (android) history.pushState({ lp: 1 }, ''); }
if (android) {
  for (const d of document.querySelectorAll('dialog'))
    new MutationObserver(() => { if (d.open) navMark(); }).observe(d, { attributes: true, attributeFilter: ['open'] });
  addEventListener('popstate', () => {
    const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop();
    if (open) open.close();
    else if (detail) back();
    else if (current) select(null);
  });
}

// ---------- Start ----------
// Web / home-screen version: work offline and keep the big lazy assets cached
if (!isTauri() && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() =>
    (window.requestIdleCallback ?? setTimeout)(() => { fetch(satelliteUrl); fetch(placesUrl); }), console.error);
}
try {
  lib = await load();
  canSave = true;
} catch (e) {
  showError(`Could not open your library (${e}). Nothing will be overwritten; a backup is kept as library.bak.json.`);
}
function learnPlaces() {
  for (const t of lib.trips) for (const l of t.legs) for (const p of [l.from, l.to]) { known.set(p.id, p); if (p.city) known.set(p.city.id, p.city); }
}
learnPlaces();
rebuild(); render(); globe.refresh(); sheet('collapsed');
if (canSave) sendWidget();
// Warm the catalog once the app is idle, so the first search is instant
(window.requestIdleCallback ?? setTimeout)(() => ensureCatalog());
