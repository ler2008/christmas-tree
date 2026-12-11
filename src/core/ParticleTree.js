import * as THREE from 'three';
import { gsap } from 'gsap';
import { CONFIG } from '../config.js';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSizeScale;
  uniform float uMotion;
  uniform float uMorph;

  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  attribute float aGlow;
  attribute vec3 aScatter;

  varying vec3 vColor;
  varying float vAlpha;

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

    vColor = aColor * (0.5 + twinkle * 0.4) * (0.82 + aGlow * 0.9) * (1.0 + morph * 0.16);
    vAlpha = (0.18 + twinkle * 0.3) * (0.6 + aGlow * 0.4) * (1.0 - morph * 0.14);

    float sizeBoost = 1.0 + morph * 0.24;
    gl_PointSize = min(18.0, aSize * uSizeScale * sizeBoost * uPixelRatio * (108.0 / max(2.0, -mvPosition.z)));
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
    float alpha = (halo * 0.34 + core * 0.9) * vAlpha;

    gl_FragColor = vec4(vColor, alpha);
  }
`;

const PALETTE = [
  { color: new THREE.Color('#ff8fb4'), weight: 0.56 },
  { color: new THREE.Color('#ffb4c8'), weight: 0.18 },
  { color: new THREE.Color('#ffd6a1'), weight: 0.13 },
  { color: new THREE.Color('#fff1e4'), weight: 0.09 },
  { color: new THREE.Color('#ff5f8a'), weight: 0.04 },
];

const CUMULATIVE_WEIGHTS = PALETTE.reduce((acc, entry) => {
  acc.push((acc.at(-1) || 0) + entry.weight);
  return acc;
}, []);

function pickColor() {
  const roll = Math.random();
  const index = CUMULATIVE_WEIGHTS.findIndex((weight) => roll <= weight);
  return PALETTE[index === -1 ? 0 : index].color;
}

/**
 * One Points draw call, two destinations per particle.
 *
 * `position` keeps the tree address and `aScatter` keeps the cloud address.
 * GSAP only animates the single `uMorph` uniform; the vertex shader performs
 * all 14k interpolations on the GPU. That keeps toggling smooth without a CPU
 * loop over the BufferGeometry.
 */
export class ParticleTree {
  constructor({ isMobile = false, count } = {}) {
    this.settings = CONFIG.tree;
    this.isMobile = isMobile;
    this.particleCount = count ?? (isMobile ? 8200 : 14200);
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

    const armPoints = Math.floor(particleCount * 0.76);
    const fillPoints = particleCount - armPoints;
    const perArm = Math.ceil(armPoints / settings.arms);
    const tau = Math.PI * 2;

    const writeParticle = (index, t, angle, radius, isFairy) => {
      const i3 = index * 3;
      const ripple = Math.sin(angle * 2.6 + t * 15.0) * 0.045;
      const yJitter = (Math.random() - 0.5) * 0.075;
      const treeY = settings.baseY + t * settings.height + ripple + yJitter;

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

      const color = pickColor();
      colors[i3] = color.r;
      colors[i3 + 1] = color.g;
      colors[i3 + 2] = color.b;

      const goldChance = Math.random() < 0.16;
      const whiteChance = !goldChance && Math.random() < 0.1;
      let accent = 0;

      if (isFairy) {
        const roll = Math.random();
        const fairyColor =
          roll < 0.55
            ? new THREE.Color('#ffd6a1')
            : roll < 0.8
              ? new THREE.Color('#fff6eb')
              : new THREE.Color('#ff9fba');
        colors[i3] = fairyColor.r;
        colors[i3 + 1] = fairyColor.g;
        colors[i3 + 2] = fairyColor.b;
        accent = 1;
      } else if (goldChance) {
        const gold = new THREE.Color('#ffd6a1');
        colors[i3] = gold.r;
        colors[i3 + 1] = gold.g;
        colors[i3 + 2] = gold.b;
        accent = 0.55;
      } else if (whiteChance) {
        const white = new THREE.Color('#fff6eb');
        colors[i3] = white.r;
        colors[i3 + 1] = white.g;
        colors[i3 + 2] = white.b;
        accent = 0.38;
      }

      sizes[index] = isFairy
        ? 1.35 + Math.random() * 1.45
        : (0.24 + Math.random() * 0.44) * (1 + accent);
      phases[index] = Math.random();
      glows[index] = isFairy ? 1 : Math.max(accent, Math.random() < 0.04 ? 0.4 + Math.random() * 0.3 : 0);
    };

    for (let i = 0; i < armPoints; i += 1) {
      const arm = i % settings.arms;
      const step = Math.floor(i / settings.arms);
      const t = Math.pow((step + Math.random() * 0.92) / perArm, 0.96);
      const angle =
        t * settings.turns * tau +
        (arm / settings.arms) * tau +
        (Math.random() - 0.5) * 0.08;
      const radius =
        settings.baseRadius * (1 - t) +
        0.055 +
        (Math.random() - 0.5) * 0.14;

      writeParticle(i, t, angle, Math.max(0.035, radius), i % 37 === 0);
    }

    for (let i = 0; i < fillPoints; i += 1) {
      const index = armPoints + i;
      const t = Math.pow(Math.random(), 0.8);
      const angle = Math.random() * tau;
      const radius =
        settings.baseRadius *
        (1 - t) *
        (0.28 + Math.sqrt(Math.random()) * 0.66);

      writeParticle(index, t, angle, radius, Math.random() < 0.018);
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
        uSizeScale: { value: 1 },
        uMotion: { value: 1 },
        uMorph: { value: 0 },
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

  dispose() {
    this._morphTween?.kill();
    this.geometry.dispose();
    this.material.dispose();
  }
}
