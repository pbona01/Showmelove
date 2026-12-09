import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ArrowLeft, Download, Pause, Play, RotateCcw, Sparkles } from 'lucide-react';

const DURATION = 16.0;

const BEATS = [
  { id: 1, label: '01 Guides & Glass', start: 0.0, end: 2.2 },
  { id: 2, label: '02 Stencil Portal', start: 2.2, end: 4.0 },
  { id: 3, label: '03 Multi-Device', start: 4.0, end: 6.2 },
  { id: 4, label: '04 5-Card Fan', start: 6.2, end: 8.0 },
  { id: 5, label: '05 Working Day', start: 8.0, end: 10.0 },
  { id: 6, label: '06 LED 50.0M', start: 10.0, end: 12.0 },
  { id: 7, label: '07 Polarity Loop', start: 12.0, end: 13.8 },
  { id: 8, label: '08 Liquid Chrome', start: 13.8, end: 16.0 },
] as const;

const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * Math.max(0, x)));
const easeInOutQuart = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c < 0.5 ? 8 * c * c * c * c : 1 - Math.pow(-2 * c + 2, 4) / 2;
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const rangeProgress = (t: number, start: number, end: number) => clamp01((t - start) / Math.max(0.001, end - start));

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createHeartGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.35);
  shape.bezierCurveTo(0, 0.85, -0.85, 0.95, -0.9, 0.25);
  shape.bezierCurveTo(-0.95, -0.35, -0.25, -0.75, 0, -1.05);
  shape.bezierCurveTo(0.25, -0.75, 0.95, -0.35, 0.9, 0.25);
  shape.bezierCurveTo(0.85, 0.95, 0, 0.85, 0, 0.35);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelSegments: 8,
    steps: 2,
    bevelSize: 0.1,
    bevelThickness: 0.1,
  });
  geo.center();
  return geo;
}

