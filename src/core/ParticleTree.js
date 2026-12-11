import * as THREE from 'three';
import { gsap } from 'gsap';
import { CONFIG } from '../config.js';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSizeScale;
  uniform float uMotion;
  uniform float uMorph;
  uniform float uAscii;

  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  attribute float aGlow;
  attribute float aChar;
  attribute vec3 aScatter;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vChar;
  varying float vPhase;

  vec3 rotateY(vec3 p, float angle) {
    float s = sin(angle);
    float c = cos(angle);
    return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  }

  void main() {
    float morph = uMorph;
    vec3 p = mix(position, aScatter, morph);

    // Tree mode: a very light organic sway keeps the cone alive.
    float treeMotion = (1.0 - morph) * uMotion;
    p.x += sin(uTime * 0.52 + p.y * 0.72 + aPhase * 2.0) * 0.035 * treeMotion;
    p.z += cos(uTime * 0.44 + p.y * 0.58 + aPhase * 3.0) * 0.028 * treeMotion;

    // Scatter mode: each particle shears around the cloud and floats freely.
    float spin = morph * (uTime * 0.055 + aPhase * 0.38);
    p = rotateY(p, spin);
    p.x += sin(uTime * 0.33 + aPhase * 6.28318 + p.y * 0.15) * 0.55 * morph * uMotion;
    p.y += cos(uTime * 0.27 + aPhase * 5.0) * 0.35 * morph * uMotion;
    p.z += cos(uTime * 0.29 + aPhase * 4.0) * 0.55 * morph * uMotion;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float twinkle = 0.62 + 0.38 * sin(uTime * (1.05 + aGlow * 1.9) + aPhase * 6.28318);

    vColor = aColor * (0.5 + twinkle * 0.4) * (0.84 + aGlow * 0.96) * (1.0 + morph * 0.16);
    vAlpha = (0.3 + twinkle * 0.36) * (0.68 + aGlow * 0.4) * (1.0 - morph * 0.14);
    vChar = aChar;
    vPhase = aPhase;

    float sizeBoost = 1.0 + morph * 0.24 + uAscii * 1.8;
    gl_PointSize = min(30.0, aSize * uSizeScale * sizeBoost * uPixelRatio * (108.0 / max(2.0, -mvPosition.z)));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uGlyphs;
  uniform float uAscii;
  uniform float uTime;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vChar;
  varying float vPhase;

  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float dist = length(centered);
    if (dist > 0.5) discard;

    float halo = 1.0 - smoothstep(0.03, 0.5, dist);
    float core = 1.0 - smoothstep(0.0, 0.18, dist);
    float dotAlpha = halo * 0.34 + core * 0.9;

    // Characters shimmer between glyphs while the ASCII mode is active.
    float slot = mod(vChar + floor(uTime * 1.55 + vPhase * 7.0), 8.0);
    vec2 cell = vec2(mod(slot, 4.0), floor(slot / 4.0));
    vec2 glyphUv = vec2(
      (cell.x + gl_PointCoord.x) / 4.0,
      (cell.y + (1.0 - gl_PointCoord.y)) / 2.0
    );
    float glyphAlpha = texture2D(uGlyphs, glyphUv).a;
    float asciiSparse = step(0.66, fract(vPhase * 37.17 + 0.21));
    if (uAscii > 0.5 && asciiSparse < 0.5) discard;
    float alpha = mix(dotAlpha, glyphAlpha, uAscii);
    if (alpha < 0.008) discard;

    vec3 asciiColor = vColor * 0.82 + vec3(0.018, 0.006, 0.012);
    vec3 color = mix(vColor, asciiColor, uAscii);
    gl_FragColor = vec4(color, alpha * vAlpha * mix(1.0, 0.72, uAscii));
  }
