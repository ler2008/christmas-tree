import * as THREE from 'three';
import { gsap } from 'gsap';
import { CONFIG } from '../config.js';
import { createRibbon } from './ribbon.js';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSizeScale;
  uniform float uMotion;
  uniform float uMorph;
  uniform float uSpin;
  uniform float uFade;

  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  attribute float aGlow;
  attribute vec3 aScatter;

  varying vec3 vColor;
  varying float vAlpha;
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
    // The spin rate lives in a uniform because the photo baubles have to orbit
    // at exactly the same speed to read as part of the same cloud.
    float spin = morph * (uTime * uSpin + aPhase * 0.38);
    p = rotateY(p, spin);
    p.x += sin(uTime * 0.46 + aPhase * 6.28318 + p.y * 0.15) * 0.55 * morph * uMotion;
    p.y += cos(uTime * 0.38 + aPhase * 5.0) * 0.35 * morph * uMotion;
    p.z += cos(uTime * 0.41 + aPhase * 4.0) * 0.55 * morph * uMotion;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float twinkle = 0.62 + 0.38 * sin(uTime * (1.05 + aGlow * 1.9) + aPhase * 6.28318);

    vColor = aColor * (0.51 + twinkle * 0.4) * (0.85 + aGlow * 0.96) * (1.0 + morph * 0.16);
    vAlpha = (0.31 + twinkle * 0.37) * (0.69 + aGlow * 0.4) * (1.0 - morph * 0.14) * uFade;
    vPhase = aPhase;

    float sizeBoost = 1.0 + morph * 0.24;
    gl_PointSize = min(30.0, aSize * uSizeScale * sizeBoost * uPixelRatio * (108.0 / max(2.0, -mvPosition.z)));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float dist = length(centered);
    if (dist > 0.5) discard;

    float halo = 1.0 - smoothstep(0.03, 0.5, dist);
    float core = 1.0 - smoothstep(0.0, 0.18, dist);
    float alpha = halo * 0.36 + core * 0.92;
    if (alpha < 0.008) discard;

    gl_FragColor = vec4(vColor, alpha * vAlpha);
  }
