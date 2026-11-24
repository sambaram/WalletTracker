import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// Shaders for 3D Data Globe / Network Sphere
// -----------------------------------------------------------------------------

// Holographic Inner Sphere Shader (Deep Void with Solana Emerald/Violet Fresnel Glow)
const GLOBE_VERTEX_SHADER = /* glsl */ `
  precision mediump float;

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
  precision mediump float;

  uniform vec3 uSolanaPurple;
  uniform vec3 uSolanaGreen;
  uniform vec3 uBaseColor;

  varying vec3 vNormal;
  varying vec3 vViewPosition;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPosition);

    float NdotV = max(dot(N, V), 0.0);
    // Subtle, elegant Fresnel rim
    float fresnel = pow(1.0 - NdotV, 3.2);

    // Dual rim colors: Emerald on right, Violet on left
    vec3 rimColor = mix(uSolanaPurple, uSolanaGreen, N.x * 0.5 + 0.5);

    vec3 finalColor = uBaseColor + rimColor * fresnel * 0.8;
    gl_FragColor = vec4(finalColor, 0.88);
  }
`;

// Network Nodes Shader with Real-time Pulsing
const NODE_VERTEX_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uSize;

  attribute float aPhase;
  attribute vec3 aColor;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = viewMatrix * modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Organic pulse rate per node
    float pulse = sin(uTime * 3.5 + aPhase) * 0.5 + 0.5;
    gl_PointSize = (uSize + pulse * 6.0) * (140.0 / -mvPosition.z);

    vColor = aColor;
    vAlpha = 0.5 + pulse * 0.5;
  }
`;

const NODE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;

    // Radial neon glow
    float glow = pow(1.0 - d * 2.0, 2.0);
    gl_FragColor = vec4(vColor, vAlpha * glow);
  }
`;

// Traveling Photon Pulses along Network Arcs
const ARC_VERTEX_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  attribute float aProgress; // 0.0 to 1.0 along the arc
  attribute vec3 aArcColor;

  varying vec3 vColor;
  varying float vIntensity;

  void main() {
    vec4 mvPosition = viewMatrix * modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Traveling light wave along the curve
    float wave = fract(aProgress - uTime * 0.35);
    float pulse = pow(max(1.0 - abs(wave - 0.5) * 5.0, 0.0), 3.0);

    vIntensity = 0.2 + pulse * 0.8;
    vColor = aArcColor;
  }
