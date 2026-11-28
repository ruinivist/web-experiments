(function () {
  "use strict";

  const DEFAULT_WIND_PCT = 60;
  const DEFAULT_LOD_PCT = 30;
  const ASSET_KEYS = ["left", "mid-left", "bottom-left", "top-right"];
  const DEFAULT_ASPECT = 1200 / 896;
  const STORAGE_WIND_KEY = "canopy:windPct";
  const STORAGE_LOD_KEY = "canopy:lodPct";

  // 11 planes across 3 optical depth tiers: far (4) -> mid (4) -> near (3)
  const LAYER_SPECS = [
    // Tier 1: Far background LOD
    { id: "left-far", tier: "far", key: "left", anchor: [0.0, 0.85], hasTopCrop: 1, hasBottomCrop: 0, depth: 0.22, depthScale: 0.42, phase: 1.7 },
    { id: "mid-left-far", tier: "far", key: "mid-left", anchor: [0.0, 0.7], hasTopCrop: 0, hasBottomCrop: 0, depth: 0.22, depthScale: 0.38, phase: 2.5 },
    { id: "bl-far", tier: "far", key: "bottom-left", anchor: [0.0, 0.85], hasTopCrop: 0, hasBottomCrop: 1, depth: 0.22, depthScale: 0.42, phase: 3.2 },
    { id: "tr-far", tier: "far", key: "top-right", anchor: [1.0, 0.15], hasTopCrop: 1, hasBottomCrop: 0, depth: 0.22, depthScale: 0.42, phase: 4.1 },
    // Tier 2: Mid focal plane
    { id: "mid-left-main", tier: "mid", key: "mid-left", anchor: [0.0, 0.7], hasTopCrop: 0, hasBottomCrop: 0, depth: 0.88, depthScale: 0.86, phase: 0.9 },
    { id: "left-main", tier: "mid", key: "left", anchor: [0.0, 0.85], hasTopCrop: 1, hasBottomCrop: 0, depth: 0.88, depthScale: 1.0, phase: 0.0 },
    { id: "bl-main", tier: "mid", key: "bottom-left", anchor: [0.0, 0.85], hasTopCrop: 0, hasBottomCrop: 1, depth: 0.88, depthScale: 0.98, phase: 1.3 },
    { id: "tr-main", tier: "mid", key: "top-right", anchor: [1.0, 0.15], hasTopCrop: 1, hasBottomCrop: 0, depth: 0.88, depthScale: 1.0, phase: 2.1 },
    // Tier 3: Near foreground plane
    { id: "left-near", tier: "near", key: "left", anchor: [0.0, 0.85], hasTopCrop: 1, hasBottomCrop: 0, depth: 1.45, depthScale: 1.18, phase: 0.5 },
    { id: "bl-near", tier: "near", key: "bottom-left", anchor: [0.0, 0.85], hasTopCrop: 0, hasBottomCrop: 1, depth: 1.45, depthScale: 1.18, phase: 2.0 },
    { id: "tr-near", tier: "near", key: "top-right", anchor: [1.0, 0.15], hasTopCrop: 1, hasBottomCrop: 0, depth: 1.45, depthScale: 1.18, phase: 3.4 }
  ];

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function readStoredPct(key, fallback) {
    try {
      const raw = window.sessionStorage.getItem(key);
      if (raw === null) return fallback;
      const n = Number(raw);
      return Number.isFinite(n) ? clamp(Math.round(n), 0, 100) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStoredPct(key, val) {
    try {
      window.sessionStorage.setItem(key, String(val));
    } catch {
      // Ignore storage errors under restricted environments
    }
  }

  function computeWindTarget(pct) {
    const s = clamp(pct / 100, 0, 1);
    return {
      gustSpeed: 0.24 + 0.58 * s,
      gustAmp: 11.5 * Math.pow(s, 1.35),
      flutterFreq: 1.5 + 2.2 * s,
      flutterAmp: 1.55 * Math.pow(s, 1.5)
    };
  }

  function computeLodProfile(pct) {
    const f = clamp(pct / 100, 0, 1);

    const nearBlur = Math.max(0, (f - 0.34) / 0.66) * 8.5;
    const nearOpacity = 0.96 - Math.max(0, (f - 0.45) / 0.55) * 0.22;
    const nearBrightness = 0.84 - (nearBlur / 8.5) * 0.16;

    const midBlur = Math.max(0, Math.abs(f - 0.45) - 0.17) * 5.5;
    const midOpacity = 1 - (midBlur / 2.2) * 0.08;
    const midBrightness = 1 - (midBlur / 2.2) * 0.14;

    const farFactor = 1 - Math.exp(-Math.pow(Math.abs(f - 0.72) / 0.45, 1.35));
    const farBlur = 1.2 + farFactor * 5.0;
    const farOpacity = 0.84 - (farBlur / 6.2) * 0.16;
    const farBrightness = 0.56 - (farBlur / 6.2) * 0.14;
    const farSaturate = 0.86 - (farBlur / 6.2) * 0.18;

    const closePull = Math.max(0, (0.22 - f) / 0.22);
    const copyBlur = closePull * 0.6;
    const copyOpacity = 1 - closePull * 0.24;
    const copyShadowAlpha = Math.max(0, (f - 0.55) / 0.45) * 0.38;

    return {
      far: { blur: farBlur, opacity: farOpacity, brightness: farBrightness, saturate: farSaturate },
      mid: { blur: midBlur, opacity: midOpacity, brightness: midBrightness, saturate: 1.0 },
      near: { blur: nearBlur, opacity: nearOpacity, brightness: nearBrightness, saturate: 0.96 },
      copy: { blur: copyBlur, opacity: copyOpacity, shadowAlpha: copyShadowAlpha }
    };
  }

  function scaleRectAroundOrigin(x, y, w, h, ox, oy, scale) {
    return {
      x: x - ox * (scale - 1) * w,
      y: y - oy * (scale - 1) * h,
      w: w * scale,
      h: h * scale
    };
  }

  function computeLayerRect(spec, vw, vh, aspect, isPortrait1024, isMobile720) {
    let top = null;
    let bottom = null;
    let left = null;
    let right = null;
    let w = null;
    let h = null;
    let scale = 1.0;
    let ox = 0;
    let oy = 0;

    switch (spec.id) {
      case "left-far":
        top = Math.min(-0.01 * vh, -12);
        left = -0.032 * vw;
        h = 0.74 * vh;
        if (isPortrait1024) { h = null; w = 0.62 * vw; left = -0.19 * vw; }
        if (isMobile720) { h = Math.min(0.56 * vh, 0.78 * vw); left = -0.27 * vw; }
        break;
      case "mid-left-far":
        top = 0.245 * vh;
        left = -0.035 * vw;
        h = 0.72 * vh;
        if (isPortrait1024) { h = null; w = 0.58 * vw; left = -0.18 * vw; }
        if (isMobile720) { h = Math.min(0.5 * vh, 0.72 * vw); top = 0.25 * vh; left = -0.1 * vw; }
        break;
      case "bl-far":
        bottom = Math.min(-0.015 * vh, -14);
        left = -0.062 * vw;
        h = 0.7 * vh;
        if (isPortrait1024) { h = null; w = 0.58 * vw; left = -0.26 * vw; }
        if (isMobile720) { h = Math.min(0.52 * vh, 0.74 * vw); left = -0.34 * vw; }
        break;
      case "tr-far":
        top = Math.min(-0.025 * vh, -16);
        right = -0.265 * vw;
        h = 0.63 * vh;
        if (isPortrait1024) { h = null; w = 0.56 * vw; right = -0.25 * vw; }
        if (isMobile720) { h = Math.min(0.43 * vh, 0.64 * vw); top = Math.min(-0.025 * vh, -14); right = -0.38 * vw; }
        break;
      case "left-main":
        top = Math.min(-0.035 * vh, -26);
        left = -0.06 * vw;
        h = 0.78 * vh;
        if (isPortrait1024) { h = null; w = 0.66 * vw; left = -0.24 * vw; }
        if (isMobile720) { h = Math.min(0.6 * vh, 0.84 * vw); left = -0.32 * vw; }
        break;
      case "mid-left-main":
        top = 0.22 * vh;
        left = -0.07 * vw;
        h = 0.76 * vh;
        if (isMobile720) { h = Math.min(0.54 * vh, 0.76 * vw); top = 0.23 * vh; left = -0.14 * vw; }
        break;
      case "bl-main":
        bottom = Math.min(-0.045 * vh, -28);
        left = -0.1 * vw;
        h = 0.74 * vh;
        if (isPortrait1024) { h = null; w = 0.62 * vw; left = -0.32 * vw; }
        if (isMobile720) { h = Math.min(0.56 * vh, 0.78 * vw); left = -0.4 * vw; }
        break;
      case "tr-main":
        top = Math.min(-0.06 * vh, -30);
        right = -0.3 * vw;
        h = 0.66 * vh;
        if (isPortrait1024) { h = null; w = 0.6 * vw; right = -0.3 * vw; }
        if (isMobile720) { h = Math.min(0.46 * vh, 0.68 * vw); top = Math.min(-0.05 * vh, -26); right = -0.44 * vw; }
        break;
      case "left-near":
        top = Math.min(-0.07 * vh, -46);
        left = -0.175 * vw;
        h = 0.78 * vh;
        scale = isMobile720 ? 1.22 : 1.28;
        ox = 0.06;
        oy = 0.24;
        if (isPortrait1024) { h = null; w = 0.66 * vw; left = -0.32 * vw; }
        if (isMobile720) { h = Math.min(0.56 * vh, 0.8 * vw); left = -0.5 * vw; top = Math.min(-0.08 * vh, -44); }
        break;
      case "bl-near":
        bottom = Math.min(-0.085 * vh, -52);
        left = -0.185 * vw;
        h = 0.74 * vh;
        scale = isMobile720 ? 1.22 : 1.28;
        ox = 0.08;
        oy = 0.92;
        if (isPortrait1024) { h = null; w = 0.62 * vw; left = -0.39 * vw; }
        if (isMobile720) { h = Math.min(0.52 * vh, 0.74 * vw); left = -0.55 * vw; bottom = Math.min(-0.1 * vh, -58); }
        break;
      case "tr-near":
        top = Math.min(-0.115 * vh, -64);
        right = -0.355 * vw;
        h = 0.66 * vh;
        scale = isMobile720 ? 1.22 : 1.28;
        ox = 0.84;
        oy = 0.12;
        if (isPortrait1024) { h = null; w = 0.6 * vw; right = -0.36 * vw; }
        if (isMobile720) { h = Math.min(0.44 * vh, 0.66 * vw); right = -0.52 * vw; top = Math.min(-0.1 * vh, -52); }
        break;
    }

    if (w === null && h !== null) {
      w = h * aspect;
    } else if (h === null && w !== null) {
      h = w / aspect;
    }

    const x = left !== null ? left : vw - right - w;
    const y = top !== null ? top : vh - bottom - h;
    return scale !== 1.0 ? scaleRectAroundOrigin(x, y, w, h, ox, oy, scale) : { x, y, w, h };
  }

  const VERT_SRC = `#version 300 es
precision highp float;

in vec2 aPos;

uniform vec2 uResolution;
uniform vec4 uRect;
uniform vec2 uParallax;

out vec2 vUv;
out vec2 vScreenUv;

void main() {
  vec2 px = uRect.xy + uParallax + aPos * uRect.zw;
  vec2 ndc = (px / uResolution) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vUv = aPos;
  vScreenUv = px / uResolution;
}`;

  const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
in vec2 vScreenUv;

uniform sampler2D uTex;
uniform vec2 uLayerSize;
uniform float uLayerAspect;
uniform vec2 uAnchor;
uniform float uHasTopCrop;
uniform float uHasBottomCrop;
uniform float uLayerPhase;
uniform float uDepthScale;
uniform float uBrightness;
uniform float uSaturate;
uniform float uOpacity;
uniform float uBlurPx;

uniform float uGustPhase;
uniform float uGustAmp;
uniform float uFlutterPhase;
uniform float uFlutterAmp;
uniform float uMotionScale;

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec4 sampleBlurred(vec2 uv) {
  if (uBlurPx <= 0.05) {
    return texture(uTex, uv);
  }
  float lod = clamp(log2(1.0 + uBlurPx * 0.45), 0.0, 2.2);
  vec2 radiusUv = (uBlurPx * 1.15) / max(uLayerSize, vec2(1.0));
  vec4 acc = textureLod(uTex, uv, lod);
  float wSum = 1.0;

  // 12-tap Vogel spiral disc bokeh over premultiplied RGBA
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 12.0);
    float theta = fi * 2.39996323;
    vec2 offset = vec2(cos(theta), sin(theta)) * r * radiusUv;
    acc += textureLod(uTex, clamp(uv + offset, 0.0, 1.0), lod);
    wSum += 1.0;
  }
  return acc / wSum;
}

void main() {
  vec2 sampleUv = vUv;

  if (uMotionScale > 0.001) {
    vec2 toTip = (vUv - uAnchor) * vec2(uLayerAspect, 1.0);
    float dist = length(toTip);
    vec2 radialDir = dist > 0.0001 ? toTip / dist : vec2(0.0);

    float normDist = clamp(dist / 1.18, 0.0, 1.0);
    float branchFlex = pow(normDist, 1.35);
    float tipWeight = pow(smoothstep(0.18, 1.18, dist), 1.45);

    float xBorderLock = (uAnchor.x < 0.5)
      ? smoothstep(0.0, 0.075, vUv.x)
      : smoothstep(1.0, 0.925, vUv.x);

    float waveCoord = dot(vScreenUv, vec2(2.8, 1.85)) - uGustPhase + uLayerPhase;
    float n1 = noise2D(vScreenUv * 3.1 - vec2(uGustPhase * 0.42, uGustPhase * 0.26) + uLayerPhase);
    float n2 = noise2D(vScreenUv * 6.3 - vec2(uGustPhase * 0.68, -uGustPhase * 0.34) + uLayerPhase * 1.7);
    float gustEnvelope = 0.52 + 0.48 * sin(waveCoord * 0.62 + n1 * 2.1);
    float swell = sin(waveCoord + n1 * 1.75) * 0.68 + sin(waveCoord * 1.67 + n2 * 1.35) * 0.32;

    vec2 windDir = normalize(vec2(0.88, 0.36));
    float tangentSign = (uAnchor.x < 0.5) ? 1.0 : -1.0;
    vec2 tangentDir = vec2(-radialDir.y, radialDir.x) * tangentSign;

    vec2 gustDisp = (
      windDir * (swell * gustEnvelope)
      + tangentDir * (swell * 0.28)
      + vec2(0.0, (n2 - 0.5) * 0.42)
    ) * uGustAmp * branchFlex * uDepthScale;

    float flutterCarrier = 0.42 + 0.58 * gustEnvelope;
    float fNoise = noise2D(vUv * 13.5 + vec2(uFlutterPhase * 0.28, uFlutterPhase * 0.19) + uLayerPhase);
    float fx = sin(uFlutterPhase + vUv.x * 23.0 + vUv.y * 16.0 + fNoise * 5.2);
    float fy = cos(uFlutterPhase * 1.19 - vUv.x * 18.0 + vUv.y * 22.0 + fNoise * 4.6);
    vec2 flutterDisp = vec2(fx, fy * 0.78) * uFlutterAmp * flutterCarrier * tipWeight * uDepthScale;

    vec2 totalDispPx = (gustDisp + flutterDisp) * uMotionScale;
    totalDispPx.x *= xBorderLock;

    if (uHasTopCrop > 0.5 && totalDispPx.y > 0.0) {
      totalDispPx.y *= smoothstep(0.0, 0.18, vUv.y);
    }
    if (uHasBottomCrop > 0.5 && totalDispPx.y < 0.0) {
      totalDispPx.y *= smoothstep(1.0, 0.82, vUv.y);
    }

    sampleUv = vUv - (totalDispPx / max(uLayerSize, vec2(1.0)));
  }

  if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) {
    fragColor = vec4(0.0);
    return;
  }

  vec4 tex = sampleBlurred(sampleUv);
  if (tex.a <= 0.0005) {
    fragColor = vec4(0.0);
    return;
  }

  vec3 rgb = tex.rgb / tex.a;
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma), rgb, uSaturate);
  rgb = clamp(rgb * uBrightness, 0.0, 1.0);
  float outA = tex.a * uOpacity;
  fragColor = vec4(rgb * outA, outA);
}`;

  const motionQuery = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  const portraitQuery = window.matchMedia && window.matchMedia("(max-width: 1024px) and (orientation: portrait)");
  const mobileQuery = window.matchMedia && window.matchMedia("(max-width: 720px)");
  let reducedMotion = motionQuery ? motionQuery.matches : false;

  const contentBox = document.getElementById("content-box");
  const canvasHooks = [];
  const themeName = (document.body && document.body.dataset.theme) || "summer";
  const rootStyle = document.documentElement.style;

  let windPct = readStoredPct(STORAGE_WIND_KEY, DEFAULT_WIND_PCT);
  let lodPct = readStoredPct(STORAGE_LOD_KEY, DEFAULT_LOD_PCT);
  let isRackFocused = false;
  let currentEffectiveLod = lodPct;

  const initialWind = computeWindTarget(windPct);
  const windState = {
    gustSpeed: initialWind.gustSpeed,
    gustAmp: initialWind.gustAmp,
    flutterFreq: initialWind.flutterFreq,
    flutterAmp: initialWind.flutterAmp,
    gustPhase: 0,
    flutterPhase: 0
  };

  let targetMX = 0;
  let targetMY = 0;
  let curMX = 0;
  let curMY = 0;

  let vw = window.innerWidth || 1;
  let vh = window.innerHeight || 1;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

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

  function applyCopyLodStyles(copy) {
    rootStyle.setProperty("--copy-filter", "blur(" + copy.blur.toFixed(2) + "px)");
    rootStyle.setProperty("--copy-opacity", copy.opacity.toFixed(2));
    rootStyle.setProperty(
      "--copy-shadow",
      copy.shadowAlpha > 0.01 ? "0 2px 20px rgba(4, 12, 42, " + copy.shadowAlpha.toFixed(2) + ")" : "none"
    );
  }

  function createControls() {
    const bar = document.createElement("aside");
    bar.className = "canopy-controls";
    bar.setAttribute("aria-label", "Wind and optical depth controls");

    function makeSlider(id, labelText, initialVal, onInput) {
      const wrap = document.createElement("label");
      wrap.className = "canopy-slider-wrap";
      wrap.setAttribute("for", id);

      const label = document.createElement("span");
      label.className = "canopy-slider-label";
      label.textContent = labelText;

      const input = document.createElement("input");
      input.type = "range";
      input.id = id;
      input.className = "canopy-slider";
      input.min = "0";
      input.max = "100";
      input.step = "1";
      input.value = String(initialVal);

      const valueEl = document.createElement("span");
      valueEl.className = "canopy-slider-value";
      valueEl.id = id + "-value";
      valueEl.textContent = initialVal + "%";

      input.addEventListener("input", function () {
        const next = clamp(Math.round(Number(input.value) || 0), 0, 100);
        valueEl.textContent = next + "%";
        onInput(next);
      });

      wrap.append(label, input, valueEl);
      return wrap;
    }

    let scrubTimer = null;
    const windSliderWrap = makeSlider("canopy-wind-slider", "Wind", windPct, function (next) {
      windPct = next;
      writeStoredPct(STORAGE_WIND_KEY, next);
      if (reducedMotion) renderStaticFrame();
    });

    const lodSliderWrap = makeSlider("canopy-lod-slider", "LOD", lodPct, function (next) {
      lodPct = next;
      currentEffectiveLod = isRackFocused ? Math.max(lodPct, 88) : lodPct;
      writeStoredPct(STORAGE_LOD_KEY, next);
      document.body.classList.add("is-scrubbing");
      applyCopyLodStyles(computeLodProfile(currentEffectiveLod).copy);
      if (reducedMotion) renderStaticFrame();
      if (scrubTimer !== null) window.clearTimeout(scrubTimer);
      scrubTimer = window.setTimeout(function () {
        document.body.classList.remove("is-scrubbing");
      }, 120);
    });

    const divider = document.createElement("span");
    divider.className = "canopy-control-divider";
    divider.setAttribute("aria-hidden", "true");

    bar.append(windSliderWrap, divider, lodSliderWrap);
    document.body.appendChild(bar);
  }

  function createWebGLRenderer(targetCanvas) {
    let gl;
    try {
      gl = targetCanvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        powerPreference: "high-performance"
      });
    } catch {
      return null;
    }
    if (!gl) return null;

    function compile(type, src) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    }

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const aPosLoc = gl.getAttribLocation(program, "aPos");
    gl.enableVertexAttribArray(aPosLoc);
    gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const u = {
      resolution: gl.getUniformLocation(program, "uResolution"),
      rect: gl.getUniformLocation(program, "uRect"),
      parallax: gl.getUniformLocation(program, "uParallax"),
      tex: gl.getUniformLocation(program, "uTex"),
      layerSize: gl.getUniformLocation(program, "uLayerSize"),
      layerAspect: gl.getUniformLocation(program, "uLayerAspect"),
      anchor: gl.getUniformLocation(program, "uAnchor"),
      hasTopCrop: gl.getUniformLocation(program, "uHasTopCrop"),
      hasBottomCrop: gl.getUniformLocation(program, "uHasBottomCrop"),
      layerPhase: gl.getUniformLocation(program, "uLayerPhase"),
      depthScale: gl.getUniformLocation(program, "uDepthScale"),
      brightness: gl.getUniformLocation(program, "uBrightness"),
      saturate: gl.getUniformLocation(program, "uSaturate"),
      opacity: gl.getUniformLocation(program, "uOpacity"),
      blurPx: gl.getUniformLocation(program, "uBlurPx"),
      gustPhase: gl.getUniformLocation(program, "uGustPhase"),
      gustAmp: gl.getUniformLocation(program, "uGustAmp"),
      flutterPhase: gl.getUniformLocation(program, "uFlutterPhase"),
      flutterAmp: gl.getUniformLocation(program, "uFlutterAmp"),
      motionScale: gl.getUniformLocation(program, "uMotionScale")
    };

    return {
      uploadTexture: function (img) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
      },
      resize: function (widthPx, heightPx) {
        gl.viewport(0, 0, widthPx, heightPx);
      },
      render: function (bundle, motionScale, lodProfile) {
        if (gl.isContextLost()) return;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (!bundle || !bundle.ready) return;

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(program);
        gl.bindVertexArray(vao);

        const isPortrait1024 = portraitQuery ? portraitQuery.matches : vw <= 1024 && vh >= vw;
        const isMobile720 = mobileQuery ? mobileQuery.matches : vw <= 720;
        const vpScale = Math.max(0.56, Math.min(1.15, Math.min(vw, vh) / 860));

        gl.uniform2f(u.resolution, vw, vh);
        gl.uniform1i(u.tex, 0);
        gl.uniform1f(u.gustPhase, windState.gustPhase);
        gl.uniform1f(u.gustAmp, windState.gustAmp * vpScale);
        gl.uniform1f(u.flutterPhase, windState.flutterPhase);
        gl.uniform1f(u.flutterAmp, windState.flutterAmp * vpScale);
        gl.uniform1f(u.motionScale, motionScale);

        for (let i = 0; i < LAYER_SPECS.length; i++) {
          const spec = LAYER_SPECS[i];
          const entry = bundle.items[spec.key];
          if (!entry || !entry.texture) continue;

          const tierStyle = lodProfile[spec.tier];
          const rect = computeLayerRect(spec, vw, vh, entry.aspect, isPortrait1024, isMobile720);
          const px = reducedMotion ? 0 : -curMX * 6.0 * spec.depth;
          const py = reducedMotion ? 0 : -curMY * 3.5 * spec.depth;

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, entry.texture);

          gl.uniform4f(u.rect, rect.x, rect.y, rect.w, rect.h);
          gl.uniform2f(u.parallax, px, py);
          gl.uniform2f(u.layerSize, rect.w, rect.h);
          gl.uniform1f(u.layerAspect, rect.w / Math.max(1, rect.h));
          gl.uniform2f(u.anchor, spec.anchor[0], spec.anchor[1]);
          gl.uniform1f(u.hasTopCrop, spec.hasTopCrop);
          gl.uniform1f(u.hasBottomCrop, spec.hasBottomCrop);
          gl.uniform1f(u.layerPhase, spec.phase);
          gl.uniform1f(u.depthScale, spec.depthScale);
          gl.uniform1f(u.brightness, tierStyle.brightness);
          gl.uniform1f(u.saturate, tierStyle.saturate);
          gl.uniform1f(u.opacity, tierStyle.opacity);
          gl.uniform1f(u.blurPx, tierStyle.blur);

          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        gl.bindVertexArray(null);
      }
    };
  }

  function createFallback2DRenderer(targetCanvas) {
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return null;

    return {
      uploadTexture: function () {
        return true;
      },
      resize: function () {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      render: function (bundle, motionScale, lodProfile) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vw, vh);
        if (!bundle || !bundle.ready) return;

        const isPortrait1024 = portraitQuery ? portraitQuery.matches : vw <= 1024 && vh >= vw;
        const isMobile720 = mobileQuery ? mobileQuery.matches : vw <= 720;

        for (let i = 0; i < LAYER_SPECS.length; i++) {
          const spec = LAYER_SPECS[i];
          const entry = bundle.items[spec.key];
          if (!entry || !entry.img) continue;

          const tierStyle = lodProfile[spec.tier];
          const rect = computeLayerRect(spec, vw, vh, entry.aspect, isPortrait1024, isMobile720);
          const ax = rect.x + spec.anchor[0] * rect.w;
          const ay = rect.y + spec.anchor[1] * rect.h;

          ctx.save();
          ctx.globalAlpha = tierStyle.opacity;
          if ("filter" in ctx) {
            ctx.filter =
              "blur(" + tierStyle.blur.toFixed(1) + "px) brightness(" +
              tierStyle.brightness.toFixed(2) + ") saturate(" + tierStyle.saturate.toFixed(2) + ")";
          }

          const px = reducedMotion ? 0 : -curMX * 6.0 * spec.depth;
          const py = reducedMotion ? 0 : -curMY * 3.5 * spec.depth;

          if (motionScale > 0) {
            const wave = Math.sin(windState.gustPhase - spec.phase) * 0.72 +
              Math.sin(windState.gustPhase * 1.63 + spec.phase * 1.4) * 0.28;
            const ampScale = (windState.gustAmp / 11.5) * spec.depthScale * motionScale;
            const rotRad = ((wave * 0.68 * ampScale) * Math.PI) / 180;
            const shiftX = px + wave * 3.4 * ampScale;
            const shiftY = py + Math.cos(windState.gustPhase * 0.8 + spec.phase) * 1.5 * ampScale;

            ctx.translate(ax + shiftX, ay + shiftY);
            ctx.rotate(rotRad);
            ctx.translate(-ax, -ay);
          } else if (!reducedMotion) {
            ctx.translate(px, py);
          }

          ctx.drawImage(entry.img, rect.x, rect.y, rect.w, rect.h);
          ctx.restore();
        }
      }
    };
  }

  // Mount unified WebGL2 stage inside .canopy-stage (replacing legacy DOM layers if needed)
  let stage = document.querySelector(".canopy-stage");
  if (!stage) {
    stage = document.createElement("div");
    stage.className = "canopy-stage";
    stage.setAttribute("aria-hidden", "true");
    document.body.appendChild(stage);
  }

  let canvas = stage.querySelector("#canopy-webgl-canvas");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.id = "canopy-webgl-canvas";
    canvas.className = "canopy-webgl-canvas";
    stage.appendChild(canvas);
  }

  let renderer = createWebGLRenderer(canvas);
  if (!renderer) {
    const fallbackCanvas = document.createElement("canvas");
    fallbackCanvas.id = canvas.id;
    fallbackCanvas.className = canvas.className;
    stage.replaceChild(fallbackCanvas, canvas);
    canvas = fallbackCanvas;
    renderer = createFallback2DRenderer(canvas);
  }

  const bundle = { ready: false, items: {} };
  let loadedCount = 0;

  function loadAssets() {
    for (let i = 0; i < ASSET_KEYS.length; i++) {
      const key = ASSET_KEYS[i];
      const img = new Image();
      img.decoding = "async";
      img.onload = function () {
        const aspect = img.naturalWidth && img.naturalHeight
          ? img.naturalWidth / img.naturalHeight
          : DEFAULT_ASPECT;
        const texture = renderer ? renderer.uploadTexture(img) : null;
        bundle.items[key] = { img: img, texture: texture, aspect: aspect };
        loadedCount++;
        if (loadedCount === ASSET_KEYS.length) {
          bundle.ready = true;
          if (reducedMotion) renderStaticFrame();
        }
      };
      img.src = "./assets/" + themeName + "/" + key + ".webp";
    }
  }

  function updateLayoutSize() {
    const rect = stage.getBoundingClientRect();
    vw = Math.max(1, rect.width || window.innerWidth || 1);
    vh = Math.max(1, rect.height || window.innerHeight || 1);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.max(1, Math.round(vw * dpr));
    canvas.height = Math.max(1, Math.round(vh * dpr));
    if (renderer) renderer.resize(canvas.width, canvas.height);
  }

  function renderStaticFrame() {
    const lodProfile = computeLodProfile(currentEffectiveLod);
    applyCopyLodStyles(lodProfile.copy);
    if (renderer) {
      renderer.render(bundle, 0.0, lodProfile);
    }
    if (contentBox) contentBox.style.transform = "";
    for (let i = 0; i < canvasHooks.length; i++) {
      canvasHooks[i].onReset();
    }
  }

  function resetPointer() {
    targetMX = 0;
    targetMY = 0;
  }

  window.addEventListener("pointermove", function (e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    targetMX = clamp((e.clientX / Math.max(1, vw) - 0.5) * 2, -1, 1);
    targetMY = clamp((e.clientY / Math.max(1, vh) - 0.5) * 2, -1, 1);
  }, { passive: true });

  document.documentElement.addEventListener("pointerleave", resetPointer);
  window.addEventListener("blur", resetPointer);

  if (contentBox) {
    let isHovered = false;
    let isFocused = false;
    function syncRackFocus() {
      isRackFocused = isHovered || isFocused;
      if (reducedMotion) {
        currentEffectiveLod = isRackFocused ? Math.max(lodPct, 88) : lodPct;
        renderStaticFrame();
      }
    }
    contentBox.addEventListener("pointerenter", function (e) {
      if (e.pointerType === "touch") return;
      isHovered = true;
      syncRackFocus();
    });
    contentBox.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "touch") return;
      isHovered = false;
      syncRackFocus();
    });
    contentBox.addEventListener("focusin", function () {
      isFocused = true;
      syncRackFocus();
    });
    contentBox.addEventListener("focusout", function (e) {
      if (!contentBox.contains(e.relatedTarget)) {
        isFocused = false;
        syncRackFocus();
      }
    });
  }

  let rafId = null;
  const startTime = performance.now();
  let lastTime = startTime;

  function tick(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) * 0.001));
    lastTime = now;
    const t = (now - startTime) * 0.001;

    const ease = 1 - Math.exp(-2.8 * dt);
    curMX += (targetMX - curMX) * ease;
    curMY += (targetMY - curMY) * ease;

    const targetWind = computeWindTarget(windPct);
    const windEase = 1 - Math.exp(-3.6 * dt);
    windState.gustSpeed += (targetWind.gustSpeed - windState.gustSpeed) * windEase;
    windState.gustAmp += (targetWind.gustAmp - windState.gustAmp) * windEase;
    windState.flutterFreq += (targetWind.flutterFreq - windState.flutterFreq) * windEase;
    windState.flutterAmp += (targetWind.flutterAmp - windState.flutterAmp) * windEase;
    windState.gustPhase += dt * windState.gustSpeed;
    windState.flutterPhase += dt * windState.flutterFreq;

    const targetLod = isRackFocused ? Math.max(lodPct, 88) : lodPct;
    currentEffectiveLod += (targetLod - currentEffectiveLod) * (1 - Math.exp(-5.0 * dt));
    const lodProfile = computeLodProfile(currentEffectiveLod);
    applyCopyLodStyles(lodProfile.copy);

    if (renderer) {
      renderer.render(bundle, windPct > 0 ? 1.0 : 0.0, lodProfile);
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
      currentEffectiveLod = isRackFocused ? Math.max(lodPct, 88) : lodPct;
      renderStaticFrame();
    } else if (rafId === null) {
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function mountCanvas(canvasOrId, drawFn, onResetFn) {
    const target = typeof canvasOrId === "string"
      ? document.getElementById(canvasOrId)
      : canvasOrId;
    const ctx = target && target.getContext ? target.getContext("2d") : null;
    if (!target || !ctx || typeof drawFn !== "function") return;

    let cvw = window.innerWidth;
    let cvh = window.innerHeight;

    function reset() {
      drawFn(ctx, cvw, cvh, 0, 0, 0);
      if (typeof onResetFn === "function") onResetFn();
    }

    function resize() {
      const cdpr = Math.min(window.devicePixelRatio || 1, 2);
      cvw = window.innerWidth;
      cvh = window.innerHeight;
      target.width = Math.floor(cvw * cdpr);
      target.height = Math.floor(cvh * cdpr);
      ctx.setTransform(cdpr, 0, 0, cdpr, 0, 0);
      if (reducedMotion) reset();
    }

    resize();
    window.addEventListener("resize", resize);
    canvasHooks.push({
      onFrame: function (t, mx, my) {
        drawFn(ctx, cvw, cvh, t, mx, my);
      },
      onReset: reset
    });

    if (reducedMotion) {
      reset();
    } else {
      drawFn(ctx, cvw, cvh, (performance.now() - startTime) * 0.001, curMX, curMY);
    }
  }

  window.Canopy = {
    rand: mulberry32,
    mountCanvas: mountCanvas
  };

  if (canvas) {
    canvas.addEventListener("webglcontextlost", function (e) {
      e.preventDefault();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    });
    canvas.addEventListener("webglcontextrestored", function () {
      renderer = createWebGLRenderer(canvas);
      updateLayoutSize();
      bundle.ready = false;
      loadedCount = 0;
      loadAssets();
      if (!reducedMotion && rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    });
  }

  window.addEventListener("resize", function () {
    updateLayoutSize();
    if (reducedMotion) renderStaticFrame();
  });

  if (motionQuery && motionQuery.addEventListener) {
    motionQuery.addEventListener("change", function (e) {
      syncMotionPreference(e.matches);
    });
  }

  window.addEventListener("beforeunload", function () {
    if (rafId !== null) window.cancelAnimationFrame(rafId);
  });

  createControls();
  updateLayoutSize();
  applyCopyLodStyles(computeLodProfile(currentEffectiveLod).copy);
  loadAssets();
  syncMotionPreference(reducedMotion);
})();
