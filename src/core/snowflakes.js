import * as THREE from 'three';
import { CONFIG } from '../config.js';

/*
 * Snowflakes in two families that share one canvas texture:
 *
 *   createSnowflakes()          big flakes drifting down in front of the tree
 *   createSnowflakeOrnaments()  flat crystal ornaments wedged in the branches
 *
 * They are the "other decoration" the tree needed next to the gold ribbon and
 * the glass baubles, and they read as one material family because both come
 * from the same six-armed drawing.
 */

export function makeSnowflakeTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;
  ctx.translate(center, center);

  // Soft halo: keeps the flake visible when it shrinks to a few pixels.
  const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, center * 0.96);
  halo.addColorStop(0, 'rgba(228, 245, 255, 0.42)');
  halo.addColorStop(0.34, 'rgba(200, 233, 255, 0.13)');
  halo.addColorStop(1, 'rgba(180, 220, 255, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, center, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = 'round';
  const reach = center * 0.8;
  const arms = 6;

  for (let i = 0; i < arms; i += 1) {
    ctx.save();
    ctx.rotate((i / arms) * Math.PI * 2);

    ctx.strokeStyle = 'rgba(240, 250, 255, 0.55)';
    ctx.lineWidth = size * 0.05;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -reach);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.lineWidth = size * 0.016;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -reach);
    ctx.stroke();

    for (let b = 1; b <= 3; b += 1) {
      const at = -reach * (0.3 + b * 0.2);
      const length = reach * (0.32 - b * 0.062);
      for (const dir of [-1, 1]) {
        ctx.save();
        ctx.translate(0, at);
        ctx.rotate((dir * Math.PI) / 3.05);
        ctx.strokeStyle = 'rgba(246, 252, 255, 0.92)';
        ctx.lineWidth = size * 0.013;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -length);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.026, 0, Math.PI * 2);
  ctx.fill();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/* -------------------------------------------------------------------------- */
/*                            drifting big flakes                             */
/* -------------------------------------------------------------------------- */

const flakeVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  attribute float aSize;
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aSpin;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vAngle;

  void main() {
    float travel = mod(position.y - uTime * aSpeed, 22.0);
    vec3 p = vec3(
      position.x + sin(uTime * 0.15 + aPhase * 6.28318) * 0.9,
      travel - 4.2,
      position.z + cos(uTime * 0.1 + aPhase * 5.0) * 0.62
    );

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float edgeFade = smoothstep(0.0, 2.6, travel) * (1.0 - smoothstep(18.0, 22.0, travel));
    vColor = aColor;
    vAlpha = edgeFade * (0.22 + 0.16 * sin(uTime * 0.6 + aPhase * 8.0));
    vAngle = uTime * aSpin + aPhase * 6.28318;

    gl_PointSize = min(36.0, aSize * uPixelRatio * (72.0 / max(4.0, -mvPosition.z)));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const flakeFragment = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vAngle;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float s = sin(vAngle);
    float c = cos(vAngle);
    uv = mat2(c, -s, s, c) * uv + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;

    vec4 tex = texture2D(uMap, uv);
    float alpha = tex.a * vAlpha;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(vColor * (0.58 + tex.rgb * 0.85), alpha);
  }
`;

export function createSnowflakes({ count = 52 } = {}) {
  const texture = makeSnowflakeTexture(256);
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const speeds = new Float32Array(count);
  const phases = new Float32Array(count);
  const spins = new Float32Array(count);

  const tones = [
    new THREE.Color('#f4fbff'),
    new THREE.Color('#e2f2ff'),
    new THREE.Color('#fff4f8'),
  ];

  for (let i = 0; i < count; i += 1) {
    const i3 = i * 3;
    const radius = 2.4 + Math.sqrt(Math.random()) * 11.5;
    const angle = Math.random() * Math.PI * 2;

    positions[i3] = Math.cos(angle) * radius;
    positions[i3 + 1] = Math.random() * 22;
    positions[i3 + 2] = Math.sin(angle) * radius;

    const tone = tones[Math.floor(Math.random() * tones.length)];
    colors[i3] = tone.r;
    colors[i3 + 1] = tone.g;
    colors[i3 + 2] = tone.b;

    sizes[i] = 4.6 + Math.random() * 6.4;
    speeds[i] = 0.22 + Math.random() * 0.4;
    phases[i] = Math.random();
    spins[i] = (Math.random() - 0.5) * 0.5;
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSpin', new THREE.BufferAttribute(spins, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: flakeVertex,
    fragmentShader: flakeFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uMap: { value: texture },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 7;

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
      texture.dispose();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                        snowflake ornaments on the tree                     */
/* -------------------------------------------------------------------------- */

export function createSnowflakeOrnaments({ count = 15 } = {}) {
  const settings = CONFIG.tree;
  const texture = makeSnowflakeTexture(300);
  const group = new THREE.Group();
  const items = [];

  for (let i = 0; i < count; i += 1) {
    const t = 0.12 + Math.random() * 0.78;
    const angle = Math.random() * Math.PI * 2;
    const radius = settings.baseRadius * (1 - t) + 0.14 + Math.random() * 0.12;

    const material = new THREE.SpriteMaterial({
      map: texture,
      color: 0xf0f8ff,
      transparent: true,
      opacity: 0.72 + Math.random() * 0.22,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });

    const sprite = new THREE.Sprite(material);
    const size = 0.46 + Math.random() * 0.34;
    sprite.scale.setScalar(size);
    sprite.renderOrder = 5;
    group.add(sprite);

    items.push({
      sprite,
      material,
      angle,
      radius,
      y: settings.baseY + t * settings.height + (Math.random() - 0.5) * 0.22,
      size,
      spin: (Math.random() - 0.5) * 0.16,
      phase: Math.random() * Math.PI * 2,
      baseOpacity: material.opacity,
    });
  }

  const place = (centerX, treeScale, spread) => {
    group.position.x = centerX;
    group.scale.setScalar(treeScale);
    items.forEach((item) => {
      item.sprite.position.set(
        Math.cos(item.angle) * item.radius * spread,
        item.y,
        Math.sin(item.angle) * item.radius * spread,
      );
      item.sprite.scale.setScalar(item.size);
    });
  };

  let fade = 1;

  return {
    group,
    layout(centerX, treeScale, spread = 1) {
      place(centerX, treeScale, spread);
    },
    update(rotationY, time) {
      group.rotation.y = rotationY;
      items.forEach((item) => {
        item.material.rotation = item.phase + time * item.spin;
        item.material.opacity =
          fade * item.baseOpacity * (0.86 + 0.14 * Math.sin(time * 0.9 + item.phase));
      });
    },
    /** Snowflakes are tree decorations too; they dissolve with the tree. */
    setFade(value) {
      fade = Math.max(0, Math.min(1, value));
      group.visible = fade > 0.02;
    },
    dispose() {
      items.forEach((item) => item.material.dispose());
      texture.dispose();
      group.clear();
    },
  };
}
