/*
 * network.js
 * Interactive particle network background with no dependencies.
 *
 * Behavior follows the tsParticles "links" preset used on camera.od.nih.gov:
 * points drift slowly, points closer than linkDistance are joined by lines,
 * the pointer draws lines to nearby points on hover ("grab"), and a click on
 * empty space adds points ("push").
 *
 * Two ways to use it:
 *
 * 1. Attribute (no extra script):
 *      <section class="hero" data-network-bg='{"count":100}'> ... </section>
 *      <script src="/assets/js/network.js" defer></script>
 *
 * 2. Script:
 *      var net = NetworkBackground.mount(document.querySelector('.hero'), { count: 100 });
 *      net.pause(); net.play(); net.set({ linkDistance: 180 }); net.destroy();
 *
 * The canvas sits at z-index 0 inside the container. Give the container's
 * content position:relative and z-index:1 so it stays above the network.
 * Under the system setting "reduce motion" the network is drawn still.
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    count: 100,           // points for a 1280 x 720 area (see scaleWithArea)
    scaleWithArea: true,  // scale the count with the container's area
    minCount: 24,
    maxCount: 240,
    color: '#ffffff',     // points
    linkColor: '',        // links; empty uses color
    linkDistance: 150,    // px
    linkOpacity: 0.4,
    linkWidth: 1,         // px
    speed: 1.5,           // px per frame at 60 frames per second
    size: [1, 2.4],       // point radius range, px
    pointOpacity: 0.85,
    hover: true,          // lines from the pointer to nearby points
    grabDistance: 200,    // px
    grabOpacity: 0.8,
    click: true,          // add points where the user clicks
    pushQuantity: 4,
    pauseOffscreen: true  // stop drawing while the container is out of view
  };
  var REF_AREA = 1280 * 720;
  var BUCKETS = 24;       // opacity steps used to batch line drawing
  var INTERACTIVE = 'a,button,input,select,textarea,label,summary,[role=button]';

  function assign(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (!src) continue;
      for (var k in src) {
        if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k];
      }
    }
    return target;
  }

  // Any CSS color to [r, g, b], using the canvas parser.
  function toRGB(color) {
    var c = document.createElement('canvas').getContext('2d');
    c.fillStyle = '#000';
    c.fillStyle = color;
    var s = String(c.fillStyle);
    if (s.charAt(0) === '#') {
      return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    }
    var m = s.match(/[\d.]+/g) || [0, 0, 0];
    return [+m[0], +m[1], +m[2]];
  }

  function mount(container, options) {
    if (!container) throw new Error('NetworkBackground.mount: no container element');
    var o = assign({}, DEFAULTS, options);

    var canvas = container.querySelector('canvas[data-network]');
    var ownCanvas = !canvas;
    if (ownCanvas) {
      canvas = document.createElement('canvas');
      canvas.setAttribute('data-network', '');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;' +
        'display:block;pointer-events:none;z-index:0';
      container.insertBefore(canvas, container.firstChild);
    }
    if (root.getComputedStyle(container).position === 'static') container.style.position = 'relative';

    var ctx = canvas.getContext('2d');
    var reduce = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var W = 0, H = 0, dpr = 1;
    var pts = [];
    var pointer = { x: 0, y: 0, on: false };
    var rgbPoint = [255, 255, 255], rgbLink = [255, 255, 255];
    var raf = 0, last = 0;
    var userPaused = false, visible = true, destroyed = false;
    var buckets = [];
    for (var b = 0; b < BUCKETS; b++) buckets.push([]);

    function colors() {
      rgbPoint = toRGB(o.color);
      rgbLink = toRGB(o.linkColor || o.color);
    }

    function targetCount() {
      if (!o.scaleWithArea) return Math.max(0, Math.round(o.count));
      var n = Math.round(o.count * (W * H) / REF_AREA);
      return Math.max(o.minCount, Math.min(o.maxCount, n));
    }

    function radius() {
      return o.size[0] + Math.random() * (o.size[1] - o.size[0]);
    }

    // Each point keeps a direction (a) and a speed factor (k), so a change of
    // speed applies to every point at once.
    function make(x, y) {
      return {
        x: x == null ? Math.random() * W : x,
        y: y == null ? Math.random() * H : y,
        a: Math.random() * Math.PI * 2,
        k: 0.5 + Math.random() * 0.5,
        r: radius()
      };
    }

    function fill() {
      var n = targetCount();
      while (pts.length < n) pts.push(make());
      if (pts.length > n) pts.length = n;
    }

    function resize() {
      var r = container.getBoundingClientRect();
      var w = Math.max(1, Math.round(r.width));
      var h = Math.max(1, Math.round(r.height));
      var nd = Math.min(root.devicePixelRatio || 1, 2);
      if (w === W && h === H && nd === dpr) return;
      if (W && H) {
        for (var i = 0; i < pts.length; i++) { pts[i].x *= w / W; pts[i].y *= h / H; }
      }
      W = w; H = h; dpr = nd;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fill();
      draw();
    }

    function step(dt) {
      var s = o.speed * dt, m = 4;
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        p.x += Math.cos(p.a) * p.k * s;
        p.y += Math.sin(p.a) * p.k * s;
        if (p.x < -m) p.x = W + m; else if (p.x > W + m) p.x = -m;
        if (p.y < -m) p.y = H + m; else if (p.y > H + m) p.y = -m;
      }
    }

    function addSeg(alpha, x1, y1, x2, y2) {
      var i = Math.floor(alpha * BUCKETS);
      if (i < 0) return;
      if (i >= BUCKETS) i = BUCKETS - 1;
      buckets[i].push(x1, y1, x2, y2);
    }

    function strokeBuckets() {
      ctx.lineWidth = o.linkWidth;
      ctx.strokeStyle = 'rgb(' + rgbLink.join(',') + ')';
      for (var i = 0; i < BUCKETS; i++) {
        var seg = buckets[i];
        if (!seg.length) continue;
        ctx.globalAlpha = (i + 0.5) / BUCKETS;
        ctx.beginPath();
        for (var j = 0; j < seg.length; j += 4) {
          ctx.moveTo(seg[j], seg[j + 1]);
          ctx.lineTo(seg[j + 2], seg[j + 3]);
        }
        ctx.stroke();
        seg.length = 0;
      }
      ctx.globalAlpha = 1;
    }

    function draw() {
      ctx.clearRect(0, 0, W, H);
      var n = pts.length, i, j, p, q, dx, dy, d2;
      var D = o.linkDistance, D2 = D * D;
      if (o.linkOpacity > 0 && D > 0) {
        for (i = 0; i < n; i++) {
          p = pts[i];
          for (j = i + 1; j < n; j++) {
            q = pts[j];
            dx = p.x - q.x; if (dx > D || dx < -D) continue;
            dy = p.y - q.y; if (dy > D || dy < -D) continue;
            d2 = dx * dx + dy * dy;
            if (d2 < D2) addSeg(o.linkOpacity * (1 - Math.sqrt(d2) / D), p.x, p.y, q.x, q.y);
          }
        }
      }
      if (o.hover && pointer.on && o.grabDistance > 0) {
        var G = o.grabDistance, G2 = G * G;
        for (i = 0; i < n; i++) {
          p = pts[i];
          dx = p.x - pointer.x; dy = p.y - pointer.y;
          d2 = dx * dx + dy * dy;
          if (d2 < G2) addSeg(o.grabOpacity * (1 - Math.sqrt(d2) / G), pointer.x, pointer.y, p.x, p.y);
        }
      }
      strokeBuckets();
      ctx.fillStyle = 'rgb(' + rgbPoint.join(',') + ')';
      ctx.globalAlpha = o.pointOpacity;
      ctx.beginPath();
      for (i = 0; i < n; i++) {
        p = pts[i];
        ctx.moveTo(p.x + p.r, p.y);
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    function moving() { return !(reduce && reduce.matches); }
    function shouldRun() { return !destroyed && !userPaused && visible && moving(); }

    function frame(now) {
      raf = 0;
      if (!shouldRun()) return;
      var dt = last ? Math.min((now - last) / (1000 / 60), 3) : 1;
      last = now;
      step(dt);
      draw();
      raf = root.requestAnimationFrame(frame);
    }

    function sync() {
      if (shouldRun()) {
        if (!raf) { last = 0; raf = root.requestAnimationFrame(frame); }
      } else if (raf) {
        root.cancelAnimationFrame(raf);
        raf = 0;
      }
    }

    // With motion reduced, the still network still answers the pointer.
    function redrawIfStill() {
      if (!raf && !userPaused && !destroyed) draw();
    }

    function local(e) {
      var r = container.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }

    function onMove(e) {
      var l = local(e);
      pointer.x = l.x; pointer.y = l.y; pointer.on = true;
      redrawIfStill();
    }

    function onLeave() {
      pointer.on = false;
      redrawIfStill();
    }

    function onClick(e) {
      if (!o.click || userPaused || destroyed) return;
      if (e.target && e.target.closest && e.target.closest(INTERACTIVE)) return;
      var l = local(e);
      for (var i = 0; i < o.pushQuantity; i++) pts.push(make(l.x, l.y));
      var extra = pts.length - o.maxCount;
      if (extra > 0) pts.splice(0, extra);
      redrawIfStill();
    }

    function onMotionPref() { sync(); draw(); }

    container.addEventListener('pointermove', onMove);
    container.addEventListener('pointerleave', onLeave);
    container.addEventListener('click', onClick);

    var ro = root.ResizeObserver ? new root.ResizeObserver(resize) : null;
    if (ro) ro.observe(container); else root.addEventListener('resize', resize);

    var io = (o.pauseOffscreen && root.IntersectionObserver)
      ? new root.IntersectionObserver(function (entries) {
          visible = entries[entries.length - 1].isIntersecting;
          sync();
        })
      : null;
    if (io) io.observe(container);

    if (reduce) {
      if (reduce.addEventListener) reduce.addEventListener('change', onMotionPref);
      else if (reduce.addListener) reduce.addListener(onMotionPref);
    }

    colors();
    resize();
    sync();

    var api = {
      pause: function () { userPaused = true; sync(); },
      play: function () { userPaused = false; sync(); redrawIfStill(); },
      toggle: function () { if (userPaused) api.play(); else api.pause(); return userPaused; },
      isPaused: function () { return userPaused; },
      isStill: function () { return !moving(); },
      options: function () { return assign({}, o); },
      set: function (next) {
        if (!next) return;
        assign(o, next);
        if ('color' in next || 'linkColor' in next) colors();
        if ('size' in next) for (var i = 0; i < pts.length; i++) pts[i].r = radius();
        fill();
        if (!raf) draw();
      },
      destroy: function () {
        destroyed = true;
        sync();
        container.removeEventListener('pointermove', onMove);
        container.removeEventListener('pointerleave', onLeave);
        container.removeEventListener('click', onClick);
        if (ro) ro.disconnect(); else root.removeEventListener('resize', resize);
        if (io) io.disconnect();
        if (reduce) {
          if (reduce.removeEventListener) reduce.removeEventListener('change', onMotionPref);
          else if (reduce.removeListener) reduce.removeListener(onMotionPref);
        }
        if (ownCanvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      }
    };
    return api;
  }

  // Mount every element that carries data-network-bg='{...settings...}'.
  function auto() {
    var els = document.querySelectorAll('[data-network-bg]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.networkBackground) continue;
      var opts = {};
      try { opts = JSON.parse(el.getAttribute('data-network-bg') || '{}'); } catch (e) { opts = {}; }
      el.networkBackground = mount(el, opts);
    }
  }

  var NetworkBackground = { mount: mount, auto: auto, defaults: assign({}, DEFAULTS) };
  root.NetworkBackground = NetworkBackground;
  if (typeof module === 'object' && module.exports) module.exports = NetworkBackground;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto);
    else auto();
  }
})(typeof window !== 'undefined' ? window : this);
