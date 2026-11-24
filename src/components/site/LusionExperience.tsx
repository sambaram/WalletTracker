import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// High-Precision Shaders for 3D Data Globe & Network Topology
// -----------------------------------------------------------------------------

// Holographic Inner Sphere: Void Dark Core + Dual Solana Emerald & Violet Fresnel Glow
const GLOBE_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vNormal;
  varying vec3 vViewPosition;

  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPosition = viewMatrix * modelMatrix * vec4(position, 1.0);
    vViewPosition = -mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const GLOBE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uSolanaPurple;
  uniform vec3 uSolanaGreen;
  uniform vec3 uBaseColor;

  varying vec3 vNormal;
  varying vec3 vViewPosition;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPosition);

    float NdotV = max(dot(N, V), 0.0);
    // Smooth, deep Fresnel rim halo
    float fresnel = pow(1.0 - NdotV, 2.8);

    // Dual rim colors: Emerald on right, Violet on left
    float side = clamp(N.x * 0.5 + 0.5, 0.0, 1.0);
    vec3 rimColor = mix(uSolanaPurple, uSolanaGreen, side);

    vec3 finalColor = uBaseColor + rimColor * fresnel * 0.95;
    gl_FragColor = vec4(finalColor, 0.94);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (3D Data Globe & Network Topology)
// -----------------------------------------------------------------------------

