import * as THREE from 'three';

export type RoomOptions = {
  /** Lite mode (P9): the 3D renderer stays off and the static photo shows. */
  lite: boolean;
  /** Camera movement (RA07). Off whenever the system asks for reduced motion too. */
  motion: boolean;
};

export type Room = { configure(options: RoomOptions): void };

/*
  Adaptive rendering (I10). Frames are drawn only while the room can be seen and may
  move: not in a hidden tab, behind a goal page, under a dialog, in edit mode, with
  motion off, in a light theme that hides the room, or on a low battery. Slow devices
  get a lighter scene. canvas.dataset.frames counts drawn frames, for tests.
*/
const SLOW_FRAME_MS = 70;

/** Decorative scene. Board content and interactive controls stay in the DOM. */
export function initRoom(first: HTMLCanvasElement, initial: RoomOptions = { lite: false, motion: true }): Room {
  let canvas = first;
  let options: RoomOptions = initial;
  let stop: (() => void) | undefined = start(canvas, () => options);
  return {
    configure(next: RoomOptions) {
      const was = options;
      options = next;
      if (next.lite === was.lite) { canvas.dispatchEvent(new Event('room-options')); return; }
      stop?.();
      stop = undefined;
      // A canvas keeps its first context, so the 3D scene returns on a fresh canvas.
      const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      canvas = fresh;
      if (next.lite) { prepare(canvas); canvas.dataset.scene = 'off'; }
      else stop = start(canvas, () => options);
    },
  };
}

function prepare(canvas: HTMLCanvasElement): void {
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.background = '#100f0f url("/room.jpg") center / cover no-repeat';
  canvas.style.pointerEvents = 'none';
  canvas.dataset.frames = '0';
}

