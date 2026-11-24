import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// GLSL Shaders: Lusion.co Tactile 3D Liquid Organic Iridescent Glass Core
// Note: Uses screen-space derivatives (dFdx/dFdy) for tack-sharp 3D surface
// geometric normals, multi-lobe specular studio lighting, and cavity AO.
// -----------------------------------------------------------------------------

const CORE_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec2 uMouse;
  uniform float uDistortion;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying vec2 vUv;
  varying float vDisplacement;

  // Analytical 3D Simplex Noise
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
    vUv = uv;
    
    // Liquid organic undulation waves
    float noise1 = snoise(position * 1.15 + vec3(0.0, 0.0, uTime * 0.32));
    float noise2 = snoise(position * 2.3 - vec3(uTime * 0.18, 0.0, 0.0)) * 0.45;
    
    // Smooth cursor proximity reaction
    vec3 mouseRay = vec3(uMouse.x * 2.0, uMouse.y * 2.0, 1.0);
    float mouseDist = length(position - mouseRay);
    float mouseInteraction = sin(clamp(1.0 - mouseDist * 0.4, 0.0, 1.0) * 3.14159) * 0.22;

    float displacement = (noise1 + noise2) * uDistortion + mouseInteraction;
    vDisplacement = displacement;

    vec3 newPos = position + normal * displacement;
    vNormal = normalize(normalMatrix * normal);

    vec4 worldPos = modelMatrix * vec4(newPos, 1.0);
    vWorldPosition = worldPos.xyz;

    vec4 mvPosition = viewMatrix * worldPos;
    vViewPosition = -mvPosition.xyz;

    gl_Position = projectionMatrix * mvPosition;
  }
`;

const CORE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uDispersion;
  uniform float uFilmThickness;
  uniform vec3 uSolanaPurple;
  uniform vec3 uSolanaGreen;
  uniform vec3 uBaseColor;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying vec2 vUv;
  varying float vDisplacement;

  // Lusion-style Cosine Spectral Gradient (Violet, Cyan, Emerald, White)
  vec3 spectralPalette(float t) {
    vec3 a = vec3(0.5, 0.5, 0.5);
    vec3 b = vec3(0.5, 0.5, 0.5);
    vec3 c = vec3(1.0, 1.0, 1.0);
    vec3 d = vec3(0.12, 0.55, 0.88);
    return a + b * cos(6.28318 * (c * t + d));
  }

  void main() {
    // 1. Calculate true screen-space geometric normals for tack-sharp 3D surface creases
    vec3 dX = dFdx(vViewPosition);
    vec3 dY = dFdy(vViewPosition);
    vec3 N = normalize(cross(dX, dY));
    
    vec3 V = normalize(vViewPosition);
    if (dot(N, V) < 0.0) N = -N;

    float NdotV = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - NdotV, 3.2);

    // 2. High-precision Multi-Lobe Studio Lighting
    // (A) Studio Key Light (Upper-Right Key)
    vec3 lightKey = normalize(vec3(1.4, 2.0, 2.2));
    vec3 HKey = normalize(lightKey + V);
    float NdotLKey = max(dot(N, lightKey), 0.0);
    float specKeySharp = pow(max(dot(N, HKey), 0.0), 96.0);
    float specKeyBroad = pow(max(dot(N, HKey), 0.0), 22.0);

    // (B) Solana Emerald Rim Light (Grazing Right Rim)
    vec3 lightGreen = normalize(vec3(2.4, 0.3, 1.2));
    vec3 HGreen = normalize(lightGreen + V);
    float specGreen = pow(max(dot(N, HGreen), 0.0), 48.0) * 2.2;

    // (C) Solana Purple Fill Light (Opposing Left Fill)
    vec3 lightPurple = normalize(vec3(-2.2, -0.8, 1.4));
    vec3 HPurple = normalize(lightPurple + V);
    float specPurple = pow(max(dot(N, HPurple), 0.0), 48.0) * 1.9;

    // 3. Tactile 3D Depth & Cavity Ambient Occlusion
    // Displaced wave peaks are glossy and reflective; valleys have deep, rich shadow
    float ao = clamp(vDisplacement * 2.8 + 0.95, 0.4, 1.2);

    // 4. Procedural Studio Environment Reflection
    vec3 R = reflect(-V, N);
    // Studio softbox strip reflection along top curvature
    float softbox = smoothstep(0.65, 0.98, R.y) * smoothstep(-0.4, 0.5, R.z) * 1.5;
    // Ambient metallic environment bounce
    vec3 envReflection = mix(uSolanaPurple * 0.45, uSolanaGreen * 0.5, clamp(R.x * 0.5 + 0.5, 0.0, 1.0));
    envReflection += vec3(softbox);

    // 5. Dynamic Surface Iridescence (Waves across the 3D body shift colors as they roll)
    float wavePhase = NdotV * 1.6 + vDisplacement * 2.4 + sin(uTime * 0.35) * 0.12;
    vec3 iridescence = spectralPalette(wavePhase);

    // 6. Chromatic Dispersion Highlights (RGB split along grazing angles)
    float rReflect = pow(1.0 - max(dot(N, V + vec3(uDispersion, 0.0, 0.0)), 0.0), 4.0);
    float gReflect = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    float bReflect = pow(1.0 - max(dot(N, V - vec3(uDispersion, 0.0, 0.0)), 0.0), 4.0);
    vec3 chromaticRim = vec3(rReflect, gReflect, bReflect) * 0.7;

    // 7. Base Body Shading (Dark Polished Obsidian Crystal with Diffuse Curvature)
    // Diffuse wrap lighting gives the core palpable 3D roundness instead of a flat black hole
    vec3 darkTitanium = vec3(0.03, 0.045, 0.07);
    vec3 deepCore = vec3(0.008, 0.012, 0.018);
    vec3 bodyShading = mix(deepCore, darkTitanium, NdotLKey * 0.6 + (1.0 - NdotV) * 0.4) * ao;

    // 8. Master Beauty Composite
    vec3 finalColor = bodyShading;
    // Layer 1: Iridescent oil-slick film across surface curves
    finalColor += iridescence * (fresnel * 0.82 + 0.14 * ao);
    // Layer 2: Glossy studio reflections
    finalColor += envReflection * (fresnel * 0.88 + 0.16);
    // Layer 3: Tactile crystal specular highlights
    finalColor += vec3(1.0) * (specKeySharp * 2.4 + specKeyBroad * 0.4);
    finalColor += uSolanaGreen * specGreen;
    finalColor += uSolanaPurple * specPurple;
    finalColor += chromaticRim * 0.55;

    gl_FragColor = vec4(finalColor, 0.98);
  }
`;

