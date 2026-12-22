import * as THREE from 'three';
import { gsap } from 'gsap';
import { CONFIG } from '../config.js';
import {
  PINCH_FLIP_DISTANCE,
  WALL,
  cloudAnchors,
  cloudFit,
  pinchFlip,
  ringDelta,
  wallPose,
} from './gallery-layout.js';
import { remapAim } from './aim.js';

const PHOTO_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROUNDED_BOX = /* glsl */ `
  float roundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }
`;

const FRAME_FRAGMENT = /* glsl */ `
  uniform vec2 uSize;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSelected;
  varying vec2 vUv;

  ${ROUNDED_BOX}

  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    float d = roundedBox(p, uSize * 0.5 - 0.025, 0.085);
    float line = 1.0 - smoothstep(0.0, 0.032, abs(d));
    float glow = exp(-abs(d) * 18.0);
    float angle = atan(p.y, p.x);
    vec3 rose = vec3(1.0, 0.32, 0.52);
    vec3 gold = vec3(1.0, 0.76, 0.4);
    vec3 color = mix(rose, gold, 0.5 + 0.5 * sin(angle * 1.35 + uTime * 0.3));
    float pulse = 0.78 + 0.22 * sin(uTime * 1.15 + vUv.y * 4.0);
    float alpha = (line * 0.78 + glow * 0.18) * uOpacity * pulse * (0.5 + uSelected * 0.75);
    gl_FragColor = vec4(color * (1.0 + uSelected * 0.75), alpha);
  }
`;

const PHOTO_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uSize;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSelected;
  varying vec2 vUv;

  ${ROUNDED_BOX}

  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    float d = roundedBox(p, uSize * 0.5 - 0.018, 0.07);
    if (d > 0.0) discard;

    vec3 color = texture2D(uMap, vUv).rgb;
    float vignette = 1.0 - smoothstep(0.3, 0.82, length((vUv - 0.5) * vec2(1.0, 1.08)));
    color = color * (0.92 + vignette * 0.16) * 1.06 + vec3(0.006, 0.004, 0.005);

    float sweep = sin((vUv.x * 0.8 + vUv.y * 0.45) * 3.14159 - uTime * 0.3);
    float glint = smoothstep(0.92, 1.0, sweep) * 0.065;
    color += vec3(1.0, 0.7, 0.55) * glint * (0.3 + uSelected * 0.8);

    gl_FragColor = vec4(color, uOpacity);
  }
