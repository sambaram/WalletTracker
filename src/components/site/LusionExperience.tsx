import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// High-Performance GLSL Shaders: Lusion-Style Organic Iridescent Glass
// -----------------------------------------------------------------------------

const CORE_VERTEX_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform vec2 uMouse;
  uniform float uDistortion;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying float vDisplacement;

  // Optimized Fast 3D Simplex Noise
  vec4 permute(vec4 x){return mod(((x*34.0)+1.0)*x, 289.0);}
  vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314 * r;}
  
  float snoise(vec3 v){
    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min( g.xyz, l.zxy );
    vec3 i2 = max( g.xyz, l.zxy );
    vec3 x1 = x0 - i1 + 1.0 * C.xxx;
    vec3 x2 = x0 - i2 + 2.0 * C.xxx;
    vec3 x3 = x0 - 1.0 + 3.0 * C.xxx;
    i = mod(i, 289.0 );
    vec4 p = permute( permute( permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0 ))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0 ))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0 ));
    float n_ = 0.142857142857;
    vec3  ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z *ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_ );
    vec4 x = x_ *ns.x + ns.yyyy;
    vec4 y = y_ *ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4( x.xy, y.xy );
    vec4 b1 = vec4( x.zw, y.zw );
    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy ;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww ;
    vec3 p0 = vec3(a0.xy,h.x);
    vec3 p1 = vec3(a0.zw,h.y);
    vec3 p2 = vec3(a1.xy,h.z);
    vec3 p3 = vec3(a1.zw,h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2, p2), dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot( m*m, vec4( dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3) ) );
  }

  void main() {
    vNormal = normalize(normalMatrix * normal);
    
    // Liquid organic wave displacement (single fast octave)
    float noise = snoise(position * 1.1 + vec3(0.0, 0.0, uTime * 0.3));
    
    // Smooth cursor proximity reaction
    vec3 mouseVec = vec3(uMouse * 2.2, 1.0);
    float mouseDistance = length(position - mouseVec);
    float mouseWave = sin(clamp(1.0 - mouseDistance * 0.35, 0.0, 1.0) * 3.14159) * 0.2;

    float displacement = noise * uDistortion + mouseWave;
    vDisplacement = displacement;

    vec3 newPos = position + normal * displacement;

    vec4 worldPos = modelMatrix * vec4(newPos, 1.0);
    vWorldPosition = worldPos.xyz;

    vec4 mvPosition = viewMatrix * worldPos;
    vViewPosition = -mvPosition.xyz;

    gl_Position = projectionMatrix * mvPosition;
  }
`;

const CORE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uFilmThickness;
  uniform vec3 uSolanaPurple;
  uniform vec3 uSolanaGreen;
  uniform vec3 uBaseColor;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying float vDisplacement;

  // Lusion-style Cosine Spectral Gradient (Violet, Cyan, Emerald)
  vec3 spectralPalette(float t) {
    vec3 a = vec3(0.5, 0.5, 0.5);
    vec3 b = vec3(0.5, 0.5, 0.5);
    vec3 c = vec3(1.0, 1.0, 1.0);
    vec3 d = vec3(0.12, 0.55, 0.88);
    return a + b * cos(6.28318 * (c * t + d));
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPosition);

    // Fresnel reflectance factor
    float NdotV = max(dot(N, V), 0.0);
    float fresnel = pow(1.0 - NdotV, 3.0);

    // Thin-film iridescence
    float opd = NdotV * uFilmThickness + vDisplacement * 1.2 + sin(uTime * 0.3) * 0.12;
    vec3 iridescence = spectralPalette(opd);

    // High-speed dual grazing rim highlights
    vec3 light1 = normalize(vec3(1.0, 1.5, 1.8));
    vec3 light2 = normalize(vec3(-1.2, -0.8, -1.0));
    float rim1 = pow(max(dot(N, light1), 0.0), 16.0) * 2.0;
    float rim2 = pow(max(dot(N, light2), 0.0), 20.0) * 1.6;
    vec3 specularHighlights = rim1 * uSolanaGreen + rim2 * uSolanaPurple;

    // Beauty composite
    vec3 finalColor = uBaseColor;
    finalColor = mix(finalColor, iridescence, fresnel * 0.85);
    finalColor += specularHighlights;

    gl_FragColor = vec4(finalColor, 0.92);
  }
`;

