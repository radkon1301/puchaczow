/* Puchaczów historic map swipe viewer.
 * Two Leaflet panes (left / right) hold one view each; both are clipped at the divider. */
(function () {
  'use strict';

  const OVERLAYS = window.OVERLAYS || {};

  // Esri imagery here only goes to z18 (z19+ returns "Map data not yet available"),
  // so tiles are requested up to maxNativeZoom and upscaled beyond that.
  const MAX_ZOOM = 20;
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const TILE_SOURCES = {
    sat: {
      url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        maxNativeZoom: 18, maxZoom: MAX_ZOOM,
        attribution: 'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics',
      },
    },
    streets: {
      url: ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      options: {
        maxNativeZoom: 19, maxZoom: MAX_ZOOM,
        attribution: 'Street map © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, © OpenStreetMap contributors',
      },
    },
  };

  // Opacity slider is non-linear: most of its travel covers high opacities.
  // opacity = 1 - (1 - s)^K  (s = slider position 0..1)
  const K = 3;
  const sliderToOpacity = s => 1 - Math.pow(1 - s, K);
  const opacityToSlider = o => 1 - Math.pow(1 - o, 1 / K);
  const pct = o => (o > 0.995 || o < 0.005 ? Math.round(o * 100) : Math.round(o * 1000) / 10) + '%';

  // id -> what a side shows. Historic maps are laid over the satellite image.
  const VIEWS = [
    { id: 'plan1868', label: '1868 cadastral plan', base: 'sat', overlay: 'plan1868' },
    { id: 'estate1847', label: '1847 estate map', base: 'sat', overlay: 'estate1847' },
    { id: 'sat', label: 'Satellite (today)', base: 'sat' },
    { id: 'streets', label: 'Street map (today)', base: 'streets' },
  ];
  const viewById = Object.fromEntries(VIEWS.map(v => [v.id, v]));

  const KEY_COLORS = { cemetery: '#e3262b', intersection: '#f5d90a', church: '#e83fd8' };

  // ---------------------------------------------------------------- map
  const map = L.map('map', {
    zoomControl: false,
    minZoom: 11,
    maxZoom: MAX_ZOOM,
    zoomSnap: 0.25,
    wheelPxPerZoomLevel: 90,
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ position: 'bottomleft', imperial: false }).addTo(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.attributionControl.addAttribution('Historic scans: Archiwum Państwowe w Lublinie');

  const panes = {};
  ['left', 'right'].forEach((side, i) => {
    panes[side] = map.createPane(side + 'Pane');
    panes[side].style.zIndex = 250 + i;
  });

  // ---------------------------------------------------------------- sides
  const sides = {
    left: { view: 'plan1868', opacity: 1, layers: [] },
    right: { view: 'sat', opacity: 1, layers: [] },
  };

  // restore from the URL hash, e.g. #left=estate1847&right=plan1868&lo=80&ro=100&x=50
  const hash = new URLSearchParams(location.hash.slice(1));
  if (viewById[hash.get('left')]) sides.left.view = hash.get('left');
  if (viewById[hash.get('right')]) sides.right.view = hash.get('right');
  if (hash.has('lo')) sides.left.opacity = clamp(+hash.get('lo') / 100, 0, 1) || 0;
  if (hash.has('ro')) sides.right.opacity = clamp(+hash.get('ro') / 100, 0, 1) || 0;
  let split = hash.has('x') ? clamp(+hash.get('x') / 100, 0, 1) || 0.5 : 0.5;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function buildSide(side) {
    const s = sides[side];
    s.layers.forEach(l => map.removeLayer(l));
    s.layers = [];
    const v = viewById[s.view];
    const pane = side + 'Pane';
    const src = TILE_SOURCES[v.base];
    s.layers.push(L.tileLayer(src.url, Object.assign({ pane }, src.options)));
    if (v.overlay && OVERLAYS[v.overlay]) {
      const o = OVERLAYS[v.overlay];
      s.layers.push(L.imageOverlay(o.image, o.bounds, {
        pane, opacity: s.opacity, interactive: false,
        attribution: '',
        alt: o.title,
      }));
    }
    s.layers.forEach(l => l.addTo(map));
    syncPanel(side);
    buildRefs();
  }

  function setOpacity(side, value) {
    const s = sides[side];
    s.opacity = value;
    s.layers.forEach(l => { if (l instanceof L.ImageOverlay) l.setOpacity(value); });
    syncPanel(side);
    writeHash();
  }

  // ---------------------------------------------------------------- panels
  function syncPanel(side) {
    const panel = document.querySelector(`.panel[data-side="${side}"]`);
    const s = sides[side];
    const hasOverlay = !!viewById[s.view].overlay;
    panel.querySelector('select').value = s.view;
    const range = panel.querySelector('.opacity-range');
    range.value = Math.round(opacityToSlider(s.opacity) * 1000);
    range.disabled = !hasOverlay;
    panel.querySelector('output').textContent = hasOverlay ? pct(s.opacity) : '–';
    panel.querySelector('.opacity').classList.toggle('disabled', !hasOverlay);
  }

  document.querySelectorAll('.panel').forEach(panel => {
    const side = panel.dataset.side;
    const select = panel.querySelector('select');
    VIEWS.forEach(v => select.add(new Option(v.label, v.id)));
    select.addEventListener('change', () => {
      sides[side].view = select.value;
      buildSide(side);
      writeHash();
    });
    panel.querySelector('.opacity-range').addEventListener('input', e => {
      setOpacity(side, sliderToOpacity(e.target.value / 1000));
    });
    L.DomEvent.disableClickPropagation(panel);
    L.DomEvent.disableScrollPropagation(panel);
  });

  // ---------------------------------------------------------------- divider
  const divider = document.getElementById('divider');

  function updateClip() {
    const size = map.getSize();
    const nw = map.containerPointToLayerPoint([0, 0]);
    const se = map.containerPointToLayerPoint(size);
    const x = nw.x + size.x * split;
    panes.left.style.clip = `rect(${nw.y}px, ${x}px, ${se.y}px, ${nw.x}px)`;
    panes.right.style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${x}px)`;
    divider.style.left = (split * 100) + '%';
    divider.setAttribute('aria-valuenow', Math.round(split * 100));
  }

  function setSplit(v, save) {
    split = clamp(v, 0, 1);
    updateClip();
    if (save) writeHash();
  }

  let dragging = false;
  function onPointerMove(e) {
    if (!dragging) return;
    const r = map.getContainer().getBoundingClientRect();
    setSplit((e.clientX - r.left) / r.width, false);
  }
  function onPointerUp() {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('dragging');
    writeHash();
  }
  divider.addEventListener('pointerdown', e => {
    dragging = true;
    document.body.classList.add('dragging');
    divider.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  divider.addEventListener('pointermove', onPointerMove);
  divider.addEventListener('pointerup', onPointerUp);
  divider.addEventListener('pointercancel', onPointerUp);
  divider.addEventListener('keydown', e => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowLeft') setSplit(split - step, true);
    else if (e.key === 'ArrowRight') setSplit(split + step, true);
    else if (e.key === 'Home') setSplit(0, true);
    else if (e.key === 'End') setSplit(1, true);
    else return;
    e.preventDefault();
  });

  map.on('move zoomend resize viewreset', updateClip);

  // ---------------------------------------------------------------- reference points
  // Shows the control points of the historic maps currently on screen
  // (or of the 1868 plan when neither side shows a historic map).
  const refLayer = L.layerGroup();
  function buildRefs() {
    refLayer.clearLayers();
    let ids = [...new Set([sides.left.view, sides.right.view]
      .map(v => viewById[v].overlay).filter(Boolean))];
    if (!ids.length) ids = ['plan1868'];
    const seen = new Map();
    ids.filter(id => OVERLAYS[id]).forEach(id => OVERLAYS[id].points.forEach(p => {
      const key = p.lat.toFixed(5) + ',' + p.lon.toFixed(5);
      const label = `${p.label} <span style="color:#777">(${id === 'plan1868' ? '1868' : '1847'})</span>`;
      if (seen.has(key)) { seen.get(key).labels.push(label); return; }
      seen.set(key, { p, labels: [label] });
    }));
    seen.forEach(({ p, labels }) => {
      const col = p.key ? KEY_COLORS[p.id] : '#ffffff';
      const m = L.circleMarker([p.lat, p.lon], {
        radius: p.key ? 9 : 5, color: p.key ? col : '#222', weight: p.key ? 3 : 1.5,
        fillColor: col, fillOpacity: p.key ? 0.15 : 0.9,
      });
      m.bindTooltip(labels.join('<br>'), { className: 'ref-tip', direction: 'top', offset: [0, -6] });
      refLayer.addLayer(m);
    });
  }
  const pointsBox = document.getElementById('show-points');
  pointsBox.checked = hash.get('pts') !== '0';
  function syncPoints() {
    if (pointsBox.checked) refLayer.addTo(map); else map.removeLayer(refLayer);
  }
  pointsBox.addEventListener('change', () => { syncPoints(); writeHash(); });

  // ---------------------------------------------------------------- toolbar
  document.querySelectorAll('[data-zoom]').forEach(btn => {
    btn.addEventListener('click', () => {
      const o = OVERLAYS[btn.dataset.zoom];
      if (o) map.flyToBounds(o.bounds, { padding: [20, 20], duration: 0.8 });
    });
  });
  const about = document.getElementById('about');
  const aboutBtn = document.getElementById('about-btn');
  function toggleAbout(show) {
    about.hidden = !show;
    aboutBtn.setAttribute('aria-expanded', String(show));
  }
  aboutBtn.addEventListener('click', () => toggleAbout(about.hidden));
  about.querySelector('.close').addEventListener('click', () => toggleAbout(false));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') toggleAbout(false); });
  [document.querySelector('.toolbar'), about].forEach(el => {
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  });

  // ---------------------------------------------------------------- hash state
  let hashTimer = null;
  function writeHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      const c = map.getCenter();
      const p = new URLSearchParams({
        left: sides.left.view, right: sides.right.view,
        lo: Math.round(sides.left.opacity * 1000) / 10, ro: Math.round(sides.right.opacity * 1000) / 10,
        x: Math.round(split * 100), pts: pointsBox.checked ? 1 : 0,
        z: map.getZoom(), c: c.lat.toFixed(5) + ',' + c.lng.toFixed(5),
      });
      history.replaceState(null, '', '#' + p.toString());
    }, 250);
  }
  map.on('moveend', writeHash);

  // ---------------------------------------------------------------- start
  const c = (hash.get('c') || '').split(',').map(Number);
  if (c.length === 2 && c.every(isFinite) && isFinite(+hash.get('z')) && hash.get('z')) {
    map.setView(c, +hash.get('z'));
  } else {
    map.setView([51.3095, 22.9768], 16);
  }
  buildSide('left');
  buildSide('right');
  syncPoints();
  updateClip();
})();