`;

/*
 * The tree keeps its rose-quartz body, but the spiral becomes a champagne-gold
 * garland and every fifth bead is a warm bulb. That is what makes the golden
 * photo baubles read as part of the tree instead of floating next to it.
 */
const TREE_PALETTE = [
  { color: new THREE.Color('#ffa4c1'), weight: 0.27 },
  { color: new THREE.Color('#ffc6d7'), weight: 0.25 },
  { color: new THREE.Color('#ffe8ef'), weight: 0.22 },
  { color: new THREE.Color('#ff7ba5'), weight: 0.07 },
  { color: new THREE.Color('#fff8fb'), weight: 0.12 },
  { color: new THREE.Color('#ffd9a0'), weight: 0.07 },
];

// Three tints sampled across the ribbon's width: a deep foil in the folds, a
// warm face, and a near-white lit edge. Blending them across the band is what
// makes the strip read as metal instead of a single flat gold line.
const RIBBON_CORE = new THREE.Color('#dc7a1c');
const RIBBON_FACE = new THREE.Color('#f6ab48');
const RIBBON_HILITE = new THREE.Color('#ffdf9c');

const BULB_COLOR = new THREE.Color('#fff4d6');

const CUMULATIVE_TREE = TREE_PALETTE.reduce((acc, entry) => {
  acc.push((acc.at(-1) || 0) + entry.weight);
  return acc;
}, []);

const clamp = THREE.MathUtils.clamp;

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
 * families: a dense body, one thick garland, and a small inner fill.
 */
export class ParticleTree {
  constructor({ isMobile = false, count } = {}) {
    this.settings = CONFIG.tree;
    this.isMobile = isMobile;
    this.particleCount = count ?? (isMobile ? 15000 : 30000);
    this.mode = 'tree';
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

    const ribbonPoints = Math.floor(particleCount * 0.2);
    const bodyPoints = Math.floor(particleCount * 0.64);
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
    };

    // Dense cone body. Most points sit near the silhouette, with a softer
    // interior so the tree reads as volume rather than a hollow shell. The
    // height is sampled area-first (density ~ sqrt(1 - t)): a uniform sample
    // piles the same number of points into the small crown radius as into the
    // wide skirt, which washes the tip out.
    const sampleHeight = (power = 1.6) => 1 - Math.pow(1 - Math.random(), 1 / power);

    for (let i = 0; i < bodyPoints; i += 1) {
      let t = sampleHeight();
      if (Math.random() < 0.07) t *= 0.18; // flared skirt at the base
      const angle = Math.random() * tau;
      const onSurface = Math.random() < 0.62;
      const radial = onSurface
        ? 1 - Math.pow(Math.random(), 2.4) * 0.11
        : 0.16 + Math.random() * 0.74;
      const radius = settings.baseRadius * (1 - t) * radial + (Math.random() - 0.5) * 0.055;
      const sparkle = Math.random() < 0.02;

      writeParticle(i, t, angle, Math.max(0.03, radius), {
        color: pickColor(TREE_PALETTE, CUMULATIVE_TREE),
        size: sparkle ? 1.45 + Math.random() * 1.2 : 0.4 + Math.random() * 0.68,
        glow: sparkle ? 1 : 0.1 + Math.random() * 0.34,
        yJitter: 0.1,
      });
    }

    // One continuous champagne ribbon. The band is sampled *across* the cone
    // surface — vertical offsets that follow the cone's slope — so it reads as
    // a strip of foil wrapping the tree rather than a dotted spiral. A slow
    // undulation lets the ribbon ride over the branch layers instead of
    // cutting through them, and every fifth bead is still a warm bulb.
    const ribbonWidth = 0.66;
    for (let i = 0; i < ribbonPoints; i += 1) {
      const index = bodyPoints + i;
      const tBase = sampleHeight(1.5);
      const band = (Math.random() - 0.5) * 2; // -1 .. 1 across the band
      const edge = Math.abs(band);
      const t = clamp(tBase + (band * ribbonWidth * 0.5) / settings.height, 0, 1);

      const undulate =
        Math.sin(tBase * 10.6 + 0.7) * 0.5 + Math.sin(tBase * 4.1 + 2.0) * 0.5;
      const angle =
        tBase * settings.turns * 0.94 * tau + undulate * 0.07 + (Math.random() - 0.5) * 0.05;
      const radius =
        settings.baseRadius * (1 - t) +
        0.055 +
        undulate * 0.03 +
        (Math.random() - 0.5) * 0.035;

      const face = edge > 0.55 ? RIBBON_HILITE : RIBBON_FACE;
      const ink = new THREE.Color().copy(RIBBON_CORE).lerp(face, 0.16 + edge * 0.52);
      const bulb = Math.random() < 0.05;
      const sparkle = !bulb && Math.random() < 0.035;

      writeParticle(index, t, angle, Math.max(0.03, radius), {
        color: bulb ? BULB_COLOR : ink,
        size: bulb
          ? 1.0 + Math.random() * 0.55
          : sparkle
            ? 0.95 + Math.random() * 0.5
            : 0.48 + Math.random() * 0.4,
        glow: bulb ? 0.82 : sparkle ? 0.8 : 0.32 + edge * 0.14 + Math.random() * 0.05,
        yJitter: 0.03,
        ripple: 0.35,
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
        size: 0.26 + Math.random() * 0.52,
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

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uSizeScale: { value: 1.04 },
        uMotion: { value: 1 },
        uMorph: { value: 0 },
        uSpin: { value: 0.105 },
        uFade: { value: 1 },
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

    this.ribbon = createRibbon({
      turns: settings.turns * 0.94,
      width: ribbonWidth,
      undulateAmp: 0.07,
    });

    this.group = new THREE.Group();
    this.group.add(this.points, this.ribbon.mesh);
    this._morphTween = null;
  }

  get morph() {
    return this.material.uniforms.uMorph.value;
  }

  /**
   * The cloud's own spin for a particle phase, matching the vertex shader. The
   * photo baubles call this so they turn with the star dust instead of floating
   * next to it.
   */
  cloudSpin(time, phase = 0) {
    return time * this.material.uniforms.uSpin.value + phase * 0.38;
  }

  setMode(mode, { animate = true } = {}) {
    const nextMode = mode === 'scatter' ? 'scatter' : 'tree';
    this.mode = nextMode;
    const target = nextMode === 'scatter' ? 1 : 0;
    const duration = nextMode === 'scatter' ? 1.9 : 1.65;
    this._morphTween?.kill();

    if (animate) {
      this._morphTween = gsap.to(this.material.uniforms.uMorph, {
        value: target,
        duration,
        ease: 'power3.inOut',
        overwrite: true,
      });
      gsap.to(this.ribbon.material.uniforms.uOpacity, {
        value: 1 - target,
        duration,
        ease: 'power3.inOut',
        overwrite: true,
      });
    } else {
      this.material.uniforms.uMorph.value = target;
      this.ribbon.setOpacity(1 - target);
    }

    return this.mode;
  }

  toggleScatterMode(options) {
    return this.setMode(this.mode === 'tree' ? 'scatter' : 'tree', options);
  }

  update(time, dt, rotationSpeed = 0) {
    this.material.uniforms.uTime.value = time;
    this.ribbon.update(time);
    this.group.rotation.y += rotationSpeed * dt;
  }

  setPixelRatio(value) {
    this.material.uniforms.uPixelRatio.value = Math.min(value, 2);
  }

  /** Dim the dust while the photo wall is in front of it. */
  setFade(value) {
    this.material.uniforms.uFade.value = Math.max(0, Math.min(1, value));
  }

  setMotion(value) {
    this.material.uniforms.uMotion.value = value;
  }

  dispose() {
    this._morphTween?.kill();
    gsap.killTweensOf(this.ribbon.material.uniforms.uOpacity);
    this.geometry.dispose();
    this.material.dispose();
    this.ribbon.dispose();
  }
}
