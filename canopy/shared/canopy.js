(function () {
  const motionQuery = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  let reducedMotion = motionQuery ? motionQuery.matches : false;

  const layers = Array.from(document.querySelectorAll(".foliage-layer")).map((el) => ({
    el,
    depth: parseFloat(el.dataset.depth || "1"),
    swayX: parseFloat(el.dataset.swayX || "5"),
    swayY: parseFloat(el.dataset.swayY || "3"),
    swayRot: parseFloat(el.dataset.swayRot || "1"),
    speed: parseFloat(el.dataset.speed || "0.6"),
    phase: parseFloat(el.dataset.phase || "0")
  }));

  const contentBox = document.getElementById("content-box");
  const canvasHooks = [];

  // Smooth pointer parallax state (normalized -1..1)
  let targetMX = 0;
  let targetMY = 0;
  let curMX = 0;
  let curMY = 0;

  function resetPointer() {
    targetMX = 0;
    targetMY = 0;
  }

  window.addEventListener("pointermove", function (e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    targetMX = Math.max(-1, Math.min(1, (e.clientX / vw - 0.5) * 2));
    targetMY = Math.max(-1, Math.min(1, (e.clientY / vh - 0.5) * 2));
  }, { passive: true });

  document.documentElement.addEventListener("pointerleave", resetPointer);
  window.addEventListener("blur", resetPointer);

  let rafId = null;
  const startTime = performance.now();
  let lastTime = startTime;

  function tick(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) * 0.001));
    lastTime = now;
    const t = (now - startTime) * 0.001;

    // Frame-rate-independent smoothing (~0.045 at 60Hz)
    const ease = 1 - Math.exp(-2.8 * dt);
    curMX += (targetMX - curMX) * ease;
    curMY += (targetMY - curMY) * ease;

    const maxShiftX = 10;
    const maxShiftY = 6;

    for (let i = 0; i < layers.length; i++) {
      const L = layers[i];
      // Two-harmonic sine breeze so the sway feels natural rather than mechanical
      const w1 = t * L.speed + L.phase;
      const w2 = t * (L.speed * 0.61) + L.phase * 1.7;
      const breeze = Math.sin(w1) * 0.72 + Math.sin(w2) * 0.28;
      const lift = Math.cos(w1 * 0.85) * 0.65 + Math.sin(w2 * 1.15) * 0.35;

      const px = -curMX * maxShiftX * L.depth;
      const py = -curMY * maxShiftY * L.depth;

      const x = px + breeze * L.swayX;
      const y = py + lift * L.swayY;
      const rot = breeze * L.swayRot;

      L.el.style.transform =
        "translate3d(" + x.toFixed(2) + "px, " + y.toFixed(2) + "px, 0) rotate(" + rot.toFixed(3) + "deg)";
    }

    if (contentBox) {
      const cx = curMX * 2.8;
      const cy = curMY * 1.8;
      contentBox.style.transform =
        "translate3d(" + cx.toFixed(2) + "px, " + cy.toFixed(2) + "px, 0)";
    }

    for (let i = 0; i < canvasHooks.length; i++) {
      canvasHooks[i].onFrame(t, curMX, curMY);
    }

    rafId = window.requestAnimationFrame(tick);
  }

  function syncMotionPreference(isReduced) {
    reducedMotion = isReduced;
    if (reducedMotion) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      layers.forEach((L) => { L.el.style.transform = ""; });
      if (contentBox) contentBox.style.transform = "";
      for (let i = 0; i < canvasHooks.length; i++) {
        canvasHooks[i].onReset();
      }
    } else if (rafId === null) {
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function mountCanvas(canvasOrId, drawFn, onResetFn) {
    const canvas = typeof canvasOrId === "string"
      ? document.getElementById(canvasOrId)
      : canvasOrId;
    const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    if (!canvas || !ctx || typeof drawFn !== "function") return;

    let vw = window.innerWidth;
    let vh = window.innerHeight;

    function reset() {
      drawFn(ctx, vw, vh, 0, 0, 0);
      if (typeof onResetFn === "function") onResetFn();
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      vw = window.innerWidth;
      vh = window.innerHeight;
      canvas.width = Math.floor(vw * dpr);
      canvas.height = Math.floor(vh * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reducedMotion) reset();
    }

    resize();
    window.addEventListener("resize", resize);
    canvasHooks.push({
      onFrame: function (t, mx, my) {
        drawFn(ctx, vw, vh, t, mx, my);
      },
      onReset: reset
    });

    if (reducedMotion) {
      reset();
    } else {
      drawFn(ctx, vw, vh, (performance.now() - startTime) * 0.001, curMX, curMY);
    }
  }

  window.Canopy = {
    rand: mulberry32,
    mountCanvas: mountCanvas
  };

  if (motionQuery && motionQuery.addEventListener) {
    motionQuery.addEventListener("change", function (e) {
      syncMotionPreference(e.matches);
    });
  }
  syncMotionPreference(reducedMotion);

  window.addEventListener("beforeunload", function () {
    if (rafId !== null) window.cancelAnimationFrame(rafId);
  });
})();
