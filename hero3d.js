// Lightweight, visibility-aware Three.js hero scene for desktop and mobile.
window.initBlakeHero3D = function (canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof THREE === "undefined" || canvas.dataset.init === "1") return;
  canvas.dataset.init = "1";

  const parent = canvas.parentElement;
  if (!parent) return;

  const isSmallScreen = window.matchMedia("(max-width: 767px)").matches;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const lowPower = isSmallScreen || (navigator.deviceMemory && navigator.deviceMemory <= 4) ||
    (navigator.connection && navigator.connection.saveData);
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
  const pixelRatio = Math.min(window.devicePixelRatio || 1, lowPower ? 1 : 1.35);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height);

  const group = new THREE.Group();
  scene.add(group);
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));

  const keyLight = new THREE.DirectionalLight(0x38bdf8, 2.0);
  keyLight.position.set(5, 6, 5);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x10b981, 1.5);
  rimLight.position.set(-5, -4, 3);
  scene.add(rimLight);

  group.add(new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.75, lowPower ? 1 : 2),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, wireframe: true, transparent: true, opacity: 0.45 })
  ));
  group.add(new THREE.Mesh(
    new THREE.SphereGeometry(1.1, lowPower ? 16 : 24, lowPower ? 16 : 24),
    new THREE.MeshPhongMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.3, shininess: 70, transparent: true, opacity: 0.6 })
  ));

  const ring1 = new THREE.Mesh(
    new THREE.TorusGeometry(2.45, 0.032, lowPower ? 8 : 12, lowPower ? 48 : 72),
    new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669, emissiveIntensity: 0.35, metalness: 0.7, roughness: 0.25 })
  );
  ring1.rotation.set(Math.PI / 3, Math.PI / 6, 0);
  group.add(ring1);

  const ring2 = new THREE.Mesh(
    new THREE.TorusGeometry(2.85, 0.025, lowPower ? 8 : 12, lowPower ? 48 : 72),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.3, metalness: 0.75, roughness: 0.25 })
  );
  ring2.rotation.set(-Math.PI / 3, 0, Math.PI / 4);
  group.add(ring2);

  const colors = [0x10b981, 0x38bdf8, 0xf59e0b, 0x8b5cf6, 0xec4899];
  const capsules = [];
  const capGeo = new THREE.CapsuleGeometry(0.14, 0.28, lowPower ? 4 : 6, lowPower ? 8 : 12);
  const capsuleCount = lowPower ? 5 : 10;
  for (let i = 0; i < capsuleCount; i++) {
    const mesh = new THREE.Mesh(
      capGeo,
      new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.25, metalness: 0.35 })
    );
    group.add(mesh);
    capsules.push({
      mesh,
      speed: 0.14 + (i % 4) * 0.04,
      radius: 2.1 + (i % 3) * 0.55,
      offset: (i / capsuleCount) * Math.PI * 2,
      yAmp: 0.65 + (i % 3) * 0.3
    });
  }

  let targetX = 0;
  let targetY = 0;
  let rafId = 0;
  let visible = true;
  let destroyed = false;
  const clock = new THREE.Clock();

  function resize() {
    if (destroyed) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    draw();
  }

  function draw() {
    if (destroyed) return;
    const t = clock.getElapsedTime();
    if (!reducedMotion) {
      group.rotation.y += (targetY - group.rotation.y) * 0.025 + 0.001;
      group.rotation.x += (targetX - group.rotation.x) * 0.025;
      ring1.rotation.z = t * 0.11;
      ring2.rotation.y = -t * 0.09;
      capsules.forEach((c) => {
        const angle = t * c.speed + c.offset;
        c.mesh.position.set(Math.cos(angle) * c.radius, Math.sin(angle * 1.2) * c.yAmp, Math.sin(angle) * c.radius);
        c.mesh.rotation.x += 0.004;
        c.mesh.rotation.y += 0.005;
      });
    }
    renderer.render(scene, camera);
  }

  function animate() {
    if (destroyed || !visible || document.hidden || reducedMotion) {
      rafId = 0;
      draw();
      return;
    }
    draw();
    rafId = requestAnimationFrame(animate);
  }

  function start() {
    if (destroyed || !visible || document.hidden || reducedMotion || rafId) return;
    clock.start();
    rafId = requestAnimationFrame(animate);
  }
  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  const onVisibility = () => {
    if (document.hidden) stop();
    else start();
  };
  document.addEventListener("visibilitychange", onVisibility);

  let observer;
  if ("IntersectionObserver" in window) {
    observer = new IntersectionObserver((entries) => {
      visible = !!entries[0]?.isIntersecting;
      if (visible) start();
      else stop();
    }, { threshold: 0.05 });
    observer.observe(parent);
  }

  if (!lowPower && !reducedMotion && window.matchMedia("(pointer: fine)").matches) {
    window.addEventListener("pointermove", (event) => {
      const rect = parent.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      targetY = ((event.clientX - rect.left) / Math.max(1, rect.width) * 2 - 1) * 0.4;
      targetX = ((event.clientY - rect.top) / Math.max(1, rect.height) * 2 - 1) * 0.25;
    }, { passive: true });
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
  window.addEventListener("pagehide", () => {
    destroyed = true;
    stop();
    document.removeEventListener("visibilitychange", onVisibility);
    if (observer) observer.disconnect();
    if (resizeObserver) resizeObserver.disconnect();
    renderer.dispose();
  }, { once: true });
};
