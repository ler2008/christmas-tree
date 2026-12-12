import * as THREE from 'three';
import { CONFIG } from '../config.js';

/*
 * A translucent foil band that follows the same helix as the gold garland
 * particles. Particles alone read as glitter; the band gives the eye a
 * continuous ribbon edge, and the particles keep it from looking like a painted
 * stripe. It lives inside the tree group so it rotates with the tree and fades
 * away when the tree scatters.
 */
export function createRibbon({
  turns,
  width = 0.44,
  undulateAmp = 0.07,
  segments = 720,
  rows = 2,
} = {}) {
  const settings = CONFIG.tree;
  const along = segments + 1;
  const across = rows + 1;
  const vertices = along * across;
  const positions = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const indices = new Uint32Array(segments * rows * 6);
  const tau = Math.PI * 2;

  let v = 0;
  for (let i = 0; i < along; i += 1) {
    const tBase = i / segments;
    const undulate =
      Math.sin(tBase * 10.6 + 0.7) * 0.5 + Math.sin(tBase * 4.1 + 2.0) * 0.5;
    const angle = tBase * turns * tau + undulate * undulateAmp;

    for (let j = 0; j < across; j += 1) {
      const band = (j / rows) * 2 - 1;
      const t = THREE.MathUtils.clamp(
        tBase + (band * width * 0.5) / settings.height,
        0,
        1,
      );
      const radius = settings.baseRadius * (1 - t) + 0.055;

      positions[v * 3] = Math.cos(angle) * radius;
      positions[v * 3 + 1] = settings.baseY + t * settings.height;
      positions[v * 3 + 2] = Math.sin(angle) * radius;
      uvs[v * 2] = tBase;
      uvs[v * 2 + 1] = j / rows;
      v += 1;
    }
  }

  let k = 0;
  for (let i = 0; i < segments; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const a = i * across + j;
      const b = (i + 1) * across + j;
      indices[k] = a;
      indices[k + 1] = b;
      indices[k + 2] = a + 1;
      indices[k + 3] = a + 1;
      indices[k + 4] = b;
      indices[k + 5] = b + 1;
      k += 6;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1 },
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
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        float across = vUv.y * 2.0 - 1.0;
        float edge = smoothstep(0.4, 1.0, abs(across));
        float fold = 0.5 + 0.5 * cos(across * 6.28318);
        float shimmer = 0.72 + 0.28 * sin(vUv.x * 120.0 - uTime * 1.6 + across * 4.0);

        vec3 deep = vec3(0.5, 0.22, 0.03);
        vec3 face = vec3(1.0, 0.55, 0.14);
        vec3 lit = vec3(1.0, 0.82, 0.46);
        vec3 color = mix(deep, face, fold * 0.85 + edge * 0.2);
        color = mix(color, lit, edge * 0.55);

        float alpha = (0.045 + fold * 0.06 + edge * 0.17) * shimmer * uOpacity;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  return {
    mesh,
    material,
    update(time) {
      material.uniforms.uTime.value = time;
    },
    setOpacity(value) {
      material.uniforms.uOpacity.value = value;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