function start(canvas: HTMLCanvasElement, current: () => RoomOptions): (() => void) | undefined {
  prepare(canvas);
  if (current().lite) { canvas.dataset.scene = 'off'; return undefined; }
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  } catch {
    // The CSS image remains available when WebGL is disabled or unavailable.
    canvas.dataset.scene = 'fallback';
    return undefined;
  }
  canvas.dataset.scene = 'webgl';
  const nav = navigator as Navigator & { deviceMemory?: number };
  let reduced = (nav.hardwareConcurrency ?? 8) <= 2 || (nav.deviceMemory ?? 8) <= 2;
  renderer.setPixelRatio(reduced ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(47, 1, 0.1, 120);
  camera.position.set(0, 1, 17);
  camera.lookAt(0, 0, -6);
  const architecture = new THREE.Group();
  scene.add(architecture);

  const metal = new THREE.MeshStandardMaterial({
    color: 0x80949f, metalness: 0.9, roughness: 0.3,
    transparent: true, opacity: 0.12, depthWrite: false,
  });
  const slate = new THREE.MeshBasicMaterial({ color: 0x6485a4, transparent: true, opacity: 0.19, depthWrite: false });
  const copper = new THREE.MeshBasicMaterial({ color: 0xd18c58, transparent: true, opacity: 0.16, depthWrite: false });
  const amber = new THREE.MeshBasicMaterial({ color: 0xf2ba79, transparent: true, opacity: 0.17, depthWrite: false });

  // Elliptical ribs have actual thickness and successive depths. Leave the
  // middle open so illumination never interferes with readable board content.
  for (let layer = 0; layer < 5; layer += 1) {
    const points: THREE.Vector3[] = [];
    const radius = 11.2 + layer * 0.65;
    for (let step = 0; step <= 64; step += 1) {
      const angle = (step / 64) * Math.PI;
      points.push(new THREE.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.86 - 4.1, -layer * 4.5));
    }
    const curve = new THREE.CatmullRomCurve3(points);
    architecture.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.115, 6, false), metal));
    architecture.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.018, 4, false), layer % 2 ? amber : slate));
  }
  const floorLight = new THREE.Mesh(new THREE.TorusGeometry(11.5, 0.025, 4, 100), copper);
  floorLight.rotation.x = Math.PI / 2;
  floorLight.position.set(0, -4.3, -3);
  architecture.add(floorLight);
  scene.add(new THREE.HemisphereLight(0xffe7c8, 0x192025, 2));
  const fill = new THREE.PointLight(0x799abd, 12, 35);
  fill.position.set(-9, 4, 8);
  scene.add(fill);

  const dustGeometry = new THREE.BufferGeometry();
  const positions = new Float32Array(45 * 3);
  // Deterministic seeds avoid changing the composition on every resize.
  for (let index = 0; index < 45; index += 1) {
    positions[index * 3] = Math.sin(index * 127.1) * 16;
    positions[index * 3 + 1] = Math.cos(index * 311.7) * 8;
    positions[index * 3 + 2] = -3 - (index % 12) * 2;
  }
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const dustMaterial = new THREE.PointsMaterial({ color: 0xf3cf98, size: 0.022, transparent: true, opacity: 0.18, depthWrite: false });
  const dust = new THREE.Points(dustGeometry, dustMaterial);
  scene.add(dust);

  const background = new THREE.Scene();
  const backgroundCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const backgroundMaterial = new THREE.ShaderMaterial({
    uniforms: { photo: { value: null }, uvScale: { value: new THREE.Vector2(1, 1) } },
    vertexShader: 'varying vec2 imageUv; void main(){ imageUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `uniform sampler2D photo;
      uniform vec2 uvScale;
      varying vec2 imageUv;
      void main() {
        vec2 p = (imageUv - .5) * uvScale + .5;
        gl_FragColor = texture2D(photo, p);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  background.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), backgroundMaterial));
  let photo: THREE.Texture | undefined;
  let ready = false;
  let disposed = false;
  let lost = false;
  let frame = 0;
  let lastTime = 0;
  let elapsed = 0;
  let pointerX = 0;
  let pointerY = 0;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mouse = window.matchMedia('(hover: hover) and (pointer: fine)');
  let lowBattery = false;
  const hiddenByTheme = () => getComputedStyle(canvas).display === 'none';
  const paused = () => motion.matches || !current().motion || lowBattery || document.hidden
    || document.body.classList.contains('editing') || document.body.classList.contains('reading')
    || !!document.querySelector('dialog[open]') || hiddenByTheme();
  /** Room lighting follows the theme's --room-line and --room-glow tokens. */
  function light(): void {
    const css = getComputedStyle(document.documentElement);
    const line = css.getPropertyValue('--room-line').trim(), glow = css.getPropertyValue('--room-glow').trim();
    if (line) { metal.color.set(line); slate.color.set(line); }
    if (glow) { amber.color.set(glow); copper.color.set(glow); dustMaterial.color.set(glow); }
  }
  function reduce(): void {
    if (reduced) return;
    reduced = true;
    canvas.dataset.quality = 'reduced';
    renderer.setPixelRatio(1);
    dust.visible = false;
    resize();
  }
  if (reduced) { canvas.dataset.quality = 'reduced'; dust.visible = false; }
  let slowFrames = 0;

  let frames = 0;
  function render(): void {
    if (disposed || lost) return;
    canvas.dataset.frames = String(++frames);
    renderer.clear();
    if (ready) renderer.render(background, backgroundCamera);
    renderer.clearDepth();
    renderer.render(scene, camera);
  }

  function resize(): void {
    if (disposed) return;
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (photo) {
      const image = photo.image as { width: number; height: number };
      const imageAspect = image.width / image.height;
      const viewAspect = width / height;
      (backgroundMaterial.uniforms.uvScale.value as THREE.Vector2).set(
        viewAspect < imageAspect ? viewAspect / imageAspect : 1,
        viewAspect > imageAspect ? imageAspect / viewAspect : 1,
      );
    }
    render();
  }

  function animate(time: number): void {
    frame = 0;
    if (disposed || lost || paused()) return;
    if (time - lastTime >= 1000 / 30) {
      // Many slow frames in a row: draw a lighter scene from now on.
      slowFrames = time - lastTime > SLOW_FRAME_MS && time - lastTime < 1000 ? slowFrames + 1 : 0;
      if (slowFrames > 20) reduce();
      elapsed += Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;
      camera.position.x += (pointerX * 0.16 - camera.position.x) * 0.06;
      camera.position.y += (1 - pointerY * 0.10 - camera.position.y) * 0.06;
      camera.lookAt(0, 0, -6);
      dust.position.y = Math.sin(elapsed * 0.13) * 0.09;
      render();
    }
    frame = requestAnimationFrame(animate);
  }

  function syncMotion(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    if (paused()) {
      // A still camera avoids leaving the reduced motion view tilted.
      camera.position.set(0, 1, 17);
      camera.lookAt(0, 0, -6);
      render();
    } else if (!disposed && !lost) {
      lastTime = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }

  function move(event: PointerEvent): void {
    if (event.pointerType !== 'mouse' || !mouse.matches || paused()) return;
    pointerX = (event.clientX / window.innerWidth - 0.5) * 2;
    pointerY = (event.clientY / window.innerHeight - 0.5) * 2;
  }
  function contextLost(event: Event): void {
    event.preventDefault();
    lost = true;
    cancelAnimationFrame(frame);
    // Context loss clears the transparent buffer and exposes the CSS image.
    canvas.dataset.scene = 'fallback';
  }
  function contextRestored(): void {
    lost = false;
    canvas.dataset.scene = 'webgl';
    resize();
    syncMotion();
  }
  const observer = new MutationObserver(syncMotion);
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
  // Theme and display changes on <html>: new lighting, maybe a hidden room.
  const themeObserver = new MutationObserver(() => { light(); syncMotion(); });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-season'] });
  canvas.addEventListener('room-options', syncMotion);
  type Battery = EventTarget & { charging: boolean; level: number };
  const battery = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery?.();
  const checkBattery = (b: Battery) => { lowBattery = !b.charging && b.level <= 0.2; syncMotion(); };
  let batteryInfo: Battery | undefined;
  const onBattery = () => { if (batteryInfo) checkBattery(batteryInfo); };
  void battery?.then(b => {
    if (disposed) return;
    batteryInfo = b;
    checkBattery(b);
    b.addEventListener('levelchange', onBattery);
    b.addEventListener('chargingchange', onBattery);
  }).catch(() => { /* no battery information: keep animating */ });
  // Dialog open changes are observed independently from body class changes.
  const dialogObserver = new MutationObserver(syncMotion);
  dialogObserver.observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
  document.addEventListener('visibilitychange', syncMotion);
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', move, { passive: true });
  motion.addEventListener('change', syncMotion);
  canvas.addEventListener('webglcontextlost', contextLost);
  canvas.addEventListener('webglcontextrestored', contextRestored);
  new THREE.TextureLoader().load('/room.jpg', (texture) => {
    if (disposed) { texture.dispose(); return; }
    photo = texture;
    texture.colorSpace = THREE.SRGBColorSpace;
    backgroundMaterial.uniforms.photo.value = texture;
    ready = true;
    resize();
  }, undefined, () => { ready = false; render(); });
  light();
  resize();
  syncMotion();

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    batteryInfo?.removeEventListener('levelchange', onBattery);
    batteryInfo?.removeEventListener('chargingchange', onBattery);
    observer.disconnect();
    themeObserver.disconnect();
    dialogObserver.disconnect();
    canvas.removeEventListener('room-options', syncMotion);
    document.removeEventListener('visibilitychange', syncMotion);
    window.removeEventListener('resize', resize);
    window.removeEventListener('pointermove', move);
    motion.removeEventListener('change', syncMotion);
    canvas.removeEventListener('webglcontextlost', contextLost);
    canvas.removeEventListener('webglcontextrestored', contextRestored);
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points) object.geometry.dispose();
    });
    background.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    [metal, slate, copper, amber, dustMaterial, backgroundMaterial].forEach((material) => material.dispose());
    photo?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) dispose(); };
  window.addEventListener('pagehide', onPageHide);
  return () => { window.removeEventListener('pagehide', onPageHide); dispose(); };
}