`;

const GLYPH_CHARS = ['0', '1', '+', '*', '·', '✦', '/', '\\'];

function makeGlyphAtlas() {
  const cell = 64;
  const columns = 4;
  const rows = 2;
  const canvas = document.createElement('canvas');
  canvas.width = cell * columns;
  canvas.height = cell * rows;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 46px "Courier New", "SFMono-Regular", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  GLYPH_CHARS.forEach((character, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    ctx.fillText(
      character,
      column * cell + cell / 2,
      row * cell + cell / 2 + 1,
    );
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/*
 * The reference look is rose quartz rather than warm gold: a dense blush/ivory
 * cone, with one much brighter magenta ribbon spiralling around it. Keeping the
 * accents in the same pink family lets Bloom create the soft, cotton-candy halo.
 */
const TREE_PALETTE = [
  { color: new THREE.Color('#ffa4c1'), weight: 0.3 },
  { color: new THREE.Color('#ffc6d7'), weight: 0.27 },
  { color: new THREE.Color('#ffe8ef'), weight: 0.24 },
  { color: new THREE.Color('#ff7ba5'), weight: 0.07 },
  { color: new THREE.Color('#fff8fb'), weight: 0.12 },
];

const RIBBON_PALETTE = [
  { color: new THREE.Color('#ff5f95'), weight: 0.35 },
  { color: new THREE.Color('#ff7fac'), weight: 0.3 },
  { color: new THREE.Color('#ffb1ca'), weight: 0.22 },
  { color: new THREE.Color('#fff0f6'), weight: 0.13 },
];

const CUMULATIVE_TREE = TREE_PALETTE.reduce((acc, entry) => {
  acc.push((acc.at(-1) || 0) + entry.weight);
  return acc;
}, []);

const CUMULATIVE_RIBBON = RIBBON_PALETTE.reduce((acc, entry) => {
  acc.push((acc.at(-1) || 0) + entry.weight);
  return acc;
}, []);

function pickColor(palette, cumulative) {
  const roll = Math.random();
  const index = cumulative.findIndex((weight) => roll <= weight);
  return palette[index === -1 ? 0 : index].color;
}

/**
 * One Points draw call, two destinations per particle.
 *
 * `position` keeps the tree address and `aScatter` keeps the cloud address.
 * GSAP only animates the single `uMorph` uniform; the vertex shader performs
 * all interpolations on the GPU. The geometry deliberately mixes three point
 * families: a dense body, one thick ribbon, and a small inner fill.
 */
export class ParticleTree {
  constructor({ isMobile = false, count } = {}) {
    this.settings = CONFIG.tree;
    this.isMobile = isMobile;
    this.particleCount = count ?? (isMobile ? 15000 : 30000);
    this.mode = 'tree';
    this.glyphTexture = makeGlyphAtlas();
    this._build();
  }

  _build() {
    const settings = this.settings;
    const particleCount = this.particleCount;
    const positions = new Float32Array(particleCount * 3);
    const scatter = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);
    const sizes = new Float32Array(particleCount);
    const phases = new Float32Array(particleCount);
    const glows = new Float32Array(particleCount);
    const chars = new Float32Array(particleCount);

    const ribbonPoints = Math.floor(particleCount * 0.19);
    const bodyPoints = Math.floor(particleCount * 0.6);
    const fillPoints = particleCount - ribbonPoints - bodyPoints;
    const tau = Math.PI * 2;

    const writeParticle = (
      index,
      t,
      angle,
      radius,
      { color, size, glow = 0, yJitter = 0.08, ripple = 1 } = {},
    ) => {
      const i3 = index * 3;
      const rippleOffset = Math.sin(angle * 2.6 + t * 15.0) * 0.04 * ripple;
      const treeY = settings.baseY + t * settings.height + rippleOffset + (Math.random() - 0.5) * yJitter;

      positions[i3] = Math.cos(angle) * radius;
      positions[i3 + 1] = treeY;
      positions[i3 + 2] = Math.sin(angle) * radius;

      // A loose, slightly flattened sphere. Each particle also gets a small
      // offset from the tree's own height so the cloud has a memory of shape.
      const scatterAngle = Math.random() * tau;
      const scatterRadius = 2.8 + Math.pow(Math.random(), 0.58) * 9.2;
      const scatterY = -5.0 + Math.random() * 14.2 + (treeY / settings.height) * 0.6;
      scatter[i3] = Math.cos(scatterAngle) * scatterRadius;
      scatter[i3 + 1] = scatterY;
      scatter[i3 + 2] = Math.sin(scatterAngle) * scatterRadius * 0.82;

      const ink = color || pickColor(TREE_PALETTE, CUMULATIVE_TREE);
      colors[i3] = ink.r;
      colors[i3 + 1] = ink.g;
      colors[i3 + 2] = ink.b;

      sizes[index] = size ?? 0.24 + Math.random() * 0.44;
      phases[index] = Math.random();
      glows[index] = glow;
      chars[index] = Math.floor(Math.random() * GLYPH_CHARS.length);
    };

    // Dense cone body. Most points sit near the silhouette, with a softer
    // interior so the tree reads as volume rather than a hollow shell.
    for (let i = 0; i < bodyPoints; i += 1) {
      let t = Math.pow(Math.random(), 1.08);
      if (Math.random() < 0.07) t *= 0.18; // flared skirt at the base
      const angle = Math.random() * tau;
      const onSurface = Math.random() < 0.62;
      const radial = onSurface
        ? 1 - Math.pow(Math.random(), 2.4) * 0.11
        : 0.16 + Math.random() * 0.74;
      const radius = settings.baseRadius * (1 - t) * radial + (Math.random() - 0.5) * 0.055;
      const sparkle = Math.random() < 0.015;

      writeParticle(i, t, angle, Math.max(0.03, radius), {
        color: pickColor(TREE_PALETTE, CUMULATIVE_TREE),
        size: sparkle ? 1.4 + Math.random() * 1.2 : 0.38 + Math.random() * 0.72,
        glow: sparkle ? 1 : 0.1 + Math.random() * 0.34,
        yJitter: 0.1,
      });
    }

    // One continuous, deliberately thick magenta ribbon. The extra radial and
    // angular jitter makes it a ribbon of light instead of a hairline helix.
    for (let i = 0; i < ribbonPoints; i += 1) {
      const index = bodyPoints + i;
      const t = Math.pow(Math.random(), 0.98);
      const angle =
        t * settings.turns * 0.9 * tau +
        (Math.random() - 0.5) * 0.38;
      const radius =
        settings.baseRadius * (1 - t) +
        0.015 +
        (Math.random() - 0.5) * 0.5;
      const sparkle = Math.random() < 0.035;

      writeParticle(index, t, angle, Math.max(0.03, radius), {
        color: pickColor(RIBBON_PALETTE, CUMULATIVE_RIBBON),
        size: sparkle ? 1.3 + Math.random() * 1.2 : 0.62 + Math.random() * 0.8,
        glow: sparkle ? 1 : 0.68 + Math.random() * 0.28,
        yJitter: 0.18,
        ripple: 0.55,
      });
    }

    // A quiet inner fill keeps the center from looking see-through.
    for (let i = 0; i < fillPoints; i += 1) {
      const index = bodyPoints + ribbonPoints + i;
      const t = Math.pow(Math.random(), 1.12);
      const angle = Math.random() * tau;
      const radius = settings.baseRadius * (1 - t) * (0.08 + Math.sqrt(Math.random()) * 0.78);

      writeParticle(index, t, angle, Math.max(0.02, radius), {
        color: pickColor(TREE_PALETTE, CUMULATIVE_TREE),
        size: 0.22 + Math.random() * 0.5,
        glow: 0.04 + Math.random() * 0.14,
        yJitter: 0.12,
        ripple: 0.7,
      });
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aScatter', new THREE.BufferAttribute(scatter, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aGlow', new THREE.BufferAttribute(glows, 1));
    geometry.setAttribute('aChar', new THREE.BufferAttribute(chars, 1));

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uSizeScale: { value: 1.18 },
        uMotion: { value: 1 },
        uMorph: { value: 0 },
        uAscii: { value: 0 },
        uGlyphs: { value: this.glyphTexture },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.geometry = geometry;
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;

    this.group = new THREE.Group();
    this.group.add(this.points);
    this._morphTween = null;
  }

  setMode(mode, { animate = true } = {}) {
    const nextMode = mode === 'scatter' ? 'scatter' : 'tree';
    this.mode = nextMode;
    const target = nextMode === 'scatter' ? 1 : 0;
    this._morphTween?.kill();

    if (animate) {
      this._morphTween = gsap.to(this.material.uniforms.uMorph, {
        value: target,
        duration: nextMode === 'scatter' ? 1.9 : 1.65,
        ease: 'power3.inOut',
        overwrite: true,
      });
    } else {
      this.material.uniforms.uMorph.value = target;
    }

    return this.mode;
  }

  toggleScatterMode(options) {
    return this.setMode(this.mode === 'tree' ? 'scatter' : 'tree', options);
  }

  update(time, dt, rotationSpeed = 0) {
    this.material.uniforms.uTime.value = time;
    this.group.rotation.y += rotationSpeed * dt;
  }

  setPixelRatio(value) {
    this.material.uniforms.uPixelRatio.value = Math.min(value, 2);
  }

  setMotion(value) {
    this.material.uniforms.uMotion.value = value;
  }

  setAsciiMode(enabled) {
    const target = enabled ? 1 : 0;
    gsap.to(this.material.uniforms.uAscii, {
      value: target,
      duration: 0.72,
      ease: 'power3.inOut',
      overwrite: true,
    });
  }

  dispose() {
    this._morphTween?.kill();
    this.geometry.dispose();
    this.material.dispose();
    this.glyphTexture.dispose();
  }
}