`;

// Up to 20 baubles hang on the cone. Slots are grouped into height bands with
// staggered angles so neighbouring balls keep ~1.2 units of clearance on
// desktop and ~0.95 on mobile (an orb is ~0.9 wide including its gold rim).
// The order is interleaved down the tree so that the first few photos (the
// demo set) are already spread from crown to skirt instead of stacked on top.
const DESKTOP_SLOTS = [
  { angle: -1.6, y: 4.0, scale: 0.85 },
  { angle: 1.15, y: 2.95, scale: 0.88 },
  { angle: -1.05, y: 1.85, scale: 0.9 },
  { angle: 1.5, y: 0.7, scale: 0.92 },
  { angle: -0.9, y: 4.95, scale: 0.82 },
  { angle: 2.3, y: -0.8, scale: 0.94 },
  { angle: 0.55, y: 4.0, scale: 0.85 },
  { angle: -2.3, y: 2.95, scale: 0.88 },
  { angle: 1.95, y: 1.85, scale: 0.9 },
  { angle: 0.4, y: 5.75, scale: 0.8 },
  { angle: 1.9, y: 4.95, scale: 0.82 },
  { angle: -1.9, y: -0.8, scale: 0.94 },
  { angle: 2.55, y: 4.0, scale: 0.85 },
  { angle: -0.4, y: 2.95, scale: 0.88 },
  { angle: 0.75, y: 1.85, scale: 0.9 },
  { angle: -0.6, y: 0.7, scale: 0.92 },
  { angle: 0.2, y: -0.8, scale: 0.94 },
  { angle: 2.2, y: 2.95, scale: 0.88 },
  { angle: 2.9, y: 1.85, scale: 0.9 },
  { angle: -2.6, y: 0.7, scale: 0.92 },
];

const MOBILE_SLOTS = [
  { angle: -1.5, y: 3.45, scale: 0.82 },
  { angle: 1.2, y: 2.55, scale: 0.84 },
  { angle: -1.0, y: 1.55, scale: 0.86 },
  { angle: 1.45, y: 0.5, scale: 0.88 },
  { angle: -0.85, y: 4.25, scale: 0.8 },
  { angle: 2.25, y: -0.9, scale: 0.9 },
  { angle: 0.35, y: 3.45, scale: 0.82 },
  { angle: -2.35, y: 2.55, scale: 0.84 },
  { angle: 2.95, y: 1.55, scale: 0.86 },
  { angle: 0.5, y: 5.0, scale: 0.78 },
  { angle: 1.85, y: 4.25, scale: 0.8 },
  { angle: -1.85, y: -0.9, scale: 0.9 },
  { angle: 2.6, y: 3.45, scale: 0.82 },
  { angle: -0.35, y: 2.55, scale: 0.84 },
  { angle: 0.7, y: 1.55, scale: 0.86 },
  { angle: -0.55, y: 0.5, scale: 0.88 },
  { angle: 0.15, y: -0.9, scale: 0.9 },
  { angle: 2.35, y: 2.55, scale: 0.84 },
  { angle: 1.95, y: 1.55, scale: 0.86 },
  { angle: -2.65, y: 0.5, scale: 0.88 },
];

const ORB_RADIUS = 0.36;
// The cord is just long enough to read as a hanging thread.
const HANG_LENGTH = 0.78;
const ORB_SCALE_FACTOR = 1.02;
// How far the ball sits outside the cone surface at its own height: the back
// half stays in the needles, the photo window stays clear of them.
const ORB_PROUD = 0.32;
// The cord leans out of the branch instead of dropping straight down. A real
// ornament comes to rest against the branch layer below, so this tilt is both
// physical and what makes the cord disappear into the needles.
const HANG_TILT = 0.7;
// How much the closed ornament leans toward the viewer instead of straight
// outward. 0 = strictly radial (photo turns away with the tree), 1 = always
// facing the viewer. Halfway keeps a visible 3D turn and still readable photos.
const ORB_FACE_BIAS = 0.75;

// In the scattered cloud the balls are asked to be *found* by a pointed finger,
// so they render a little larger than their hanging size and get a gold picker
// ring when the hand is near.
const CLOUD_ORB_SCALE = 1.16;
// Screen-space radius (NDC) inside which the hand is considered to point at a
// ball. A fingertip plus the one-euro filter is not a mouse: the target has to
// be generous or aiming feels like work.
const AIM_TOLERANCE = 0.17;
// Once a ball is targeted it keeps the target until another ball is clearly
// closer. Without this the picker flickers between two neighbours.
const AIM_STICKY = 1.5;
// A new ball only takes over after it has been the nearest one for this long:
// the hand crosses other balls on its way to the one it wants.
const AIM_DWELL = 0.09;

const damp = (current, target, lambda, dt) =>
  THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function makeFrameMaterial(width, height) {
  return new THREE.ShaderMaterial({
    vertexShader: PHOTO_VERTEX,
    fragmentShader: FRAME_FRAGMENT,
    uniforms: {
      uSize: { value: new THREE.Vector2(width, height) },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uSelected: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });
}

function makePhotoMaterial(texture, width, height) {
  return new THREE.ShaderMaterial({
    vertexShader: PHOTO_VERTEX,
    fragmentShader: PHOTO_FRAGMENT,
    uniforms: {
      uMap: { value: texture },
      uSize: { value: new THREE.Vector2(width, height) },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uSelected: { value: 0 },
    },
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
  });
}

function makeCursorTexture() {
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;

  ctx.translate(center, center);
  ctx.strokeStyle = 'rgba(255, 240, 220, 0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 188, 201, 0.7)';
  ctx.lineWidth = 1;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(255, 247, 232, 0.95)';
  ctx.beginPath();
  ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 247, 232, 0.65)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 38, Math.sin(angle) * 38);
    ctx.lineTo(Math.cos(angle) * 50, Math.sin(angle) * 50);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function makeOrbGlowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const center = size / 2;
  const radial = ctx.createRadialGradient(center, center, 0, center, center, center);
  radial.addColorStop(0, 'rgba(255, 246, 204, 0.95)');
  radial.addColorStop(0.16, 'rgba(255, 204, 106, 0.58)');
  radial.addColorStop(0.42, 'rgba(255, 156, 84, 0.2)');
  radial.addColorStop(0.72, 'rgba(255, 120, 90, 0.045)');
  radial.addColorStop(1, 'rgba(255, 120, 90, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function makePickerRingTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size / 2;

  const halo = ctx.createRadialGradient(c, c, c * 0.4, c, c, c * 0.98);
  halo.addColorStop(0, 'rgba(255, 214, 140, 0)');
  halo.addColorStop(0.55, 'rgba(255, 214, 140, 0.3)');
  halo.addColorStop(1, 'rgba(255, 214, 140, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 238, 200, 0.95)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 224, 168, 0.92)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 4; i += 1) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(angle) * c * 0.7, c + Math.sin(angle) * c * 0.7);
    ctx.lineTo(c + Math.cos(angle) * c * 0.93, c + Math.sin(angle) * c * 0.93);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function fitCardSize(aspect) {
  const maxHeight = 2.6;
  const maxWidth = 3.02;
  let width = maxHeight * aspect;
  let height = maxHeight;
  if (width > maxWidth) {
    width = maxWidth;
    height = width / aspect;
  }
  return { width, height };
}

function seededRandom(seed) {
  let value = seed % 2147483647;
  if (value <= 0) value += 2147483646;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function createDemoTexture(index) {
  const width = 600;
  const height = 760;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(71 + index * 97);
  const palettes = [
    ['#2a0c1b', '#b62c55', '#ffa0b8', '#ffe0b0'],
    ['#0b1d20', '#2e6b6b', '#aee0d2', '#ffe0b0'],
    ['#251208', '#a65426', '#ffc287', '#fff1da'],
    ['#241018', '#6f273d', '#ff95b2', '#ffd7a4'],
  ];
  const palette = palettes[index % palettes.length];

  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, palette[0]);
  base.addColorStop(0.55, palette[1]);
  base.addColorStop(1, palette[0]);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  // A soft centre lift keeps the sample faces readable once they shrink down
  // into a bauble.
  const lift = ctx.createRadialGradient(
    width * 0.5,
    height * 0.4,
    0,
    width * 0.5,
    height * 0.4,
    width * 0.62,
  );
  lift.addColorStop(0, 'rgba(255, 246, 232, 0.38)');
  lift.addColorStop(0.45, 'rgba(255, 216, 194, 0.14)');
  lift.addColorStop(1, 'rgba(255, 216, 194, 0)');
  ctx.fillStyle = lift;
  ctx.fillRect(0, 0, width, height);

  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 19; i += 1) {
    const x = random() * width;
    const y = random() * height;
    const radius = 25 + random() * 160;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, `${palette[2]}${i % 3 === 0 ? '7a' : '3a'}`);
    glow.addColorStop(0.45, `${palette[3]}${i % 4 === 0 ? '32' : '16'}`);
    glow.addColorStop(1, `${palette[3]}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine orbital lines give each sample the feel of a hand-printed art card.
  ctx.strokeStyle = `${palette[3]}36`;
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) {
    ctx.beginPath();
    const cx = width * (0.26 + random() * 0.48);
    const cy = height * (0.3 + random() * 0.34);
    ctx.arc(cx, cy, width * (0.18 + i * 0.1), random() * Math.PI, Math.PI * (1.3 + random()));
    ctx.stroke();
  }

  // Snow dust.
  for (let i = 0; i < 120; i += 1) {
    const x = random() * width;
    const y = random() * height;
    const r = random() * 1.7 + 0.25;
    ctx.fillStyle = `rgba(255, 245, 232, ${0.12 + random() * 0.42})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(0.72, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(4,2,5,0.45)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(255, 243, 228, 0.42)';
  ctx.lineWidth = 2;
  ctx.strokeRect(21, 21, width - 42, height - 42);

  ctx.fillStyle = 'rgba(255, 243, 228, 0.85)';
  ctx.font = '500 16px Georgia, serif';
  ctx.letterSpacing = '3px';
  ctx.fillText(`SAMPLE 0${index + 1}`, 42, height - 52);
  ctx.fillStyle = 'rgba(255, 243, 228, 0.5)';
  ctx.font = '10px sans-serif';
  ctx.letterSpacing = '2px';
  ctx.fillText('A MEMORY AWAITS', 42, height - 31);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export class PhotoInteraction {
  constructor({ scene, onFocusChange, onCountChange, onSelect } = {}) {
    this.scene = scene;
    this.camera = scene.camera;
    this.root = new THREE.Group();
    this.photos = [];
    this.hitMeshes = [];
    this.focusedId = null;
    this.centerX = scene.centerX;
    this.isMobile = scene.isMobile;
    this.onFocusChange = onFocusChange;
    this.onCountChange = onCountChange;
    this.onSelect = onSelect;
    this.maxPhotos = this.isMobile ? CONFIG.photos.maxMobile : CONFIG.photos.maxDesktop;
    this._counter = 0;

    // Three displays, one state each:
    //   hanging — the tree is intact, the baubles hang from its branches
    //   drift   — the particles have scattered, the balls ride inside the cloud
    //   wall    — the balls have bloomed into the photo carousel
    this.display = 'hanging';
    this.expanded = false;
    this.aiming = false;
    this.selectedId = null;
    this.carouselIndex = 0;
    this.anchors = cloudAnchors(this.maxPhotos);
    // xz/y fit the frame: 1/1 on desktop, squeezed and stretched on a phone,
    // where the same ellipsoid would put most of the twenty balls off-frame.
    this.cloudScale = 1;
    this.cloudScaleY = 1;
    this.time = 0;
    // Where the hand was when the current pinch began, and whether that pinch
    // has already spent its one flip. The photo view flips once per pinch, so
    // `flipped` is the latch `updateAim` checks.
    this.wallAim = { anchorX: 0, flipped: false };
    this.aimCandidate = null;
    this.aimCandidateSince = 0;

    this.raycaster = new THREE.Raycaster();
    this.handActive = false;
    // `handRaw` is the hand as the camera sees it; `handNdc` is that point
    // after the aim gain, which is what the cursor and the ball picker use.
    this.handRaw = new THREE.Vector2();
    this.handNdc = new THREE.Vector2();
    this.smoothHand = new THREE.Vector2();
    this._hadHand = false;
    this.hoveredId = null;
    this.hoverDistance = 8;
    this.grabDistance = 8;
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._billboardProbe = new THREE.Object3D();
    this._outwardQuat = new THREE.Quaternion();
    this._targetQuat = new THREE.Quaternion();

    this.cursorTexture = makeCursorTexture();
    this.orbGlowTexture = makeOrbGlowTexture();
    this.pickerTexture = makePickerRingTexture();
    this.cursorMaterial = new THREE.SpriteMaterial({
      map: this.cursorTexture,
      color: 0xfff1dc,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.cursor = new THREE.Sprite(this.cursorMaterial);
    this.cursor.scale.set(0.58, 0.58, 1);
    this.cursor.position.set(0, 2, 7);
    this.cursor.renderOrder = 30;
    this.cursor.visible = false;
    this.root.add(this.cursor);
  }

  get isAiming() {
    return this.aiming;
  }

  get isExpanded() {
    return this.expanded;
  }

  get demo() {
    return this.photos.some((photo) => photo.isDemo);
  }

  get slots() {
    return this.isMobile ? MOBILE_SLOTS : DESKTOP_SLOTS;
  }

  getState() {
    return {
      total: this.photos.length,
      demo: this.demo,
      max: this.maxPhotos,
      focused: this.focusedId,
      display: this.display,
      selected: this.selectedId,
      hovered: this.hoveredId,
    };
  }

  emitCount() {
    this.onCountChange?.(this.getState());
  }

  async loadTexture(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { width, height } = bitmap;
    const maxSize = this.isMobile
      ? CONFIG.photos.maxTextureSizeMobile
      : CONFIG.photos.maxTextureSize;
    const scale = Math.min(1, maxSize / Math.max(width, height));

    // Always route through a canvas, even when no downscale is needed:
    // WebGL ignores UNPACK_FLIP_Y for ImageBitmap sources, so a bitmap-backed
    // texture renders upside down while the demo canvases do not. One copy is
    // cheaper than a photo that is secretly inverted.
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;

    return {
      texture,
      width: canvas.width,
      height: canvas.height,
    };
  }

  createPhoto({ texture, width, height, isDemo = false, name = 'Memory' }) {
    const aspect = THREE.MathUtils.clamp(width / height, 0.62, 1.52);
    const size = fitCardSize(aspect);
    const group = new THREE.Group();
    const card = new THREE.Group();
    const id = `photo-${this._counter += 1}`;

    const frameMaterial = makeFrameMaterial(size.width + 0.23, size.height + 0.23);
    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(size.width + 0.23, size.height + 0.23),
      frameMaterial,
    );
    frame.position.z = -0.018;
    frame.renderOrder = 8;

    const photoMaterial = makePhotoMaterial(texture, size.width, size.height);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size.width, size.height), photoMaterial);
    mesh.position.z = 0.006;
    mesh.renderOrder = 9;

    mesh.userData.photoId = id;
    frame.userData.photoId = id;

    card.add(frame, mesh);
    card.visible = false;
    card.scale.setScalar(0.001);
    group.add(card);

    // A photo bauble: a golden ornament with a circular photo window, a gold
    // bezel, a cap and a light cord up to the branch. The whole assembly hangs
    // from a pivot at the top of the cord so it can sway like a real bauble.
    const orb = new THREE.Group();
    const swing = new THREE.Group();
    swing.position.y = HANG_LENGTH;
    orb.position.y = -HANG_LENGTH;
    swing.add(orb);
    group.add(swing);

    const goldMaterial = new THREE.MeshStandardMaterial({
      color: 0xa06a1e,
      metalness: 0.35,
      roughness: 0.3,
      emissive: 0x120800,
      emissiveIntensity: 0.22,
      envMapIntensity: 0.32,
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(ORB_RADIUS, 32, 24), goldMaterial);
    sphere.userData.photoId = id;
    sphere.renderOrder = 10;

    // A fresnel rim over the same sphere: the bright edge is what separates a
    // round bauble from the equally bright particle cloud behind it.
    const rimShellMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#ffdca8') },
        uStrength: { value: 0.32 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uStrength;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 3.6);
          gl_FragColor = vec4(uColor, fresnel * uStrength);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    const rimShell = new THREE.Mesh(
      new THREE.SphereGeometry(ORB_RADIUS * 1.004, 32, 24),
      rimShellMaterial,
    );
    rimShell.renderOrder = 11;

    const discMaterial = new THREE.MeshBasicMaterial({
      map: texture,
      color: new THREE.Color(1.18, 1.1, 1.05),
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(ORB_RADIUS * 0.55, 44), discMaterial);
    disc.position.z = ORB_RADIUS * 1.05;
    disc.renderOrder = 11;
    disc.userData.photoId = id;

    const bezelMaterial = new THREE.MeshStandardMaterial({
      color: 0xc98f38,
      metalness: 0.7,
      roughness: 0.3,
      emissive: 0x1f1100,
      emissiveIntensity: 0.25,
      envMapIntensity: 0.45,
    });
    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(ORB_RADIUS * 0.58, ORB_RADIUS * 0.035, 12, 56),
      bezelMaterial,
    );
    bezel.position.z = ORB_RADIUS * 1.02;
    bezel.renderOrder = 12;

    const rimMaterial = new THREE.MeshBasicMaterial({
      color: 0xffe6bb,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(ORB_RADIUS * 0.605, ORB_RADIUS * 0.66, 48),
      rimMaterial,
    );
    rim.position.z = ORB_RADIUS * 1.065;
    rim.renderOrder = 13;

    const capMaterial = new THREE.MeshStandardMaterial({
      color: 0x6b4514,
      metalness: 0.6,
      roughness: 0.34,
      emissive: 0x150b00,
      emissiveIntensity: 0.2,
      envMapIntensity: 0.4,
    });
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(ORB_RADIUS * 0.3, ORB_RADIUS * 0.38, ORB_RADIUS * 0.3, 18),
      capMaterial,
    );
    cap.position.y = ORB_RADIUS * 1.02;
    cap.renderOrder = 12;

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(ORB_RADIUS * 0.36, ORB_RADIUS * 0.045, 8, 26),
      capMaterial,
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.y = ORB_RADIUS * 0.99;
    collar.renderOrder = 13;

    const hook = new THREE.Mesh(
      new THREE.TorusGeometry(ORB_RADIUS * 0.17, ORB_RADIUS * 0.04, 8, 20),
      capMaterial,
    );
    hook.position.y = ORB_RADIUS * 1.26;
    hook.renderOrder = 12;

    // Where the cord meets the branch: a small gold clasp plus a fan of needles.
    // The anchor sits inside the foliage, so the cord vanishes into the tree
    // instead of ending in mid-air.
    const clasp = new THREE.Mesh(
      new THREE.SphereGeometry(ORB_RADIUS * 0.14, 10, 8),
      capMaterial,
    );
    clasp.renderOrder = 12;

    const sprigMaterial = new THREE.MeshStandardMaterial({
      color: 0xffc7d6,
      metalness: 0.14,
      roughness: 0.62,
      emissive: 0x3a1a24,
      emissiveIntensity: 0.5,
    });
    // A small fan of needles where the cord is tied, so the last visible bit of
    // cord ends in foliage.
    const sprig = new THREE.Group();
    for (let i = 0; i < 5; i += 1) {
      const length = ORB_RADIUS * (0.42 + (i % 3) * 0.12);
      const needleGeometry = new THREE.ConeGeometry(ORB_RADIUS * 0.022, length, 4).translate(
        0,
        length * 0.5,
        0,
      );
      const needle = new THREE.Mesh(needleGeometry, sprigMaterial);
      const spread = -0.85 + i * 0.42;
      needle.rotation.z = spread;
      needle.renderOrder = 12;
      sprig.add(needle);
    }

    // The cord is a thin cylinder rather than a 1px line so it stays visible
    // against both the dark sky and the bright needles.
    const cordLength = HANG_LENGTH - ORB_RADIUS * 0.9;
    const stringGeometry = new THREE.CylinderGeometry(0.016, 0.016, cordLength, 6);
    const stringMaterial = new THREE.MeshBasicMaterial({
      color: 0x8d5c1e,
      toneMapped: false,
    });
    const string = new THREE.Mesh(stringGeometry, stringMaterial);
    string.position.y = -cordLength * 0.5 + 0.02;
    string.renderOrder = 11;

    const glowMaterial = new THREE.SpriteMaterial({
      map: this.orbGlowTexture,
      color: 0xffc86a,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const glow = new THREE.Sprite(glowMaterial);
    glow.scale.set(1.35, 1.35, 1);
    glow.position.z = -0.06;
    glow.renderOrder = 8;

    // A soft dark halo behind the ball separates it from the bright needles, so
    // the ornament reads as a solid object sitting in front of the tree.
    const shadowMaterial = new THREE.SpriteMaterial({
      map: this.orbGlowTexture,
      color: 0x000000,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    const shadow = new THREE.Sprite(shadowMaterial);
    shadow.scale.set(2.05, 2.05, 1);
    shadow.position.z = -ORB_RADIUS * 0.2;
    shadow.renderOrder = 7;

    // A tiny specular spark on the upper-left of the glass keeps the photo
    // window from reading as a flat sticker.
    const specMaterial = new THREE.SpriteMaterial({
      map: this.orbGlowTexture,
      color: 0xfff4dd,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const spec = new THREE.Sprite(specMaterial);
    spec.scale.set(0.34, 0.34, 1);
    spec.position.set(-ORB_RADIUS * 0.34, ORB_RADIUS * 0.38, ORB_RADIUS * 1.08);
    spec.renderOrder = 14;

    // The picker ring is what turns "a gold ball lost in the star dust" into a
    // target: it appears under the pointed hand and follows the selection.
    const pickerMaterial = new THREE.SpriteMaterial({
      map: this.pickerTexture,
      color: 0xffd79a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const picker = new THREE.Sprite(pickerMaterial);
    picker.scale.set(1.55, 1.55, 1);
    picker.renderOrder = 28;
    picker.visible = false;

    orb.add(shadow, glow, sphere, rimShell, cap, collar, hook, disc, bezel, rim, spec, picker);
    // Hierarchy: group (anchor, faces outward) → swing (pivot) → orb, and the
    // static branch parts sit directly on the group so they do not sway.
    swing.add(string, clasp);
    group.add(sprig);
    group.renderOrder = 9;
    this.root.add(group);

    const photo = {
      id,
      name,
      isDemo,
      group,
      card,
      frame,
      mesh,
      frameMaterial,
      photoMaterial,
      texture,
      orb,
      swing,
      sphere,
      disc,
      bezel,
      rim,
      string,
      spec,
      picker,
      clasp,
      sprig,
      orbScale: 1,
      orbMaterials: [
        goldMaterial,
        discMaterial,
        bezelMaterial,
        rimMaterial,
        capMaterial,
        sprigMaterial,
        stringMaterial,
        glowMaterial,
        shadowMaterial,
        specMaterial,
        rimShellMaterial,
        pickerMaterial,
      ],
      open: 0,
      openTarget: 0,
      hitCard: false,
      orbitReadyAt: 0,
      base: { x: 0, y: 0, z: 0, scale: 1, tilt: 0 },
      anchor: { x: 0, y: 0, z: 0, scale: 0.001, tilt: 0 },
      opacity: 1,
      targetOpacity: 1,
      selected: 0,
      targetSelected: 0,
      phase: Math.random() * Math.PI * 2,
      focused: false,
      cloud: null,
      cloudPhase: 0,
      width: size.width,
      height: size.height,
    };

    this.assignCloudAnchor(photo);
    this.photos.push(photo);
    this.hitMeshes.push(sphere);
    return photo;
  }

  /** Give a ball its slot inside the scattered cloud (index based, stable). */
  assignCloudAnchor(photo) {
    const index = this.photos.indexOf(photo);
    const slot = index >= 0 ? index : this.photos.length;
    const anchor = this.anchors[slot % this.anchors.length];
    photo.cloud = anchor;
    photo.cloudPhase = anchor?.phase ?? 0;
  }

  /** Re-assign every ball's cloud slot after the photo list changes. */
  refreshCloudAnchors() {
    const count = Math.max(1, this.photos.length);
    // Regenerate for the *current* count: four balls taken from a 20-point
    // sphere would all land in the top band. Spreading only the real number
    // keeps a 4-photo demo as even as a full set.
    this.anchors = cloudAnchors(count, {
      scale: this.cloudScale,
      scaleY: this.cloudScaleY,
    });
    this.photos.forEach((photo, index) => {
      const anchor = this.anchors[index % this.anchors.length];
      photo.cloud = anchor;
      photo.cloudPhase = anchor?.phase ?? 0;
    });
  }

  removePhoto(photo) {
    if (!photo) return;
    if (this.selectedId === photo.id) {
      this.selectedId = null;
      this.aiming = false;
      this.onSelect?.(false);
    }
    gsap.killTweensOf(photo.anchor);
    gsap.killTweensOf(photo);
    this.root.remove(photo.group);
    photo.group.traverse((child) => {
      if (child.isMesh) child.geometry.dispose();
    });
    photo.string.geometry.dispose();
    photo.orbMaterials.forEach((material) => material.dispose());
    photo.frameMaterial.dispose();
    photo.photoMaterial.dispose();
    photo.texture.dispose();
    this.photos = this.photos.filter((item) => item !== photo);
    this.hitMeshes = this.hitMeshes.filter((mesh) => mesh.userData.photoId !== photo.id);
    this.refreshCloudAnchors();
    if (this.focusedId === photo.id) {
      this.focusedId = null;
      this.onFocusChange?.(false);
    }
  }

  /**
   * Delete a photo from wherever it currently is (tree, cloud or open view).
   * Everything else is index-derived, so repairing the current selection is
   * all it takes for the remaining balls to settle into the new layout on the
   * next frame.
   */
  deletePhoto(photo) {
    if (!photo) return false;
    const index = this.photos.indexOf(photo);
    if (index < 0) return false;

    const remaining = this.photos.length - 1;
    const wasWallFront = this.display === 'wall' && this.photos[this.carouselIndex] === photo;
    this.removePhoto(photo);

    if (remaining === 0) {
      // Nothing left to show: fold any open view back to the tree / cloud.
      this.expanded = false;
      this.aiming = false;
      this.aimCandidate = null;
      this.selectedId = null;
      this.carouselIndex = 0;
      this.display = this.scene.tree?.mode === 'scatter' ? 'drift' : 'hanging';
      this.onFocusChange?.(false);
      this.onSelect?.(false);
    } else if (this.display === 'wall') {
      // Keep the carousel on a real photo: deleting the front card shows the
      // one that slid into its slot, deleting another card keeps the front.
      if (wasWallFront) this.carouselIndex = Math.min(index, this.photos.length - 1);
      else if (index < this.carouselIndex) this.carouselIndex -= 1;
      const front = this.photos[this.carouselIndex];
      this.selectedId = front.id;
      this.photos.forEach((item) => {
        const active = item === front;
        item.targetOpacity = active ? 1 : 0;
        item.targetSelected = active ? 1 : 0;
        this.setOpen(item, 1);
      });
      this.emitSelection('delete');
    } else if (this.display === 'hanging') {
      // Slots are index based and GSAP-tweened on the tree; give the remaining
      // baubles their new slot (removePhoto already cleared focus/selection).
      this.layoutAll({ animate: true, stagger: 0.06 });
    }

    this.emitCount();
    return true;
  }

  async addDemoPhotos() {
    const demoFiles = [0, 1, 2, 3];
    const built = demoFiles.map((index) => {
      const texture = createDemoTexture(index);
      return this.createPhoto({
        texture,
        width: 600,
        height: 760,
        isDemo: true,
        name: 'Sample memory',
      });
    });

    built.forEach((photo, index) => {
      this.placeAtSlot(photo, index, { immediate: true, spawn: true });
    });

    this.layoutAll({ animate: true, stagger: 0.12 });
    this.emitCount();
  }

  async addFiles(fileList) {
    const files = Array.from(fileList || []).filter((file) => file.type.startsWith('image/'));
    if (!files.length) {
      return { added: 0, failed: 0, message: '没有可读取的图片格式' };
    }

    const incoming = files.slice(0, this.maxPhotos);
    const results = await Promise.allSettled(
      incoming.map(async (file) => {
        const loaded = await this.loadTexture(file);
        return { file, loaded };
      }),
    );

    const loadedFiles = results
      .filter((result) => result.status === 'fulfilled')
      .map((result) => result.value);
    const failed = results.length - loadedFiles.length;

    if (!loadedFiles.length) {
      return {
        added: 0,
        failed,
        message: '这些图片无法读取，请换成 JPG / PNG / WebP。',
      };
    }

    if (this.demo) {
      [...this.photos].filter((photo) => photo.isDemo).forEach((photo) => this.removePhoto(photo));
    }

    const available = Math.max(0, this.maxPhotos - this.photos.length);
    const overflow = Math.max(0, loadedFiles.length - available);
    for (let i = 0; i < overflow; i += 1) {
      this.removePhoto(this.photos[0]);
    }

    const added = loadedFiles.map(({ file, loaded }) =>
      this.createPhoto({
        ...loaded,
        isDemo: false,
        name: file.name.replace(/\.[^.]+$/, '') || 'Memory',
      }),
    );

    added.forEach((photo) => {
      this.placeAtSlot(photo, this.photos.indexOf(photo), { immediate: true, spawn: true });
    });

    this.layoutAll({ animate: true, stagger: 0.08 });
    this.emitCount();

    const truncated = files.length > incoming.length;
    let message = `已放入 ${added.length} 张回忆`;
    if (failed > 0) message += `，${failed} 张无法读取`;
    if (truncated) message += ` · 最多保留 ${this.maxPhotos} 张`;

    return { added: added.length, failed, message };
  }

  getSlotFor(index) {
    const slots = this.slots;
    return slots[index % slots.length];
  }

  positionForSlot(slot, rotation = this.scene.tree?.group.rotation.y || 0) {
    const settings = CONFIG.tree;
    const treeScale = this.scene.treeScale || 1;
    const tree = this.scene.tree;
    const spread = tree ? tree.group.scale.x / Math.max(0.001, treeScale) : 1;

    // The ball hangs at its own slot height, just outside the cone surface at
    // that height, so half of it stays nestled in the needles. Because the cord
    // leans out of the branch, the anchor has to sit back and above the ball.
    const tBall = THREE.MathUtils.clamp(
      (slot.y - settings.baseY) / settings.height,
      0.06,
      0.95,
    );
    const ballRadius = settings.baseRadius * (1 - tBall) * treeScale * spread + ORB_PROUD;
    const lean = HANG_LENGTH * Math.sin(HANG_TILT);
    const rise = HANG_LENGTH * Math.cos(HANG_TILT);
    const radius = ballRadius - lean;
    const angle = slot.angle + rotation;

    return {
      x: this.centerX + Math.sin(angle) * radius,
      y: slot.y * treeScale + rise,
      z: Math.cos(angle) * radius,
      scale: slot.scale,
      tilt: 0,
    };
  }

  placeAtSlot(photo, index, { immediate = false, spawn = false } = {}) {
    const slot = this.getSlotFor(index);
    const target = this.positionForSlot(slot);
    photo.base = { ...target };
    photo.orbScale = target.scale * ORB_SCALE_FACTOR;
    photo.anchor.tilt = target.tilt;
    photo.open = 0;
    photo.card.visible = false;
    photo.orb.visible = true;

    if (spawn) {
      photo.anchor.x = this.centerX;
      photo.anchor.y = 2.2;
      photo.anchor.z = 7.4;
      photo.anchor.scale = 0.001;
      photo.orbitReadyAt = performance.now() + 1450;
      photo.group.position.set(photo.anchor.x, photo.anchor.y, photo.anchor.z);
      photo.card.scale.setScalar(0.001);
    } else if (immediate) {
      Object.assign(photo.anchor, target);
      photo.orbitReadyAt = performance.now();
      photo.group.position.set(target.x, target.y, target.z);
      photo.card.scale.setScalar(0.001);
    }
  }

  layoutAll({ animate = true, stagger = 0.07 } = {}) {
    this.refreshCloudAnchors();
    this.photos.forEach((photo, index) => {
      if (photo.id === this.focusedId) return;
      const target = this.positionForSlot(this.getSlotFor(index));
      photo.base = { ...target };

      if (!animate || this.display !== 'hanging') {
        Object.assign(photo.anchor, target);
        photo.orbScale = target.scale * ORB_SCALE_FACTOR;
        photo.group.position.set(target.x, target.y, target.z);
        photo.card.scale.setScalar(0.001);
        return;
      }

      gsap.to(photo.anchor, {
        x: target.x,
        y: target.y,
        z: target.z,
        scale: target.scale,
        tilt: target.tilt,
        duration: 1.25,
        delay: index * stagger,
        ease: 'power3.out',
        overwrite: true,
      });
    });
  }

  /**
   * Opening is a damped scalar rather than a tween: three different states
   * (hanging focus, cloud bloom, wall) now drive the same value, and two tweens
   * fighting over it is what makes cards pop mid-transition.
   */
  setOpen(photo, open, { immediate = false } = {}) {
    photo.openTarget = open;
    if (immediate) photo.open = open;
  }

  focus(id) {
    if (this.display !== 'hanging') return;
    const photo = this.photos.find((item) => item.id === id);
    if (!photo) return;

    if (this.focusedId === id) {
      this.clearFocus();
      return;
    }

    this.focusedId = id;

    this.photos.forEach((item) => {
      const isSelected = item.id === id;
      item.focused = isSelected;
      item.targetOpacity = isSelected ? 1 : 0.14;
      item.targetSelected = isSelected ? 1 : 0;
      gsap.killTweensOf(item.anchor);

      if (isSelected) {
        this.setOpen(item, 1);
        gsap.to(item.anchor, {
          x: 0,
          y: this.isMobile ? 1.7 : 2.15,
          z: 8.2,
          scale: this.isMobile ? 1.34 : 1.54,
          tilt: 0,
          duration: 1.05,
          ease: 'power3.inOut',
          overwrite: true,
        });
      } else {
        this.setOpen(item, 0);
        gsap.to(item.anchor, {
          x: item.base.x,
          y: item.base.y,
          z: item.base.z,
          scale: item.base.scale,
          tilt: item.base.tilt,
          duration: 0.9,
          ease: 'power2.inOut',
          overwrite: true,
        });
      }
    });

    const index = this.photos.findIndex((item) => item.id === id);
    this.onFocusChange?.(true, index, this.photos.length, photo);
  }

  clearFocus({ silent = false } = {}) {
    if (!this.focusedId) return;
    this.focusedId = null;
    this.photos.forEach((photo) => {
      photo.focused = false;
      photo.targetOpacity = 1;
      photo.targetSelected = 0;
      this.setOpen(photo, 0);
      photo.orbitReadyAt = performance.now() + 900;
      gsap.killTweensOf(photo.anchor);
      gsap.to(photo.anchor, {
        x: photo.base.x,
        y: photo.base.y,
        z: photo.base.z,
        scale: photo.base.scale,
        tilt: photo.base.tilt,
        duration: 1.0,
        ease: 'power3.out',
        overwrite: true,
      });
    });
    if (!silent) this.onFocusChange?.(false);
  }

  nextPhoto(direction = 1) {
    if (!this.photos.length) return;
    if (!this.focusedId) {
      this.focus(this.photos[0].id);
      return;
    }
    const index = this.photos.findIndex((photo) => photo.id === this.focusedId);
    const next = (index + direction + this.photos.length) % this.photos.length;
    this.focus(this.photos[next].id);
  }

  focusNearestToX(normalizedX) {
    if (!this.photos.length) return;
    if (this.focusedId) {
      this.nextPhoto(1);
      return;
    }

    let best = null;
    let bestDistance = Infinity;

    this.photos.forEach((photo) => {
      const projected = photo.group.position.clone().project(this.camera);
      const screenX = (projected.x * 0.5 + 0.5);
      const distance = Math.abs(screenX - normalizedX);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = photo;
      }
    });

    if (best) this.focus(best.id);
  }

  /* ------------------------------------------------------------------ */
  /*                     scatter: cloud, aim, wall                      */
  /* ------------------------------------------------------------------ */

  /**
   * The scattered display follows the particle tree's own mode. Called every
   * frame; it only does work when the mode actually flips.
   */
  syncDisplay() {
    const treeMode = this.scene.tree?.mode || 'tree';
    const next = treeMode !== 'scatter' ? 'hanging' : this.expanded ? 'wall' : 'drift';
    if (next === this.display) return this.display;

    const previous = this.display;
    this.display = next;

    if (next === 'hanging') {
      this.expanded = false;
      this.aiming = false;
      this.aimCandidate = null;
      this.selectedId = null;
      this.photos.forEach((photo) => {
        photo.focused = false;
        photo.targetSelected = 0;
        photo.targetOpacity = 1;
        this.setOpen(photo, 0);
        photo.orbitReadyAt = 0;
      });
      this.onFocusChange?.(false);
      this.onSelect?.(false);
    } else if (next === 'drift') {
      this.aiming = false;
      this.aimCandidate = null;
      this.photos.forEach((photo) => {
        photo.focused = false;
        photo.targetSelected = 0;
        photo.targetOpacity = 1;
        this.setOpen(photo, 0);
        photo.orbitReadyAt = 0;
      });
      this.onFocusChange?.(false);
    } else {
      this.aiming = false;
      this.aimCandidate = null;
      this.photos.forEach((photo) => {
        photo.focused = false;
        photo.orbitReadyAt = 0;
      });
      this.emitSelection('expand');
    }

    return this.display;
  }

  /** Where a ball sits inside the scattered cloud, in world space. */
  positionForCloud(photo, time) {
    const anchor = photo.cloud;
    if (!anchor) return this.positionForSlot(this.getSlotFor(0));

    const tree = this.scene.tree;
    const treeScale = this.scene.treeScale || 1;
    const rotation = (tree?.group.rotation.y || 0) + (tree?.cloudSpin(time, photo.cloudPhase) || 0);
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);

    // Same rotation convention as the vertex shader: x' = c*x + s*z.
    const dx = anchor.x * cos + anchor.z * sin;
    const dz = -anchor.x * sin + anchor.z * cos;

    // A slow float in the cloud's own frame so the balls are not a rigid cage.
    const driftX = Math.sin(time * 0.38 + photo.cloudPhase * 6.283) * 0.42 * this.cloudScale;
    const driftY = Math.cos(time * 0.31 + photo.cloudPhase * 5.1) * 0.3 * this.cloudScaleY;
    const driftZ = Math.cos(time * 0.34 + photo.cloudPhase * 4.2) * 0.36 * this.cloudScale;

    return {
      x: this.centerX + dx + driftX,
      y: anchor.y * treeScale + driftY,
      z: dz + driftZ,
      scale: CLOUD_ORB_SCALE,
      tilt: 0,
    };
  }

  /** The single photo of the photo view, in world space. */
  positionForWall(photo, index) {
    const count = Math.max(1, this.photos.length);
    const delta = ringDelta(index, this.carouselIndex, count);
    const pose = wallPose(delta, {
      radius: WALL.radius,
      height: WALL.height,
      compact: this.isMobile,
    });
    return {
      // The photo view is centred on the viewer, not on the tree axis: on
      // desktop the tree itself sits right of centre to leave room for the title.
      x: pose.x,
      y: pose.y,
      z: pose.z,
      scale: pose.scale,
      tilt: 0,
      present: pose.present,
      visible: pose.visible,
    };
  }

  /**
   * "分开" — bloom exactly the photo of the ball the hand picked.
   *
   * The spread gesture is the release of a pinch, so there is normally a
   * selection already; without one (keyboard, a click) the nearest ball to the
   * hand is what the user was pointing at.
   */
  expandWall(ndc) {
    if (this.display !== 'drift' || !this.photos.length) return false;
    const chosen =
      this.photos.find((photo) => photo.id === this.selectedId) ||
      this.pickBall(ndc ?? this.smoothHand) ||
      this.photos[0];
    this.carouselIndex = this.photos.indexOf(chosen);
    this.expanded = true;
    this.aiming = false;
    this.display = 'wall';
    this.selectedId = chosen.id;
    this.photos.forEach((photo) => {
      photo.targetOpacity = photo.id === chosen.id ? 1 : 0;
      photo.targetSelected = photo.id === chosen.id ? 1 : 0;
      this.setOpen(photo, 1);
    });
    this.emitSelection('expand');
    return true;
  }

  /** Fold the photo view back into the cloud. */
  collapseWall() {
    if (this.display !== 'wall') return false;
    const front = this.photos[this.carouselIndex];
    this.expanded = false;
    this.display = 'drift';
    if (front) this.selectedId = front.id;
    this.photos.forEach((photo) => {
      photo.targetOpacity = 1;
      photo.targetSelected = photo.id === this.selectedId ? 1 : 0;
      this.setOpen(photo, 0);
    });
    this.emitSelection('collapse');
    return true;
  }

  /**
   * Show one specific photo (wrapping around the ring). The outgoing card
   * slides away while the incoming one slides in — `positionForWall` derives
   * both from the same index.
   */
  stepWall(index, source = 'rotate') {
    if (this.display !== 'wall' || !this.photos.length) return false;
    const total = this.photos.length;
    const next = ((index % total) + total) % total;
    if (next === this.carouselIndex) return false;
    this.carouselIndex = next;
    this.selectedId = this.photos[next].id;
    this.photos.forEach((photo) => {
      photo.targetSelected = photo.id === this.selectedId ? 1 : 0;
      photo.targetOpacity = photo.id === this.selectedId ? 1 : 0;
    });
    this.emitSelection(source);
    return true;
  }

  /** Arrow keys / wheel: step the photo view by whole photos. */
  rotateWall(slots) {
    const steps = Math.sign(slots);
    if (!steps) return false;
    return this.stepWall(this.carouselIndex + steps, 'rotate');
  }

  /** Put a specific photo at the front of the photo view. */
  centerWall(id) {
    const index = this.photos.findIndex((photo) => photo.id === id);
    if (index < 0) return false;
    return this.stepWall(index, 'pick');
  }

  /**
   * Nearest ball to a screen point, in NDC. A pointed finger is not a mouse, so
   * the tolerance is generous and the current selection gets a sticky bonus;
   * without that the picker flickers between two neighbours at every frame.
   */
  pickBall(ndc, tolerance = AIM_TOLERANCE) {
    let best = null;
    let bestScore = Infinity;
    this.photos.forEach((photo) => {
      const projected = this._v1.copy(photo.group.position).project(this.camera);
      if (projected.z > 1) return;
      const distance = Math.hypot(projected.x - ndc.x, projected.y - ndc.y);
      const sticky = photo.id === this.selectedId ? AIM_STICKY : 1;
      const score = distance / sticky;
      if (distance <= tolerance * sticky && score < bestScore) {
        bestScore = score;
        best = photo;
      }
    });
    return best;
  }

  /**
   * Start aiming. In the cloud this adopts the ball under the finger right
   * away (the pinch itself is the confirmation); in the photo view it starts
   * tracking the hand against the current photo, because a pinch there means
   * "let me flip through these".
   */
  beginAim(ndc) {
    if (!this.photos.length) return false;
    // A gesture event carries the hand as the camera sees it; the picker works
    // in screen space, so a caller-supplied point gets the aim gain too.
    const point = ndc ? remapAim(ndc) : this.smoothHand;

    if (this.display === 'wall') {
      this.aiming = true;
      // The travel is measured from where the hand was when the pinch began, so
      // a slow drift cannot add up to a second photo later in the same pinch.
      // It is measured on the hand itself, not on the amplified cursor: the
      // aim gain makes pointing reach further, it does not make flipping
      // twitchier.
      this.wallAim = {
        anchorX: this.handActive ? this.handRaw.x : point.x,
        flipped: false,
      };
      // Refresh the hint: a pinch in the photo view means "flip one photo", not
      // "pick a ball".
      this.emitSelection('aim');
      return true;
    }

    if (this.display !== 'drift') return false;
    this.aiming = true;
    const target = this.pickBall(point);
    if (target) this.setSelected(target.id, 'aim');
    else if (!this.selectedId) this.setSelected(this.photos[0].id, 'aim');
    return true;
  }

  updateAim(ndc) {
    if (!this.aiming) return null;
    const point = ndc ? remapAim(ndc) : this.smoothHand;

    if (this.display === 'wall') {
      // The wall reads the unfiltered hand point: the smoothed one lags the
      // hand by a frame or two, and that lag would be measured as travel.
      const x = this.handActive ? this.handRaw.x : point.x;
      const flip = pinchFlip({
        flipped: this.wallAim.flipped,
        dx: x - this.wallAim.anchorX,
        threshold: PINCH_FLIP_DISTANCE,
      });
      if (flip.direction) {
        this.wallAim.flipped = flip.flipped;
        this.stepWall(this.carouselIndex + flip.direction, 'aim');
      }
      return this.photos[this.carouselIndex] ?? null;
    }

    if (this.display !== 'drift') return null;
    const target = this.pickBall(point);
    if (!target) return null;
    if (target.id === this.selectedId) {
      this.aimCandidate = null;
      return target;
    }
    // Do not jump the moment another ball is marginally nearer: the hand is
    // probably travelling across it. Adopt it only once it has been the nearest
    // for a moment, which is what makes the picker feel like a magnet.
    if (this.aimCandidate !== target.id) {
      this.aimCandidate = target.id;
      this.aimCandidateSince = this.time;
      return null;
    }
    if (this.time - this.aimCandidateSince >= AIM_DWELL) {
      this.aimCandidate = null;
      this.setSelected(target.id, 'aim');
      return target;
    }
    return null;
  }

  endAim() {
    if (!this.aiming) return false;
    this.aiming = false;
    this.aimCandidate = null;
    if (this.display === 'wall') this.emitSelection('endAim');
    return true;
  }

  setSelected(id, source = 'auto') {
    if (!id || this.selectedId === id) return;
    this.selectedId = id;
    this.photos.forEach((photo) => {
      photo.targetSelected = photo.id === id ? 1 : 0;
    });
    this.emitSelection(source);
  }

  emitSelection(source = 'auto') {
    const index = this.photos.findIndex((photo) => photo.id === this.selectedId);
    if (index < 0) {
      this.onSelect?.(false);
      return;
    }
    this.onSelect?.(true, index, this.photos.length, this.photos[index], source);
  }

  handleResize(layout) {
    this.centerX = layout.centerX;
    this.isMobile = layout.mobile;
    this.camera = layout.camera;
    this.maxPhotos = this.isMobile ? CONFIG.photos.maxMobile : CONFIG.photos.maxDesktop;

    // The cloud has to fit the frame, and the phone frame is half as wide.
    // `camera.position.z` is the distance the camera sits back at.
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    const depth = Math.max(4, this.camera.position.z);
    const fit = cloudFit({
      halfWidth: depth * tan * this.camera.aspect,
      halfHeight: depth * tan,
    });
    this.cloudScale = fit.xz;
    this.cloudScaleY = fit.y;
    this.refreshCloudAnchors();

    this.photos.forEach((photo, index) => {
      if (this.display !== 'hanging') {
        photo.base = this.positionForSlot(this.getSlotFor(index));
        return;
      }
      if (photo.id === this.focusedId) {
        photo.base = this.positionForSlot(this.getSlotFor(index));
        gsap.to(photo.anchor, {
          x: 0,
          y: this.isMobile ? 1.7 : 2.15,
          z: 8.2,
          duration: 0.7,
          ease: 'power2.out',
          overwrite: true,
        });
        return;
      }
      const target = this.positionForSlot(this.getSlotFor(index));
      photo.base = { ...target };
      gsap.to(photo.anchor, {
        x: target.x,
        y: target.y,
        z: target.z,
        scale: target.scale,
        tilt: target.tilt,
        duration: 0.8,
        ease: 'power2.out',
        overwrite: true,
      });
    });
  }

  setHand(hand = {}) {
    const active = Boolean(hand.active);
    this.handActive = active;

    // While pinching, the hand aims with the thumb/index contact point, not
    // with the (bent) index tip: measured on the recorded sessions, that point
    // is about twice as steady on screen.
    const raw = hand.pinching ? hand.aimNdc ?? hand.ndc : hand.ndc;

    if (active) {
      this.handRaw.set(raw?.x ?? 0, raw?.y ?? 0);
      // Aim gain: a shorter hand sweep crosses the whole cloud (see aim.js).
      const point = remapAim(this.handRaw);
      this.handNdc.set(point.x, point.y);
      if (!this._hadHand) {
        this.smoothHand.copy(this.handNdc);
        this._hadHand = true;
      }
      this.cursor.visible = true;
    } else {
      this._hadHand = false;
      this.hoveredId = null;
      this.cursor.visible = false;
      this.aiming = false;
      this.aimCandidate = null;
    }
  }

  pickAtNdc(ndc) {
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
    if (!hits.length) return null;
    const photo = this.photos.find((item) => item.id === hits[0].object.userData.photoId);
    return photo ? { photo, distance: hits[0].distance, point: hits[0].point } : null;
  }

  resetLayout() {
    const hadFocus = Boolean(this.focusedId);
    this.clearFocus({ silent: true });
    if (hadFocus) this.onFocusChange?.(false);

    this.photos.forEach((photo) => {
      this.setOpen(photo, 0, { immediate: true });
      photo.targetOpacity = 1;
      photo.targetSelected = 0;
      photo.orbitReadyAt = performance.now() + 700;
      gsap.killTweensOf(photo.anchor);
    });

    this.layoutAll({ animate: true, stagger: 0.045 });
    this.hoveredId = null;
  }

  /** Hand cursor: a reticle that snaps onto the ball it points at. */
  updateCursor(time, dt) {
    if (!this.handActive) {
      this.cursor.visible = false;
      return;
    }

    const smooth = 1 - Math.exp(-15 * dt);
    this.smoothHand.x += (this.handNdc.x - this.smoothHand.x) * smooth;
    this.smoothHand.y += (this.handNdc.y - this.smoothHand.y) * smooth;

    const ballHit = this.display === 'drift' ? this.pickBall(this.smoothHand) : null;
    const meshHit = this.display === 'hanging' ? this.pickAtNdc(this.smoothHand) : null;

    // `smoothHand` is already in screen space, so updateAim is called without a
    // point: the aim gain must not be applied twice.
    if (this.aiming) this.updateAim();

    this.hoveredId = ballHit?.id ?? meshHit?.photo?.id ?? null;
    this.hoverDistance = meshHit?.distance ?? 8.2;

    // Snap the reticle part of the way onto the ball: the fingertip is noisy,
    // the ring is not, and the snap is what makes pointing feel deliberate.
    let ndcX = this.smoothHand.x;
    let ndcY = this.smoothHand.y;
    if (ballHit) {
      const projected = this._v3.copy(ballHit.group.position).project(this.camera);
      ndcX += (projected.x - ndcX) * 0.5;
      ndcY += (projected.y - ndcY) * 0.5;
    }

    this._v1.set(ndcX, ndcY, 0.5).unproject(this.camera);
    this._v1.sub(this.camera.position).normalize();
    this._v2.copy(this.camera.position).addScaledVector(this._v1, this.hoverDistance);
    this.cursor.position.copy(this._v2);
    this.cursor.visible = true;

    const pulse = 1 + Math.sin(time * 4.2) * 0.055;
    const baseScale = ballHit ? 0.62 : this.hoveredId ? 0.52 : 0.44;
    this.cursor.scale.setScalar(baseScale * pulse);
    this.cursorMaterial.color.setHex(this.aiming ? 0xff8fb2 : ballHit ? 0xffd9a6 : 0xfff0dc);
    this.cursorMaterial.opacity = this.aiming ? 0.98 : 0.8;
  }

  /** Blend the hanging slot with the cloud slot using the tree's own morph. */
  mixPose(hanging, cloud, morph) {
    if (morph <= 0.0001) return hanging;
    if (morph >= 0.9999) return cloud;
    return {
      x: hanging.x + (cloud.x - hanging.x) * morph,
      y: hanging.y + (cloud.y - hanging.y) * morph,
      z: hanging.z + (cloud.z - hanging.z) * morph,
      scale: hanging.scale + (cloud.scale - hanging.scale) * morph,
      tilt: (hanging.tilt || 0) + ((cloud.tilt || 0) - (hanging.tilt || 0)) * morph,
    };
  }

  update(time, dt, camera) {
    this.camera = camera;
    this.time = time;
    this.syncDisplay();
    this.updateCursor(time, dt);

    const now = performance.now();
    // The morph is the single source of truth for "how scattered is it": while
    // the tree is dissolving the balls must travel the same arc as the dust.
    const morph = this.scene.tree?.morph ?? 0;
    const wall = this.display === 'wall';
    const pendant = this.display === 'hanging';

    this.photos.forEach((photo, index) => {
      if (!photo.focused && now > (photo.orbitReadyAt || 0)) {
        let target;
        if (wall) {
          target = this.positionForWall(photo, index);
          photo.targetOpacity = target.present;
        } else {
          target = this.mixPose(
            this.positionForSlot(this.getSlotFor(index)),
            this.positionForCloud(photo, time),
            morph,
          );
          photo.targetOpacity = 1;
        }
        photo.base = target;

        const lambda = wall ? 5.6 : 3.8;
        const follow = 1 - Math.exp(-lambda * dt);
        photo.anchor.x += (target.x - photo.anchor.x) * follow;
        photo.anchor.y += (target.y - photo.anchor.y) * follow;
        photo.anchor.z += (target.z - photo.anchor.z) * follow;
        photo.anchor.scale += (target.scale - photo.anchor.scale) * follow;
        photo.anchor.tilt += (target.tilt - photo.anchor.tilt) * follow;
        const orbTarget = target.scale * ORB_SCALE_FACTOR;
        photo.orbScale += (orbTarget - photo.orbScale) * follow;
      }

      // Wall cards are open photos and the cloud shows closed baubles. While
      // the tree is intact the mouse focus state owns `openTarget`.
      if (wall) this.setOpen(photo, 1);
      else if (this.display !== 'hanging') this.setOpen(photo, 0);
      photo.open = damp(photo.open, photo.openTarget, wall ? 6.5 : 9, dt);

      if (wall) {
        photo.targetSelected = photo.id === this.selectedId ? 1 : 0;
      } else if (this.display === 'drift') {
        const near = photo.id === this.selectedId || photo.id === this.hoveredId;
        photo.targetSelected = near ? 1 : 0;
      } else if (!this.focusedId) {
        photo.targetSelected = photo.id === this.hoveredId ? 0.55 : 0;
      } else {
        photo.targetSelected = photo.id === this.focusedId ? 1 : 0;
      }

      photo.opacity = damp(photo.opacity, photo.targetOpacity, 8.0, dt);
      photo.selected = damp(photo.selected, photo.targetSelected, 7.0, dt);
      const open = THREE.MathUtils.clamp(photo.open, 0, 1.05);
      photo.photoMaterial.uniforms.uOpacity.value = photo.opacity * Math.min(1, open);
      photo.frameMaterial.uniforms.uOpacity.value = photo.opacity * Math.min(1, open);
      photo.photoMaterial.uniforms.uSelected.value = photo.selected;
      photo.frameMaterial.uniforms.uSelected.value = photo.selected;
      photo.photoMaterial.uniforms.uTime.value = time;
      photo.frameMaterial.uniforms.uTime.value = time;

      const bob = pendant && !photo.focused
        ? Math.sin(time * 0.62 + photo.phase) * 0.085 +
          Math.sin(time * 0.27 + photo.phase * 1.7) * 0.035
        : 0;

      photo.group.position.set(photo.anchor.x, photo.anchor.y + bob, photo.anchor.z);

      // A real pendant: the cord leans out of the branch and swings around the
      // pivot in both the radial and the tangential plane. In the cloud the ball
      // is free of the branch, so the cord is hidden and the sphere sits centred.
      const sway = pendant ? 1 - Math.min(1, open) : 0;
      photo.swing.rotation.z = Math.sin(time * 0.8 + photo.phase) * 0.055 * sway;
      photo.swing.rotation.x = -HANG_TILT * sway + (pendant
        ? Math.cos(time * 0.63 + photo.phase * 1.3) * 0.04 * sway
        : 0);
      photo.string.visible = pendant;
      photo.clasp.visible = pendant;
      photo.sprig.visible = pendant;

      // Orientation is real 3D, not a flat camera billboard: the photo window is
      // anchored to the tree, so it swings around the cone as the tree rotates
      // and shows proper perspective. A partial lean toward the viewer keeps the
      // photo legible at the sides; an opened card turns fully to the viewer.
      const ox = photo.anchor.x - this.centerX;
      const oz = photo.anchor.z;
      this._outwardQuat.setFromAxisAngle(UP_AXIS, Math.atan2(ox, oz));

      this._billboardProbe.position.copy(photo.group.position);
      this._billboardProbe.lookAt(camera.position.x, photo.group.position.y, camera.position.z);

      const openBlend = THREE.MathUtils.clamp((open - 0.04) / 0.3, 0, 1);
      const faceCamera = ORB_FACE_BIAS + (1 - ORB_FACE_BIAS) * openBlend;
      this._targetQuat.slerpQuaternions(
        this._outwardQuat,
        this._billboardProbe.quaternion,
        faceCamera,
      );
      photo.group.quaternion.slerp(this._targetQuat, 1 - Math.exp(-11 * dt));

      photo.card.visible = open > 0.015;
      photo.orb.visible = open < 0.985;
      photo.card.scale.setScalar(Math.max(0.001, photo.anchor.scale * Math.max(0, open)));
      // The ball hangs a cord length below the group origin, so the card rises
      // out of the ball while it opens instead of popping in above it.
      photo.card.position.y = -HANG_LENGTH * (1 - Math.min(1, open));
      photo.orb.scale.setScalar(
        Math.max(0.001, photo.orbScale * Math.max(0, 1 - open) * (1 + photo.selected * 0.14)),
      );
      photo.card.rotation.z =
        photo.anchor.tilt +
        (photo.focused || wall ? 0 : Math.sin(time * 0.4 + photo.phase) * 0.012);

      // Picker ring: only while the balls are loose in the cloud, so the hand has
      // something steady to aim at.
      const pickerWanted =
        this.display === 'drift' &&
        open < 0.5 &&
        (photo.id === this.selectedId || photo.id === this.hoveredId);
      if (pickerWanted) {
        photo.picker.visible = true;
        const ring = 1.34 + Math.sin(time * 3.1) * 0.07;
        photo.picker.scale.set(ring, ring, 1);
      }
      photo.picker.material.opacity = damp(
        photo.picker.material.opacity,
        pickerWanted ? (this.aiming ? 0.95 : 0.62) : 0,
        10,
        dt,
      );
      if (!pickerWanted && photo.picker.material.opacity < 0.02) photo.picker.visible = false;

      const shouldHitCard = open > 0.68;
      if (photo.hitCard !== shouldHitCard) {
        photo.hitCard = shouldHitCard;
        if (shouldHitCard) {
          this.hitMeshes = this.hitMeshes.filter((hit) => hit !== photo.sphere);
          if (!this.hitMeshes.includes(photo.mesh)) this.hitMeshes.push(photo.mesh);
        } else {
          this.hitMeshes = this.hitMeshes.filter((hit) => hit !== photo.mesh);
          if (!this.hitMeshes.includes(photo.sphere)) this.hitMeshes.push(photo.sphere);
        }
      }
    });
  }

  getHitMeshes() {
    return this.hitMeshes;
  }

  dispose() {
    this.photos.forEach((photo) => {
      gsap.killTweensOf(photo.anchor);
      gsap.killTweensOf(photo);
      photo.group.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
      });
      photo.orbMaterials.forEach((material) => material.dispose());
      photo.frameMaterial.dispose();
      photo.photoMaterial.dispose();
      photo.texture.dispose();
    });
    this.photos = [];
    this.hitMeshes = [];
    this.cursorMaterial.dispose();
    this.cursorTexture.dispose();
    this.orbGlowTexture.dispose();
    this.root.clear();
  }
}
