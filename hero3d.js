// Interactive Three.js 3D Bio-Globe & Floating Nutraceutical Capsules
window.initBlakeHero3D = function (canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof THREE === "undefined" || canvas.dataset.init === "1") return;
  canvas.dataset.init = "1";

  const parent = canvas.parentElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    45,
    parent.clientWidth / Math.max(1, parent.clientHeight),
    0.1,
    100
  );
  camera.position.z = 7.2;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(parent.clientWidth, parent.clientHeight);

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
    capsules.push({ mesh, speed: 0.14 + (i % 4) * 0.04, radius: 2.1 + (i % 3) * 0.55, offset: (i / 10) * Math.PI * 2, yAmp: 0.65 + (i % 3) * 0.3 });
  }

  let targetX = 0;
  let targetY = 0;
  window.addEventListener("pointermove", (e) => {
    const rect = parent.getBoundingClientRect();
    targetY = (((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1) * 0.4;
    targetX = (((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1) * 0.25;
  }, { passive: true });

  window.addEventListener("resize", () => {
    camera.aspect = parent.clientWidth / Math.max(1, parent.clientHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(parent.clientWidth, parent.clientHeight);
  });

  let isHeroVisible = true;
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      isHeroVisible = entries[0]?.isIntersecting ?? true;
    }, { threshold: 0.05 }).observe(parent);
  }

  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    if (!isHeroVisible || document.hidden) return;
    const t = clock.getElapsedTime();
    group.rotation.y += (targetY - group.rotation.y) * 0.025 + 0.0012;
    group.rotation.x += (targetX - group.rotation.x) * 0.025;
    globeWire.rotation.y = t * 0.08;
    ring1.rotation.z = t * 0.11;
    ring2.rotation.y = -t * 0.09;
    capsules.forEach((c) => {
      const a = t * c.speed + c.offset;
      c.mesh.position.set(Math.cos(a) * c.radius, Math.sin(a * 1.2) * c.yAmp, Math.sin(a) * c.radius);
      c.mesh.rotation.x += 0.005;
      c.mesh.rotation.y += 0.006;
    });
    renderer.render(scene, camera);
  }
  animate();
};