`;

const ARC_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vIntensity;

  void main() {
    gl_FragColor = vec4(vColor, vIntensity * 0.85);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (3D Data Globe & Network Sphere)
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
    // Slight tilt of 23.5 degrees like Earth's axis
    globeGroup.rotation.z = THREE.MathUtils.degToRad(18);
    globeGroup.rotation.x = THREE.MathUtils.degToRad(10);
    scene.add(globeGroup);

    const GLOBE_RADIUS = 1.45;

    // 2. Inner Holographic Core (Void Dark + Rim Fresnel)
    const innerGeometry = new THREE.SphereGeometry(GLOBE_RADIUS * 0.98, 36, 36);
    const innerMaterial = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERTEX_SHADER,
      fragmentShader: GLOBE_FRAGMENT_SHADER,
      uniforms: {
        uSolanaPurple: { value: new THREE.Color("#9945FF") },
        uSolanaGreen: { value: new THREE.Color("#00FFA3") },
        uBaseColor: { value: new THREE.Color("#020306") },
      },
      transparent: true,
    });
    const innerGlobe = new THREE.Mesh(innerGeometry, innerMaterial);
    globeGroup.add(innerGlobe);

    // 3. Delicate Wireframe Geodesic Shell / Lat-Long Grid
    const wireframeGeometry = new THREE.SphereGeometry(GLOBE_RADIUS, 28, 28);
    const wireframeMaterial = new THREE.MeshBasicMaterial({
      color: 0x1a2634,
      wireframe: true,
      transparent: true,
      opacity: 0.28,
    });
    const wireframeGlobe = new THREE.Mesh(wireframeGeometry, wireframeMaterial);
    globeGroup.add(wireframeGlobe);

    // 4. Data Nodes (Distributed using Fibonacci Sphere Lattice)
    const nodeCount = 180;
    const nodePositions = new Float32Array(nodeCount * 3);
    const nodePhases = new Float32Array(nodeCount);
    const nodeColors = new Float32Array(nodeCount * 3);

    const solanaGreen = new THREE.Color("#00FFA3");
    const solanaPurple = new THREE.Color("#9945FF");
    const solanaWhite = new THREE.Color("#E2E8F0");

    const nodeVectors: THREE.Vector3[] = [];

    for (let i = 0; i < nodeCount; i++) {
      // Golden Spiral Fibonacci distribution on sphere surface
      const y = 1 - (i / (nodeCount - 1)) * 2;
      const radiusAtY = Math.sqrt(1 - y * y);
      const theta = 2.399963 * i; // Golden ratio angle in radians

      const x = Math.cos(theta) * radiusAtY;
      const z = Math.sin(theta) * radiusAtY;

      const vec = new THREE.Vector3(x, y, z).multiplyScalar(GLOBE_RADIUS);
      nodeVectors.push(vec);

      nodePositions[i * 3 + 0] = vec.x;
      nodePositions[i * 3 + 1] = vec.y;
      nodePositions[i * 3 + 2] = vec.z;

      nodePhases[i] = Math.random() * Math.PI * 2;

      // Color distribution: 60% emerald, 30% purple, 10% white
      const rand = Math.random();
      const nodeCol = rand > 0.4 ? solanaGreen : rand > 0.1 ? solanaPurple : solanaWhite;
      nodeColors[i * 3 + 0] = nodeCol.r;
      nodeColors[i * 3 + 1] = nodeCol.g;
      nodeColors[i * 3 + 2] = nodeCol.b;
    }

    const nodeGeometry = new THREE.BufferGeometry();
    nodeGeometry.setAttribute("position", new THREE.BufferAttribute(nodePositions, 3));
    nodeGeometry.setAttribute("aPhase", new THREE.BufferAttribute(nodePhases, 1));
    nodeGeometry.setAttribute("aColor", new THREE.BufferAttribute(nodeColors, 3));

    const nodeUniforms = {
      uTime: { value: 0 },
      uSize: { value: 5.5 },
    };

    const nodeMaterial = new THREE.ShaderMaterial({
      vertexShader: NODE_VERTEX_SHADER,
      fragmentShader: NODE_FRAGMENT_SHADER,
      uniforms: nodeUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const nodePoints = new THREE.Points(nodeGeometry, nodeMaterial);
    globeGroup.add(nodePoints);

    // 5. Great Circle Network Arcs (Connecting Active Nodes)
    const arcGroup = new THREE.Group();
    globeGroup.add(arcGroup);

    const arcCount = 28;
    const arcPointsList: number[] = [];
    const arcProgressList: number[] = [];
    const arcColorList: number[] = [];

    for (let a = 0; a < arcCount; a++) {
      const idx1 = Math.floor(Math.random() * nodeCount);
      let idx2 = Math.floor(Math.random() * nodeCount);
      while (idx1 === idx2) idx2 = Math.floor(Math.random() * nodeCount);

      const p1 = nodeVectors[idx1]!;
      const p2 = nodeVectors[idx2]!;
      const dist = p1.distanceTo(p2);

      // Only create arcs for medium-distance nodes
      if (dist < 0.6 || dist > 2.2) continue;

      // Calculate elevated midpoint for 3D trajectory
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const arcAltitude = GLOBE_RADIUS + dist * 0.28;
      mid.normalize().multiplyScalar(arcAltitude);

      // Generate smooth Quadratic Bézier Curve points
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const curvePoints = curve.getPoints(24);

      const isGreen = a % 2 === 0;
      const arcCol = isGreen ? solanaGreen : solanaPurple;

      for (let p = 0; p < curvePoints.length; p++) {
        const pt = curvePoints[p]!;
        arcPointsList.push(pt.x, pt.y, pt.z);
        arcProgressList.push(p / (curvePoints.length - 1));
        arcColorList.push(arcCol.r, arcCol.g, arcCol.b);
      }
    }

    const arcGeometry = new THREE.BufferGeometry();
    arcGeometry.setAttribute("position", new THREE.Float32BufferAttribute(arcPointsList, 3));
    arcGeometry.setAttribute("aProgress", new THREE.Float32BufferAttribute(arcProgressList, 1));
    arcGeometry.setAttribute("aArcColor", new THREE.Float32BufferAttribute(arcColorList, 3));

    const arcUniforms = {
      uTime: { value: 0 },
    };

    const arcMaterial = new THREE.ShaderMaterial({
      vertexShader: ARC_VERTEX_SHADER,
      fragmentShader: ARC_FRAGMENT_SHADER,
      uniforms: arcUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const arcLines = new THREE.LineSegments(arcGeometry, arcMaterial);
    arcGroup.add(arcLines);

    // 6. Orbital Telemetry Rings (Satellite Orbits)
    const ringGroup = new THREE.Group();
    globeGroup.add(ringGroup);

    // Ring 1: Equatorial Orbit with Dotted Markers
    const ring1Geometry = new THREE.BufferGeometry();
    const ring1Points: number[] = [];
    const r1Radius = GLOBE_RADIUS * 1.35;
    for (let r = 0; r <= 64; r++) {
      const angle = (r / 64) * Math.PI * 2;
      ring1Points.push(Math.cos(angle) * r1Radius, 0, Math.sin(angle) * r1Radius);
    }
    ring1Geometry.setAttribute("position", new THREE.Float32BufferAttribute(ring1Points, 3));
    const ring1Material = new THREE.LineBasicMaterial({
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.35,
    });
    const ring1 = new THREE.Line(ring1Geometry, ring1Material);
    ringGroup.add(ring1);

    // Ring 2: Polar Telemetry Ring
    const ring2Geometry = new THREE.BufferGeometry();
    const ring2Points: number[] = [];
    const r2Radius = GLOBE_RADIUS * 1.45;
    for (let r = 0; r <= 64; r++) {
      const angle = (r / 64) * Math.PI * 2;
      ring2Points.push(Math.cos(angle) * r2Radius, Math.sin(angle) * r2Radius, 0);
    }
    ring2Geometry.setAttribute("position", new THREE.Float32BufferAttribute(ring2Points, 3));
    const ring2Material = new THREE.LineBasicMaterial({
      color: 0x9945FF,
      transparent: true,
      opacity: 0.28,
    });
    const ring2 = new THREE.Line(ring2Geometry, ring2Material);
    ring2.rotation.y = THREE.MathUtils.degToRad(45);
    ringGroup.add(ring2);

    // 7. Ambient Mempool Telemetry Dust (450 particles orbiting close)
    const dustCount = 450;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let d = 0; d < dustCount; d++) {
      const r = GLOBE_RADIUS * 1.1 + Math.random() * 0.8;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(Math.random() * 2 - 1);
      dustPositions[d * 3 + 0] = r * Math.sin(ph) * Math.cos(th);
      dustPositions[d * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
      dustPositions[d * 3 + 2] = r * Math.cos(ph);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
    const dustMaterial = new THREE.PointsMaterial({
      size: 2.2,
      color: 0x00FFA3,
      transparent: true,
      opacity: 0.35,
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
      )
        .to(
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

      // Chapter 3: Pillars -> Pricing (Smoothly recedes into ambient dark void)
      tl.to(
        globeGroup.position,
        {
          x: 0,
          y: -0.6,
          z: -1.6,
          ease: "power3.out",
        },
        0.75
      ).to(
        wireframeMaterial,
        {
          opacity: 0.12,
          ease: "power2.out",
        },
        0.75
      );
    });

    // 10. Animation Render Loop (60-120 FPS Clock with Visibility Pausing)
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

      // Mouse interpolation
      currentMouse.x += (targetMouse.x - currentMouse.x) * 0.05;
      currentMouse.y += (targetMouse.y - currentMouse.y) * 0.05;

      // Update shader clocks
      nodeUniforms.uTime.value = elapsedTime;
      arcUniforms.uTime.value = elapsedTime;

      // Continuous axial rotation (Earth / Solana decentralized network rotation)
      globeGroup.rotation.y = elapsedTime * 0.12 + currentMouse.x * 0.35;
      globeGroup.rotation.x = THREE.MathUtils.degToRad(10) + currentMouse.y * 0.25;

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
      nodeGeometry.dispose();
      nodeMaterial.dispose();
      arcGeometry.dispose();
      arcMaterial.dispose();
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
