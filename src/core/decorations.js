import * as THREE from 'three';
import { CONFIG } from '../config.js';

/*
 * Small glass baubles scattered over the cone. They share the tree's rotation
 * and scale so the golden photo ornaments look like one decoration family
 * instead of props floating in front of the tree.
 */
const TONES = [
  { color: '#ffc96b', weight: 0.34 }, // gold
  { color: '#ffdda0', weight: 0.2 }, // champagne
  { color: '#ff9fb6', weight: 0.2 }, // rose
  { color: '#fff1dc', weight: 0.14 }, // pearl
  { color: '#d83b4e', weight: 0.12 }, // crimson
];

const CUMULATIVE = TONES.reduce((acc, entry) => {
  acc.push((acc.at(-1) || 0) + entry.weight);
  return acc;
}, []);

function pickTone() {
  const roll = Math.random();
  const index = CUMULATIVE.findIndex((weight) => roll <= weight);
  return new THREE.Color(TONES[index === -1 ? 0 : index].color);
}

export function createOrnaments({ count = 40 } = {}) {
  const settings = CONFIG.tree;
  const group = new THREE.Group();
  const items = [];

  for (let i = 0; i < count; i += 1) {
    const t = 0.04 + Math.random() * 0.9;
    const angle = Math.random() * Math.PI * 2;
    const radius = settings.baseRadius * (1 - t) + 0.05 + Math.random() * 0.16;
    items.push({
      t,
      angle,
      radius,
      y: settings.baseY + t * settings.height + (Math.random() - 0.5) * 0.12,
      size: 0.06 + Math.random() * 0.07,
      tone: pickTone(),
    });
  }

  const geometry = new THREE.SphereGeometry(1, 14, 10);
  const material = new THREE.MeshStandardMaterial({
    metalness: 0.58,
    roughness: 0.22,
    emissive: 0x2a1500,
    emissiveIntensity: 0.5,
    transparent: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  items.forEach((item, index) => mesh.setColorAt(index, item.tone));
  mesh.instanceColor.needsUpdate = true;

  group.add(mesh);

  const dummy = new THREE.Object3D();
  const spread = { value: 1 };

  const layout = (centerX, treeScale) => {
    group.position.x = centerX;
    group.scale.setScalar(treeScale);
    items.forEach((item, index) => {
      dummy.position.set(
        Math.cos(item.angle) * item.radius * spread.value,
        item.y,
        Math.sin(item.angle) * item.radius * spread.value,
      );
      dummy.scale.setScalar(item.size);
      dummy.rotation.set(0, item.angle, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    layout(centerX, treeScale, treeSpread = 1) {
      spread.value = treeSpread;
      layout(centerX, treeScale);
    },
    update(rotationY, time) {
      group.rotation.y = rotationY;
      material.emissiveIntensity = 0.46 + Math.sin(time * 0.7) * 0.08;
    },
    /**
     * The little glass baubles only belong to the tree. Once it scatters they
     * would hang in mid-air in the old cone shape, so they dissolve with it.
     */
    setFade(value) {
      const fade = Math.max(0, Math.min(1, value));
      material.opacity = fade;
      group.visible = fade > 0.02;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
      group.clear();
    },
  };
}
