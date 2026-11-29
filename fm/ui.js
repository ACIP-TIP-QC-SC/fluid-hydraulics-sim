/* =====================================================================
 * UI helpers: control widgets (slider + number box), and a small SVG
 * drawing kit for engineering-style 2D diagrams (world coords, y up).
 * ===================================================================== */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const fmt = (x, s) => root.Physics.fmt(x, s);

  /* ------------------------------------------------------------------ */
  /* DOM                                                                */
  /* ------------------------------------------------------------------ */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (k === 'class') e.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }

  const SG_PRESETS = [['Water', 1.0], ['Seawater', 1.03], ['Oil', 0.8], ['Glycerin', 1.26], ['Mercury', 13.6]];

  /** Factory for control widgets bound to an app context { update(), rebuild() } */
  function Controls(app) {
    const C = {};
    C.section = (parent, title) => { const s = h('div', { class: 'ctl-section' }, h('div', { class: 'ctl-title' }, title)); parent.append(s); return s; };
    C.note = (parent, text) => { parent.append(h('div', { class: 'ctl-note' }, text)); };

    /** slider + number box. o = {label, min, max, step, get, set, unit:()=>str, rebuild} */
    C.slider = (parent, o) => {
      const unit = typeof o.unit === 'function' ? o.unit() : o.unit || '';
      const val = o.get();
      const rng = h('input', { type: 'range', min: o.min, max: o.max, step: o.step, value: Math.min(o.max, Math.max(o.min, val)) });
      const num = h('input', { type: 'number', step: o.step, value: round(val, o.step), class: 'num' });
      const rangeTxt = h('div', { class: 'ctl-range' }, `min ${o.min} · max ${o.max} · step ${o.step}`);
      const row = h('div', { class: 'ctl-row' + (o.disabled ? ' disabled' : '') },
        h('label', { class: 'ctl-label' }, h('span', null, o.label), h('span', { class: 'ctl-num' }, num, h('span', { class: 'unit' }, unit))),
        rng, rangeTxt);
      if (o.disabled) { rng.disabled = true; num.disabled = true; }
      rng.addEventListener('input', () => { const v = parseFloat(rng.value); num.value = round(v, o.step); o.set(v); o.rebuild ? app.rebuild() : app.update(); });
      num.addEventListener('input', () => {
        const v = parseFloat(num.value);
        if (!isFinite(v)) return;
        rng.value = Math.min(o.max, Math.max(o.min, v));
        o.set(v); app.update();
      });
      num.addEventListener('change', () => { if (o.rebuild) app.rebuild(); });
      parent.append(row);
      return row;
    };
    C.select = (parent, o) => {
      const sel = h('select', { onchange: () => { o.set(sel.value); o.rebuild === false ? app.update() : app.rebuild(); } },
        ...o.options.map(([v, t, grp]) => h('option', { value: v, selected: String(o.get()) === String(v) }, t)));
      // optgroups
      if (o.options.some((x) => x[2])) {
        sel.innerHTML = '';
        const groups = {};
        o.options.forEach(([v, t, g]) => {
          if (!groups[g]) { groups[g] = h('optgroup', { label: g }); sel.append(groups[g]); }
          groups[g].append(h('option', { value: v, selected: String(o.get()) === String(v) }, t));
        });
      }
      parent.append(h('div', { class: 'ctl-row' }, h('label', { class: 'ctl-label' }, o.label), sel));
      return sel;
    };
    C.seg = (parent, o) => {
      const wrap = h('div', { class: 'seg' });
      o.options.forEach(([v, t]) => {
        wrap.append(h('button', { class: String(o.get()) === String(v) ? 'on' : '', type: 'button', onclick: () => { o.set(v); o.rebuild === false ? app.update() : app.rebuild(); } }, t));
      });
      parent.append(h('div', { class: 'ctl-row' }, o.label ? h('label', { class: 'ctl-label' }, o.label) : null, wrap));
      return wrap;
    };
    C.text = (parent, o) => {
      const inp = h('input', { type: 'text', class: 'txt', value: o.get(), spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': o.label });
      inp.addEventListener('input', () => { o.set(inp.value); app.update(); });
      parent.append(h('div', { class: 'ctl-row' }, h('label', { class: 'ctl-label' }, o.label), inp));
      return inp;
    };
    C.toggle = (parent, o) => {
      const cb = h('input', { type: 'checkbox', checked: !!o.get(), onchange: () => { o.set(cb.checked); o.rebuild === false ? app.update() : app.rebuild(); } });
      parent.append(h('div', { class: 'ctl-row toggle' }, h('label', null, cb, ' ', o.label)));
      return cb;
    };
    C.sg = (parent, o) => {
      const row = C.slider(parent, { label: o.label || 'Liquid specific gravity Sg', min: 0.5, max: 13.6, step: 0.01, get: o.get, set: o.set, unit: '' });
      const bar = h('div', { class: 'presets' });
      SG_PRESETS.forEach(([n, v]) => bar.append(h('button', { type: 'button', class: Math.abs(o.get() - v) < 1e-9 ? 'on' : '', onclick: () => { o.set(v); app.rebuild(); } }, `${n} ${v}`)));
      row.append(bar);
      return row;
    };
    return C;
  }
  function round(v, step) {
    const dp = Math.max(0, (String(step).split('.')[1] || '').length);
    return parseFloat(Number(v).toFixed(Math.min(6, dp + 2)));
  }

  /* ------------------------------------------------------------------ */
  /* SVG 2D drawing kit                                                 */
  /* ------------------------------------------------------------------ */
  function s(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  const COL = {
    water: '#4aa3df', waterDark: '#1f6fa8', oil: '#e0b84a', solid: '#9aa3ad', gate: '#e67e22', force: '#c0392b', force2: '#8e44ad',
    cg: '#16a085', cp: '#c0392b', dim: '#34495e', press: '#e74c3c', buoy: '#2980b9', weight: '#2c3e50', meta: '#8e44ad', air: '#eef6fb',
  };

  /**
   * Create a drawing context mapping world `bounds` into the SVG.
   * bounds = {xmin, xmax, ymin, ymax}; opts.pad (px); opts.padR (extra right px)
   */
  function Draw2D(svg, bounds, opts) {
    opts = opts || {};
    const W = svg.clientWidth || 800, H = svg.clientHeight || 560;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const pad = Math.min(opts.pad || 56, W * 0.08), padR = Math.min(opts.padR || 0, W * 0.22), padT = opts.padT || 0, padB = opts.padB || 0;
    const bw = Math.max(1e-9, bounds.xmax - bounds.xmin), bh = Math.max(1e-9, bounds.ymax - bounds.ymin);
    const sc = Math.max(1e-9, Math.min((W - 2 * pad - padR) / bw, (H - 2 * pad - padT - padB) / bh));
    const ox = pad + (W - 2 * pad - padR - bw * sc) / 2 - bounds.xmin * sc;
    const oy = pad + padT + (H - 2 * pad - padT - padB + bh * sc) / 2 + bounds.ymin * sc;
    const X = (x) => ox + x * sc, Y = (y) => oy - y * sc;
    const P = (p) => `${X(p[0]).toFixed(2)},${Y(p[1]).toFixed(2)}`;

    const defs = s('defs', {}, svg);
    const pat = s('pattern', { id: 'hatch', width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
    s('rect', { width: 8, height: 8, fill: '#d5dbe1' }, pat);
    s('line', { x1: 0, y1: 0, x2: 0, y2: 8, stroke: '#7f8c8d', 'stroke-width': 2 }, pat);
    const pat2 = s('pattern', { id: 'hatchPrism', width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(-45)' }, defs);
    s('line', { x1: 0, y1: 0, x2: 0, y2: 7, stroke: '#8e44ad', 'stroke-width': 1.4, 'stroke-opacity': 0.55 }, pat2);
    const gr = s('linearGradient', { id: 'waterGrad', x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    s('stop', { offset: '0', 'stop-color': '#8fcbf0' }, gr); s('stop', { offset: '1', 'stop-color': '#3d8fcc' }, gr);

    const root = s('g', {}, svg);
    const st = (o) => {
      o = o || {};
      return {
        fill: o.fill || 'none', stroke: o.stroke || 'none', 'stroke-width': o.sw || 1, 'stroke-dasharray': o.dash,
        opacity: o.op, 'fill-opacity': o.fop, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', class: o.cls,
      };
    };
    svg._inv = (sx, sy) => [(sx - ox) / sc, (oy - sy) / sc];
    const D = {
      svg, X, Y, sc, W, H, root, COL,
      inv: svg._inv,
      group: (cls) => s('g', { class: cls }, root),
      poly(pts, o, parent) { if (!pts || pts.length < 2) return null; return s('polygon', Object.assign(st(o), { points: pts.map(P).join(' ') }), parent || root); },
      pline(pts, o, parent) { return s('polyline', Object.assign(st(Object.assign({ stroke: '#333' }, o)), { points: pts.map(P).join(' '), fill: 'none' }), parent || root); },
      line(a, b, o, parent) { return s('line', Object.assign(st(Object.assign({ stroke: '#333' }, o)), { x1: X(a[0]), y1: Y(a[1]), x2: X(b[0]), y2: Y(b[1]) }), parent || root); },
      lineP(a, b, o, parent) { return s('line', Object.assign(st(Object.assign({ stroke: '#333' }, o)), { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }), parent || root); },
      circle(c, r, o, parent) { return s('circle', Object.assign(st(o), { cx: X(c[0]), cy: Y(c[1]), r: r * sc }), parent || root); },
      text(p, str, o, parent) {
        o = o || {};
        const t = s('text', {
          x: (o.px ? p[0] : X(p[0])) + (o.dx || 0), y: (o.px ? p[1] : Y(p[1])) + (o.dy || 0), 'text-anchor': o.anchor || 'start',
          class: 'lbl ' + (o.cls || ''), fill: o.color || '#1d2733', 'font-size': o.size || 12, 'font-weight': o.weight || 600,
          'dominant-baseline': o.base || 'auto', transform: o.rot ? `rotate(${o.rot} ${(o.px ? p[0] : X(p[0])) + (o.dx || 0)} ${(o.px ? p[1] : Y(p[1])) + (o.dy || 0)})` : undefined,
        }, parent || root);
        t.textContent = str;
        return t;
      },
      /** arrowhead at screen point (hx,hy) pointing along (ux,uy) (screen unit) */
      head(hx, hy, ux, uy, color, size, parent) {
        size = size || 10;
        const px = -uy, py = ux;
        const pts = [[hx, hy], [hx - ux * size + px * size * 0.42, hy - uy * size + py * size * 0.42], [hx - ux * size - px * size * 0.42, hy - uy * size - py * size * 0.42]];
        return s('polygon', { points: pts.map((q) => q.join(',')).join(' '), fill: color }, parent || root);
      },
      /** world arrow tail→head */
      arrow(a, b, o, parent) {
        o = o || {};
        const x1 = X(a[0]), y1 = Y(a[1]), x2 = X(b[0]), y2 = Y(b[1]);
        const L = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / L, uy = (y2 - y1) / L;
        const g = s('g', {}, parent || root);
        const hs = o.head || 11;
        s('line', { x1, y1, x2: x2 - ux * hs * 0.8, y2: y2 - uy * hs * 0.8, stroke: o.color || '#333', 'stroke-width': o.w || 2.5, 'stroke-dasharray': o.dash }, g);
        D.head(x2, y2, ux, uy, o.color || '#333', hs, g);
        if (o.label) D.text([o.lp === 'head' ? x2 : x1, o.lp === 'head' ? y2 : y1], o.label, { px: true, dx: o.ldx === undefined ? 6 : o.ldx, dy: o.ldy === undefined ? -6 : o.ldy, color: o.color, anchor: o.anchor, size: o.size || 13, weight: 700 }, g);
        return g;
      },
      /** Force arrow of screen length lenPx whose head is at world point `at`, pointing along world dir (dx,dy) */
      force(at, dir, lenPx, o) {
        const l = Math.hypot(dir[0], dir[1]) || 1;
        const ux = dir[0] / l, uy = dir[1] / l;
        const tail = [at[0] - (ux * lenPx) / sc, at[1] - (uy * lenPx) / sc];
        return D.arrow(tail, at, Object.assign({ w: 3.2, head: 13 }, o));
      },
      dot(p, color, label, o) {
        o = o || {};
        const g = s('g', {}, root);
        s('circle', { cx: X(p[0]), cy: Y(p[1]), r: o.r || 5, fill: color, stroke: '#fff', 'stroke-width': 1.5 }, g);
        if (label) D.text(p, label, { dx: o.dx === undefined ? 8 : o.dx, dy: o.dy === undefined ? 4 : o.dy, color, anchor: o.anchor, size: 12, weight: 700 }, g);
        return g;
      },
      /** dimension line between world points a,b, offset `off` px perpendicular (left of a→b) */
      dim(a, b, label, off, o) {
        o = o || {};
        const g = s('g', { class: 'dim' }, root);
        const x1 = X(a[0]), y1 = Y(a[1]), x2 = X(b[0]), y2 = Y(b[1]);
        const L = Math.hypot(x2 - x1, y2 - y1);
        if (L < 2) return g;
        const ux = (x2 - x1) / L, uy = (y2 - y1) / L, nx = uy, ny = -ux;
        const ax = x1 + nx * off, ay = y1 + ny * off, bx = x2 + nx * off, by = y2 + ny * off;
        const c = o.color || COL.dim;
        s('line', { x1, y1, x2: ax + nx * 4 * Math.sign(off || 1), y2: ay + ny * 4 * Math.sign(off || 1), stroke: c, 'stroke-width': 0.8, opacity: 0.6 }, g);
        s('line', { x1: x2, y1: y2, x2: bx + nx * 4 * Math.sign(off || 1), y2: by + ny * 4 * Math.sign(off || 1), stroke: c, 'stroke-width': 0.8, opacity: 0.6 }, g);
        s('line', { x1: ax, y1: ay, x2: bx, y2: by, stroke: c, 'stroke-width': 1 }, g);
        const hs = Math.min(8, L / 3);
        D.head(ax, ay, -ux, -uy, c, hs, g); D.head(bx, by, ux, uy, c, hs, g);
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        const vertical = Math.abs(ux) < 0.3;
        D.text([mx, my], label, {
          px: true, color: c, size: 11.5, weight: 600,
          anchor: o.anchor || (vertical ? (off >= 0 ? 'start' : 'end') : 'middle'),
          dx: o.ldx !== undefined ? o.ldx : vertical ? (off >= 0 ? 5 : -5) : 0, dy: o.ldy !== undefined ? o.ldy : vertical ? 4 : (off >= 0 ? 14 : -5),
        }, g);
        return g;
      },
      /** free-surface symbol ▽ */
      fs(p, o) {
        o = o || {};
        const g = s('g', {}, root);
        const x = X(p[0]), y = Y(p[1]);
        s('polygon', { points: `${x - 7},${y - 12} ${x + 7},${y - 12} ${x},${y - 1}`, fill: 'none', stroke: o.color || COL.waterDark, 'stroke-width': 1.5 }, g);
        s('line', { x1: x - 8, y1: y + 4, x2: x + 8, y2: y + 4, stroke: o.color || COL.waterDark, 'stroke-width': 1.2 }, g);
        s('line', { x1: x - 4, y1: y + 8, x2: x + 4, y2: y + 8, stroke: o.color || COL.waterDark, 'stroke-width': 1.2 }, g);
        if (o.label) D.text([x + 12, y - 4], o.label, { px: true, color: o.color || COL.waterDark, size: 11 }, g);
        return g;
      },
      /** angle arc at world center between angles a0→a1 (deg, math convention), radius px */
      arc(c, rpx, a0, a1, label, o) {
        o = o || {};
        const g = s('g', {}, root);
        const cx = X(c[0]), cy = Y(c[1]);
        const pts = [];
        const n = 24;
        for (let i = 0; i <= n; i++) { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; pts.push([cx + rpx * Math.cos(a), cy - rpx * Math.sin(a)]); }
        s('polyline', { points: pts.map((q) => q.join(',')).join(' '), fill: 'none', stroke: o.color || COL.dim, 'stroke-width': o.w || 1.2 }, g);
        if (o.head) { const ae = (a1 * Math.PI) / 180, sg = a1 >= a0 ? 1 : -1, e = pts[n]; D.head(e[0], e[1], -sg * Math.sin(ae), -sg * Math.cos(ae), o.color || COL.dim, 10, g); }
        const am = (((a0 + a1) / 2) * Math.PI) / 180;
        if (label) D.text([cx + (rpx + 8) * Math.cos(am), cy - (rpx + 8) * Math.sin(am)], label, { px: true, color: o.color || COL.dim, size: 12, anchor: Math.cos(am) >= 0 ? 'start' : 'end', dy: 4 }, g);
        return g;
      },
      el: (tag, attrs, parent) => s(tag, attrs, parent || root),
    };
    return D;
  }

  /**
   * Label placer (2026-11-26 diagram review). After a 2D diagram is drawn, moves any
   * label that overprints another label, a force arrow, a thick structure line or a
   * dot to the nearest free spot, with a faint leader back to where it was.
   * Dimension labels and labels marked data-fixed stay put (they are obstacles).
   */
  function declutter(svg) {
    if (!svg || svg.hasAttribute('hidden')) return;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const W = (vb && vb.width) || svg.clientWidth, H = (vb && vb.height) || svg.clientHeight;
    const texts = [...svg.querySelectorAll('text.lbl')].filter((t) => (t.textContent || '').trim() && !t.closest('.fbox-g'));
    if (!texts.length) return;
    const num = (e, k) => parseFloat(e.getAttribute(k)) || 0;
    const segs = [];
    svg.querySelectorAll('line').forEach((l) => {
      if (l.closest('.dim') || l.closest('defs') || l.dataset.free) return;
      const w = num(l, 'stroke-width') || 1;
      if (w < 1.5) return;
      segs.push([num(l, 'x1'), num(l, 'y1'), num(l, 'x2'), num(l, 'y2'), w / 2]);
    });
    svg.querySelectorAll('polyline').forEach((l) => {
      if (l.closest('.dim') || l.closest('defs') || l.dataset.free) return;
      const w = num(l, 'stroke-width') || 1;
      if (w < 3.5) return;
      const p = (l.getAttribute('points') || '').trim().split(/\s+/).map((q) => q.split(',').map(Number));
      for (let i = 0; i < p.length - 1; i++) segs.push([p[i][0], p[i][1], p[i + 1][0], p[i + 1][1], w / 2]);
    });
    const boxes = [];
    svg.querySelectorAll('circle').forEach((c) => {
      if (c.closest('defs')) return;
      const r = num(c, 'r');
      if (r > 0 && r <= 8) boxes.push({ x: num(c, 'cx') - r, y: num(c, 'cy') - r, w: 2 * r, h: 2 * r });
    });
    const hitBox = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    const segHit = (b, s) => {
      const [x1, y1, x2, y2, r] = s, bx0 = b.x - r, by0 = b.y - r, bx1 = b.x + b.w + r, by1 = b.y + b.h + r;
      let t0 = 0, t1 = 1;
      const dx = x2 - x1, dy = y2 - y1;
      const clip = (p, q) => { if (Math.abs(p) < 1e-12) return q >= 0; const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } return true; };
      return clip(-dx, x1 - bx0) && clip(dx, bx1 - x1) && clip(-dy, y1 - by0) && clip(dy, by1 - y1) && t0 <= t1;
    };
    const placed = [];
    const fixed = (t) => t.closest('.dim') || t.dataset.fixed || t.getAttribute('transform');
    const bbOf = (t) => { try { const b = t.getBBox(); return { x: b.x - 1.5, y: b.y - 1, w: b.width + 3, h: b.height + 2 }; } catch (e) { return null; } };
    texts.filter(fixed).forEach((t) => { const b = bbOf(t); if (b) placed.push(b); });
    const cand = [[0, 0]];
    for (let r = 7; r <= 84; r += 7) cand.push([0, -r], [0, r], [r * 1.6, 0], [-r * 1.6, 0], [r * 1.2, -r], [-r * 1.2, -r], [r * 1.2, r], [-r * 1.2, r]);
    texts.filter((t) => !fixed(t)).forEach((t) => {
      const b = bbOf(t);
      if (!b || !b.w) return;
      const free = (q) => q.x >= 2 && q.y >= 2 && q.x + q.w <= W - 2 && q.y + q.h <= H - 2 && !placed.some((p) => hitBox(q, p)) && !boxes.some((p) => hitBox(q, p)) && !segs.some((sg) => segHit(q, sg));
      let best = null;
      for (const [dx, dy] of cand) { const q = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h }; if (free(q)) { best = [dx, dy, q]; break; } }
      if (!best) { placed.push(b); return; }
      const [dx, dy, q] = best;
      if (dx || dy) {
        t.setAttribute('x', num(t, 'x') + dx); t.setAttribute('y', num(t, 'y') + dy);
        if (Math.hypot(dx, dy) > 16) {
          const ox = num(t, 'x') - dx, oy = num(t, 'y') - dy - b.h * 0.3;
          const nx = Math.min(Math.max(ox, q.x), q.x + q.w), ny = Math.min(Math.max(oy, q.y), q.y + q.h);
          const ln = s('line', { x1: ox, y1: oy, x2: nx, y2: ny, stroke: t.getAttribute('fill') || '#555', 'stroke-width': 0.8, opacity: 0.55, 'stroke-dasharray': '2 2' });
          ln.dataset.free = '1';
          t.parentNode.insertBefore(ln, t);
        }
      }
      placed.push(q);
    });
  }

  /**
   * Floating info boxes. A diagram's result box or inset (a rect with class "fbox") and the items
   * drawn inside it become one group the viewer can drag anywhere on the diagram or minimize to a
   * small title pill. Position and state are kept per module and box, so they survive redraws.
   */
  const FBOX = new Map();
  function floatBoxes(svg, key) {
    if (!svg || svg.hasAttribute('hidden')) return;
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const W = (vb && vb.width) || svg.clientWidth, H = (vb && vb.height) || svg.clientHeight;
    [...svg.querySelectorAll('rect.fbox')].forEach((rect, idx) => {
      const par = rect.parentNode, num = (k) => parseFloat(rect.getAttribute(k)) || 0;
      const bx = num('x'), by = num('y'), bw = num('width'), bh = num('height');
      const g = s('g', { class: 'fbox-g' });
      par.insertBefore(g, rect);
      // the box and everything drawn right after it that lies inside it
      const inside = (el) => { try { const b = el.getBBox(); return b.x >= bx - 3 && b.y >= by - 3 && b.x + b.width <= bx + bw + 3 && b.y + b.height <= by + bh + 3; } catch (e) { return false; } };
      let n = rect.nextSibling;
      g.appendChild(rect);
      while (n) { const nx = n.nextSibling; if (n.nodeType !== 1 || !inside(n)) break; g.appendChild(n); n = nx; }
      const body = [...g.childNodes];
      body.forEach((el) => { if (el.tagName === 'text') el.dataset.fixed = '1'; });
      const first = g.querySelector('text');
      const title = (rect.getAttribute('data-title') || (first && first.textContent) || 'Info').trim();
      const id = `${svg.id}|${key || ''}|${idx}|${title.split(/[=:(]/)[0].trim()}`;
      const st = FBOX.get(id) || { dx: 0, dy: 0, min: false };
      FBOX.set(id, st);
      // minimize button (top-right of the box)
      const btn = s('g', { class: 'fbox-btn', role: 'button', 'aria-label': 'Minimize' }, g);
      s('rect', { x: bx + bw - 20, y: by + 4, width: 16, height: 16, rx: 4, fill: '#eef2f6', stroke: '#c4ced9' }, btn);
      s('line', { x1: bx + bw - 16, y1: by + 12, x2: bx + bw - 8, y2: by + 12, stroke: '#34495e', 'stroke-width': 1.6 }, btn);
      s('title', {}, btn).textContent = 'Minimize';
      // the minimized pill
      const pill = s('g', { class: 'fbox-pill' }, g);
      const ttxt = title.length > 34 ? title.slice(0, 33) + '…' : title;
      const pt = s('text', { x: bx + 10, y: by + 15, 'font-size': 11.5, 'font-weight': 600, fill: '#1d2733' }, pill);
      pt.textContent = ttxt; pt.dataset.fixed = '1';
      let tw = ttxt.length * 6.4; try { tw = pt.getComputedTextLength() || tw; } catch (e) {}
      const pr = s('rect', { x: bx, y: by, width: tw + 42, height: 22, rx: 11, fill: '#ffffff', 'fill-opacity': 0.96, stroke: '#9fb0c2' });
      pill.insertBefore(pr, pt);
      const pb = s('g', { class: 'fbox-btn', role: 'button', 'aria-label': 'Restore' }, pill);
      s('rect', { x: bx + tw + 20, y: by + 3, width: 16, height: 16, rx: 4, fill: '#eef2f6', stroke: '#c4ced9' }, pb);
      s('line', { x1: bx + tw + 24, y1: by + 11, x2: bx + tw + 32, y2: by + 11, stroke: '#34495e', 'stroke-width': 1.6 }, pb);
      s('line', { x1: bx + tw + 28, y1: by + 7, x2: bx + tw + 28, y2: by + 15, stroke: '#34495e', 'stroke-width': 1.6 }, pb);
      s('title', {}, pb).textContent = 'Show';
      const size = () => (st.min ? [tw + 42, 22] : [bw, bh]);
      const clamp = () => { const [w, h] = size(); st.dx = Math.max(2 - bx, Math.min(W - 2 - bx - w, st.dx)); st.dy = Math.max(2 - by, Math.min(H - 2 - by - h, st.dy)); };
      const apply = () => {
        clamp();
        g.setAttribute('transform', `translate(${st.dx.toFixed(1)},${st.dy.toFixed(1)})`);
        body.concat([btn]).forEach((el) => (el.style.display = st.min ? 'none' : ''));
        pill.style.display = st.min ? '' : 'none';
      };
      apply();
      g.style.cursor = 'move';
      s('title', {}, g).textContent = 'Drag to move · − to minimize';
      let drag = null;
      g.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.stopPropagation(); e.preventDefault();
        const m = svg.getScreenCTM(); const k = m ? m.a : 1;
        drag = { x: e.clientX, y: e.clientY, dx: st.dx, dy: st.dy, k: k || 1, moved: false, btn: e.target.closest('.fbox-btn') };
        g.setPointerCapture(e.pointerId);
      });
      g.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const ddx = (e.clientX - drag.x) / drag.k, ddy = (e.clientY - drag.y) / drag.k;
        if (!drag.moved && Math.hypot(ddx, ddy) < 3) return;
        drag.moved = true; st.dx = drag.dx + ddx; st.dy = drag.dy + ddy; apply();
      });
      const up = (e) => {
        if (!drag) return;
        const d = drag; drag = null;
        if (!d.moved && d.btn) { st.min = !st.min; apply(); }
        e.stopPropagation();
      };
      g.addEventListener('pointerup', up); g.addEventListener('pointercancel', () => (drag = null));
      g.addEventListener('click', (e) => e.stopPropagation());
      g.addEventListener('dblclick', (e) => { e.stopPropagation(); st.dx = 0; st.dy = 0; apply(); });
    });
  }

  root.UI = { h, Controls, Draw2D, svgEl: s, COL, fmt, SG_PRESETS, declutter, floatBoxes };
})(window);
