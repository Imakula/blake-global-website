// Visibility-aware Three.js hero scene. Keeps the full desktop scene quality.
window.initBlakeHero3D = function (canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof THREE === "undefined" || canvas.dataset.init === "1") return;
  const parent = canvas.parentElement;
  if (!parent) return;
  canvas.dataset.init = "1";

  const smallScreen = window.matchMedia("(max-width: 767px)").matches;
  const lowPower = smallScreen ||
    (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (navigator.connection && navigator.connection.saveData);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const width = Math.max(1, parent.clientWidth);
  const height = Math.max(1, parent.clientHeight);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
  camera.position.z = 7.2;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !lowPower,
    alpha: true,
    powerPreference: lowPower ? "low-power" : "high-performance"
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.15 : 1.5));
  renderer.setSize(width, height);

  const group = new THREE.Group();
  scene.add(group);
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));

  const keyLight = new THREE.DirectionalLight(0x38bdf8, 2.2);
  keyLight.position.set(5, 6, 5);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x10b981, 1.8);
  rimLight.position.set(-5, -4, 3);
  scene.add(rimLight);

  const globeWire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.75, 2),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, wireframe: true, transparent: true, opacity: 0.45 })
  );
  group.add(globeWire);

  const coreMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 24, 24),
    new THREE.MeshPhongMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.35, shininess: 80, transparent: true, opacity: 0.6 })
  );
  group.add(coreMesh);

  const ring1 = new THREE.Mesh(
    new THREE.TorusGeometry(2.45, 0.032, 16, 90),
    new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669, emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.2 })
  );
  ring1.rotation.set(Math.PI / 3, Math.PI / 6, 0);
  group.add(ring1);

  const ring2 = new THREE.Mesh(
    new THREE.TorusGeometry(2.85, 0.025, 16, 90),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.35, metalness: 0.85, roughness: 0.2 })
  );
  ring2.rotation.set(-Math.PI / 3, 0, Math.PI / 4);
  group.add(ring2);

  const colors = [0x10b981, 0x38bdf8, 0xf59e0b, 0x8b5cf6, 0xec4899];
  const capsules = [];
  const capGeo = new THREE.CapsuleGeometry(0.14, 0.28, 8, 16);
  for (let i = 0; i < 10; i++) {
    const mesh = new THREE.Mesh(
      capGeo,
      new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.2, metalness: 0.45 })
    );
    group.add(mesh);
    capsules.push({
      mesh,
      speed: 0.14 + (i % 4) * 0.04,
      radius: 2.1 + (i % 3) * 0.55,
      offset: (i / 10) * Math.PI * 2,
      yAmp: 0.65 + (i % 3) * 0.3
    });
  }

  let targetX = 0;
  let targetY = 0;
  let rafId = 0;
  let visible = true;
  let destroyed = false;
  const clock = new THREE.Clock();
  const motionScale = reducedMotion ? 0.25 : 1;

  function draw() {
    if (destroyed) return;
    const t = clock.getElapsedTime();
    {
      group.rotation.y += (targetY - group.rotation.y) * 0.025 + 0.0012 * motionScale;
      group.rotation.x += (targetX - group.rotation.x) * 0.025;
      globeWire.rotation.y = t * 0.08 * motionScale;
      ring1.rotation.z = t * 0.11 * motionScale;
      ring2.rotation.y = -t * 0.09 * motionScale;
      capsules.forEach((c) => {
        const a = t * c.speed + c.offset;
        c.mesh.position.set(Math.cos(a) * c.radius, Math.sin(a * 1.2) * c.yAmp, Math.sin(a) * c.radius);
        c.mesh.rotation.x += 0.005;
        c.mesh.rotation.y += 0.006;
      });
    }
    renderer.render(scene, camera);
  }

  function animate() {
    rafId = 0;
    if (destroyed || !visible || document.hidden) return;
    draw();
    rafId = requestAnimationFrame(animate);
  }
  function start() {
    if (destroyed || !visible || document.hidden || rafId) return;
    rafId = requestAnimationFrame(animate);
  }
  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }
  function resize() {
    if (destroyed) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    if (!rafId) draw();
  }

  const onPointerMove = (event) => {
    if (lowPower || reducedMotion) return;
    const rect = parent.getBoundingClientRect();
    targetY = (((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1) * 0.4;
    targetX = (((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1) * 0.25;
  };
  const onVisibilityChange = () => {
    if (document.hidden) stop();
    else start();
  };
  const onPageHide = (event) => {
    stop();
    if (event.persisted) return;
    destroyed = true;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    parent.removeEventListener("pointermove", onPointerMove);
    if (intersectionObserver) intersectionObserver.disconnect();
    if (resizeObserver) resizeObserver.disconnect();
    window.removeEventListener("resize", resize);
    renderer.dispose();
  };
  const onPageShow = () => start();

  parent.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);

  let intersectionObserver;
  if ("IntersectionObserver" in window) {
    intersectionObserver = new IntersectionObserver((entries) => {
      visible = !!entries[0]?.isIntersecting;
      if (visible) start();
      else stop();
    }, { threshold: 0.05 });
    intersectionObserver.observe(parent);
  }

  let resizeObserver;
  if ("ResizeObserver" in window) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(parent);
  } else {
    window.addEventListener("resize", resize, { passive: true });
  }

  draw();
  start();
};
