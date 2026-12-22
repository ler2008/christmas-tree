import * as THREE from 'three';

/* -------------------------------------------------------------------------- */
/*                                  backdrop                                  */
/* -------------------------------------------------------------------------- */

export function createBackdrop() {
  const geometry = new THREE.SphereGeometry(68, 40, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vDirection;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }

      void main() {
        float h = vDirection.y * 0.5 + 0.5;
        vec3 bottom = vec3(0.003, 0.002, 0.006);
        vec3 horizon = vec3(0.018, 0.005, 0.012);
        vec3 top = vec3(0.001, 0.001, 0.004);

        vec3 color = mix(bottom, horizon, smoothstep(0.02, 0.42, h));
        color = mix(color, top, smoothstep(0.42, 1.0, h));

        float warmGlow = pow(max(0.0, dot(vDirection, normalize(vec3(0.08, 0.05, 1.0)))), 5.0);
        color += vec3(0.026, 0.008, 0.016) * warmGlow;
        color += vec3(0.018, 0.005, 0.005) * exp(-pow((h - 0.42) * 7.0, 2.0));

        float dither = (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(color + dither, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  return {
    mesh,
    update(time) {
      material.uniforms.uTime.value = time;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                   aurora                                   */
/* -------------------------------------------------------------------------- */

/*
 * A camera-aligned sky layer drawn right after the backdrop. It uses
 * depthTest:false and a low renderOrder, so it always sits behind the tree and
 * never fights the additive particle depth. Three curtains drift sideways at
 * different speeds, each combed into vertical rays and born from a wavy edge
 * just above the horizon.
 */
const auroraVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const auroraFragment = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uOctaves;
  uniform vec3 uColorLow;
  uniform vec3 uColorMid;
  uniform vec3 uColorHigh;
  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  // Octave count is a uniform so phones can run two instead of four.
  float fbm(vec2 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      if (float(i) >= uOctaves) break;
      value += amp * vnoise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return value;
  }

  void main() {
    float t = uTime;
    vec2 uv = vUv;
    float y = uv.y;

    // The whole curtain breathes sideways very slowly.
    float field = fbm(vec2(uv.x * 2.2 + uSeed, y * 0.6 + t * 0.013));
    float drift = field - 0.5;
    float x = uv.x + drift * 0.1 + (y - 0.5) * 0.2;

    // Cheaper for the widths: wobble them off the same noise field instead of
    // paying for three more fbm batches.
    float w1 = 0.075 + 0.05 * (0.5 + 0.5 * sin(uv.x * 21.0 + field * 12.0 + t * 0.05));
    float w2 = 0.12 + 0.08 * (0.5 + 0.5 * sin(uv.x * 13.0 - field * 9.0 + t * 0.04));
    float w3 = 0.07 + 0.05 * (0.5 + 0.5 * sin(uv.x * 27.0 + field * 15.0 - t * 0.06));

    float c1 = exp(-pow((x - 0.17) / w1, 2.0));
    float c2 = exp(-pow((x - 0.52) / w2, 2.0));
    float c3 = exp(-pow((x - 0.85) / w3, 2.0));
    float curtain = c1 * 0.8 + c2 * 1.0 + c3 * 0.7;

    // Vertical combs that shimmer upward through the veil.
    float rays = 0.3 + 0.7 * vnoise(vec2(uv.x * 38.0 + uSeed * 13.0, y * 1.5 + t * 0.05));
    rays *= 0.55 + 0.45 * vnoise(vec2(uv.x * 150.0 - t * 0.045, y * 2.4));

    // Large-scale brightness variation: some stretches of sky glow, others rest.
    float glowVar = 0.45 + 0.55 * smoothstep(0.18, 0.8, vnoise(vec2(uv.x * 1.9 + uSeed * 2.1, t * 0.012)));

    // Born near the horizon, thinning out aloft.
    float bottom = 0.34 + drift * 0.14;
    float rise = smoothstep(bottom, bottom + 0.14, y);
    float fade = 1.0 - smoothstep(0.84, 1.06, y);
    float envelope = rise * fade;

    // Keep the left side (hero lettering) calm.
    float sideMask = mix(0.3, 1.0, smoothstep(0.05, 0.5, uv.x));

    float alpha = curtain * rays * envelope * sideMask * glowVar * uIntensity;
    alpha *= 0.86 + 0.14 * sin(t * 0.3);

    vec3 color = mix(uColorLow, uColorMid, smoothstep(bottom, 0.62, y));
    color = mix(color, uColorHigh, smoothstep(0.62, 1.0, y));
    float hem = exp(-pow((y - bottom) * 8.0, 2.0)) * curtain;
    color += uColorMid * hem * 0.6;

    if (alpha < 0.0015) discard;
    gl_FragColor = vec4(color, alpha * 0.7);
  }
`;

export function createAurora({ intensity = 0.62, octaves = 4 } = {}) {
  const geometry = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    vertexShader: auroraVertex,
    fragmentShader: auroraFragment,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: intensity },
      uOctaves: { value: octaves },
      uSeed: { value: 3.7 },
      uColorLow: { value: new THREE.Color('#0fd694') },
      uColorMid: { value: new THREE.Color('#2fc4cc') },
      uColorHigh: { value: new THREE.Color('#6a4fe0') },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -9;
  mesh.visible = false;

  const offset = new THREE.Vector3();

  return {
    mesh,
    updateCamera(camera) {
      const distance = 30;
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5) * distance;
      mesh.scale.set(halfHeight * camera.aspect * 2.06, halfHeight * 2.06, 1);
      mesh.position.copy(camera.position);
      mesh.quaternion.copy(camera.quaternion);
      offset.set(0, 0, -distance).applyQuaternion(camera.quaternion);
      mesh.position.add(offset);
      mesh.visible = true;
    },
    update(time) {
      material.uniforms.uTime.value = time;
    },
    setIntensity(value) {
      material.uniforms.uIntensity.value = value;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                 background                                 */
/* -------------------------------------------------------------------------- */

const starVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float twinkle = 0.45 + 0.55 * sin(uTime * (0.35 + aPhase * 0.8) + aPhase * 6.28318);
    vColor = aColor;
    vAlpha = (0.18 + twinkle * 0.6) * smoothstep(4.0, 12.0, -mvPosition.z);
    gl_PointSize = aSize * uPixelRatio * (92.0 / max(4.0, -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const starFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float dist = length(centered);
    if (dist > 0.5) discard;
    float glow = 1.0 - smoothstep(0.0, 0.5, dist);
    gl_FragColor = vec4(vColor * (0.7 + glow * 0.8), glow * vAlpha);
  }
`;

export function createStarfield({ count = 1300 } = {}) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  const tones = [
    new THREE.Color('#fff5e6'),
    new THREE.Color('#ffc4d2'),
    new THREE.Color('#ffd0e0'),
    new THREE.Color('#e8e1ff'),
  ];

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    const radius = 24 + Math.random() * 34;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);

    positions[i3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i3 + 1] = radius * Math.cos(phi) * 0.78 + 3.0;
    positions[i3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

    const tone = tones[Math.floor(Math.random() * tones.length)];
    const intensity = 0.55 + Math.random() * 0.55;
    colors[i3] = tone.r * intensity;
    colors[i3 + 1] = tone.g * intensity;
    colors[i3 + 2] = tone.b * intensity;

    sizes[i] = 0.65 + Math.random() * 1.8;
    phases[i] = Math.random();
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: starVertex,
    fragmentShader: starFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  return {
    points,
    update(time) {
      material.uniforms.uTime.value = time;
    },
    setPixelRatio(value) {
      material.uniforms.uPixelRatio.value = Math.min(value, 2);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                    haze                                    */
/* -------------------------------------------------------------------------- */

function makeGlowTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;

  const radial = ctx.createRadialGradient(center, center, 0, center, center, center);
  radial.addColorStop(0, 'rgba(255, 228, 198, 0.65)');
  radial.addColorStop(0.14, 'rgba(255, 172, 175, 0.32)');
  radial.addColorStop(0.38, 'rgba(255, 112, 143, 0.12)');
  radial.addColorStop(0.7, 'rgba(255, 90, 126, 0.025)');
  radial.addColorStop(1, 'rgba(255, 90, 126, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  ctx.globalCompositeOperation = 'lighter';
  const horizontal = ctx.createLinearGradient(0, center, size, center);
  horizontal.addColorStop(0, 'rgba(255, 220, 190, 0)');
  horizontal.addColorStop(0.38, 'rgba(255, 220, 190, 0.04)');
  horizontal.addColorStop(0.5, 'rgba(255, 235, 210, 0.35)');
  horizontal.addColorStop(0.62, 'rgba(255, 220, 190, 0.04)');
  horizontal.addColorStop(1, 'rgba(255, 220, 190, 0)');
  ctx.fillStyle = horizontal;
  ctx.fillRect(0, center - 1.4, size, 2.8);

  const vertical = ctx.createLinearGradient(center, 0, center, size);
  vertical.addColorStop(0, 'rgba(255, 225, 195, 0)');
  vertical.addColorStop(0.38, 'rgba(255, 225, 195, 0.05)');
  vertical.addColorStop(0.5, 'rgba(255, 240, 215, 0.28)');
  vertical.addColorStop(0.62, 'rgba(255, 225, 195, 0.05)');
  vertical.addColorStop(1, 'rgba(255, 225, 195, 0)');
  ctx.fillStyle = vertical;
  ctx.fillRect(center - 1.2, 0, 2.4, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createHaze() {
  const glowTexture = makeGlowTexture();
  const group = new THREE.Group();

  const haloMaterial = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xffb7c2,
    transparent: true,
    opacity: 0.13,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.set(22, 19, 1);
  halo.position.set(0, 1.3, -8.5);
  halo.renderOrder = 0;
  group.add(halo);

  const beamGeometry = new THREE.PlaneGeometry(6.6, 17);
  const beamMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color('#ff85ad') },
      uColorB: { value: new THREE.Color('#ffc4d8') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      void main() {
        float x = abs(vUv.x - 0.5) * 2.0;
        float vertical = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
        float body = exp(-x * x * 5.0) * vertical;
        float pulse = 0.78 + 0.22 * sin(uTime * 0.34 + vUv.y * 6.0);
        vec3 color = mix(uColorA, uColorB, vUv.y);
        gl_FragColor = vec4(color, body * 0.072 * pulse);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.position.set(0, 1.3, -4.2);
  beam.renderOrder = 0;
  group.add(beam);

  return {
    group,
    update(time) {
      haloMaterial.opacity = 0.11 + Math.sin(time * 0.28) * 0.014;
      beamMaterial.uniforms.uTime.value = time;
    },
    dispose() {
      glowTexture.dispose();
      haloMaterial.dispose();
      beamGeometry.dispose();
      beamMaterial.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                  tree star                                 */
/* -------------------------------------------------------------------------- */

function createStarShape(outer = 0.68, inner = 0.27) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

export function createStar() {
  const group = new THREE.Group();
  const glowTexture = makeGlowTexture();

  const starMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.42, 1.0, 0.46),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    side: THREE.DoubleSide,
  });

  const geometry = new THREE.ExtrudeGeometry(createStarShape(), {
    depth: 0.07,
    bevelEnabled: true,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    bevelSegments: 2,
    steps: 1,
  });
  geometry.center();

  const mesh = new THREE.Mesh(geometry, starMaterial);
  mesh.scale.setScalar(0.94);
  mesh.renderOrder = 4;
  group.add(mesh);

  const haloMaterial = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xffd2a0,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const halo = new THREE.Sprite(haloMaterial);
  halo.scale.set(2.95, 2.95, 1);
  halo.renderOrder = 3;
  group.add(halo);

  const coreMaterial = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xfff8e7,
    transparent: true,
    opacity: 0.66,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const core = new THREE.Sprite(coreMaterial);
  core.scale.set(1.05, 1.05, 1);
  core.renderOrder = 5;
  group.add(core);

  const light = new THREE.PointLight(0xffc48c, 22, 20, 2);
  light.position.set(0, 0, 0.3);
  group.add(light);

  return {
    group,
    update(time, reducedMotion = false) {
      const pulse = reducedMotion ? 1 : 1 + Math.sin(time * 1.15) * 0.035;
      group.scale.setScalar(pulse);
      mesh.rotation.z = Math.sin(time * 0.22) * 0.06;
      haloMaterial.rotation = time * 0.025;
      haloMaterial.opacity = 0.48 + Math.sin(time * 0.72) * 0.04;
      coreMaterial.opacity = 0.6 + Math.sin(time * 1.3) * 0.05;
    },
    dispose() {
      geometry.dispose();
      starMaterial.dispose();
      glowTexture.dispose();
      haloMaterial.dispose();
      coreMaterial.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                    snow                                    */
/* -------------------------------------------------------------------------- */

const snowVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aSpeed;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float travel = mod(position.y - uTime * aSpeed, 20.0);
    vec3 p = vec3(
      position.x + sin(uTime * 0.19 + aPhase * 6.28318) * 0.7,
      travel - 3.2,
      position.z + cos(uTime * 0.13 + aPhase * 5.0) * 0.48
    );

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float edgeFade = smoothstep(0.0, 2.2, travel) * (1.0 - smoothstep(16.5, 20.0, travel));
    float shimmer = 0.6 + 0.4 * sin(uTime * 0.8 + aPhase * 8.0);
    vColor = aColor;
    vAlpha = edgeFade * (0.12 + shimmer * 0.2);
    gl_PointSize = min(7.0, aSize * uPixelRatio * (42.0 / max(3.0, -mvPosition.z)));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const snowFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float dist = length(centered);
    if (dist > 0.5) discard;
    float alpha = (1.0 - smoothstep(0.02, 0.5, dist)) * vAlpha;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

export function createSnow({ count = 1300 } = {}) {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);

  const tones = [
    new THREE.Color('#fff8f0'),
    new THREE.Color('#ffd5df'),
    new THREE.Color('#ffe4ee'),
  ];

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    const radius = Math.sqrt(Math.random()) * 15;
    const angle = Math.random() * Math.PI * 2;

    positions[i3] = Math.cos(angle) * radius;
    positions[i3 + 1] = Math.random() * 20;
    positions[i3 + 2] = Math.sin(angle) * radius;

    const tone = tones[Math.floor(Math.random() * tones.length)];
    colors[i3] = tone.r;
    colors[i3 + 1] = tone.g;
    colors[i3 + 2] = tone.b;

    sizes[i] = 0.9 + Math.random() * 2.5;
    speeds[i] = 0.34 + Math.random() * 0.72;
    phases[i] = Math.random();
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: snowVertex,
    fragmentShader: snowFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 6;

  return {
    points,
    update(time) {
      material.uniforms.uTime.value = time;
    },
    setPixelRatio(value) {
      material.uniforms.uPixelRatio.value = Math.min(value, 2);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                               ground glow                                  */
/* -------------------------------------------------------------------------- */

const bokehVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.14 + aPhase * 6.0) * 0.18;
    p.z += cos(uTime * 0.11 + aPhase * 5.0) * 0.14;
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float twinkle = 0.48 + 0.52 * sin(uTime * 0.6 + aPhase * 6.28318);
    vColor = aColor;
    vAlpha = (0.09 + twinkle * 0.25) * (1.0 - smoothstep(9.0, 28.0, -mvPosition.z));
    gl_PointSize = min(22.0, aSize * uPixelRatio * (92.0 / max(3.0, -mvPosition.z)));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const bokehFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float dist = length(centered);
    if (dist > 0.5) discard;
    float disc = 1.0 - smoothstep(0.36, 0.5, dist);
    float rim = (1.0 - smoothstep(0.34, 0.5, dist)) * smoothstep(0.08, 0.34, dist);
    float alpha = (disc * 0.3 + rim * 0.28) * vAlpha;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

export function createGroundGlow() {
  const group = new THREE.Group();
  const planeGeometry = new THREE.PlaneGeometry(29, 29);
  const planeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color('#ff7fa9') },
      uColorB: { value: new THREE.Color('#ffc0d7') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float radial = length(p * vec2(1.0, 1.24));
        float core = exp(-radial * radial * 5.2);
        float ring = exp(-pow((radial - 0.4) * 7.5, 2.0));
        float ripple = 0.82 + 0.18 * sin(uTime * 0.46 + radial * 12.0);
        vec3 color = mix(uColorA, uColorB, smoothstep(0.0, 0.74, radial));
        float alpha = (core * 0.13 + ring * 0.055) * ripple;
        gl_FragColor = vec4(color * (0.6 + core * 1.1), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const plane = new THREE.Mesh(planeGeometry, planeMaterial);
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = -3.04;
  plane.renderOrder = 1;
  group.add(plane);

  const bokehCount = 155;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(bokehCount * 3);
  const colors = new Float32Array(bokehCount * 3);
  const sizes = new Float32Array(bokehCount);
  const phases = new Float32Array(bokehCount);
  const tones = [
    new THREE.Color('#ffb1c2'),
    new THREE.Color('#ffc0d2'),
    new THREE.Color('#fff2dd'),
  ];

  for (let i = 0; i < bokehCount; i += 1) {
    const i3 = i * 3;
    const radius = 0.6 + Math.sqrt(Math.random()) * 8;
    const angle = Math.random() * Math.PI * 2;
    positions[i3] = Math.cos(angle) * radius;
    positions[i3 + 1] = -2.98 + Math.random() * 0.18;
    positions[i3 + 2] = Math.sin(angle) * radius;

    const tone = tones[Math.floor(Math.random() * tones.length)];
    colors[i3] = tone.r;
    colors[i3 + 1] = tone.g;
    colors[i3 + 2] = tone.b;

    sizes[i] = 2 + Math.random() * 6;
    phases[i] = Math.random();
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const bokehMaterial = new THREE.ShaderMaterial({
    vertexShader: bokehVertex,
    fragmentShader: bokehFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const bokeh = new THREE.Points(geometry, bokehMaterial);
  bokeh.frustumCulled = false;
  bokeh.renderOrder = 1;
  group.add(bokeh);

  return {
    group,
    update(time) {
      planeMaterial.uniforms.uTime.value = time;
      bokehMaterial.uniforms.uTime.value = time;
    },
    setPixelRatio(value) {
      bokehMaterial.uniforms.uPixelRatio.value = Math.min(value, 2);
    },
    dispose() {
      planeGeometry.dispose();
      planeMaterial.dispose();
      geometry.dispose();
      bokehMaterial.dispose();
    },
  };
}
