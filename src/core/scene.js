import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONFIG } from '../config.js';
import { ParticleTree } from './ParticleTree.js';
import { createOrnaments } from './decorations.js';
import {
  createAurora,
  createBackdrop,
  createGroundGlow,
  createHaze,
  createSnow,
  createStar,
  createStarfield,
} from './atmosphere.js';
import { createSnowflakeOrnaments, createSnowflakes } from './snowflakes.js';

const damp = (current, target, lambda, dt) =>
  THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));

const clamp = THREE.MathUtils.clamp;

export class ChristmasScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.isMobile = window.matchMedia('(max-width: 760px)').matches;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.quality = this.isMobile ? 'mobile' : 'desktop';

    this.scene = new THREE.Scene();
    this.clock = new THREE.Clock();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 140);
    this.camera.position.set(0, 2.15, CONFIG.camera.distanceDesktop);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x050408, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(1, 1),
      this.isMobile ? 0.7 : CONFIG.bloom.strength,
      CONFIG.bloom.radius,
      CONFIG.bloom.threshold,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Metals (the golden baubles and the small ornaments) need an environment
    // to reflect; otherwise they render almost black.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.5;

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.pointer = new THREE.Vector2();
    this.pointerTarget = new THREE.Vector2();

    this.centerX = 2.85;
    this.treeScale = 1;
    this.baseCamera = new THREE.Vector3(0, 2.15, 18.2);
    this.targetDistance = 18.2;
    this.currentDistance = 18.2;

    this.handSpin = 0;
    this.autoSpeed = this.reducedMotion ? 0 : 0.042;
    this.cloudFade = 1;
    this.dragVelocity = 0;
    this.dragging = false;
    this.dragMoved = 0;
    this.lastPointerX = 0;
    this.gallery = null;
    this.running = false;
    this.raf = null;
    this.onFirstFrame = null;
    this._firstFrameSeen = false;
    this._visibilityHandler = null;

    this.buildWorld();
    this.bindInteraction();
    this.resize();

    this._tick = this._tick.bind(this);
  }

  buildWorld() {
    this.backdrop = createBackdrop();
    this.scene.add(this.backdrop.mesh);

    this.aurora = createAurora({
      intensity: this.isMobile
        ? CONFIG.aurora.intensityMobile
        : CONFIG.aurora.intensityDesktop,
      octaves: this.isMobile ? 2 : 4,
    });
    this.scene.add(this.aurora.mesh);

    this.starfield = createStarfield({ count: this.isMobile ? 850 : 1350 });
    this.scene.add(this.starfield.points);

    this.haze = createHaze();
    this.scene.add(this.haze.group);

    // The photo baubles use lit gold materials; a restrained ambient + a small
    // warm point light keep them readable without flattening the particle tree.
    this.ambient = new THREE.AmbientLight(0xffe4ce, 0.55);
    this.scene.add(this.ambient);
    this.baubleLight = new THREE.PointLight(0xffc46a, 9, 24, 2);
    this.baubleLight.position.set(0, 3.4, 8);
    this.scene.add(this.baubleLight);

    this.ground = createGroundGlow();
    this.scene.add(this.ground.group);

    this.tree = new ParticleTree({
      isMobile: this.isMobile,
      count: this.isMobile ? 25000 : 46000,
    });
    this.scene.add(this.tree.group);

    this.ornaments = createOrnaments({ count: this.isMobile ? 36 : 64 });
    this.scene.add(this.ornaments.group);

    this.snowflakeOrnaments = createSnowflakeOrnaments({
      count: this.isMobile ? 10 : 16,
    });
    this.scene.add(this.snowflakeOrnaments.group);

    this.star = createStar();
    this.scene.add(this.star.group);

    this.snow = createSnow({ count: this.isMobile ? 620 : 1150 });
    this.scene.add(this.snow.points);

    // Big shaped flakes drift in front of the tree; the small round snow above
    // stays as depth dust behind them.
    this.flakes = createSnowflakes({ count: this.isMobile ? 26 : 44 });
    this.scene.add(this.flakes.points);
  }

  bindInteraction() {
    this._onPointerDown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      this.dragging = true;
      this.dragMoved = 0;
      this.lastPointerX = event.clientX;
      this.canvas.classList.add('is-dragging');
      this.canvas.setPointerCapture?.(event.pointerId);
    };

    this._onPointerMove = (event) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerTarget.x = (event.clientX / rect.width) * 2 - 1;
      this.pointerTarget.y = -((event.clientY / rect.height) * 2 - 1);

      if (!this.dragging) return;
      const dx = event.clientX - this.lastPointerX;
      this.lastPointerX = event.clientX;
      this.dragMoved += Math.abs(dx);
      this.tree.group.rotation.y += dx * 0.0058;
      this.dragVelocity = clamp(dx * 0.28, -3.2, 3.2);
    };

    this._onPointerUp = () => {
      this.dragging = false;
      this.canvas.classList.remove('is-dragging');
    };

    this._onPointerLeave = () => {
      if (!this.dragging) {
        this.pointerTarget.x = 0;
        this.pointerTarget.y = 0;
      }
    };

    this._onWheel = (event) => {
      event.preventDefault();
      this.targetDistance = clamp(
        this.targetDistance + event.deltaY * 0.012,
        CONFIG.camera.minDistance,
        CONFIG.camera.maxDistance,
      );
    };

    this._onResize = () => this.resize();
    this._onVisibility = () => {
      if (document.hidden) {
        this.clock.stop();
      } else {
        this.clock.start();
      }
    };

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('pointerup', this._onPointerUp, { passive: true });
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const mobile = width <= 760;
    const compact = width <= 620;
    this.isMobile = mobile;

    const dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.8 : 2);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);

    this.camera.aspect = width / Math.max(1, height);
    this.camera.fov = mobile ? 44 : 42;
    this.camera.updateProjectionMatrix();

    if (width >= 1260) {
      this.centerX = 2.85;
      this.treeScale = 1;
      this.targetDistance = CONFIG.camera.distanceDesktop;
    } else if (width > 900) {
      this.centerX = 2.95;
      this.treeScale = 0.94;
      this.targetDistance = CONFIG.camera.distanceTablet;
    } else if (!compact) {
      this.centerX = 0.55;
      this.treeScale = 0.91;
      this.targetDistance = CONFIG.camera.distanceMobile;
    } else {
      this.centerX = 0.25;
      this.treeScale = 0.86;
      this.targetDistance = CONFIG.camera.distanceMobile + 0.6;
    }

    this.targetDistance = clamp(this.targetDistance, CONFIG.camera.minDistance, CONFIG.camera.maxDistance);
    this.currentDistance = this.targetDistance;
    this.baseCamera.set(0, mobile ? 2.0 : 2.15, this.targetDistance);
    this.camera.position.copy(this.baseCamera);
    this.camera.lookAt(0.15, mobile ? 1.5 : 1.95, 0);

    this.tree.group.position.x = this.centerX;
    const treeSpread = width <= 760 ? 1.15 : width <= 1024 ? 1.22 : 1.3;
    this.tree.group.scale.set(this.treeScale * treeSpread, this.treeScale, this.treeScale * treeSpread);
    this.ornaments.layout(this.centerX, this.treeScale, treeSpread);
    this.snowflakeOrnaments.layout(this.centerX, this.treeScale, treeSpread);

    const treeTip = (CONFIG.tree.baseY + CONFIG.tree.height) * this.treeScale;
    this.star.group.position.set(this.centerX, treeTip + 0.34, 0.02);

    this.ground.group.position.set(
      this.centerX,
      CONFIG.tree.baseY * this.treeScale + Math.abs(CONFIG.tree.baseY),
      0,
    );
    this.haze.group.position.set(this.centerX, 1.2, 0);

    this.tree.setPixelRatio(dpr);
    this.snow.setPixelRatio(dpr);
    this.starfield.setPixelRatio(dpr);
    this.ground.setPixelRatio(dpr);
    this.flakes.setPixelRatio(dpr);

    this.aurora.setIntensity(
      mobile ? CONFIG.aurora.intensityMobile : CONFIG.aurora.intensityDesktop,
    );

    this.bloomPass.strength = mobile ? 0.7 : CONFIG.bloom.strength;

    this.gallery?.handleResize(this.getLayout());
  }

  getLayout() {
    return {
      centerX: this.centerX,
      treeScale: this.treeScale,
      mobile: this.isMobile,
      camera: this.camera,
    };
  }

  setGallery(gallery) {
    this.gallery = gallery;
    this.scene.add(gallery.root);
  }

  addHandRotation(deltaX) {
    this.handSpin = clamp(
      this.handSpin + deltaX * CONFIG.gestures.rotateSensitivity,
      -3.4,
      3.4,
    );
  }

  zoomBy(delta) {
    this.targetDistance = clamp(
      this.targetDistance + delta,
      CONFIG.camera.minDistance,
      CONFIG.camera.maxDistance,
    );
  }

  pickPhoto(clientX, clientY) {
    if (!this.gallery) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.gallery.getHitMeshes(), false);
    return hits.length ? hits[0].object.userData.photoId : null;
  }

  pointerIsOnPhoto(clientX, clientY) {
    return Boolean(this.pickPhoto(clientX, clientY));
  }

  updateCamera(dt) {
    this.pointer.x = damp(this.pointer.x, this.pointerTarget.x, 2.7, dt);
    this.pointer.y = damp(this.pointer.y, this.pointerTarget.y, 2.7, dt);

    this.currentDistance = damp(this.currentDistance, this.targetDistance, 3.4, dt);

    const parallax = this.isMobile ? 0.18 : 0.5;
    const targetX = this.baseCamera.x + this.pointer.x * parallax;
    const targetY = this.baseCamera.y + this.pointer.y * (this.isMobile ? 0.12 : 0.24);
    const targetZ = this.currentDistance;

    this.camera.position.x = damp(this.camera.position.x, targetX, 3.4, dt);
    this.camera.position.y = damp(this.camera.position.y, targetY, 3.4, dt);
    this.camera.position.z = damp(this.camera.position.z, targetZ, 3.4, dt);
    this.camera.lookAt(
      0.15 + this.pointer.x * 0.12,
      (this.isMobile ? 1.5 : 1.95) + this.pointer.y * 0.08,
      0,
    );
  }

  _tick() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this._tick);

    const dt = Math.min(this.clock.getDelta(), 0.05);
    const time = this.clock.elapsedTime;

    this.handSpin = damp(this.handSpin, 0, 2.5, dt);
    this.dragVelocity = damp(this.dragVelocity, 0, 3.2, dt);
    // A scattered cloud reads as "alive" only when it turns faster than the
    // tree does; the hand's own rotation stays at the same gain.
    const idleSpin = this.autoSpeed * (this.tree.mode === 'scatter' ? 1.7 : 1);
    const rotationSpeed = idleSpin + this.handSpin + this.dragVelocity;

    const ambientTime = this.reducedMotion ? time * 0.18 : time;
    this.tree.update(ambientTime, dt, rotationSpeed);
    // Tree-only decorations dissolve with the tree; the dust dims behind the
    // open photo wall so the photos own the foreground.
    const treeFade = 1 - this.tree.morph;
    this.ornaments.setFade(treeFade);
    this.snowflakeOrnaments.setFade(treeFade);
    this.ornaments.update(this.tree.group.rotation.y, ambientTime);
    this.snowflakeOrnaments.update(this.tree.group.rotation.y, ambientTime);
    this.cloudFade = damp(this.cloudFade, this.gallery?.isExpanded ? 0.46 : 1, 3.2, dt);
    this.tree.setFade(this.cloudFade);
    this.star.update(ambientTime, this.reducedMotion);
    this.snow.update(ambientTime);
    this.flakes.update(ambientTime);
    this.starfield.update(time);
    this.backdrop.update(time);
    this.haze.update(time);
    this.ground.update(time);

    this.updateCamera(dt);
    this.aurora.updateCamera(this.camera);
    this.aurora.update(ambientTime);
    this.gallery?.update(time, dt, this.camera);
    this.composer.render();

    if (!this._firstFrameSeen) {
      this._firstFrameSeen = true;
      this.onFirstFrame?.();
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    this.raf = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  dispose() {
    this.stop();
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibility);

    this.tree.dispose();
    this.ornaments.dispose();
    this.snowflakeOrnaments.dispose();
    this.star.dispose();
    this.snow.dispose();
    this.flakes.dispose();
    this.starfield.dispose();
    this.backdrop.dispose();
    this.aurora.dispose();
    this.haze.dispose();
    this.ground.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.environment?.dispose();
    this.gallery?.dispose();
  }
}
