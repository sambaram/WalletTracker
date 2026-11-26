import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

// -----------------------------------------------------------------------------
// Shaders: Lusion-Inspired Ambient Solana Swirling Particle Field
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

    // Organic 3D orbital swirl
    float angle = uTime * 0.22 * aRandomness.x + aRandomness.y * 6.28;
    float radius = length(pos.xz);
    pos.x = cos(angle) * radius + aRandomness.z * sin(uTime * 0.35);
    pos.z = sin(angle) * radius + aRandomness.z * cos(uTime * 0.35);
    pos.y += sin(uTime * 0.45 + aRandomness.x * 10.0) * 0.32;

    // Smooth cursor deflection
    vec2 m = uMouse * 3.2;
    float dist = length(pos.xy - m);
    pos.xy += (pos.xy - m) * (0.25 / (dist * dist + 0.6));

    vec4 mvPosition = viewMatrix * modelMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    gl_PointSize = uSize * aScale * (160.0 / -mvPosition.z);

    // Alternating Solana neon palette (Violet #9945FF & Emerald #00FFA3)
    vColor = mix(vec3(0.6, 0.27, 1.0), vec3(0.0, 1.0, 0.64), step(0.5, aRandomness.x));
    vAlpha = clamp(1.0 - (radius / 8.0), 0.15, 0.85);
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // Soft circular point sprite
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    
    float glow = pow(1.0 - d * 2.0, 2.0);
    gl_FragColor = vec4(vColor, vAlpha * glow);
  }
`;

// -----------------------------------------------------------------------------
// Component: LusionExperience (Clean Ambient 3D Interactive Particle Field)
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
      antialias: false,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0); // Transparent background
    container.appendChild(renderer.domElement);

    // Master Group: GSAP controls global motion across scroll
    const masterGroup = new THREE.Group();
    masterGroup.position.set(width > 768 ? 1.2 : 0, 0, 0);
    scene.add(masterGroup);

    // 2. Solana Curl-Noise Particle Swarm (1,400 optimized particles)
    const particleCount = 1400;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleScales = new Float32Array(particleCount);
    const particleRandomness = new Float32Array(particleCount * 3);

    for (let i = 0; i < particleCount; i++) {
      const radius = 1.8 + Math.random() * 5.2;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);

      particlePositions[i * 3 + 0] = radius * Math.sin(phi) * Math.cos(theta);
      particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 4.5;
      particlePositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      particleScales[i] = 0.4 + Math.random() * 0.8;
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
      uSize: { value: 15.0 },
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

    // 3. Smooth Cursor Interaction with Inertia
    const targetMouse = { x: 0, y: 0 };
    const currentMouse = { x: 0, y: 0 };

    function onMouseMove(e: MouseEvent) {
      targetMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      targetMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
    }
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    // 4. GSAP Scrollytelling Choreography (Smooth Transitions Across Sections)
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
      ).to(
        masterGroup.rotation,
        {
          x: Math.PI * 0.35,
          y: Math.PI * 0.8,
          ease: "none",
        },
        0.1
      );

      // Chapter 2: Capabilities to Architecture / Pillars (Particles expand outward)
      tl.to(
        particleSystem.scale,
        {
          x: 1.8,
          y: 1.8,
          z: 1.8,
          ease: "power2.inOut",
        },
        0.45
      );

      // Chapter 3: Pillars to Pricing (Smoothly recess into ambient dark void)
      tl.to(
        masterGroup.position,
        {
          x: 0,
          y: -0.6,
          z: -1.5,
          ease: "power3.out",
        },
        0.75
      );
    });

    // 5. Animation Render Loop with Viewport & Page Visibility Optimization
    const clock = new THREE.Clock();
    let animId = 0;
    let isVisible = true;
    let inView = true;

    function onVisibilityChange() {
      isVisible = document.visibilityState === "visible";
      if (isVisible) {
        clock.getDelta(); // Clear delta so no jump
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        ([entry]) => {
          inView = entry ? entry.isIntersecting : true;
        },
        { rootMargin: "150px" }
      );
      observer.observe(container);
    }

    function animate() {
      animId = requestAnimationFrame(animate);
      if (!isVisible || !inView) return;

      const elapsedTime = clock.getElapsedTime();

      // Inertial mouse interpolation
      currentMouse.x += (targetMouse.x - currentMouse.x) * 0.05;
      currentMouse.y += (targetMouse.y - currentMouse.y) * 0.05;

      // Update Shader Uniforms
      particleUniforms.uTime.value = elapsedTime;
      particleUniforms.uMouse.value.set(currentMouse.x, currentMouse.y);

      // Subtle organic particle field rotation
      particleSystem.rotation.y = elapsedTime * 0.02 + currentMouse.x * 0.2;
      particleSystem.rotation.x = currentMouse.y * 0.15;

      renderer.render(scene, camera);
    }
    animate();

    // 6. Responsive Viewport Resize Handler
    function onResize() {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();

      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));

      if (window.scrollY < 100) {
        masterGroup.position.x = width > 768 ? 1.2 : 0;
      }
    }
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(animId);
      observer?.disconnect();
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      ctx.revert();

      // Clean GPU memory disposal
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
