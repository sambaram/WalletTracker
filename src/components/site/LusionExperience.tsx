import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// Shaders: Atmospheric Ionosphere Halo (Volumetric Limb Glow)
// -----------------------------------------------------------------------------

const ATMOSPHERE_VERTEX_SHADER = /* glsl */ `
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

const ATMOSPHERE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uSolanaPurple;
  uniform vec3 uSolanaGreen;

  varying vec3 vNormal;
  varying vec3 vViewPosition;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPosition);

    float NdotV = max(dot(N, V), 0.0);
    // Ethereal limb atmosphere curve (Earth / sci-fi planetary limb)
    float fresnel = pow(1.0 - NdotV, 3.2);

    float side = clamp(N.x * 0.5 + 0.5, 0.0, 1.0);
    vec3 haloColor = mix(uSolanaPurple, uSolanaGreen, side);

    // Glowing limb fade
    gl_FragColor = vec4(haloColor, fresnel * 0.85);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (Hyper-Tactile Luxury 3D Data Globe)
// -----------------------------------------------------------------------------

export function LusionExperience() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isSupported, setIsSupported] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || !containerRef.current) return;

    // Check WebGL availability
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

    // -------------------------------------------------------------------------
    // 1. Scene, Camera, High-Performance WebGL Renderer
    // -------------------------------------------------------------------------
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0, 5.4);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    // -------------------------------------------------------------------------
    // 2. High-End Cinema 4D Studio Lighting Pipeline
    // -------------------------------------------------------------------------
    // Ambient fill for deep aerospace shadows
    const ambientLight = new THREE.AmbientLight(0x040810, 1.8);
    scene.add(ambientLight);

    // Key Specular Studio Light (Creates sharp, luxury watch-crystal highlights)
    const keyLight = new THREE.DirectionalLight(0xffffff, 4.5);
    keyLight.position.set(4, 5, 5);
    scene.add(keyLight);

    // Cold Blue Fill Light (Front-left fill for volumetric depth)
    const fillLight = new THREE.DirectionalLight(0x182438, 2.2);
    fillLight.position.set(-4, -2, 4);
    scene.add(fillLight);

    // Opposing Solana Rim Lights (Grazing angles for high-tech neon silhouette)
    const rimEmerald = new THREE.PointLight(0x00ffa3, 8.5, 14, 1.2);
    rimEmerald.position.set(3.8, 1.2, -0.8);
    scene.add(rimEmerald);

    const rimViolet = new THREE.PointLight(0x9945ff, 7.5, 14, 1.2);
    rimViolet.position.set(-3.8, -1.0, -0.8);
    scene.add(rimViolet);

    // Master 3D Group
    const sceneRoot = new THREE.Group();
    scene.add(sceneRoot);

    // -------------------------------------------------------------------------
    // 3. The 3D Solana Data Globe (Right Side in Hero)
    // -------------------------------------------------------------------------
    const globeGroup = new THREE.Group();
    globeGroup.position.set(width > 768 ? 1.65 : 0, 0, 0);
    globeGroup.rotation.z = THREE.MathUtils.degToRad(18);
    globeGroup.rotation.x = THREE.MathUtils.degToRad(12);
    sceneRoot.add(globeGroup);

    const GLOBE_RADIUS = 1.45;

    // (A) Polished Smoked Obsidian Titanium Core (Hyper-tactile Swiss watch feel)
    const coreGeometry = new THREE.SphereGeometry(GLOBE_RADIUS * 0.985, 64, 48);
    const coreMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x03060a,
      metalness: 0.92,
      roughness: 0.12,
      clearcoat: 1.0,            // Mirror polished glass outer coat
      clearcoatRoughness: 0.05,  // Razor-sharp specular glint
      reflectivity: 0.98,
      ior: 1.54,
      sheen: 0.8,
      sheenColor: new THREE.Color(0x00ffa3),
      depthTest: true,
      depthWrite: true,
    });
    const coreGlobe = new THREE.Mesh(coreGeometry, coreMaterial);
    globeGroup.add(coreGlobe);

    // (B) Atmospheric Ionosphere Halo Shell (Soft glowing sci-fi limb)
    const atmosphereGeometry = new THREE.SphereGeometry(GLOBE_RADIUS * 1.025, 48, 48);
    const atmosphereMaterial = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
      uniforms: {
        uSolanaPurple: { value: new THREE.Color("#9945FF") },
        uSolanaGreen: { value: new THREE.Color("#00FFA3") },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const atmosphereGlobe = new THREE.Mesh(atmosphereGeometry, atmosphereMaterial);
    globeGroup.add(atmosphereGlobe);

    // (C) Micro-Etched Laser Geodesic Coordinate Grid (Planetary latitude/longitude)
    const wireframeGeometry = new THREE.IcosahedronGeometry(GLOBE_RADIUS * 1.003, 3);
    const wireframeMaterial = new THREE.MeshBasicMaterial({
      color: 0x00ffa3,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
    });
    const wireframeGlobe = new THREE.Mesh(wireframeGeometry, wireframeMaterial);
    globeGroup.add(wireframeGlobe);

    // (D) 160 Luminous Gem-Grade Validator Nodes (Fibonacci Golden Spiral)
    const nodeCount = 160;
    const nodeSphereGeometry = new THREE.SphereGeometry(0.026, 12, 10);
    const nodeMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.95,
      roughness: 0.08,
      emissive: 0x00ffa3,
      emissiveIntensity: 1.8,
    });
    const nodeMesh = new THREE.InstancedMesh(nodeSphereGeometry, nodeMaterial, nodeCount);

    const solanaGreen = new THREE.Color("#00FFA3");
    const solanaPurple = new THREE.Color("#9945FF");
    const solanaWhite = new THREE.Color("#FFFFFF");

    const nodeVectors: THREE.Vector3[] = [];
    const nodePhases: number[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < nodeCount; i++) {
      const y = 1 - (i / (nodeCount - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = 2.399963 * i;

      const x = Math.cos(theta) * radiusAtY;
      const z = Math.sin(theta) * radiusAtY;

      const vec = new THREE.Vector3(x, y, z).multiplyScalar(GLOBE_RADIUS);
      nodeVectors.push(vec);
      nodePhases.push(Math.random() * Math.PI * 2);

      dummy.position.copy(vec);
      dummy.scale.setScalar(1.0);
      dummy.updateMatrix();
      nodeMesh.setMatrixAt(i, dummy.matrix);

      const rand = Math.random();
      const col = rand > 0.35 ? solanaGreen : rand > 0.1 ? solanaPurple : solanaWhite;
      nodeMesh.setColorAt(i, col);
    }
    nodeMesh.instanceMatrix.needsUpdate = true;
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
    globeGroup.add(nodeMesh);

    // (E) Glowing Laser Transaction Arcs with Incandescent Travelling Packets
    const arcGroup = new THREE.Group();
    globeGroup.add(arcGroup);

    const arcCount = 26;
    const arcCurves: THREE.QuadraticBezierCurve3[] = [];
    const arcPhases: number[] = [];

    for (let a = 0; a < arcCount; a++) {
      const idx1 = Math.floor(Math.random() * nodeCount);
      let idx2 = Math.floor(Math.random() * nodeCount);
      while (idx1 === idx2) idx2 = Math.floor(Math.random() * nodeCount);

      const p1 = nodeVectors[idx1]!;
      const p2 = nodeVectors[idx2]!;
      const dist = p1.distanceTo(p2);

      if (dist < 0.65 || dist > 2.2) continue;

      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const arcAltitude = GLOBE_RADIUS + dist * 0.28;
      mid.normalize().multiplyScalar(arcAltitude);

      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      arcCurves.push(curve);
      arcPhases.push(Math.random());

      const points = curve.getPoints(28);
      const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
      const isGreen = a % 2 === 0;
      const lineMaterial = new THREE.LineBasicMaterial({
        color: isGreen ? 0x00FFA3 : 0x9945FF,
        transparent: true,
        opacity: 0.38,
        blending: THREE.AdditiveBlending,
      });
      const line = new THREE.Line(lineGeometry, lineMaterial);
      arcGroup.add(line);
    }

    // Incandescent Glowing Photons (Real 3D light beacons flying along arcs)
    const photonCount = arcCurves.length;
    const photonGeometry = new THREE.SphereGeometry(0.022, 10, 8);
    const photonMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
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

    // -------------------------------------------------------------------------
    // 4. Precision Chronometer / Gyroscope Orbital Telemetry Rings
    // -------------------------------------------------------------------------
    const ringGroup = new THREE.Group();
    globeGroup.add(ringGroup);

    // Ring 1: Primary Equatorial Chrono Ring with Precision Tick Marks
    const ring1Geometry = new THREE.BufferGeometry();
    const ring1Points: THREE.Vector3[] = [];
    const r1Radius = GLOBE_RADIUS * 1.38;
    for (let r = 0; r <= 80; r++) {
      const angle = (r / 80) * Math.PI * 2;
      ring1Points.push(new THREE.Vector3(Math.cos(angle) * r1Radius, 0, Math.sin(angle) * r1Radius));
    }
    ring1Geometry.setFromPoints(ring1Points);
    const ring1Material = new THREE.LineBasicMaterial({
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
    });
    const ring1 = new THREE.Line(ring1Geometry, ring1Material);
    ring1.rotation.x = THREE.MathUtils.degToRad(22);
    ringGroup.add(ring1);

    // Ring 2: Polar Telemetry Gimbal Ring
    const ring2Geometry = new THREE.BufferGeometry();
    const ring2Points: THREE.Vector3[] = [];
    const r2Radius = GLOBE_RADIUS * 1.52;
    for (let r = 0; r <= 80; r++) {
      const angle = (r / 80) * Math.PI * 2;
      ring2Points.push(new THREE.Vector3(Math.cos(angle) * r2Radius, Math.sin(angle) * r2Radius, 0));
    }
    ring2Geometry.setFromPoints(ring2Points);
    const ring2Material = new THREE.LineBasicMaterial({
      color: 0x9945FF,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
    });
    const ring2 = new THREE.Line(ring2Geometry, ring2Material);
    ring2.rotation.y = THREE.MathUtils.degToRad(55);
    ringGroup.add(ring2);

    // Telemetry Orbital Satellites (Tiny diamond beacons on the rings)
    const satelliteGeometry = new THREE.OctahedronGeometry(0.024, 0);
    const satelliteMaterial = new THREE.MeshBasicMaterial({
      color: 0x00FFA3,
      wireframe: false,
    });
    const satellite1 = new THREE.Mesh(satelliteGeometry, satelliteMaterial);
    ringGroup.add(satellite1);

    const satelliteMaterial2 = new THREE.MeshBasicMaterial({
      color: 0x9945FF,
      wireframe: false,
    });
    const satellite2 = new THREE.Mesh(satelliteGeometry, satelliteMaterial2);
    ringGroup.add(satellite2);

    // -------------------------------------------------------------------------
    // 5. Ambient Mempool Telemetry Dust (180 micro-diamonds)
    // -------------------------------------------------------------------------
    const dustCount = 180;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let d = 0; d < dustCount; d++) {
      const r = GLOBE_RADIUS * 1.08 + Math.random() * 0.75;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 2 - 1);
      dustPositions[d * 3 + 0] = r * Math.sin(ph) * Math.cos(th);
      dustPositions[d * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      dustPositions[d * 3 + 2] = r * Math.cos(ph);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dustMaterial = new THREE.PointsMaterial({
      size: 0.038,
      sizeAttenuation: true,
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dustPoints = new THREE.Points(dustGeometry, dustMaterial);
    globeGroup.add(dustPoints);

    // Smooth Mouse Tracking Rig
    const targetMouse = { x: 0, y: 0 };
    const currentMouse = { x: 0, y: 0 };

    function onMouseMove(e: MouseEvent) {
      targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    // -------------------------------------------------------------------------
    // 6. GSAP ScrollTrigger Choreography (Cinematic Scene Transitions)
    // -------------------------------------------------------------------------
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: "body",
          start: "top top",
          end: "bottom bottom",
          scrub: 1.4,
        },
      });

      // Chapter 1: Hero -> Capabilities (Globe shifts smoothly to left, scale adjusts)
      tl.to(
        globeGroup.position,
        {
          x: width > 768 ? -0.85 : 0,
          y: -0.15,
          z: 0.25,
          ease: "power2.inOut",
        },
        0.18
      )
        .to(
          globeGroup.rotation,
          {
            y: Math.PI * 0.75,
            x: THREE.MathUtils.degToRad(16),
            ease: "none",
          },
          0.18
        );

      // Chapter 2: Capabilities -> Architecture 4 Phases (Radar scan orientation)
      tl.to(
        globeGroup.position,
        {
          x: width > 768 ? 1.4 : 0,
          y: -0.3,
          z: 0.1,
          ease: "power2.inOut",
        },
        0.48
      )
        .to(
          ringGroup.rotation,
          {
            z: Math.PI * 1.8,
            ease: "power2.inOut",
          },
          0.48
        );

      // Chapter 3: Architecture -> Membership & Pricing (Recesses softly into ambient background)
      tl.to(
        globeGroup.position,
        {
          x: 0,
          y: -0.7,
          z: -1.2,
          ease: "power3.out",
        },
        0.78
      )
        .to(
          globeGroup.scale,
          {
            x: 0.7,
            y: 0.7,
            z: 0.7,
            ease: "power2.out",
          },
          0.78
        );

      // Chapter 4: Pricing -> Final CTA (Converges to terminal singularity)
      tl.to(
        globeGroup.position,
        {
          x: 0,
          y: -1.2,
          z: -2.0,
          ease: "power2.in",
        },
        0.95
      );
    });

    // -------------------------------------------------------------------------
    // 7. Render Loop (60-120 FPS Clock with Visibility Pausing)
    // -------------------------------------------------------------------------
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

      // 1. Continuous Globe Axial Rotation
      globeGroup.rotation.y = elapsedTime * 0.12 + currentMouse.x * 0.35;

      // 2. Node Pulsing (Breathing heart rate)
      for (let i = 0; i < nodeCount; i++) {
        const pulse = 0.82 + 0.38 * Math.sin(elapsedTime * 3.2 + nodePhases[i]!);
        dummy.position.copy(nodeVectors[i]!);
        dummy.scale.setScalar(pulse);
        dummy.updateMatrix();
        nodeMesh.setMatrixAt(i, dummy.matrix);
      }
      nodeMesh.instanceMatrix.needsUpdate = true;

      // 3. Traveling Photons along Arcs
      for (let p = 0; p < photonCount; p++) {
        const progress = (elapsedTime * 0.32 + arcPhases[p]!) % 1.0;
        const pt = arcCurves[p]!.getPoint(progress);
        dummy.position.copy(pt);
        dummy.scale.setScalar(1.0 + 0.35 * Math.sin(progress * Math.PI));
        dummy.updateMatrix();
        photonMesh.setMatrixAt(p, dummy.matrix);
      }
      photonMesh.instanceMatrix.needsUpdate = true;

      // 4. Orbital Ring & Satellite Rotations
      ring1.rotation.y = elapsedTime * 0.18;
      ring2.rotation.z = -elapsedTime * 0.14;

      const sat1Angle = elapsedTime * 0.45;
      satellite1.position.set(Math.cos(sat1Angle) * r1Radius, 0, Math.sin(sat1Angle) * r1Radius);

      const sat2Angle = -elapsedTime * 0.38;
      satellite2.position.set(Math.cos(sat2Angle) * r2Radius, Math.sin(sat2Angle) * r2Radius, 0);

      // 5. Dynamic Studio Lighting Reaction to Cursor
      keyLight.position.x = 4 + currentMouse.x * 2.0;
      keyLight.position.y = 5 + currentMouse.y * 2.0;

      // 6. Ambient dust rotation
      dustPoints.rotation.y = -elapsedTime * 0.06;

      // 7. Subtle camera parallax
      camera.position.x = currentMouse.x * 0.15;
      camera.position.y = currentMouse.y * 0.15;
      camera.lookAt(0, 0, 0);

      renderer.render(scene, camera);
    }
    animate();

    // -------------------------------------------------------------------------
    // 8. Responsive Viewport Resize Handler
    // -------------------------------------------------------------------------
    function onResize() {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

      globeGroup.position.x = width > 768 ? 1.65 : 0;
    }
    window.addEventListener("resize", onResize);

    // -------------------------------------------------------------------------
    // 9. Cleanup & Memory Disposal
    // -------------------------------------------------------------------------
    return () => {
      cancelAnimationFrame(animId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", onResize);
      ctx.revert();

      coreGeometry.dispose();
      coreMaterial.dispose();
      atmosphereGeometry.dispose();
      atmosphereMaterial.dispose();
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
      satelliteGeometry.dispose();
      satelliteMaterial.dispose();
      satelliteMaterial2.dispose();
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
        maskImage: "radial-gradient(ellipse 75% 85% at 65% 50%, black 50%, transparent 92%)",
        WebkitMaskImage: "radial-gradient(ellipse 75% 85% at 65% 50%, black 50%, transparent 92%)",
      }}
    />
  );
}