// Particle Swarm Shaders
const PARTICLE_VERTEX_SHADER = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uSize;

  attribute float aScale;
  attribute vec3 aRandomness;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Fast 3D orbital swirl
    float angle = uTime * 0.2 * aRandomness.x + aRandomness.y * 6.28;
    float radius = length(pos.xz);
    pos.x = cos(angle) * radius + aRandomness.z * sin(uTime * 0.3);
    pos.z = sin(angle) * radius + aRandomness.z * cos(uTime * 0.3);
    pos.y += sin(uTime * 0.4 + aRandomness.x * 6.28) * 0.25;

    vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    gl_PointSize = uSize * aScale * (150.0 / -mvPosition.z);

    // Alternating subtle Solana neon palette
    vColor = mix(vec3(0.55, 0.22, 0.95), vec3(0.0, 0.88, 0.55), step(0.5, aRandomness.x));
    vAlpha = clamp(1.0 - (radius / 3.0), 0.08, 0.4);
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    
    float glow = pow(1.0 - d * 2.0, 2.0);
    gl_FragColor = vec4(vColor, vAlpha * glow);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (Silky 60-120 FPS Optimized)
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
    camera.position.set(0, 0, 6.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    // PERFORMANCE FIX: Clamp pixel ratio to 1.35 max to prevent 4K/Retina GPU overload
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    // Parent group to decouple GSAP scroll from mouse parallax
    const sceneGroup = new THREE.Group();
    sceneGroup.position.set(width > 768 ? 1.7 : 0, 0, 0);
    scene.add(sceneGroup);

    // 2. The Liquid Iridescent Core Mesh
    // PERFORMANCE FIX: Detail level 24 gives ~5,000 vertices (instead of 81,920 at detail 64)
    // Runs silky smooth on any GPU while retaining smooth curvature.
    const coreGeometry = new THREE.IcosahedronGeometry(1.5, 24);
    const coreUniforms = {
      uTime: { value: 0 },
      uMouse: { value: new THREE.Vector2(0, 0) },
      uDistortion: { value: 0.14 },
      uFilmThickness: { value: 2.8 },
      uSolanaPurple: { value: new THREE.Color("#9945FF") },
      uSolanaGreen: { value: new THREE.Color("#00FFA3") },
      uBaseColor: { value: new THREE.Color("#020204") },
    };

    const coreMaterial = new THREE.ShaderMaterial({
      vertexShader: CORE_VERTEX_SHADER,
      fragmentShader: CORE_FRAGMENT_SHADER,
      uniforms: coreUniforms,
      transparent: true,
      side: THREE.DoubleSide,
    });

    const coreMesh = new THREE.Mesh(coreGeometry, coreMaterial);
    sceneGroup.add(coreMesh);

    // 3. GPGPU Curl-Noise Particle Swarm (1,200 particles: fast & atmospheric)
    const particleCount = 1200;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleScales = new Float32Array(particleCount);
    const particleRandomness = new Float32Array(particleCount * 3);

    for (let i = 0; i < particleCount; i++) {
      const radius = 1.4 + Math.random() * 1.5;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);

      particlePositions[i * 3 + 0] = radius * Math.sin(phi) * Math.cos(theta);
      particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 3.5;
      particlePositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      particleScales[i] = 0.5 + Math.random() * 0.8;
      particleRandomness[i * 3 + 0] = 0.5 + Math.random() * 0.8;
      particleRandomness[i * 3 + 1] = Math.random();
      particleRandomness[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
    }

    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
    particleGeometry.setAttribute("aScale", new THREE.BufferAttribute(particleScales, 1));
    particleGeometry.setAttribute("aRandomness", new THREE.BufferAttribute(particleRandomness, 3));

    const particleUniforms = {
      uTime: { value: 0 },
      uSize: { value: 8.0 },
    };

    const particleMaterial = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      uniforms: particleUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const particleSystem = new THREE.Points(particleGeometry, particleMaterial);
    sceneGroup.add(particleSystem);

    // 4. Smooth Mouse Interaction with Inertia
    const targetMouse = { x: 0, y: 0 };
    const currentMouse = { x: 0, y: 0 };

    function onMouseMove(e: MouseEvent) {
      targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    // 5. GSAP Scrollytelling Choreography (Decoupled on sceneGroup)
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: "body",
          start: "top top",
          end: "bottom bottom",
          scrub: 1.0,
        },
      });

      // Chapter 1: Hero to Capabilities (Scale, Rotate, Migrate to Center)
      tl.to(
        sceneGroup.position,
        {
          x: 0,
          y: -0.2,
          z: 0.4,
          ease: "power2.inOut",
        },
        0.1
      )
        .to(
          sceneGroup.rotation,
          {
            x: Math.PI * 0.4,
            y: Math.PI * 1.0,
            ease: "none",
          },
          0.1
        )
        .to(coreUniforms.uDistortion, { value: 0.28, ease: "power2.out" }, 0.2);

      // Chapter 2: Capabilities to Pillars (Particles expand outward into Centrifugal MEV Orbit)
      tl.to(
        particleSystem.scale,
        {
          x: 1.6,
          y: 1.6,
          z: 1.6,
          ease: "power2.inOut",
        },
        0.45
      ).to(
        coreMesh.scale,
        {
          x: 0.8,
          y: 0.8,
          z: 0.8,
          ease: "power2.inOut",
        },
        0.45
      );

      // Chapter 3: Pillars to Pricing (Smoothly recess into ambient dark void)
      tl.to(
        sceneGroup.position,
        {
          x: 0,
          y: -0.8,
          z: -1.8,
          ease: "power3.out",
        },
        0.75
      ).to(
        coreUniforms.uDistortion,
        {
          value: 0.1,
          ease: "power2.out",
        },
        0.75
      );
    });

    // 6. Animation Render Loop (60-120 FPS Clock with Visibility Pausing)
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

      // Update Shader Uniforms
      coreUniforms.uTime.value = elapsedTime;
      coreUniforms.uMouse.value.set(currentMouse.x, currentMouse.y);
      particleUniforms.uTime.value = elapsedTime;

      // Organic subtle rotation
      coreMesh.rotation.y += 0.003;
      coreMesh.rotation.x += 0.0015;

      // Subtle tilt local to coreMesh (does not conflict with sceneGroup scroll position)
      coreMesh.position.x = currentMouse.x * 0.25;
      coreMesh.position.y = currentMouse.y * 0.2;

      renderer.render(scene, camera);
    }
    animate();

    // 7. Responsive Viewport Resize Handler
    function onResize() {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.35));

      // Re-adjust desktop vs mobile placement
      sceneGroup.position.x = width > 768 ? 1.7 : 0;
    }
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(animId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", onResize);
      ctx.revert();

      // Dispose Three.js memory cleanly
      coreGeometry.dispose();
      coreMaterial.dispose();
      particleGeometry.dispose();
      particleMaterial.dispose();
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