// -----------------------------------------------------------------------------
// Particle Swarm Shaders: Subtle Crisp Cosmic Stardust Swirl
// -----------------------------------------------------------------------------

const PARTICLE_VERTEX_SHADER = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform float uSize;
  uniform vec2 uMouse;

  attribute float aScale;
  attribute vec3 aRandomness;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Orbital 3D swirl around central core
    float angle = uTime * 0.22 * aRandomness.x + aRandomness.y * 6.28;
    float radius = length(pos.xz);
    pos.x = cos(angle) * radius + aRandomness.z * sin(uTime * 0.35);
    pos.z = sin(angle) * radius + aRandomness.z * cos(uTime * 0.35);
    pos.y += sin(uTime * 0.45 + aRandomness.x * 10.0) * 0.28;

    // Gentle cursor deflection
    vec2 m = uMouse * 3.0;
    float dist = length(pos.xy - m);
    pos.xy += (pos.xy - m) * (0.2 / (dist * dist + 0.5));

    vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    gl_PointSize = uSize * aScale * (120.0 / -mvPosition.z);

    // Alternating Solana neon palette (Violet & Emerald)
    vColor = mix(vec3(0.6, 0.27, 1.0), vec3(0.0, 1.0, 0.64), step(0.5, aRandomness.x));
    vAlpha = clamp(1.0 - (radius / 6.0), 0.1, 0.55);
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // Soft circular point sprite with crisp center
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    
    float glow = pow(1.0 - d * 2.0, 2.5);
    gl_FragColor = vec4(vColor, vAlpha * glow);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (Signature Tactile 3D Liquid Iridescent Glass Core)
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

    // 1. Scene, Camera, High-Performance WebGL Renderer
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0); // Transparent background
    container.appendChild(renderer.domElement);

    // Master Group: GSAP controls this group's position across scroll chapters
    const masterGroup = new THREE.Group();
    masterGroup.position.set(width > 768 ? 1.65 : 0, 0, 0);
    scene.add(masterGroup);

    // 2. The Liquid Iridescent Core Mesh
    // 36 subdivisions provide razor-smooth curves (~13,000 vertices) with 60-120 FPS
    const coreGeometry = new THREE.IcosahedronGeometry(1.65, 36);
    const coreUniforms = {
      uTime: { value: 0 },
      uMouse: { value: new THREE.Vector2(0, 0) },
      uDistortion: { value: 0.2 },
      uDispersion: { value: 0.04 },
      uFilmThickness: { value: 3.2 },
      uSolanaPurple: { value: new THREE.Color("#9945FF") },
      uSolanaGreen: { value: new THREE.Color("#00FFA3") },
      uBaseColor: { value: new THREE.Color("#030508") },
    };

    const coreMaterial = new THREE.ShaderMaterial({
      vertexShader: CORE_VERTEX_SHADER,
      fragmentShader: CORE_FRAGMENT_SHADER,
      uniforms: coreUniforms,
      transparent: true,
      side: THREE.FrontSide, // Crisp front-face rendering, eliminates muddy backface glow
      depthWrite: true,
      depthTest: true,
    });

    const coreMesh = new THREE.Mesh(coreGeometry, coreMaterial);
    masterGroup.add(coreMesh);

    // 3. Subtle Ambient Solana Stardust Swarm (600 refined points for delicate cosmic depth)
    const particleCount = 600;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleScales = new Float32Array(particleCount);
    const particleRandomness = new Float32Array(particleCount * 3);

    for (let i = 0; i < particleCount; i++) {
      const radius = 2.0 + Math.random() * 3.8;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);

      particlePositions[i * 3 + 0] = radius * Math.sin(phi) * Math.cos(theta);
      particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 3.5;
      particlePositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      particleScales[i] = 0.35 + Math.random() * 0.65;
      particleRandomness[i * 3 + 0] = 0.5 + Math.random() * 0.8;
      particleRandomness[i * 3 + 1] = Math.random();
      particleRandomness[i * 3 + 2] = (Math.random() - 0.5) * 0.6;
    }

    const particleGeometry = new THREE.BufferGeometry();
    particleGeometry.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
    particleGeometry.setAttribute("aScale", new THREE.BufferAttribute(particleScales, 1));
    particleGeometry.setAttribute("aRandomness", new THREE.BufferAttribute(particleRandomness, 3));

    const particleUniforms = {
      uTime: { value: 0 },
      uSize: { value: 5.0 }, // Crisp, refined stardust points
      uMouse: { value: new THREE.Vector2(0, 0) },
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
    masterGroup.add(particleSystem);

    // 4. Smooth Cursor Interaction with Inertia
    const targetMouse = { x: 0, y: 0 };
    const currentMouse = { x: 0, y: 0 };

    function onMouseMove(e: MouseEvent) {
      targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    // 5. GSAP Scrollytelling Choreography (Smooth Transitions)
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: "body",
          start: "top top",
          end: "bottom bottom",
          scrub: 1.2,
        },
      });

      // Chapter 1: Hero to Capabilities (Scale, Rotate, Migrate to Center)
      tl.to(
        masterGroup.position,
        {
          x: 0,
          y: -0.2,
          z: 0.5,
          ease: "power2.inOut",
        },
        0.1
      )
        .to(
          masterGroup.rotation,
          {
            x: Math.PI * 0.45,
            y: Math.PI * 1.1,
            ease: "none",
          },
          0.1
        )
        .to(coreUniforms.uDistortion, { value: 0.35, ease: "power2.out" }, 0.15);

      // Chapter 2: Capabilities to Architecture / Pillars (Particles expand outward)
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
          x: 0.82,
          y: 0.82,
          z: 0.82,
          ease: "power2.inOut",
        },
        0.45
      );

      // Chapter 3: Pillars to Pricing (Smoothly recess into ambient dark void)
      tl.to(
        masterGroup.position,
        {
          x: 0,
          y: -0.75,
          z: -2.0,
          ease: "power3.out",
        },
        0.75
      ).to(
        coreUniforms.uDistortion,
        {
          value: 0.12,
          ease: "power2.out",
        },
        0.75
      );
    });

    // 6. Animation Render Loop with Page Visibility Optimization
    const clock = new THREE.Clock();
    let animId = 0;
    let isVisible = true;

    function onVisibilityChange() {
      isVisible = document.visibilityState === "visible";
      if (isVisible) {
        clock.getDelta(); // Clear delta so no jump
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    function animate() {
      animId = requestAnimationFrame(animate);
      if (!isVisible) return;

      const elapsedTime = clock.getElapsedTime();

      // Inertial mouse interpolation
      currentMouse.x += (targetMouse.x - currentMouse.x) * 0.05;
      currentMouse.y += (targetMouse.y - currentMouse.y) * 0.05;

      // Update Shader Uniforms
      coreUniforms.uTime.value = elapsedTime;
      coreUniforms.uMouse.value.set(currentMouse.x, currentMouse.y);

      particleUniforms.uTime.value = elapsedTime;
      particleUniforms.uMouse.value.set(currentMouse.x, currentMouse.y);

      // Organic subtle idle rotation
      coreMesh.rotation.y += 0.003;
      coreMesh.rotation.x += 0.0015;

      // Local mouse tilt decoupled from GSAP master group
      coreMesh.position.x = currentMouse.x * 0.35;
      coreMesh.position.y = currentMouse.y * 0.25;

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
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

      // Re-adjust desktop vs mobile placement on resize if at scroll top
      if (window.scrollY < 100) {
        masterGroup.position.x = width > 768 ? 1.65 : 0;
      }
    }
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ctx.revert();

      // Clean GPU memory disposal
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
        maskImage: "radial-gradient(ellipse 90% 90% at 50% 40%, black 60%, transparent 100%)",
        WebkitMaskImage: "radial-gradient(ellipse 90% 90% at 50% 40%, black 60%, transparent 100%)",
      }}
    />
  );
}