export function ShowmelovePromoVideo({ onBack }: { onBack?: () => void }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef(0);
  const playingRef = useRef(true);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isExporting, setIsExporting] = useState(false);

  const seekTo = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(DURATION, sec));
    timeRef.current = clamped;
    setCurrentTime(clamped);
  }, []);

  const togglePlay = useCallback(() => {
    playingRef.current = !playingRef.current;
    setIsPlaying(playingRef.current);
  }, []);

  const handleExportVideo = useCallback(() => {
    const canvas = canvasElRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined') return;
    setIsExporting(true);
    timeRef.current = 0;
    playingRef.current = true;
    setIsPlaying(true);

    const stream = canvas.captureStream(60);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 12_000_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'showmelove-3d-product-promo.webm';
      a.click();
      URL.revokeObjectURL(url);
      setIsExporting(false);
    };
    recorderRef.current = recorder;
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, DURATION * 1000 + 250);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = 1920;
    const height = 1080;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setSize(width, height, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.objectFit = 'contain';
    renderer.domElement.style.borderRadius = '20px';
    canvasElRef.current = renderer.domElement;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#050507');

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200);
    camera.position.set(0, 0, 10);

    // Procedural Studio Softbox Environment for Liquid Chrome
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#050507');
    const stripGeo = new THREE.PlaneGeometry(14, 3);
    const stripMatWhite = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    const stripMatPink = new THREE.MeshBasicMaterial({ color: '#ff176c', side: THREE.DoubleSide });
    const topStrip = new THREE.Mesh(stripGeo, stripMatWhite);
    topStrip.position.set(0, 6, 0);
    topStrip.rotation.x = Math.PI / 2;
    const sideStrip = new THREE.Mesh(stripGeo, stripMatPink);
    sideStrip.position.set(-7, 1, 2);
    sideStrip.rotation.y = Math.PI / 2;
    const rightStrip = new THREE.Mesh(stripGeo, stripMatWhite);
    rightStrip.position.set(7, 2, -2);
    rightStrip.rotation.y = -Math.PI / 2;
    envScene.add(topStrip, sideStrip, rightStrip);
    scene.environment = pmrem.fromScene(envScene, 0.04).texture;

    // Lighting
    const ambientLight = new THREE.AmbientLight('#ffffff', 0.5);
    const keyLight = new THREE.SpotLight('#ffffff', 90);
    keyLight.position.set(5, 8, 9);
    const rimLight = new THREE.PointLight('#ff176c', 45, 25);
    rimLight.position.set(-5, -2, 4);
    const violetLight = new THREE.PointLight('#7c3aed', 35, 25);
    violetLight.position.set(6, 3, -3);
    scene.add(ambientLight, keyLight, rimLight, violetLight);

    // Living GLSL Mesh-Gradient + 35mm Film Grain Backdrop
    const bgUniforms = {
      uTime: { value: 0 },
      uLightMode: { value: 0 }, // 0 = obsidian/magenta, 1 = polarity flip #EAEAEA
      uCrimsonGlow: { value: 0.6 },
    };
    const bgMat = new THREE.ShaderMaterial({
      depthWrite: false,
      uniforms: bgUniforms,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.9999, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uLightMode;
        uniform float uCrimsonGlow;
        varying vec2 vUv;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          vec2 uv = vUv;
          vec2 p1 = vec2(0.25 + 0.15 * sin(uTime * 0.7), 0.7 + 0.1 * cos(uTime * 0.5));
          vec2 p2 = vec2(0.75 + 0.12 * cos(uTime * 0.6), 0.3 + 0.12 * sin(uTime * 0.8));

          float d1 = exp(-dot(uv - p1, uv - p1) * 4.5);
          float d2 = exp(-dot(uv - p2, uv - p2) * 5.0);

          vec3 obsidian = vec3(0.02, 0.02, 0.03);
          vec3 magenta = vec3(0.95, 0.08, 0.42);
          vec3 violet = vec3(0.42, 0.12, 0.85);
          vec3 darkCol = obsidian + magenta * d1 * 0.35 * uCrimsonGlow + violet * d2 * 0.28 * uCrimsonGlow;

          // Subtle horizon glow
          float horizon = exp(-pow((uv.y - 0.18) * 5.0, 2.0));
          darkCol += vec3(0.9, 0.08, 0.38) * horizon * 0.18 * uCrimsonGlow;

          vec3 lightVoid = vec3(0.918, 0.918, 0.918) - vec3(0.04) * length(uv - 0.5);
          vec3 col = mix(darkCol, lightVoid, uLightMode);

          // 35mm micro-film grain to eliminate gradient banding
          float grain = (hash(uv * 900.0 + uTime * 17.0) - 0.5) * 0.025;
          col += grain;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    bgQuad.frustumCulled = false;
    scene.add(bgQuad);

    // Post-processing: Selective UnrealBloom
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.72, 0.45, 0.85);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    // =========================================================================
    // BEAT 1: Guides, Smoked Glass Search Pill & 3 Parameter Chips
    // =========================================================================
    const beat1Group = new THREE.Group();
    scene.add(beat1Group);

    const guideMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18 });
    [-2.5, 0, 2.5].forEach((y) => {
      const pts = [new THREE.Vector3(-8, y, -1), new THREE.Vector3(8, y, -1)];
      beat1Group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), guideMat));
    });
    [-4.5, 0, 4.5].forEach((x) => {
      const pts = [new THREE.Vector3(x, -4.5, -1), new THREE.Vector3(x, 4.5, -1)];
      beat1Group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), guideMat));
    });

    const pillTex = makeCanvasTexture(1024, 220, (ctx, w, h) => {
      ctx.fillStyle = '#121218';
      ctx.beginPath();
      ctx.roundRect(12, 12, w - 24, h - 24, 96);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 54px Inter, system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('showmelove.fun', 72, h / 2);

      // Crimson blinking cursor bar
      ctx.fillStyle = '#FF1E27';
      ctx.fillRect(500, h / 2 - 30, 5, 60);

      // Right Arrow Pill
      const grad = ctx.createLinearGradient(w - 170, 0, w - 30, 0);
      grad.addColorStop(0, '#FF176C');
      grad.addColorStop(1, '#7C3AED');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(w - 160, 36, 120, h - 72, 60);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 48px Inter, system-ui, sans-serif';
      ctx.fillText('→', w - 122, h / 2 + 2);
    });
    const pillMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 1.2),
      new THREE.MeshPhysicalMaterial({
        map: pillTex,
        transparent: true,
        opacity: 0.92,
        roughness: 0.15,
        metalness: 0.1,
        clearcoat: 1,
      }),
    );
    beat1Group.add(pillMesh);

    const chipLabels = ['LOVE COINS', '3D REVEAL', 'INSTANT SPRAY'];
    const chipMeshes = chipLabels.map((label, idx) => {
      const tex = makeCanvasTexture(400, 96, (ctx, w, h) => {
        ctx.fillStyle = 'rgba(22, 22, 30, 0.92)';
        ctx.beginPath();
        ctx.roundRect(4, 4, w - 8, h - 8, 44);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 46, 126, 0.65)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 28px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, w / 2, h / 2);
      });
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1.75, 0.42),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true }),
      );
      m.position.set((idx - 1) * 1.95, -1.15, 0.4);
      beat1Group.add(m);
      return m;
    });

    // 3D Glossy Cursor Protagonist
    const cursorShape = new THREE.Shape();
    cursorShape.moveTo(0, 0);
    cursorShape.lineTo(0.32, -0.72);
    cursorShape.lineTo(0.14, -0.58);
    cursorShape.lineTo(0, -0.82);
    cursorShape.closePath();
    const cursorGeo = new THREE.ExtrudeGeometry(cursorShape, { depth: 0.08, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02 });
    const cursorMesh = new THREE.Mesh(
      cursorGeo,
      new THREE.MeshStandardMaterial({
        color: '#FF176C',
        emissive: '#FF176C',
        emissiveIntensity: 0.6,
        metalness: 0.7,
        roughness: 0.15,
      }),
    );
    cursorMesh.position.set(3.5, -2.5, 1.2);
    scene.add(cursorMesh);

    // =========================================================================
    // BEAT 2: 3D Perspective Corridor
    // =========================================================================
    const beat2Group = new THREE.Group();
    scene.add(beat2Group);
    const corridorCount = 12;
    for (let i = 0; i < corridorCount; i++) {
      const z = -i * 2.4;
      const frame = new THREE.Mesh(
        new THREE.RingGeometry(2.8, 2.92, 4),
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? '#FF176C' : '#7C3AED',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.65,
        }),
      );
      frame.rotation.z = Math.PI / 4;
      frame.position.z = z;
      beat2Group.add(frame);
    }
    const bannerTex = makeCanvasTexture(800, 180, (ctx, w, h) => {
      ctx.fillStyle = '#09090D';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#FF176C';
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 58px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('25,000+ GIFTS SENT', w / 2, h / 2);
    });
    const corridorBanner = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 1.05),
      new THREE.MeshBasicMaterial({ map: bannerTex, transparent: true }),
    );
    corridorBanner.position.set(0, 0.2, -12);
    beat2Group.add(corridorBanner);

    // =========================================================================
    // BEAT 3: Multi-Device Parallax (Tablet Dashboard + Foreground Phone)
    // =========================================================================
    const beat3Group = new THREE.Group();
    scene.add(beat3Group);

    const tabletTex = makeCanvasTexture(1024, 680, (ctx, w, h) => {
      ctx.fillStyle = '#0B0B11';
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, 36);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.fillStyle = '#FF176C';
      ctx.font = '700 28px monospace';
      ctx.fillText('SHOWMELOVE · LIVE ANALYTICS', 48, 70);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 84px Inter, system-ui, sans-serif';
      ctx.fillText('₦48,750,320', 48, 175);

      // Metric cards
      const colors = ['#FF176C', '#7C3AED', '#24C888'];
      const labels = ['LOVE COINS', 'SPRAYS', 'NEXT-DAY PAYOUT'];
      const vals = ['1.24M', '892K', '99.8%'];
      for (let i = 0; i < 3; i++) {
        const x = 48 + i * 315;
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.roundRect(x, 235, 290, 170, 22);
        ctx.fill();
        ctx.fillStyle = colors[i];
        ctx.font = '700 22px monospace';
        ctx.fillText(labels[i], x + 24, 285);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 52px Inter, system-ui, sans-serif';
        ctx.fillText(vals[i], x + 24, 355);
      }

      // Curve
      ctx.strokeStyle = '#FF2E7E';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(48, 590);
      ctx.bezierCurveTo(280, 560, 540, 440, 960, 455);
      ctx.stroke();
    });
    const tabletMesh = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 3.2, 0.14),
      [
        new THREE.MeshStandardMaterial({ color: '#1F1F28', metalness: 0.9, roughness: 0.2 }),
        new THREE.MeshStandardMaterial({ color: '#1F1F28', metalness: 0.9, roughness: 0.2 }),
        new THREE.MeshStandardMaterial({ color: '#1F1F28', metalness: 0.9, roughness: 0.2 }),
        new THREE.MeshStandardMaterial({ color: '#1F1F28', metalness: 0.9, roughness: 0.2 }),
        new THREE.MeshBasicMaterial({ map: tabletTex }),
        new THREE.MeshStandardMaterial({ color: '#121218', metalness: 0.8, roughness: 0.25 }),
      ],
    );
    tabletMesh.position.set(-2.1, 0.15, -1.6);
    tabletMesh.rotation.y = 0.28;
    beat3Group.add(tabletMesh);

    function makePhoneScreenTexture(title: string, metric: string, tag: string, accent: string) {
      return makeCanvasTexture(480, 960, (ctx, w, h) => {
        ctx.fillStyle = '#09090F';
        ctx.beginPath();
        ctx.roundRect(0, 0, w, h, 48);
        ctx.fill();
        const grad = ctx.createLinearGradient(0, 40, w, 340);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, '#7C3AED');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(28, 70, w - 56, 280, 32);
        ctx.fill();

        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.font = '700 22px monospace';
        ctx.fillText(tag, 56, 130);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 66px Inter, system-ui, sans-serif';
        ctx.fillText(metric, 56, 225);
        ctx.font = '600 28px Inter, system-ui, sans-serif';
        ctx.fillText(title, 56, 295);

        // Action pills
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        ctx.roundRect(28, 390, w - 56, 110, 24);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '700 28px Inter, system-ui, sans-serif';
        ctx.fillText('⚡ Instant Settlement', 56, 455);

        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.beginPath();
        ctx.roundRect(28, 520, w - 56, 110, 24);
        ctx.fill();
        ctx.fillStyle = '#24C888';
        ctx.fillText('✓ Verified via Paystack', 56, 585);
      });
    }

    function createPhoneMesh(tex: THREE.Texture) {
      return new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 3.2, 0.12),
        [
          new THREE.MeshStandardMaterial({ color: '#272733', metalness: 0.95, roughness: 0.15 }),
          new THREE.MeshStandardMaterial({ color: '#272733', metalness: 0.95, roughness: 0.15 }),
          new THREE.MeshStandardMaterial({ color: '#272733', metalness: 0.95, roughness: 0.15 }),
          new THREE.MeshStandardMaterial({ color: '#272733', metalness: 0.95, roughness: 0.15 }),
          new THREE.MeshBasicMaterial({ map: tex }),
          new THREE.MeshStandardMaterial({ color: '#111118', metalness: 0.85, roughness: 0.2 }),
        ],
      );
    }

    const heroPhone = createPhoneMesh(
      makePhoneScreenTexture('Love Coins Ready', '500,000', 'WALLET', '#FF176C'),
    );
    heroPhone.position.set(1.75, -0.1, 1.3);
    beat3Group.add(heroPhone);

    // =========================================================================
    // BEAT 4: 5-Card 3D Fan & Emerald Particle Ring
    // =========================================================================
    const beat4Group = new THREE.Group();
    scene.add(beat4Group);
    const fanMeta = [
      { title: 'Spray Coins Live', metric: '5,000 LC', tag: '// 01 SPRAY', accent: '#FF176C' },
      { title: '3D Gift Reveal', metric: 'Diamond', tag: '// 02 REVEAL', accent: '#EC4899' },
      { title: '30s Voice Note', metric: 'HD Audio', tag: '// 03 VOICE', accent: '#8B5CF6' },
      { title: 'Promise Card', metric: 'Wishlist', tag: '// 04 PROMISE', accent: '#6366F1' },
      { title: 'Bank Payout', metric: '₦50,000', tag: '// 05 PAYOUT', accent: '#10B981' },
    ];
    const fanPhones = fanMeta.map((item) => {
      const m = createPhoneMesh(makePhoneScreenTexture(item.title, item.metric, item.tag, item.accent));
      beat4Group.add(m);
      return m;
    });

    const sentBadgeTex = makeCanvasTexture(360, 120, (ctx, w, h) => {
      ctx.fillStyle = '#22C55E';
      ctx.beginPath();
      ctx.roundRect(8, 8, w - 16, h - 16, 48);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 44px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SENT ✓', w / 2, h / 2);
    });
    const sentBadge = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.5),
      new THREE.MeshBasicMaterial({ map: sentBadgeTex, transparent: true }),
    );
    sentBadge.position.set(0, 1.95, 1.4);
    beat4Group.add(sentBadge);

    // =========================================================================
    // BEAT 5: Isometric Next-Working-Day Calendar Grid
    // =========================================================================
    const beat5Group = new THREE.Group();
    scene.add(beat5Group);
    const calTiles: THREE.Mesh[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 5; c++) {
        const isTarget = r === 1 && c === 3;
        const tile = new THREE.Mesh(
          new THREE.BoxGeometry(0.92, 0.92, 0.14),
          new THREE.MeshStandardMaterial({
            color: isTarget ? '#FF176C' : '#181822',
            emissive: isTarget ? '#FF176C' : '#000000',
            emissiveIntensity: isTarget ? 0.9 : 0,
            metalness: 0.4,
            roughness: 0.3,
          }),
        );
        tile.position.set((c - 2) * 1.1, (1 - r) * 1.1, 0);
        beat5Group.add(tile);
        calTiles.push(tile);
      }
    }
    beat5Group.rotation.x = -0.85;
    beat5Group.rotation.z = 0.25;
    beat5Group.position.set(0, -0.4, 0);

    // =========================================================================
    // BEAT 6: LED Dot-Matrix 50.0M Proof
    // =========================================================================
    const beat6Group = new THREE.Group();
    scene.add(beat6Group);
    const ledTex = makeCanvasTexture(1280, 420, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const text = '50.0M';
      // Draw crisp LED dot-matrix look
      const off = document.createElement('canvas');
      off.width = 160;
      off.height = 52;
      const octx = off.getContext('2d')!;
      octx.fillStyle = '#FFFFFF';
      octx.font = '900 44px Inter, system-ui, sans-serif';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(text, 80, 28);
      const data = octx.getImageData(0, 0, 160, 52).data;

      for (let y = 0; y < 52; y += 2) {
        for (let x = 0; x < 160; x += 2) {
          const alpha = data[(y * 160 + x) * 4 + 3];
          if (alpha > 90) {
            const isDot = x >= 68 && x <= 77 && y >= 32;
            ctx.fillStyle = isDot ? '#FF1E27' : '#FFFFFF';
            ctx.beginPath();
            ctx.arc((x / 160) * w, (y / 52) * h, 5.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    });
    const ledMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(8.2, 2.7),
      new THREE.MeshBasicMaterial({ map: ledTex, transparent: true }),
    );
    beat6Group.add(ledMesh);

    // =========================================================================
    // BEAT 7: Polarity Flip Circuit Loop
    // =========================================================================
    const beat7Group = new THREE.Group();
    scene.add(beat7Group);
    const circuitCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-3.2, 0.8, 0),
        new THREE.Vector3(-1.2, 1.8, 0.6),
        new THREE.Vector3(1.8, 1.2, -0.4),
        new THREE.Vector3(3.4, -0.4, 0.2),
        new THREE.Vector3(1.2, -1.6, 0.5),
        new THREE.Vector3(-2.4, -1.2, -0.3),
      ],
      true,
    );
    const trackMesh = new THREE.Mesh(
      new THREE.TubeGeometry(circuitCurve, 120, 0.14, 16, true),
      new THREE.MeshStandardMaterial({ color: '#111115', roughness: 0.35, metalness: 0.4 }),
    );
    const racerDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#FF1E27' }),
    );
    beat7Group.add(trackMesh, racerDot);

    // =========================================================================
    // BEAT 8: Liquid-Chrome Heart Extrusion & Outro Wordmark
    // =========================================================================
    const beat8Group = new THREE.Group();
    scene.add(beat8Group);
    const chromeHeart = new THREE.Mesh(
      createHeartGeometry(),
      new THREE.MeshStandardMaterial({
        color: '#FFFFFF',
        metalness: 1.0,
        roughness: 0.08,
        envMapIntensity: 1.8,
      }),
    );
    chromeHeart.scale.setScalar(1.35);
    beat8Group.add(chromeHeart);

    const outroTex = makeCanvasTexture(1024, 420, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 104px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Showmelove', 40, 150);

      ctx.fillStyle = '#FF66A8';
      ctx.font = 'italic 500 50px Georgia, serif';
      ctx.fillText('Send love. Feel the moment.', 44, 235);

      ctx.fillStyle = '#A1A1AA';
      ctx.font = '700 32px monospace';
      ctx.fillText('SHOWMELOVE.FUN', 46, 315);
    });
    const outroCard = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 2.3),
      new THREE.MeshBasicMaterial({ map: outroTex, transparent: true }),
    );
    outroCard.position.set(2.1, -0.05, 0);
    beat8Group.add(outroCard);

    // =========================================================================
    // DETERMINISTIC RENDER LOOP (Single normalized t from 0 -> 16.0s)
    // =========================================================================
    let rafId = 0;
    let lastNow = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastNow) / 1000);
      lastNow = now;

      if (playingRef.current) {
        timeRef.current += dt;
        if (timeRef.current > DURATION) timeRef.current = 0;
        setCurrentTime(timeRef.current);
      }

      const t = timeRef.current;
      bgUniforms.uTime.value = t;

      // Reset visibility
      beat1Group.visible = t < 2.6;
      beat2Group.visible = t >= 2.0 && t < 4.3;
      beat3Group.visible = t >= 3.9 && t < 6.4;
      beat4Group.visible = t >= 6.1 && t < 8.3;
      beat5Group.visible = t >= 7.9 && t < 10.2;
      beat6Group.visible = t >= 9.9 && t < 12.2;
      beat7Group.visible = t >= 11.9 && t < 14.0;
      beat8Group.visible = t >= 13.7;
      cursorMesh.visible = t < 8.2;

      // Polarity flip background transition during Beat 7
      if (t >= 12.0 && t < 13.8) {
        bgUniforms.uLightMode.value = easeOutExpo(rangeProgress(t, 12.0, 12.35)) * (1 - easeOutExpo(rangeProgress(t, 13.5, 13.8)));
      } else {
        bgUniforms.uLightMode.value = 0;
      }

      // Camera & Scene choreography by Beat
      if (t < 2.2) {
        // Beat 1
        const p = easeOutExpo(rangeProgress(t, 0, 1.1));
        camera.fov = 42;
        camera.position.set(0, 0, 8.5 - p * 1.4);
        camera.lookAt(0, 0, 0);
        pillMesh.scale.setScalar(0.85 + p * 0.15);
        pillMesh.rotation.y = Math.sin(t * 1.8) * 0.08;
        const clickP = rangeProgress(t, 1.2, 1.6);
        pillMesh.rotation.x = clickP > 0 ? Math.sin(clickP * Math.PI) * -0.18 : 0;
        cursorMesh.position.set(2.2 - p * 0.15, -0.05 + Math.sin(t * 3) * 0.05, 1.2);
        chipMeshes.forEach((chip, i) => {
          const cp = easeOutExpo(rangeProgress(t, 1.25 + i * 0.1, 1.85 + i * 0.1));
          chip.scale.setScalar(cp);
          chip.position.z = cp * 0.45;
        });
      } else if (t < 4.0) {
        // Beat 2: Corridor push
        const p = easeInOutQuart(rangeProgress(t, 2.2, 4.0));
        camera.fov = 44 + p * 22;
        camera.position.set(0, 0, 4 - p * 22);
        camera.lookAt(0, 0, -28);
        beat2Group.rotation.z = p * 0.25;
      } else if (t < 6.2) {
        // Beat 3: Multi-device lateral parallax
        const p = easeInOutQuart(rangeProgress(t, 4.0, 6.2));
        camera.fov = 42;
        camera.position.set(-2.2 + p * 3.9, 0.1, 6.2 - p * 1.1);
        camera.lookAt(-1.2 + p * 2.9, 0, 0);
        heroPhone.rotation.y = -0.25 + p * 0.15;
        cursorMesh.position.set(1.75, -0.2 + Math.sin(t * 4) * 0.1, 1.8);
      } else if (t < 8.0) {
        // Beat 4: 5-card fan
        const p = easeOutExpo(rangeProgress(t, 6.2, 7.2));
        camera.fov = 45;
        camera.position.set(0, 0.5, 7.6);
        camera.lookAt(0, 0, 0);
        fanPhones.forEach((phone, i) => {
          const offset = i - 2;
          phone.position.set(offset * 1.7 * p, Math.abs(offset) * -0.12, -Math.abs(offset) * 0.45);
          phone.rotation.y = offset * -0.22 * p;
        });
        const badgeP = easeOutExpo(rangeProgress(t, 7.0, 7.5));
        sentBadge.scale.setScalar(badgeP);
        cursorMesh.position.set(0.2, 1.7, 1.6);
      } else if (t < 10.0) {
        // Beat 5: Isometric calendar dive
        const p = easeOutExpo(rangeProgress(t, 8.0, 9.6));
        camera.fov = 44;
        camera.position.set(0, 2.4 - p * 1.2, 6.5 - p * 1.8);
        camera.lookAt(0, -0.3, 0);
        calTiles.forEach((tile, idx) => {
          tile.position.z = Math.sin(t * 3 + idx * 0.4) * 0.06;
        });
      } else if (t < 12.0) {
        // Beat 6: LED Dot-Matrix 50.0M
        const p = easeOutExpo(rangeProgress(t, 10.0, 11.4));
        camera.fov = 42;
        camera.position.set(0, 0, 8.2 - p * 2.1);
        camera.lookAt(0, 0, 0);
        ledMesh.scale.setScalar(0.85 + p * 0.15);
      } else if (t < 13.8) {
        // Beat 7: Polarity flip F1 circuit
        const p = rangeProgress(t, 12.0, 13.8);
        camera.fov = 50;
        camera.position.set(0, 0.4, 7.2);
        camera.lookAt(0, 0, 0);
        const pos = circuitCurve.getPointAt((p * 1.8) % 1);
        racerDot.position.copy(pos);
      } else {
        // Beat 8: Liquid-chrome Heart + Showmelove wordmark
        const p = easeOutExpo(rangeProgress(t, 13.8, 15.2));
        camera.fov = 40;
        camera.position.set(0, 0, 7.8 - p * 0.8);
        camera.lookAt(0, 0, 0);
        chromeHeart.position.set(-2.3 * p, 0.05, 0);
        chromeHeart.rotation.y = t * 1.2;
        chromeHeart.rotation.x = Math.sin(t * 1.5) * 0.15;
        outroCard.material.opacity = easeOutExpo(rangeProgress(t, 14.3, 15.0));
      }

      camera.updateProjectionMatrix();
      composer.render();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      composer.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col items-center justify-center p-4 sm:p-6 space-y-4">
      {/* Studio Top Bar */}
      <div className="w-full max-w-5xl flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
          )}
          <div>
            <p className="text-[11px] font-mono uppercase tracking-widest text-[#FF66A8] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Showmelove · 3D Product Promo (1920×1080 · 60fps)</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportVideo}
          disabled={isExporting}
          className="min-h-[38px] px-4 rounded-full bg-gradient-to-r from-[#FF176C] to-[#7C3AED] text-white text-xs font-bold shadow-lg hover:brightness-110 disabled:opacity-60 flex items-center gap-2 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isExporting ? 'Recording 16s Video…' : 'Export 1080p Video'}</span>
        </button>
      </div>

      {/* 16:9 WebGL Studio Viewport */}
      <div
        ref={mountRef}
        className="w-full max-w-5xl aspect-video rounded-[20px] overflow-hidden border border-white/15 shadow-[0_28px_80px_-20px_rgba(255,23,108,0.45)] bg-black"
      />

      {/* Deterministic Scrubber & Beat Pills */}
      <div className="w-full max-w-5xl rounded-2xl bg-white/5 border border-white/10 p-3.5 space-y-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            className="w-9 h-9 rounded-full bg-white text-black flex items-center justify-center shrink-0 cursor-pointer hover:scale-105 transition-transform"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => seekTo(0)}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Restart"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <input
            type="range"
            min={0}
            max={DURATION}
            step={0.01}
            value={currentTime}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="flex-1 accent-[#FF176C] cursor-pointer"
          />
          <span className="text-xs font-mono tabular-nums text-white/80 w-24 text-right">
            {currentTime.toFixed(2)}s / {DURATION.toFixed(1)}s
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {BEATS.map((beat) => {
            const active = currentTime >= beat.start && currentTime < beat.end;
            return (
              <button
                key={beat.id}
                type="button"
                onClick={() => seekTo(beat.start + 0.05)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FF176C] text-white font-bold'
                    : 'bg-white/5 text-white/65 hover:bg-white/10'
                }`}
              >
                {beat.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default ShowmelovePromoVideo;
