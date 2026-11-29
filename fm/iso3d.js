/* =====================================================================
 * Tiny isometric / orthographic 3D renderer on <canvas>.
 * - Painter's algorithm with flat shading, translucent faces.
 * - Mouse drag = rotate, wheel = zoom, reset() = standard isometric view
 *   (yaw 45°, pitch 35.264° → the x and z axes project at 30° to horizontal).
 * - Dragging also sloshes any liquid (translucent water-blue faces), which then settles.
 * World axes: x = right, y = up, z = toward the viewer (depth of the section).
 * ===================================================================== */
(function (root) {
  'use strict';
  const ISO_YAW = 45, ISO_PITCH = 35.264;

  function hexToRgb(h) {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  class View3D {
    constructor(canvas) {
      this.cv = canvas;
      this.ctx = canvas.getContext('2d');
      this.faces = []; this.lines = []; this.labels = []; this.dims = [];
      this.center = [0, 0, 0]; this.radius = 1;
      this.reset(false);
      // Liquid slosh state: free-surface slopes (sx, sz) in world x and z, their rates, and the drag forcing.
      this.sloshOn = true;
      this.sl = { sx: 0, sz: 0, vx: 0, vz: 0, fx: 0, fz: 0, raf: 0, last: 0 };
      let drag = null;
      canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch, lx: e.clientX, ly: e.clientY, lt: performance.now() }; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', (e) => {
        if (!drag) return;
        this.yaw = drag.yaw - (e.clientX - drag.x) * 0.4;
        this.pitch = Math.max(-89, Math.min(89, drag.pitch + (e.clientY - drag.y) * 0.4));
        const now = performance.now(), dt = Math.max(8, now - drag.lt) / 1000;
        this.shake((e.clientX - drag.lx) / dt, (e.clientY - drag.ly) / dt);
        drag.lx = e.clientX; drag.ly = e.clientY; drag.lt = now;
        this.render();
      });
      const end = () => { drag = null; };
      canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.zoom = Math.max(0.3, Math.min(5, this.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
        this.render();
      }, { passive: false });
    }
    reset(r = true) {
      const turned = Math.abs(this.yaw - ISO_YAW) + Math.abs(this.pitch - ISO_PITCH);
      this.yaw = ISO_YAW; this.pitch = ISO_PITCH; this.zoom = 1;
      if (r) { if (turned > 1) this.shake(-Math.sign(this.yaw - ISO_YAW || 1) * 900, 0); this.render(); }
    }
    clear() { this.faces = []; this.lines = []; this.labels = []; this.dims = []; this._bodies = null; }

    /* ---------- liquid slosh ----------
     * Translucent water-blue faces are liquid. Faces that share vertices form one body; while the
     * view is dragged, each body's free surface tilts against the drag (as liquid lags a tank that is
     * pushed), then rocks back and forth and settles: a damped oscillator on the surface slopes. */
    shake(vxs, vys) {
      if (!this.sloshOn) return;
      const yr = (this.yaw * Math.PI) / 180, k = 0.22 / 700;
      // screen right = world (cos yaw, −sin yaw) in x–z; screen up/down drag = world (sin yaw, cos yaw)
      const fx = -k * (vxs * Math.cos(yr) + vys * Math.sin(yr)), fz = -k * (-vxs * Math.sin(yr) + vys * Math.cos(yr));
      const cl = (v) => Math.max(-0.45, Math.min(0.45, v));
      this.sl.fx = cl(0.5 * this.sl.fx + 0.5 * fx); this.sl.fz = cl(0.5 * this.sl.fz + 0.5 * fz);
      this.kick();
    }
    kick() {
      if (this.sl.raf || !this.sloshOn) return;
      try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { this.sl.fx = this.sl.fz = 0; return; } } catch (e) {}
      this.sl.last = performance.now();
      const step = (now) => {
        const s = this.sl, dt = Math.min(0.04, (now - s.last) / 1000); s.last = now;
        const w = 2 * Math.PI * 1.15, z = 0.09;
        s.vx += (-w * w * (s.sx - s.fx) - 2 * z * w * s.vx) * dt; s.vz += (-w * w * (s.sz - s.fz) - 2 * z * w * s.vz) * dt;
        s.sx += s.vx * dt; s.sz += s.vz * dt;
        const dec = Math.exp(-dt * 7); s.fx *= dec; s.fz *= dec;
        const live = Math.abs(s.sx) + Math.abs(s.sz) + 0.12 * (Math.abs(s.vx) + Math.abs(s.vz)) + Math.abs(s.fx) + Math.abs(s.fz) > 2e-4;
        if (!live || !this.cv.clientWidth) { s.sx = s.sz = s.vx = s.vz = s.fx = s.fz = 0; s.raf = 0; this.render(); return; }
        this.render();
        s.raf = requestAnimationFrame(step);
      };
      this.sl.raf = requestAnimationFrame(step);
    }
    /** Group the liquid faces into bodies (shared vertices) and note each body's extent. */
    bodies() {
      if (this._bodies && this._bodies.n === this.faces.length) return this._bodies;
      const liq = (f) => {
        if (f.liquid === false) return false;
        if (f.liquid) return true;
        if (f.alpha >= 0.97 || !f.fill || f.fill[0] !== '#') return false;
        const [r, g, b] = hexToRgb(f.fill), mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx !== b || mx - mn < 0.28 * mx) return false;
        const hue = 60 * (4 + (r - g) / (mx - mn));
        return hue > 188 && hue < 222;
      };
      const parent = [], find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      const owner = new Map(), idx = [];
      const key = (p) => `${p[0].toFixed(5)},${p[1].toFixed(5)},${p[2].toFixed(5)}`;
      this.faces.forEach((f, i) => {
        f.body = -1;
        if (!liq(f)) return;
        parent[i] = i; idx.push(i);
        f.pts.forEach((p) => { const k = key(p); if (owner.has(k)) { const a = find(owner.get(k)), b = find(i); if (a !== b) parent[a] = b; } else owner.set(k, i); });
      });
      const map = new Map(), list = [];
      idx.forEach((i) => {
        const r = find(i);
        if (!map.has(r)) { map.set(r, list.length); list.push({ mn: [Infinity, Infinity, Infinity], mx: [-Infinity, -Infinity, -Infinity] }); }
        const b = list[map.get(r)]; this.faces[i].body = map.get(r);
        this.faces[i].pts.forEach((p) => { for (let k = 0; k < 3; k++) { b.mn[k] = Math.min(b.mn[k], p[k]); b.mx[k] = Math.max(b.mx[k], p[k]); } });
      });
      list.forEach((b) => {
        b.c = [(b.mn[0] + b.mx[0]) / 2, (b.mn[2] + b.mx[2]) / 2];
        b.h = b.mx[1] - b.mn[1];
        b.hx = (b.mx[0] - b.mn[0]) / 2; b.hz = (b.mx[2] - b.mn[2]) / 2;
        // freeboard: the liquid may rise only to the top of the walls around it (a brim-full tank barely moves)
        const tol = 0.01 * Math.max(b.hx, b.hz, b.h);
        let cap = -Infinity;
        this.faces.forEach((f) => {
          if (f.body >= 0 || f.alpha < 0.1) return;
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = -Infinity, y0 = Infinity;
          f.pts.forEach((p) => { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
          if (x1 < b.mn[0] - tol || x0 > b.mx[0] + tol || z1 < b.mn[2] - tol || z0 > b.mx[2] + tol) return;
          if (y1 > b.mx[1] - tol && y0 < b.mx[1] + 0.5 * b.h) cap = Math.max(cap, y1);
        });
        b.free = isFinite(cap) ? Math.max(cap - b.mx[1], 0) : Infinity;
      });
      // floating bodies (inside a liquid's plan, piercing its surface, clear of its bed) ride the surface
      const fbb = (f) => { const m = [Infinity, Infinity, Infinity], M = [-Infinity, -Infinity, -Infinity]; f.pts.forEach((p) => { for (let k = 0; k < 3; k++) { m[k] = Math.min(m[k], p[k]); M[k] = Math.max(M[k], p[k]); } }); return [m, M]; };
      this.faces.forEach((f) => {
        f.float = -1;
        if (f.body >= 0) return;
        const [m, M] = fbb(f);
        list.forEach((b, i) => {
          if (f.float >= 0 || !(b.h > 0)) return;
          const t = 0.02 * Math.max(b.hx, b.hz);
          if (m[0] > b.mn[0] + t && M[0] < b.mx[0] - t && m[2] > b.mn[2] + t && M[2] < b.mx[2] - t && m[1] > b.mn[1] + 0.02 * b.h && m[1] < b.mx[1] + 0.6 * b.h) f.float = i;
        });
      });
      // a floating object is several faces; it floats only if all of its connected faces qualify
      list.forEach((b, i) => {
        const fl = this.faces.filter((f) => f.float === i);
        if (!fl.length) return;
        let lo = Infinity, hi = -Infinity; fl.forEach((f) => f.pts.forEach((p) => { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }));
        if (!(lo < b.mx[1] && hi > b.mx[1])) fl.forEach((f) => (f.float = -1)); // must pierce the free surface
      });
      this._bodies = { n: this.faces.length, list };
      return this._bodies;
    }
    /** Point p of liquid body b moved by the current slosh (the bottom stays put, the free surface tilts). */
    sloshPt(p, b) {
      const s = this.sl;
      if (!b || !(b.h > 0)) return p;
      // limit the rise at the walls to 45 % of the liquid depth so the surface never leaves the body
      const rise = Math.abs(s.sx) * b.hx + Math.abs(s.sz) * b.hz, lim = Math.min(0.45 * b.h, Math.max(b.free, 0.04 * b.h)), f = rise > lim ? lim / rise : 1;
      const t = Math.max(0, Math.min(1, (p[1] - b.mn[1]) / b.h));
      return [p[0], p[1] + t * f * (s.sx * (p[0] - b.c[0]) + s.sz * (p[2] - b.c[1])), p[2]];
    }
    /** Point of a floating object: it heaves and tilts with the free surface around it (small-angle shear). */
    floatPt(p, b) {
      const s = this.sl, rise = Math.abs(s.sx) * b.hx + Math.abs(s.sz) * b.hz, lim = Math.min(0.45 * b.h, Math.max(b.free, 0.04 * b.h)), f = rise > lim ? lim / rise : 1;
      return [p[0], p[1] + 0.8 * f * (s.sx * (p[0] - b.c[0]) + s.sz * (p[2] - b.c[1])), p[2]];
    }
    /** Body whose free surface the point lies on (for water lines and labels that ride the surface). */
    bodyAt(p, list) {
      for (const b of list) {
        const tol = 0.02 * Math.max(b.h, b.hx, b.hz) + 1e-9;
        if (p[0] >= b.mn[0] - tol && p[0] <= b.mx[0] + tol && p[2] >= b.mn[2] - tol && p[2] <= b.mx[2] + tol && Math.abs(p[1] - b.mx[1]) <= tol) return b;
      }
      return null;
    }

    /* ---------- scene building ---------- */
    face(pts, fill, alpha = 1, stroke = null, lw = 1) { const f = { pts, fill, alpha, stroke, lw }; this.faces.push(f); return f; }
    /** Polyline; opts.head = 'end' | 'both' adds crisp screen-space arrowheads. */
    line(pts, color = '#222', lw = 1.5, dash = null, opts = null) { this.lines.push({ pts, color, lw, dash, head: opts && opts.head, hs: opts && opts.hs }); }
    /** Arrow from a to b (3D points) with an arrowhead at b; optional label at the tail (or head with lp:'head'). */
    arrow(a, b, color = '#c0392b', lw = 3, o = {}) {
      this.line([a, b], color, lw, o.dash || null, { head: o.both ? 'both' : 'end', hs: o.hs });
      if (o.label) this.label(o.lp === 'head' ? b : a, o.label, color);
    }
    /** Rotation sense: a 300° arc of radius r about the axis through c along unit axis (default y), with an arrowhead. */
    spin(c, r, color = '#c0392b', o = {}) {
      const ax = o.axis || [0, 1, 0], ccw = o.cw ? -1 : 1;
      const tmp = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const cr = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const e1 = norm(cr(ax, tmp)), e2 = cr(ax, e1), pts = [];
      for (let i = 0; i <= 40; i++) { const t = ccw * ((i / 40) * 5.4 + 0.2); pts.push([c[0] + r * (e1[0] * Math.cos(t) + e2[0] * Math.sin(t)), c[1] + r * (e1[1] * Math.cos(t) + e2[1] * Math.sin(t)), c[2] + r * (e1[2] * Math.cos(t) + e2[2] * Math.sin(t))]); }
      this.line(pts, color, o.lw || 2.2, null, { head: 'end', hs: 10 });
      if (o.label) this.label(pts[0], o.label, color);
    }
    label(p, text, color = '#111') { this.labels.push({ p, text, color }); }
    /** Dimension line between 3D points a and b, shifted by the 3D offset vector `off`. */
    dim(a, b, text, off = [0, 0, 0], color = '#34495e') {
      const sh = (p) => [p[0] + off[0], p[1] + off[1], p[2] + off[2]];
      this.dims.push({ a, b, a2: sh(a), b2: sh(b), text, color });
    }

    box(x0, y0, z0, x1, y1, z1, fill, alpha = 1, stroke = '#333', opts = {}) {
      const P = (x, y, z) => [x, y, z];
      const f = [
        [P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0)], // back z0
        [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], // front z1
        [P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)], // left
        [P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0)], // right
        [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)], // bottom
        [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], // top
      ];
      f.forEach((q, i) => { if (opts.noTop && i === 5) return; this.face(q, fill, alpha, stroke); });
    }
    /** Extrude a 2D polygon in the x–y plane between z0 and z1. */
    extrude(poly, z0, z1, fill, alpha = 1, stroke = null, opts = {}) {
      const n = poly.length;
      if (n < 2) return;
      if (opts.caps !== false && n >= 3) {
        this.face(poly.map((p) => [p[0], p[1], z0]), fill, alpha, stroke);
        this.face(poly.map((p) => [p[0], p[1], z1]), fill, alpha, stroke);
      }
      const m = opts.open ? n - 1 : n;
      for (let i = 0; i < m; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) continue;
        this.face([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], fill, alpha, opts.sideStroke === undefined ? stroke : opts.sideStroke);
      }
    }
    /** Extrude a polygon given in the x–z plane between heights y0 and y1. */
    extrudeY(poly, y0, y1, fill, alpha = 1, stroke = null) {
      const n = poly.length;
      this.face(poly.map((p) => [p[0], y0, p[1]]), fill, alpha, stroke);
      this.face(poly.map((p) => [p[0], y1, p[1]]), fill, alpha, stroke);
      for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        this.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], fill, alpha, stroke);
      }
    }
    /** Revolve a profile [[r, y], …] about the vertical axis through (cx, cz). */
    lathe(profile, fill, alpha = 1, stroke = null, seg = 40, cx = 0, cz = 0, opts = {}) {
      const n = profile.length;
      const m = opts.open ? n - 1 : n;
      // A flat cap (horizontal segment touching the axis) is drawn as ONE disc face, not a fan of
      // thin triangles: fan triangles get sorted out of order and show as spikes over other parts.
      const isCap = (a, b) => Math.abs(a[1] - b[1]) < 1e-12 && Math.min(Math.abs(a[0]), Math.abs(b[0])) < 1e-9 && Math.max(Math.abs(a[0]), Math.abs(b[0])) > 1e-9;
      for (let i = 0; i < m; i++) {
        const a = profile[i], b = profile[(i + 1) % n];
        if (!isCap(a, b)) continue;
        const r = Math.max(Math.abs(a[0]), Math.abs(b[0])), disc = [];
        for (let j = 0; j < seg; j++) { const t = (j / seg) * 2 * Math.PI; disc.push([cx + r * Math.cos(t), a[1], cz + r * Math.sin(t)]); }
        this.face(disc, fill, alpha, stroke);
      }
      for (let j = 0; j < seg; j++) {
        const t0 = (j / seg) * 2 * Math.PI, t1 = ((j + 1) / seg) * 2 * Math.PI;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        for (let i = 0; i < m; i++) {
          const a = profile[i], b = profile[(i + 1) % n];
          if ((Math.abs(a[0]) < 1e-9 && Math.abs(b[0]) < 1e-9) || isCap(a, b)) continue;
          const q = [[cx + a[0] * c0, a[1], cz + a[0] * s0], [cx + b[0] * c0, b[1], cz + b[0] * s0], [cx + b[0] * c1, b[1], cz + b[0] * s1], [cx + a[0] * c1, a[1], cz + a[0] * s1]];
          this.face(q, fill, alpha, stroke);
        }
      }
    }
    circle(cx, y, cz, r, color, lw = 2, n = 48) {
      const pts = [];
      for (let i = 0; i <= n; i++) { const t = (i / n) * 2 * Math.PI; pts.push([cx + r * Math.cos(t), y, cz + r * Math.sin(t)]); }
      this.line(pts, color, lw);
    }
    setBounds(min, max) {
      this.center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
      this.radius = Math.max(1e-6, 0.5 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
    }
    autoBounds() {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      const upd = (p) => { for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], p[i]); mx[i] = Math.max(mx[i], p[i]); } };
      this.faces.forEach((f) => f.pts.forEach(upd));
      this.lines.forEach((l) => l.pts.forEach(upd));
      this.dims.forEach((d) => [d.a2, d.b2].forEach(upd));
      if (isFinite(mn[0])) this.setBounds(mn, mx);
    }

    /* ---------- projection & render ---------- */
    project(p) {
      const y = (this.yaw * Math.PI) / 180, t = (this.pitch * Math.PI) / 180;
      const x0 = p[0] - this.center[0], y0 = p[1] - this.center[1], z0 = p[2] - this.center[2];
      const X = x0 * Math.cos(y) - z0 * Math.sin(y);
      const Z = x0 * Math.sin(y) + z0 * Math.cos(y);
      const Y2 = y0 * Math.cos(t) - Z * Math.sin(t);
      const Z2 = y0 * Math.sin(t) + Z * Math.cos(t);
      return [this.ox + X * this.sc, this.oy - Y2 * this.sc, Z2];
    }
    render() {
      const cv = this.cv, dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (!w || !h) return;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      this.ox = w / 2; this.oy = h / 2;
      this.sc = ((Math.min(w, h) * 0.46) / this.radius) * this.zoom;
      const L = norm([0.35, 0.85, 0.45]);
      const yawR = (this.yaw * Math.PI) / 180, pr = (this.pitch * Math.PI) / 180;
      const moving = this.sloshOn && (this.sl.sx || this.sl.sz);
      const bl = moving ? this.bodies().list : null;
      const onSurf = (p) => { if (!moving) return p; const b = this.bodyAt(p, bl); return b ? this.sloshPt(p, b) : p; };
      const items = this.faces.map((f) => {
        const pp = (moving && f.body >= 0 ? f.pts.map((p) => this.sloshPt(p, bl[f.body])) : moving && f.float >= 0 ? f.pts.map((p) => this.floatPt(p, bl[f.float])) : f.pts).map((p) => this.project(p));
        let zs = 0; pp.forEach((q) => (zs += q[2]));
        const nrm = faceNormal(f.pts);
        const shade = 0.62 + 0.38 * Math.abs(dot(nrm, L));
        return { f, pp, z: zs / pp.length, shade };
      });
      items.sort((a, b) => a.z - b.z);
      for (const it of items) {
        const { f, pp, shade } = it;
        ctx.beginPath();
        pp.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
        ctx.closePath();
        const [r, g, b] = hexToRgb(f.fill);
        ctx.fillStyle = `rgba(${Math.round(r * shade)},${Math.round(g * shade)},${Math.round(b * shade)},${f.alpha})`;
        ctx.fill();
        if (f.stroke) { ctx.strokeStyle = f.stroke; ctx.lineWidth = f.lw; ctx.globalAlpha = Math.min(1, f.alpha + 0.35); ctx.stroke(); ctx.globalAlpha = 1; }
      }
      for (const l of this.lines) {
        const qs = l.pts.map((p) => this.project(onSurf(p)));
        const hs = l.head ? (l.hs || Math.max(9, 3.2 * l.lw + 3)) : 0;
        // pull the stroke back from a head so the line's square end does not poke through the tip
        const trim = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d < 1e-6) return b; const k = Math.min(0.8 * hs, d * 0.6) / d; return [b[0] - (b[0] - a[0]) * k, b[1] - (b[1] - a[1]) * k]; };
        const n = qs.length;
        const draw = qs.slice();
        if (hs && n > 1) { draw[n - 1] = trim(qs[n - 2], qs[n - 1]); if (l.head === 'both') draw[0] = trim(qs[1], qs[0]); }
        ctx.beginPath();
        draw.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
        ctx.strokeStyle = l.color; ctx.lineWidth = l.lw; ctx.setLineDash(l.dash || []); ctx.stroke(); ctx.setLineDash([]);
        if (hs && n > 1) {
          const tip = (P, Q) => {
            const d = Math.hypot(P[0] - Q[0], P[1] - Q[1]); if (d < 1.5) return;
            const s = Math.min(hs, d * 0.75), ux = (P[0] - Q[0]) / d, uy = (P[1] - Q[1]) / d;
            ctx.beginPath(); ctx.moveTo(P[0], P[1]);
            ctx.lineTo(P[0] - ux * s - uy * s * 0.42, P[1] - uy * s + ux * s * 0.42);
            ctx.lineTo(P[0] - ux * s + uy * s * 0.42, P[1] - uy * s - ux * s * 0.42); ctx.closePath();
            ctx.fillStyle = l.color; ctx.fill();
          };
          tip(qs[n - 1], qs[n - 2]);
          if (l.head === 'both') tip(qs[0], qs[1]);
        }
      }
      // dimension lines (drawn in screen space so arrowheads stay crisp)
      ctx.font = '600 11.5px system-ui, sans-serif';
      const taken = []; // screen boxes already used by text, so labels can step aside instead of overprinting
      const hits = (r) => taken.some((t) => r[0] < t[0] + t[2] + 2 && t[0] < r[0] + r[2] + 2 && r[1] < t[1] + t[3] + 1 && t[1] < r[1] + r[3] + 1);
      for (const d of this.dims) {
        const A = this.project(d.a), B = this.project(d.b), A2 = this.project(d.a2), B2 = this.project(d.b2);
        const L = Math.hypot(B2[0] - A2[0], B2[1] - A2[1]);
        if (L < 3) continue;
        ctx.strokeStyle = d.color; ctx.fillStyle = d.color; ctx.lineWidth = 0.8; ctx.globalAlpha = 0.6;
        ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(A2[0], A2[1]); ctx.moveTo(B[0], B[1]); ctx.lineTo(B2[0], B2[1]); ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(A2[0], A2[1]); ctx.lineTo(B2[0], B2[1]); ctx.stroke();
        const ux = (B2[0] - A2[0]) / L, uy = (B2[1] - A2[1]) / L, hs = Math.min(8, L / 3);
        [[B2, ux, uy], [A2, -ux, -uy]].forEach(([P, vx, vy]) => {
          ctx.beginPath(); ctx.moveTo(P[0], P[1]);
          ctx.lineTo(P[0] - vx * hs - vy * hs * 0.4, P[1] - vy * hs + vx * hs * 0.4);
          ctx.lineTo(P[0] - vx * hs + vy * hs * 0.4, P[1] - vy * hs - vx * hs * 0.4); ctx.closePath(); ctx.fill();
        });
        const mx = (A2[0] + B2[0]) / 2, my = (A2[1] + B2[1]) / 2;
        const tw = ctx.measureText(d.text).width;
        ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fillRect(mx - tw / 2 - 3, my - 8, tw + 6, 15); taken.push([mx - tw / 2 - 3, my - 8, tw + 6, 15]);
        ctx.fillStyle = d.color; ctx.textAlign = 'center'; ctx.fillText(d.text, mx, my + 4); ctx.textAlign = 'start';
      }
      ctx.font = '600 12px system-ui, sans-serif';
      for (const lb of this.labels) {
        const q = this.project(onSurf(lb.p)), tw = ctx.measureText(lb.text).width;
        let dy = 0;
        for (const t of [0, -15, 15, -30, 30, -45, 45, -60, 60]) { if (!hits([q[0] + 2, q[1] - 17 + t, tw + 4, 16])) { dy = t; break; } }
        taken.push([q[0] + 2, q[1] - 17 + dy, tw + 4, 16]);
        if (dy) { ctx.strokeStyle = lb.color; ctx.globalAlpha = 0.5; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(q[0] + 3, q[1] - 9 + dy); ctx.stroke(); ctx.globalAlpha = 1; }
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(lb.text, q[0] + 4, q[1] - 4 + dy);
        ctx.fillStyle = lb.color; ctx.fillText(lb.text, q[0] + 4, q[1] - 4 + dy);
      }
      // axis gizmo
      const gx = 46, gy = h - 40, s = 26;
      const ax = [[1, 0, 0, '#c0392b', 'x'], [0, 1, 0, '#27ae60', 'y'], [0, 0, 1, '#2c6fd1', 'z']];
      ax.forEach(([x, y, z, col, nm]) => {
        const X = x * Math.cos(yawR) - z * Math.sin(yawR), Z = x * Math.sin(yawR) + z * Math.cos(yawR);
        const Y2 = y * Math.cos(pr) - Z * Math.sin(pr);
        ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + X * s, gy - Y2 * s); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = col; ctx.fillText(nm, gx + X * s * 1.2 - 3, gy - Y2 * s * 1.2 + 4);
      });
      ctx.fillStyle = '#667'; ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(`yaw ${this.yaw.toFixed(0)}°  pitch ${this.pitch.toFixed(0)}°  — drag to rotate, wheel to zoom`, 10, 18);
    }
  }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function faceNormal(p) {
    // Newell's method
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return norm([nx, ny, nz]);
  }
  root.View3D = View3D;
})(window);