export function LusionExperience() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isSupported, setIsSupported] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || !containerRef.current) return;

    // Check WebGL availability safely
    try {
      const testCanvas = document.createElement("canvas");
      const gl = testCanvas.getContext("webgl") || testCanvas.getContext("experimental-webgl");
      if (!gl) {
        setIsSupported(false);
        return;
      }
    } catch {
      setIsSupported(false);
      return;
    }

    const container = containerRef.current;
    let width = container.clientWidth || window.innerWidth;
    let height = container.clientHeight || window.innerHeight;

    // 1. Scene, Camera, Renderer
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 80);
    camera.position.set(0, 0, 5.8);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    // Master Group positioned on the right side on desktop
    const globeGroup = new THREE.Group();
    globeGroup.position.set(width > 768 ? 1.65 : 0, 0, 0);
    // 23.5-degree natural Earth/network axial tilt
    globeGroup.rotation.z = THREE.MathUtils.degToRad(18);
    globeGroup.rotation.x = THREE.MathUtils.degToRad(12);
    scene.add(globeGroup);

    const GLOBE_RADIUS = 1.45;

    // 2. Holographic Inner Core (Occludes backside nodes for true 3D depth perception)
    const innerGeometry = new THREE.SphereGeometry(GLOBE_RADIUS * 0.985, 48, 48);
    const innerMaterial = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERTEX_SHADER,
      fragmentShader: GLOBE_FRAGMENT_SHADER,
      uniforms: {
        uSolanaPurple: { value: new THREE.Color("#9945FF") },
        uSolanaGreen: { value: new THREE.Color("#00FFA3") },
        uBaseColor: { value: new THREE.Color("#030508") },
      },
      transparent: true,
      depthTest: true,
      depthWrite: true,
    });
    const innerGlobe = new THREE.Mesh(innerGeometry, innerMaterial);
    globeGroup.add(innerGlobe);

    // 3. Delicate Wireframe Geodesic Coordinate Lat-Long Grid
    const wireframeGeometry = new THREE.SphereGeometry(GLOBE_RADIUS, 32, 20);
    const wireframeMaterial = new THREE.MeshBasicMaterial({
      color: 0x00FFA3,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
    });
    const wireframeGlobe = new THREE.Mesh(wireframeGeometry, wireframeMaterial);
    globeGroup.add(wireframeGlobe);

    // 4. Genuine 3D Instanced Data Nodes (Fibonacci Golden Spiral Distribution)
    // Using true 3D Instanced Spheres prevents any 2D billboard/pointSize clipping bugs!
    const nodeCount = 160;
    const nodeSphereGeometry = new THREE.SphereGeometry(0.024, 10, 8);
    const nodeMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
    });
    const nodeMesh = new THREE.InstancedMesh(nodeSphereGeometry, nodeMaterial, nodeCount);

    const solanaGreen = new THREE.Color("#00FFA3");
    const solanaPurple = new THREE.Color("#9945FF");
    const solanaWhite = new THREE.Color("#FFFFFF");

    const nodeVectors: THREE.Vector3[] = [];
    const nodePhases: number[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < nodeCount; i++) {
      // Golden Spiral Fibonacci distribution
      const y = 1 - (i / (nodeCount - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = 2.399963 * i; // Golden ratio angle in radians

      const x = Math.cos(theta) * radiusAtY;
      const z = Math.sin(theta) * radiusAtY;

      const vec = new THREE.Vector3(x, y, z).multiplyScalar(GLOBE_RADIUS);
      nodeVectors.push(vec);
      nodePhases.push(Math.random() * Math.PI * 2);

      dummy.position.copy(vec);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      nodeMesh.setMatrixAt(i, dummy.matrix);

      // Node color: 65% Solana Emerald, 25% Purple, 10% White
      const rand = Math.random();
      const col = rand > 0.35 ? solanaGreen : rand > 0.1 ? solanaPurple : solanaWhite;
      nodeMesh.setColorAt(i, col);
    }
    nodeMesh.instanceMatrix.needsUpdate = true;
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
    globeGroup.add(nodeMesh);

    // 5. Great Circle Network Arcs (Continuous 3D Curves with Photons)
    const arcGroup = new THREE.Group();
    globeGroup.add(arcGroup);

    const arcCount = 24;
    const arcCurves: THREE.QuadraticBezierCurve3[] = [];
    const arcPhases: number[] = [];

    for (let a = 0; a < arcCount; a++) {
      const idx1 = Math.floor(Math.random() * nodeCount);
      let idx2 = Math.floor(Math.random() * nodeCount);
      while (idx1 === idx2) idx2 = Math.floor(Math.random() * nodeCount);

      const p1 = nodeVectors[idx1]!;
      const p2 = nodeVectors[idx2]!;
      const dist = p1.distanceTo(p2);

      // Connect medium-distance nodes
      if (dist < 0.6 || dist > 2.2) continue;

      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const arcAltitude = GLOBE_RADIUS + dist * 0.28;
      mid.normalize().multiplyScalar(arcAltitude);

      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      arcCurves.push(curve);
      arcPhases.push(Math.random());

      const points = curve.getPoints(24);
      const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
      const isGreen = a % 2 === 0;
      const lineMaterial = new THREE.LineBasicMaterial({
        color: isGreen ? 0x00FFA3 : 0x9945FF,
        transparent: true,
        opacity: 0.35,
      });
      const line = new THREE.Line(lineGeometry, lineMaterial);
      arcGroup.add(line);
    }

    // Traveling Photons (Transactions flying across arcs)
    const photonCount = arcCurves.length;
    const photonGeometry = new THREE.SphereGeometry(0.02, 8, 8);
    const photonMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
    });
    const photonMesh = new THREE.InstancedMesh(photonGeometry, photonMaterial, photonCount);
    for (let p = 0; p < photonCount; p++) {
      dummy.position.copy(arcCurves[p]!.getPoint(0));
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      photonMesh.setMatrixAt(p, dummy.matrix);
      photonMesh.setColorAt(p, solanaWhite);
    }
    photonMesh.instanceMatrix.needsUpdate = true;
    if (photonMesh.instanceColor) photonMesh.instanceColor.needsUpdate = true;
    arcGroup.add(photonMesh);

    // 6. Orbital Telemetry Rings (Satellite Orbits)
    const ringGroup = new THREE.Group();
    globeGroup.add(ringGroup);

    // Ring 1: Equatorial Orbit
    const ring1Geometry = new THREE.BufferGeometry();
    const ring1Points: THREE.Vector3[] = [];
    const r1Radius = GLOBE_RADIUS * 1.35;
    for (let r = 0; r <= 64; r++) {
      const angle = (r / 64) * Math.PI * 2;
      ring1Points.push(new THREE.Vector3(Math.cos(angle) * r1Radius, 0, Math.sin(angle) * r1Radius));
    }
    ring1Geometry.setFromPoints(ring1Points);
    const ring1Material = new THREE.LineBasicMaterial({
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.3,
    });
    const ring1 = new THREE.Line(ring1Geometry, ring1Material);
    ring1.rotation.x = THREE.MathUtils.degToRad(20);
    ringGroup.add(ring1);

    // Ring 2: Polar Orbit
    const ring2Geometry = new THREE.BufferGeometry();
    const ring2Points: THREE.Vector3[] = [];
    const r2Radius = GLOBE_RADIUS * 1.48;
    for (let r = 0; r <= 64; r++) {
      const angle = (r / 64) * Math.PI * 2;
      ring2Points.push(new THREE.Vector3(Math.cos(angle) * r2Radius, Math.sin(angle) * r2Radius, 0));
    }
    ring2Geometry.setFromPoints(ring2Points);
    const ring2Material = new THREE.LineBasicMaterial({
      color: 0x9945FF,
      transparent: true,
      opacity: 0.25,
    });
    const ring2 = new THREE.Line(ring2Geometry, ring2Material);
    ring2.rotation.y = THREE.MathUtils.degToRad(50);
    ringGroup.add(ring2);

    // 7. Ambient Mempool Telemetry Dust (160 micro-satellites with sizeAttenuation)
    const dustCount = 160;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let d = 0; d < dustCount; d++) {
      const r = GLOBE_RADIUS * 1.1 + Math.random() * 0.7;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 2 - 1);
      dustPositions[d * 3 + 0] = r * Math.sin(ph) * Math.cos(th);
      dustPositions[d * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      dustPositions[d * 3 + 2] = r * Math.cos(ph);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dustMaterial = new THREE.PointsMaterial({
      size: 0.035, // Size in true world units (never giant billboard squares!)
      sizeAttenuation: true,
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });
    const dustPoints = new THREE.Points(dustGeometry, dustMaterial);
    globeGroup.add(dustPoints);

    // 8. Smooth Mouse Tracking with Physics Inertia
    const targetMouse = { x: 0, y: 0 };
    const currentMouse = { x: 0, y: 0 };

    function onMouseMove(e: MouseEvent) {
      targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    // 9. GSAP Scrollytelling Choreography
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: "body",
          start: "top top",
          end: "bottom bottom",
          scrub: 1.0,
        },
      });

      // Chapter 1: Hero -> Capabilities (Globe zooms slightly & shifts to center)
      tl.to(
        globeGroup.position,
        {
          x: 0,
          y: -0.2,
          z: 0.4,
          ease: "power2.inOut",
        },
        0.1
      ).to(
        globeGroup.rotation,
        {
          y: Math.PI * 0.8,
          ease: "none",
        },
        0.1
      );

      // Chapter 2: Capabilities -> Architecture (Node expansion & ring acceleration)
      tl.to(
        ringGroup.rotation,
        {
          z: Math.PI * 1.5,
          ease: "power2.inOut",
        },
        0.45
      ).to(
        globeGroup.scale,
        {
          x: 0.85,
          y: 0.85,
          z: 0.85,
          ease: "power2.inOut",
        },
        0.45
      );

      // Chapter 3: Architecture -> Pricing (Smoothly recess into ambient dark void)
      tl.to(
        globeGroup.position,
        {
          x: 0,
          y: -0.6,
          z: -1.5,
          ease: "power3.out",
        },
        0.75
      ).to(
        globeGroup.scale,
        {
          x: 0.65,
          y: 0.65,
          z: 0.65,
          ease: "power2.out",
        },
        0.75
      );
    });

    // 10. Animation Render Loop (60-120 FPS Clock)
    const clock = new THREE.Clock();
    let animId = 0;
    let isTabVisible = true;

    function handleVisibilityChange() {
      isTabVisible = !document.hidden;
      if (isTabVisible && !animId) {
        clock.start();
        animate();
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    function animate() {
      if (!isTabVisible) {
        animId = 0;
        return;
      }
      animId = requestAnimationFrame(animate);
      const elapsedTime = clock.getElapsedTime();

      // Mouse inertia physics
      currentMouse.x += (targetMouse.x - currentMouse.x) * 0.05;
      currentMouse.y += (targetMouse.y - currentMouse.y) * 0.05;

      // Continuous axial rotation (Earth / Solana decentralized network rotation)
      globeGroup.rotation.y = elapsedTime * 0.12 + currentMouse.x * 0.35;
      globeGroup.rotation.x = THREE.MathUtils.degToRad(12) + currentMouse.y * 0.25;

      // Animate node pulsing (subtle breathing)
      for (let i = 0; i < nodeCount; i++) {
        const pulse = 0.8 + 0.35 * Math.sin(elapsedTime * 3.2 + nodePhases[i]!);
        dummy.position.copy(nodeVectors[i]!);
        dummy.scale.setScalar(pulse);
        dummy.updateMatrix();
        nodeMesh.setMatrixAt(i, dummy.matrix);
      }
      nodeMesh.instanceMatrix.needsUpdate = true;

      // Animate traveling photons along arcs
      for (let p = 0; p < photonCount; p++) {
        const progress = (elapsedTime * 0.32 + arcPhases[p]!) % 1.0;
        const pt = arcCurves[p]!.getPoint(progress);
        dummy.position.copy(pt);
        dummy.scale.setScalar(1.0 + 0.3 * Math.sin(progress * Math.PI));
        dummy.updateMatrix();
        photonMesh.setMatrixAt(p, dummy.matrix);
      }
      photonMesh.instanceMatrix.needsUpdate = true;

      // Independent orbital ring rotations
      ring1.rotation.y = elapsedTime * 0.18;
      ring2.rotation.z = -elapsedTime * 0.14;

      // Ambient dust rotation
      dustPoints.rotation.y = -elapsedTime * 0.06;

      renderer.render(scene, camera);
    }
    animate();

    // 11. Responsive Viewport Resize Handler
    function onResize() {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));

      globeGroup.position.x = width > 768 ? 1.65 : 0;
    }
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(animId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", onResize);
      ctx.revert();

      // Clean memory disposal
      innerGeometry.dispose();
      innerMaterial.dispose();
      wireframeGeometry.dispose();
      wireframeMaterial.dispose();
      nodeSphereGeometry.dispose();
      nodeMaterial.dispose();
      nodeMesh.dispose();
      photonGeometry.dispose();
      photonMaterial.dispose();
      photonMesh.dispose();
      ring1Geometry.dispose();
      ring1Material.dispose();
      ring2Geometry.dispose();
      ring2Material.dispose();
      dustGeometry.dispose();
      dustMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (!isSupported) return null;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full overflow-hidden opacity-90 transition-opacity duration-1000"
      style={{
        maskImage: "radial-gradient(ellipse 65% 75% at 75% 48%, black 40%, transparent 85%)",
        WebkitMaskImage: "radial-gradient(ellipse 65% 75% at 75% 48%, black 40%, transparent 85%)",
      }}
    />
  );
}
