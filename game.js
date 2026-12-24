"use strict";

// Logical game dimensions (16:9)
const GAME_WIDTH = 960;
const GAME_HEIGHT = 540;

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

// Consistent pocketwatch visual theme
const THEME = {
  vaultDark: "#120f0b",
  cavityInner: "#2c2216",
  cavityOuter: "#15110c",
  brassLight: "#f0d08a",
  brassMid: "#c09340",
  brassDark: "#6a4c1b",
  bronze: "#8f6234",
  copperLight: "#d89260",
  copperMid: "#9c562c",
  copperDark: "#532a14",
  steelLight: "#8e9aa6",
  steelMid: "#505a64",
  steelDark: "#272d33",
  bluedSteel: "#385675",
  enamelIvory: "#f4ecda",
  steamTint: "rgba(244, 236, 218, 0.22)",
  amberGlow: "rgba(245, 190, 95, 0.14)",
};

// Configure backing buffer for crisp HiDPI rendering while keeping logical coordinates
function configureCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = GAME_WIDTH * dpr;
  canvas.height = GAME_HEIGHT * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// Metallic platforms (shared by rendering and collision)
const PLATFORMS = [
  { x: 140, y: 275, w: 220, h: 22 }, // Left raised catwalk
  { x: 600, y: 275, w: 220, h: 22 }, // Right raised catwalk
  { x: 330, y: 345, w: 300, h: 24 }, // Central sterilization bay deck
  { x: 110, y: 422, w: 740, h: 20 }, // Lower vault floor
];

// Solid boundary walls (left & right vertical steam pipe columns)
const WALLS = [
  { x: 112, y: 110, w: 16, h: 312 }, // Left steam pipe column
  { x: 832, y: 110, w: 16, h: 312 }, // Right steam pipe column
];

const SOLID_OBJECTS = [...PLATFORMS, ...WALLS];

// Pressure safety thresholds (Phase 8)
const SAFE_PRESSURE_MIN = 50;
const SAFE_PRESSURE_MAX = 75;
const DANGER_PRESSURE_LOW = 20;
const DANGER_PRESSURE_HIGH = 85;

// Physics constants
const GRAVITY = 1350;
const MOVE_SPEED = 260;
const JUMP_SPEED = -540;

// Input state
const keys = {
  left: false,
  right: false,
  jump: false,
};

// Player sprite state (brass clockwork technician)
const player = {
  x: 465,
  y: 295,
  w: 30,
  h: 48,
  vx: 0,
  vy: 0,
  facing: 1, // 1 = right, -1 = left
  onGround: false,
  walkCycle: 0,
};

// Game state
const state = {
  elapsedTime: 0,
  lastFrameTime: 0,
  rafId: null,
  gearAngle: 0,
  steamParticles: [],
  pressure: 35, // 0..100 autoclave pressure
  hoveredValveId: null,
  escapementTimer: 0,
  escapementPhase: 1, // swings -1 / +1 each tick
  escapementCycleCount: 0,
  cycleFlash: 0,
  level: 1,
  mode: "playing", // "playing" | "level1_complete" | "win" | "lose"
  failReason: "",
  statusMessage: "Keep nodes in 50%–75% SAFE ZONE to sterilize trays",
  muted: false,
  levelElapsed: 0,
};

// Interactive steam valves cycling: 0 = CLOSED, 1 = LOW, 2 = HIGH
const VALVE_LEVEL_LABELS = ["CLOSED", "LOW", "HIGH"];
const VALVES = [
  { id: "intake", label: "INTAKE", x: 205, y: 242, r: 22, level: 0, angle: 0, targetAngle: 0, effect: 1 },
  { id: "vent", label: "VENT", x: 755, y: 242, r: 22, level: 0, angle: 0, targetAngle: 0, effect: -1 },
  { id: "boost", label: "BOOST", x: 480, y: 392, r: 20, level: 0, angle: 0, targetAngle: 0, effect: 0.65 },
];

// Rotating mirror panels (Phase 11 — active in Level 2)
const MIRROR_PANELS = [
  { id: "mirror1", x: 480, y: 205, halfW: 36, halfH: 7, angleDeg: 0, active: false },
];

function rotateMirrorPanel(panel) {
  panel.angleDeg = (panel.angleDeg + 45) % 180;
}

function getMirrorBounds(panel) {
  const rad = (panel.angleDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const rx = panel.halfW * c + panel.halfH * s;
  const ry = panel.halfW * s + panel.halfH * c;
  return { x: panel.x - rx, y: panel.y - ry, w: rx * 2, h: ry * 2 };
}

// Slipping mainspring coil hazards (Phase 12 — active in Level 2)
const HAZARDS = [
  { id: "coil1", x: 350, y: 404, r: 16, minX: 160, maxX: 430, speed: 120, dir: 1, active: false },
  { id: "coil2", x: 600, y: 404, r: 16, minX: 525, maxX: 790, speed: 135, dir: -1, active: false },
];

// Sealed instrument trays (Phase 9)
let SEALED_TRAYS = [
  { id: "tray1", label: "TRAY I", nodeId: "A", x: 368, y: 317, w: 66, h: 28, progress: 0, sterilized: false },
  { id: "tray2", label: "TRAY II", nodeId: "B", x: 526, y: 317, w: 66, h: 28, progress: 0, sterilized: false },
];

// Two-node autoclave sterilization chambers connected to the steam valves
const AUTOCLAVE_NODES = [
  {
    id: "A",
    label: "NODE A",
    x: 272,
    y: 226,
    w: 72,
    h: 49,
    pressure: 35,
    sterilize: 0, // 0..100%
    sterilized: false,
  },
  {
    id: "B",
    label: "NODE B",
    x: 616,
    y: 226,
    w: 72,
    h: 49,
    pressure: 30,
    sterilize: 0, // 0..100%
    sterilized: false,
  },
];

// Lightweight Web Audio synthesizer (no external assets)
let audioCtx = null;
function playTone(freq, duration = 0.08, type = "triangle", gainPeak = 0.08) {
  if (state.muted) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(gainPeak, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {
    // Audio optional if blocked by browser policy
  }
}

function cycleValve(valve) {
  valve.level = (valve.level + 1) % 3;
  valve.targetAngle += (Math.PI * 2) / 3;
  playTone(280 + valve.level * 110, 0.07, "triangle", 0.08);
  // Synchronize feedback when toggled near an escapement beat
  if (state.escapementTimer < 0.35 || state.escapementTimer > 1.65) {
    state.cycleFlash = 1;
    state.escapementCycleCount += 1;
  }
}

function getCanvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * GAME_WIDTH,
    y: ((event.clientY - rect.top) / rect.height) * GAME_HEIGHT,
  };
}

function findValveAt(x, y, extraRadius = 8) {
  for (const v of VALVES) {
    const dx = x - v.x;
    const dy = y - v.y;
    if (dx * dx + dy * dy <= (v.r + extraRadius) * (v.r + extraRadius)) {
      return v;
    }
  }
  return null;
}

function findNearestValveToPlayer(maxDist = 64) {
  const px = player.x + player.w / 2;
  const py = player.y + player.h / 2;
  let best = null;
  let bestDist = maxDist;
  for (const v of VALVES) {
    const d = Math.hypot(px - v.x, py - v.y);
    if (d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best;
}

// Seed gentle steam wisps rising from the valve vents
function initSteam() {
  const vents = [
    { x: 185, y: 170 },
    { x: 775, y: 170 },
    { x: 480, y: 405 },
  ];
  state.steamParticles = [];
  for (let i = 0; i < 24; i++) {
    const vent = vents[i % vents.length];
    state.steamParticles.push({
      x: vent.x + (Math.random() - 0.5) * 14,
      y: vent.y - Math.random() * 70,
      originX: vent.x,
      originY: vent.y,
      radius: 8 + Math.random() * 14,
      speedY: 18 + Math.random() * 20,
      drift: (Math.random() - 0.5) * 16,
      alpha: 0.08 + Math.random() * 0.16,
      life: Math.random(),
    });
  }
}

function aabbOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function updatePlayer(dt) {
  // Horizontal input
  const moveDir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  player.vx = moveDir * MOVE_SPEED;
  if (moveDir !== 0) {
    player.facing = moveDir;
  }

  // Jumping (only when grounded)
  if (keys.jump && player.onGround) {
    player.vy = JUMP_SPEED;
    player.onGround = false;
  }

  // --- Horizontal movement & solid AABB collision ---
  const activeSolids = [...SOLID_OBJECTS];
  for (const m of MIRROR_PANELS) {
    if (m.active) activeSolids.push(getMirrorBounds(m));
  }

  player.x += player.vx * dt;
  for (const obj of activeSolids) {
    if (aabbOverlap(player, obj)) {
      if (player.vx > 0) {
        player.x = obj.x - player.w;
      } else if (player.vx < 0) {
        player.x = obj.x + obj.w;
      }
      player.vx = 0;
    }
  }

  // Outer pocketwatch horizontal boundaries
  const minX = 128;
  const maxX = 832 - player.w;
  if (player.x < minX) player.x = minX;
  if (player.x > maxX) player.x = maxX;

  // --- Gravity, vertical movement & solid AABB collision ---
  player.vy += GRAVITY * dt;
  player.y += player.vy * dt;
  player.onGround = false;

  for (const obj of activeSolids) {
    if (aabbOverlap(player, obj)) {
      if (player.vy > 0) {
        // Landing on top surface (ground detection)
        player.y = obj.y - player.h;
        player.vy = 0;
        player.onGround = true;
      } else if (player.vy < 0) {
        // Hitting underside of a solid platform
        player.y = obj.y + obj.h;
        player.vy = 0;
      }
    }
  }

  // Top ceiling boundary inside the watch bezel
  if (player.y < 32) {
    player.y = 32;
    if (player.vy < 0) player.vy = 0;
  }

  // Ground probe (keeps onGround stable when standing still on a surface)
  if (!player.onGround && player.vy === 0) {
    const footProbe = { x: player.x + 2, y: player.y + player.h, w: player.w - 4, h: 2 };
    for (const obj of SOLID_OBJECTS) {
      if (aabbOverlap(footProbe, obj)) {
        player.onGround = true;
        break;
      }
    }
  }

  // Advance walking leg animation
  if (player.onGround && Math.abs(player.vx) > 5) {
    player.walkCycle += dt * 12;
  } else {
    player.walkCycle = 0;
  }
}

function update(dt) {
  state.elapsedTime += dt;
  if (state.mode !== "playing") {
    return;
  }
  state.levelElapsed += dt;

  state.gearAngle += dt * (0.3 + (state.pressure / 100) * 0.6);

  // Update player movement & physics
  updatePlayer(dt);

  // Update Level 2 slipping mainspring coil hazards
  updateHazards(dt);

  // Update valve rotation & drive the two-node autoclave pressure system
  const intake = VALVES[0];
  const vent = VALVES[1];
  const boost = VALVES[2];
  for (const v of VALVES) {
    v.angle += (v.targetAngle - v.angle) * Math.min(1, dt * 10);
  }

  const nodeA = AUTOCLAVE_NODES[0];
  const nodeB = AUTOCLAVE_NODES[1];

  const intakeFlow = intake.level === 1 ? 14 : intake.level === 2 ? 28 : 0;
  const ventFlow = vent.level === 1 ? 14 : vent.level === 2 ? 28 : 0;
  const boostFlow = boost.level === 1 ? 9 : boost.level === 2 ? 18 : 0;

  // Shared manifold equalization between Node A and Node B
  const eqFlow = (nodeA.pressure - nodeB.pressure) * 0.25;

  // Natural cooling bleed
  const bleed = 1.6;

  // Accumulate & release pressure per node
  const rateA = intakeFlow + boostFlow - ventFlow * 0.35 - eqFlow - bleed;
  const rateB = intakeFlow * 0.35 + boostFlow - ventFlow + eqFlow - bleed;

  nodeA.pressure = Math.max(0, Math.min(100, nodeA.pressure + rateA * dt));
  nodeB.pressure = Math.max(0, Math.min(100, nodeB.pressure + rateB * dt));

  // Average system pressure drives the main gauge & gear speed
  state.pressure = (nodeA.pressure + nodeB.pressure) * 0.5;

  // Advance sterilization progress on nodes & linked sealed trays when in SAFE ZONE
  for (const node of AUTOCLAVE_NODES) {
    if (node.sterilized) continue;
    if (node.pressure >= SAFE_PRESSURE_MIN && node.pressure <= SAFE_PRESSURE_MAX) {
      node.sterilize = Math.min(100, node.sterilize + 15 * dt);
      if (node.sterilize >= 100) {
        node.sterilized = true;
      }
    } else if (node.pressure > DANGER_PRESSURE_HIGH) {
      node.sterilize = Math.max(0, node.sterilize - 6 * dt);
    }
  }

  for (const tray of SEALED_TRAYS) {
    const linked = AUTOCLAVE_NODES.find((n) => n.id === tray.nodeId);
    if (!linked) continue;
    tray.progress = linked.sterilize;
    tray.sterilized = linked.sterilized;
  }

  // Check level completion condition
  if (SEALED_TRAYS.every((t) => t.sterilized)) {
    state.mode = state.level === 1 ? "level1_complete" : "win";
  }

  // Escapement-pallet cycle mechanism (Phase 10 — faster in Level 2)
  const beatDuration = state.level === 2 ? 1.45 : 2.0;
  state.escapementTimer += dt;
  if (state.escapementTimer >= beatDuration) {
    state.escapementTimer -= beatDuration;
    state.escapementPhase *= -1;
    state.escapementCycleCount += 1;
    if (state.pressure >= SAFE_PRESSURE_MIN && state.pressure <= SAFE_PRESSURE_MAX) {
      state.cycleFlash = 0.85;
      for (const node of AUTOCLAVE_NODES) {
        if (!node.sterilized && node.pressure >= SAFE_PRESSURE_MIN && node.pressure <= SAFE_PRESSURE_MAX) {
          node.sterilize = Math.min(100, node.sterilize + 3);
          if (node.sterilize >= 100) node.sterilized = true;
        }
      }
    }
  }
  state.cycleFlash = Math.max(0, state.cycleFlash - dt * 2.2);

  // Update steam particles
  for (const p of state.steamParticles) {
    p.life += dt * 0.42;
    p.y -= p.speedY * dt;
    p.x += Math.sin(state.elapsedTime * 1.4 + p.originX) * dt * 8 + p.drift * dt * 0.25;
    p.radius += dt * 6;
    if (p.life >= 1) {
      p.life = 0;
      p.x = p.originX + (Math.random() - 0.5) * 12;
      p.y = p.originY;
      p.radius = 7 + Math.random() * 8;
    }
  }
}

// ---------- Pocketwatch Case & Interior ----------

function drawPocketwatchInterior() {
  const cx = GAME_WIDTH / 2;
  const cy = GAME_HEIGHT / 2 + 8;

  // Outer dark vault backdrop
  ctx.fillStyle = THEME.vaultDark;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

  // Subtle corner rivets on outer workshop frame
  ctx.strokeStyle = "rgba(192, 147, 64, 0.25)";
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, GAME_WIDTH - 28, GAME_HEIGHT - 28);

  // Winding crown & bow silhouette at top center
  ctx.save();
  ctx.fillStyle = THEME.brassMid;
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 2;
  ctx.fillRect(cx - 26, 2, 52, 22);
  ctx.strokeRect(cx - 26, 2, 52, 22);
  for (let x = cx - 20; x <= cx + 20; x += 8) {
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x, 24);
    ctx.strokeStyle = THEME.brassDark;
    ctx.stroke();
  }
  ctx.restore();

  // Giant circular pocketwatch cavity (clipped so background gears stay inside)
  const caseOuterR = 455;
  const caseInnerR = 428;

  // Outer machined brass bezel ring
  const bezelGrad = ctx.createRadialGradient(cx, cy - 80, caseInnerR - 20, cx, cy, caseOuterR + 10);
  bezelGrad.addColorStop(0, THEME.brassLight);
  bezelGrad.addColorStop(0.5, THEME.brassMid);
  bezelGrad.addColorStop(1, THEME.brassDark);
  ctx.beginPath();
  ctx.ellipse(cx, cy, caseOuterR, 260, 0, 0, Math.PI * 2);
  ctx.fillStyle = bezelGrad;
  ctx.fill();

  // Recessed interior cavity
  const cavityGrad = ctx.createRadialGradient(cx, cy - 40, 40, cx, cy, 430);
  cavityGrad.addColorStop(0, "#3a2b1c");
  cavityGrad.addColorStop(0.55, THEME.cavityInner);
  cavityGrad.addColorStop(1, THEME.cavityOuter);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, caseInnerR, 242, 0, 0, Math.PI * 2);
  ctx.fillStyle = cavityGrad;
  ctx.fill();
  ctx.clip();

  // Ambient tungsten glow in the center
  const glow = ctx.createRadialGradient(cx, cy - 20, 20, cx, cy, 340);
  glow.addColorStop(0, THEME.amberGlow);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

  // Subtle etched watchmaker tick ring
  drawDialTicks(cx, cy, 395, 224);

  // Background gear train
  drawGear(235, 265, 118, 98, 18, state.gearAngle * 0.45, THEME.brassDark, THEME.brassMid, 6);
  drawGear(362, 315, 76, 60, 12, -state.gearAngle * 0.72, THEME.bronze, THEME.brassLight, 5);
  drawGear(695, 250, 128, 108, 20, -state.gearAngle * 0.4, THEME.brassDark, THEME.brassMid, 6);
  drawGear(560, 195, 62, 48, 10, state.gearAngle * 0.85, THEME.bluedSteel, THEME.steelLight, 4);
  drawGear(480, 385, 86, 70, 14, state.gearAngle * 0.55, "#463522", THEME.brassMid, 5);

  ctx.restore();

  // Inner brass rim highlight
  ctx.beginPath();
  ctx.ellipse(cx, cy, caseInnerR, 242, 0, 0, Math.PI * 2);
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Cardinal Roman numerals on the upper/lower/side bezels
  ctx.fillStyle = THEME.enamelIvory;
  ctx.font = "600 16px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("XII", cx, 42);
  ctx.fillText("VI", cx, GAME_HEIGHT - 22);
  ctx.fillText("IX", 38, cy);
  ctx.fillText("III", GAME_WIDTH - 38, cy);
}

function drawDialTicks(cx, cy, rx, ry) {
  ctx.save();
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const isHour = i % 5 === 0;
    const inner = isHour ? 0.93 : 0.965;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * rx * inner, cy + Math.sin(a) * ry * inner);
    ctx.lineTo(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    ctx.strokeStyle = isHour ? "rgba(240, 208, 138, 0.45)" : "rgba(240, 208, 138, 0.18)";
    ctx.lineWidth = isHour ? 2.5 : 1;
    ctx.stroke();
  }
  ctx.restore();
}

// ---------- Mechanical Gears ----------

function drawGear(cx, cy, outerR, innerR, teeth, angle, fillColor, strokeColor, spokes) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  // Outer toothed profile
  ctx.beginPath();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.52;
    const a3 = a0 + step * 0.74;
    if (i === 0) {
      ctx.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    } else {
      ctx.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    }
    ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
    ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
  }
  ctx.closePath();

  ctx.fillStyle = fillColor;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();

  // Cutout window ring + spokes
  const rimInner = innerR * 0.74;
  ctx.beginPath();
  ctx.arc(0, 0, rimInner, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(18, 15, 11, 0.72)";
  ctx.fill();
  ctx.stroke();

  // Spokes
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(4, innerR * 0.1);
  for (let s = 0; s < spokes; s++) {
    const sa = (s / spokes) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(sa) * rimInner, Math.sin(sa) * rimInner);
    ctx.stroke();
  }

  // Center hub & rivet pin
  ctx.beginPath();
  ctx.arc(0, 0, innerR * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, Math.max(3, innerR * 0.08), 0, Math.PI * 2);
  ctx.fillStyle = THEME.brassLight;
  ctx.fill();

  ctx.restore();
}

// ---------- Steam Pipes ----------

function drawPipeSegment(x1, y1, x2, y2, thickness) {
  ctx.save();
  ctx.lineCap = "butt";

  // Dark outer edge / shadow
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = THEME.copperDark;
  ctx.lineWidth = thickness + 4;
  ctx.stroke();

  // Base copper body
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = THEME.copperMid;
  ctx.lineWidth = thickness;
  ctx.stroke();

  // Metallic specular highlight
  const isHorizontal = Math.abs(y2 - y1) < 1;
  ctx.beginPath();
  if (isHorizontal) {
    ctx.moveTo(x1, y1 - thickness * 0.22);
    ctx.lineTo(x2, y2 - thickness * 0.22);
  } else {
    ctx.moveTo(x1 - thickness * 0.22, y1);
    ctx.lineTo(x2 - thickness * 0.22, y2);
  }
  ctx.strokeStyle = THEME.copperLight;
  ctx.lineWidth = Math.max(2, thickness * 0.22);
  ctx.stroke();

  ctx.restore();
}

function drawFlange(x, y, horizontal, thickness) {
  ctx.save();
  ctx.fillStyle = THEME.brassMid;
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 1.5;
  const w = horizontal ? 10 : thickness + 10;
  const h = horizontal ? thickness + 10 : 10;
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
  ctx.restore();
}

function drawSteamPipes() {
  // Left vertical feed + vent elbow
  drawPipeSegment(120, 120, 120, 390, 16);
  drawPipeSegment(120, 178, 195, 178, 14);
  drawFlange(120, 240, false, 16);
  drawFlange(120, 340, false, 16);
  drawFlange(185, 178, true, 14);

  // Right vertical feed + vent elbow
  drawPipeSegment(840, 120, 840, 390, 16);
  drawPipeSegment(765, 178, 840, 178, 14);
  drawFlange(840, 240, false, 16);
  drawFlange(840, 340, false, 16);
  drawFlange(775, 178, true, 14);

  // Lower manifold pipe linking both sides
  drawPipeSegment(120, 412, 840, 412, 18);
  drawFlange(290, 412, true, 18);
  drawFlange(480, 412, true, 18);
  drawFlange(670, 412, true, 18);

  // Small brass pressure gauge at center top of manifold
  drawMiniGauge(480, 368, 22);
}

function drawMiniGauge(cx, cy, r) {
  ctx.save();
  // Brass stem
  ctx.fillStyle = THEME.brassMid;
  ctx.fillRect(cx - 4, cy + r - 2, 8, 16);

  // Housing
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = THEME.brassMid;
  ctx.fill();
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Enamel face
  ctx.beginPath();
  ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
  ctx.fillStyle = THEME.enamelIvory;
  ctx.fill();

  // Green target arc
  ctx.beginPath();
  ctx.arc(cx, cy, r - 7, -Math.PI * 0.85, -Math.PI * 0.35);
  ctx.strokeStyle = "#3f8a5b";
  ctx.lineWidth = 3;
  ctx.stroke();

  // Live needle driven by state.pressure (0..100)
  const norm = state.pressure / 100;
  const needleAngle = -Math.PI * 1.15 + norm * Math.PI * 1.3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(needleAngle) * (r - 6), cy + Math.sin(needleAngle) * (r - 6));
  ctx.strokeStyle = "#a32e24";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fillStyle = THEME.steelDark;
  ctx.fill();
  ctx.restore();
}

// ---------- Metallic Platforms ----------

function drawPlatform(x, y, w, h) {
  ctx.save();

  // Under-support shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
  ctx.fillRect(x + 4, y + h, w - 8, 8);

  // Angled steel support brackets
  ctx.strokeStyle = THEME.steelDark;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x + 18, y + h);
  ctx.lineTo(x + 4, y + h + 28);
  ctx.moveTo(x + w - 18, y + h);
  ctx.lineTo(x + w - 4, y + h + 28);
  ctx.stroke();

  // Metallic deck body
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, THEME.steelLight);
  grad.addColorStop(0.35, THEME.steelMid);
  grad.addColorStop(1, THEME.steelDark);
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Top brass trim edge
  ctx.fillStyle = THEME.brassMid;
  ctx.fillRect(x, y, w, 4);
  ctx.fillStyle = THEME.brassLight;
  ctx.fillRect(x, y, w, 1.5);

  // Outline
  ctx.strokeStyle = "#14181c";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);

  // Rivets along platform face
  ctx.fillStyle = THEME.brassLight;
  for (let rx = x + 14; rx < x + w - 10; rx += 28) {
    ctx.beginPath();
    ctx.arc(rx, y + h * 0.62, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawPlatforms() {
  for (const p of PLATFORMS) {
    drawPlatform(p.x, p.y, p.w, p.h);
  }
}

// ---------- Interactive Steam Valves ----------

function drawValves() {
  const nearPlayer = findNearestValveToPlayer();
  for (const v of VALVES) {
    const isHovered = state.hoveredValveId === v.id;
    const isNearby = nearPlayer && nearPlayer.id === v.id;
    const stateColor = v.level === 0 ? "#7a7060" : v.level === 1 ? "#e0a93e" : v.effect < 0 ? "#4f9fd6" : "#d95a3f";

    ctx.save();
    ctx.translate(v.x, v.y);

    // Highlight halo when hovered or within keyboard reach
    if (isHovered || isNearby) {
      ctx.beginPath();
      ctx.arc(0, 0, v.r + 7, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(240, 208, 138, 0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Mounting stem
    ctx.fillStyle = THEME.brassDark;
    ctx.fillRect(-5, v.r - 6, 10, 14);

    // Rotating wheel spokes & rim
    ctx.save();
    ctx.rotate(v.angle);
    ctx.strokeStyle = stateColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, v.r - 2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = THEME.brassLight;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, v.r - 2, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * (v.r - 2), Math.sin(a) * (v.r - 2));
      ctx.strokeStyle = THEME.brassLight;
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fillStyle = THEME.brassMid;
    ctx.fill();
    ctx.strokeStyle = THEME.enamelIvory;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    // Label & state readout above valve
    ctx.font = "600 10px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = THEME.enamelIvory;
    ctx.fillText(`${v.label}: ${VALVE_LEVEL_LABELS[v.level]}`, 0, -v.r - 12);

    if (isNearby) {
      ctx.fillStyle = THEME.brassLight;
      ctx.fillText("[E / Click]", 0, -v.r - 24);
    }

    ctx.restore();
  }
}

function drawPressureHUD() {
  const barW = 260;
  const barH = 14;
  const x = (GAME_WIDTH - barW) / 2;
  const y = 66;
  const pct = state.pressure / 100;
  const inSafe = state.pressure >= SAFE_PRESSURE_MIN && state.pressure <= SAFE_PRESSURE_MAX;
  const tooHigh = state.pressure > SAFE_PRESSURE_MAX;
  const dangerHigh = state.pressure >= DANGER_PRESSURE_HIGH;
  const dangerLow = state.pressure <= DANGER_PRESSURE_LOW;
  const isUnsafe = dangerHigh || dangerLow;
  const pulse = 0.55 + 0.45 * Math.sin(state.elapsedTime * 8);

  const status = dangerHigh
    ? "⚠ DANGER: OVER-PRESSURE"
    : dangerLow
      ? "⚠ WARNING: LOW PRESSURE"
      : tooHigh
        ? "HIGH"
        : inSafe
          ? "SAFE ZONE"
          : "BUILDING";
  const fillColor = tooHigh ? "#c94b3b" : inSafe ? "#489965" : "#d9a241";

  ctx.save();

  // Subtle screen warning vignette when pressure is unsafe
  if (isUnsafe) {
    ctx.strokeStyle = dangerHigh
      ? `rgba(220, 68, 55, ${(0.55 * pulse).toFixed(3)})`
      : `rgba(224, 169, 62, ${(0.45 * pulse).toFixed(3)})`;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, GAME_WIDTH - 10, GAME_HEIGHT - 10);
  }

  ctx.fillStyle = "rgba(18, 15, 11, 0.82)";
  ctx.strokeStyle = isUnsafe ? "#e05a47" : THEME.brassMid;
  ctx.lineWidth = isUnsafe ? 2 : 1.5;
  ctx.beginPath();
  ctx.roundRect(x - 14, y - 22, barW + 28, 46, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isUnsafe ? "#ff9e92" : THEME.enamelIvory;
  ctx.font = "600 11px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`PRESSURE: ${Math.round(state.pressure)}%  •  ${status}`, GAME_WIDTH / 2, y - 6);

  ctx.fillStyle = "#2b241c";
  ctx.fillRect(x, y, barW, barH);

  // Target safe zone band (SAFE_PRESSURE_MIN .. SAFE_PRESSURE_MAX)
  const minX = x + barW * (SAFE_PRESSURE_MIN / 100);
  const maxX = x + barW * (SAFE_PRESSURE_MAX / 100);
  ctx.fillStyle = "rgba(72, 153, 101, 0.3)";
  ctx.fillRect(minX, y, maxX - minX, barH);

  ctx.fillStyle = fillColor;
  ctx.fillRect(x, y, barW * pct, barH);

  // Min / max safe threshold ticks
  ctx.strokeStyle = "#8ff0b0";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(minX, y - 2);
  ctx.lineTo(minX, y + barH + 2);
  ctx.moveTo(maxX, y - 2);
  ctx.lineTo(maxX, y + barH + 2);
  ctx.stroke();

  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, barW, barH);
  ctx.restore();
}

// ---------- Player Sprite (Clockwork Technician) ----------

function drawPlayer() {
  const cx = player.x + player.w / 2;
  const footY = player.y + player.h;
  const swing = Math.sin(player.walkCycle) * 5;

  ctx.save();
  ctx.translate(cx, footY);
  ctx.scale(player.facing, 1);

  // Ground shadow
  if (player.onGround) {
    ctx.beginPath();
    ctx.ellipse(0, 1, 14, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.fill();
  }

  // Brass wind-up key on back
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-11, -24);
  ctx.lineTo(-19, -24);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-21, -27, 3.5, 0, Math.PI * 2);
  ctx.arc(-21, -21, 3.5, 0, Math.PI * 2);
  ctx.stroke();

  // Legs
  ctx.strokeStyle = THEME.steelDark;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-5, -14);
  ctx.lineTo(-5 + (player.onGround ? swing : -4), -2);
  ctx.moveTo(5, -14);
  ctx.lineTo(5 - (player.onGround ? swing : -4), -2);
  ctx.stroke();

  // Brass boots
  ctx.fillStyle = THEME.brassMid;
  ctx.beginPath();
  ctx.arc(-4 + (player.onGround ? swing : -4), -1, 4, 0, Math.PI * 2);
  ctx.arc(6 - (player.onGround ? swing : -4), -1, 4, 0, Math.PI * 2);
  ctx.fill();

  // Torso (blued-steel coat with brass trim)
  ctx.fillStyle = THEME.bluedSteel;
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-11, -33, 22, 22, 5);
  ctx.fill();
  ctx.stroke();

  // Chest pressure button
  ctx.beginPath();
  ctx.arc(2, -23, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = THEME.enamelIvory;
  ctx.fill();
  ctx.strokeStyle = THEME.brassDark;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Arm
  ctx.strokeStyle = THEME.copperMid;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(4, -29);
  ctx.lineTo(10 - (player.onGround ? swing * 0.6 : 2), -18);
  ctx.stroke();

  // Brass diving-watch helmet head
  ctx.beginPath();
  ctx.arc(0, -40, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = THEME.brassMid;
  ctx.fill();
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing sapphire visor lens
  ctx.beginPath();
  ctx.arc(4.5, -40, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = "#5ec8f2";
  ctx.fill();
  ctx.strokeStyle = THEME.steelDark;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();
}

// ---------- Steam Particles ----------

function drawSteam() {
  for (const p of state.steamParticles) {
    const fade = Math.sin(p.life * Math.PI);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(244, 236, 218, ${(p.alpha * fade).toFixed(3)})`;
    ctx.fill();
  }
}

// ---------- Main Render Loop ----------

function drawAutoclaveNodes() {
  // Visual conduit lines linking valves -> autoclave nodes -> central manifold
  ctx.save();
  ctx.lineWidth = 6;
  ctx.lineCap = "round";

  // Intake -> Node A conduit
  ctx.strokeStyle = VALVES[0].level > 0 ? "#e0a93e" : THEME.copperDark;
  ctx.beginPath();
  ctx.moveTo(227, 246);
  ctx.lineTo(272, 246);
  ctx.stroke();

  // Node B -> Vent conduit
  ctx.strokeStyle = VALVES[1].level > 0 ? "#4f9fd6" : THEME.copperDark;
  ctx.beginPath();
  ctx.moveTo(688, 246);
  ctx.lineTo(733, 246);
  ctx.stroke();

  // Node A & B dashed feed lines down to central manifold
  ctx.strokeStyle = VALVES[2].level > 0 ? "#d97c3f" : "rgba(156, 86, 44, 0.5)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(308, 275);
  ctx.lineTo(308, 392);
  ctx.lineTo(460, 392);
  ctx.moveTo(652, 275);
  ctx.lineTo(652, 392);
  ctx.lineTo(500, 392);
  ctx.stroke();
  ctx.restore();

  // Draw each autoclave node chamber
  for (const node of AUTOCLAVE_NODES) {
    const inGreen = node.pressure >= 50 && node.pressure <= 75;
    const tooHigh = node.pressure > 75;
    const pColor = tooHigh ? "#c94b3b" : inGreen ? "#489965" : "#d9a241";

    ctx.save();

    // Brass chamber housing
    ctx.fillStyle = THEME.steelDark;
    ctx.strokeStyle = node.sterilized ? "#5bd184" : THEME.brassLight;
    ctx.lineWidth = node.sterilized ? 2.5 : 2;
    ctx.beginPath();
    ctx.roundRect(node.x, node.y, node.w, node.h, 8);
    ctx.fill();
    ctx.stroke();

    // Inner glass sight window
    ctx.fillStyle = node.sterilized
      ? "rgba(72, 153, 101, 0.35)"
      : inGreen
        ? "rgba(72, 153, 101, 0.2)"
        : tooHigh
          ? "rgba(201, 75, 59, 0.28)"
          : "rgba(240, 208, 138, 0.08)";
    ctx.fillRect(node.x + 8, node.y + 8, node.w - 16, 18);

    // Pressure fill bar inside node
    const barX = node.x + 8;
    const barY = node.y + 30;
    const barW = node.w - 16;
    ctx.fillStyle = "#1b1611";
    ctx.fillRect(barX, barY, barW, 6);
    ctx.fillStyle = pColor;
    ctx.fillRect(barX, barY, barW * (node.pressure / 100), 6);

    // Sterilization progress bar underneath
    ctx.fillStyle = "#1b1611";
    ctx.fillRect(barX, barY + 9, barW, 4);
    ctx.fillStyle = node.sterilized ? "#5bd184" : "#67c3e8";
    ctx.fillRect(barX, barY + 9, barW * (node.sterilize / 100), 4);

    // Node label & readout above
    ctx.font = "600 10px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = THEME.enamelIvory;
    ctx.fillText(
      `${node.label}: ${Math.round(node.pressure)}%`,
      node.x + node.w / 2,
      node.y - 6
    );

    // Status text inside window
    ctx.font = "700 9px monospace";
    ctx.fillStyle = node.sterilized ? "#7df0a5" : THEME.enamelIvory;
    ctx.fillText(
      node.sterilized ? "STERILE" : `${Math.round(node.sterilize)}%`,
      node.x + node.w / 2,
      node.y + 20
    );

    ctx.restore();
  }
}

// ---------- Sealed Trays (Phase 9) ----------

function drawSealedTrays() {
  for (const tray of SEALED_TRAYS) {
    ctx.save();
    // Brass tray base
    ctx.fillStyle = tray.sterilized ? "#264734" : "#3a3126";
    ctx.strokeStyle = tray.sterilized ? "#6ee698" : THEME.brassLight;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(tray.x, tray.y, tray.w, tray.h, 5);
    ctx.fill();
    ctx.stroke();

    // Sealed sapphire dome glass
    ctx.fillStyle = tray.sterilized ? "rgba(110, 230, 152, 0.28)" : "rgba(110, 195, 235, 0.16)";
    ctx.fillRect(tray.x + 6, tray.y + 4, tray.w - 12, 12);

    // Progress bar inside tray
    const bw = tray.w - 12;
    ctx.fillStyle = "#19140e";
    ctx.fillRect(tray.x + 6, tray.y + 19, bw, 5);
    ctx.fillStyle = tray.sterilized ? "#5bd184" : "#67c3e8";
    ctx.fillRect(tray.x + 6, tray.y + 19, bw * (tray.progress / 100), 5);

    // Label
    ctx.font = "700 9px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = tray.sterilized ? "#9ff5bc" : THEME.enamelIvory;
    ctx.fillText(tray.sterilized ? "SEALED ✓" : tray.label, tray.x + tray.w / 2, tray.y - 5);
    ctx.restore();
  }
}

// ---------- Escapement-Pallet Mechanism (Phase 10) ----------

function drawEscapement() {
  const cx = GAME_WIDTH / 2;
  const cy = 128;
  const swing = state.escapementPhase * 0.28;

  ctx.save();
  ctx.translate(cx, cy);

  if (state.cycleFlash > 0) {
    ctx.beginPath();
    ctx.arc(0, 0, 32, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(110, 230, 152, ${(state.cycleFlash * 0.35).toFixed(3)})`;
    ctx.fill();
  }

  ctx.rotate(swing);
  ctx.strokeStyle = THEME.brassLight;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-28, 0);
  ctx.lineTo(28, 0);
  ctx.stroke();

  // Pallet stones
  ctx.fillStyle = state.cycleFlash > 0.2 ? "#6ee698" : "#c94b3b";
  ctx.beginPath();
  ctx.arc(-28, 0, 5, 0, Math.PI * 2);
  ctx.arc(28, 0, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fillStyle = THEME.brassMid;
  ctx.fill();
  ctx.strokeStyle = THEME.enamelIvory;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

// ---------- Mirror Panel System (Phase 11) ----------

function updateHazards(dt) {
  for (const h of HAZARDS) {
    if (!h.active) continue;
    h.x += h.speed * h.dir * dt;
    if (h.x - h.r <= h.minX) {
      h.x = h.minX + h.r;
      h.dir = 1;
    } else if (h.x + h.r >= h.maxX) {
      h.x = h.maxX - h.r;
      h.dir = -1;
    }

    // Circle-vs-player-AABB collision check
    const closestX = Math.max(player.x, Math.min(h.x, player.x + player.w));
    const closestY = Math.max(player.y, Math.min(h.y, player.y + player.h));
    const dx = h.x - closestX;
    const dy = h.y - closestY;
    if (dx * dx + dy * dy < (h.r - 3) * (h.r - 3)) {
      state.mode = "lose";
      state.failReason = "Struck by a slipping mainspring coil!";
    }
  }
}

function drawHazards() {
  for (const h of HAZARDS) {
    if (!h.active) continue;
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(state.elapsedTime * 7 * h.dir);

    ctx.strokeStyle = "#e05a47";
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 5; a += 0.25) {
      const rr = (a / (Math.PI * 5)) * h.r;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, h.r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 160, 140, 0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
}

function drawMirrorPanels() {
  for (const m of MIRROR_PANELS) {
    if (!m.active) continue;
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate((m.angleDeg * Math.PI) / 180);

    // Polished brass frame + reflective sapphire mirror
    ctx.fillStyle = THEME.brassMid;
    ctx.strokeStyle = THEME.brassLight;
    ctx.lineWidth = 2;
    ctx.fillRect(-m.halfW, -m.halfH, m.halfW * 2, m.halfH * 2);
    ctx.strokeRect(-m.halfW, -m.halfH, m.halfW * 2, m.halfH * 2);

    ctx.fillStyle = "#9be2ff";
    ctx.fillRect(-m.halfW + 4, -m.halfH + 2, m.halfW * 2 - 8, 4);
    ctx.restore();

    ctx.save();
    ctx.font = "600 9px monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = "#a8e6ff";
    ctx.fillText(`MIRROR ${m.angleDeg}° [R]`, m.x, m.y - 22);
    ctx.restore();
  }
}

function drawStateOverlay() {
  if (state.mode === "playing") return;
  ctx.save();
  ctx.fillStyle = "rgba(10, 8, 6, 0.72)";
  ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

  const boxW = 460;
  const boxH = 190;
  const bx = (GAME_WIDTH - boxW) / 2;
  const by = (GAME_HEIGHT - boxH) / 2;

  ctx.fillStyle = "#1c1813";
  ctx.strokeStyle = state.mode === "lose" ? "#e05a47" : "#6ee698";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 12);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = state.mode === "lose" ? "#ff9e92" : "#8ff0b0";
  ctx.font = "700 26px Georgia, serif";
  const title =
    state.mode === "level1_complete"
      ? "LEVEL 1 COMPLETE"
      : state.mode === "win"
        ? "VICTORY — ALL TRAYS STERILE"
        : "AUTOCLAVE FAILURE";
  ctx.fillText(title, GAME_WIDTH / 2, by + 58);

  ctx.fillStyle = THEME.enamelIvory;
  ctx.font = "14px monospace";
  const msg =
    state.mode === "level1_complete"
      ? `Both trays sterilized in ${state.levelElapsed.toFixed(1)}s!`
      : state.mode === "win"
        ? `Master horologist! Cleared in ${state.levelElapsed.toFixed(1)}s.`
        : state.failReason || "Critical failure inside the chamber.";
  ctx.fillText(msg, GAME_WIDTH / 2, by + 102);

  ctx.fillStyle = THEME.brassLight;
  ctx.font = "600 13px monospace";
  const prompt =
    state.mode === "level1_complete"
      ? "Press [ENTER] or Click to Start Level 2"
      : "Press [ENTER] / [X] or Click to Restart";
  ctx.fillText(prompt, GAME_WIDTH / 2, by + 148);
  ctx.restore();
}

function render() {
  drawPocketwatchInterior();
  drawSteamPipes();
  drawSteam();
  drawEscapement();
  drawPlatforms();
  drawMirrorPanels();
  drawHazards();
  drawAutoclaveNodes();
  drawSealedTrays();
  drawValves();
  drawPlayer();
  drawPressureHUD();

  // Subtle title & controls plaque at bottom-center of canvas
  const sterileCount = SEALED_TRAYS.filter((t) => t.sterilized).length;
  ctx.fillStyle = "rgba(18, 15, 11, 0.78)";
  ctx.strokeStyle = THEME.brassMid;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(140, 448, GAME_WIDTH - 280, 34, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = THEME.enamelIvory;
  ctx.font = "600 12px monospace";
  ctx.textAlign = "center";
  ctx.fillText(
    `LVL ${state.level}  •  TRAYS: ${sterileCount}/${SEALED_TRAYS.length}  •  A/D Move  W/Space Jump  E/Click Valve  ${state.level === 2 ? "R Mirror  " : ""}X Restart`,
    GAME_WIDTH / 2,
    469
  );

  drawStateOverlay();
}

function gameLoop(timestamp) {
  if (!state.lastFrameTime) {
    state.lastFrameTime = timestamp;
  }

  const dt = Math.min((timestamp - state.lastFrameTime) / 1000, 0.05);
  state.lastFrameTime = timestamp;

  update(dt);
  render();

  state.rafId = requestAnimationFrame(gameLoop);
}

function handleKeyDown(e) {
  if (e.code === "ArrowLeft" || e.code === "KeyA") {
    keys.left = true;
  } else if (e.code === "ArrowRight" || e.code === "KeyD") {
    keys.right = true;
  } else if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Space") {
    keys.jump = true;
    e.preventDefault();
  } else if (e.code === "KeyE" && !e.repeat) {
    const valve = findNearestValveToPlayer();
    if (valve) cycleValve(valve);
  } else if (e.code === "KeyR" && !e.repeat && state.level === 2 && state.mode === "playing") {
    for (const m of MIRROR_PANELS) {
      if (m.active) rotateMirrorPanel(m);
    }
  } else if (e.code === "Enter" && !e.repeat) {
    if (state.mode === "level1_complete") {
      loadLevel(2);
    } else if (state.mode === "win" || state.mode === "lose") {
      loadLevel(state.level);
    }
  } else if (e.code === "KeyX" && !e.repeat) {
    loadLevel(state.level);
  } else if (e.code === "KeyM" && !e.repeat) {
    state.muted = !state.muted;
  }
}

function handleMouseMove(e) {
  const pt = getCanvasPoint(e);
  const valve = findValveAt(pt.x, pt.y);
  state.hoveredValveId = valve ? valve.id : null;
  canvas.style.cursor = valve ? "pointer" : "default";
}

function handleMouseDown(e) {
  if (state.mode === "level1_complete") {
    loadLevel(2);
    return;
  }
  if (state.mode === "win" || state.mode === "lose") {
    loadLevel(state.level);
    return;
  }
  const pt = getCanvasPoint(e);
  const valve = findValveAt(pt.x, pt.y);
  if (valve) cycleValve(valve);
}

function handleKeyUp(e) {
  if (e.code === "ArrowLeft" || e.code === "KeyA") {
    keys.left = false;
  } else if (e.code === "ArrowRight" || e.code === "KeyD") {
    keys.right = false;
  } else if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Space") {
    keys.jump = false;
  }
}

function loadLevel(levelNum) {
  state.level = levelNum;
  state.mode = "playing";
  state.failReason = "";
  state.escapementTimer = 0;
  state.cycleFlash = 0;
  state.levelElapsed = 0;

  // Reset player position & velocity
  player.x = 465;
  player.y = 295;
  player.vx = 0;
  player.vy = 0;
  player.facing = 1;
  player.onGround = false;

  // Reset valves
  for (const v of VALVES) {
    v.level = 0;
    v.angle = 0;
    v.targetAngle = 0;
  }

  // Reset autoclave nodes
  AUTOCLAVE_NODES[0].pressure = levelNum === 1 ? 38 : 24;
  AUTOCLAVE_NODES[1].pressure = levelNum === 1 ? 32 : 82;
  for (const node of AUTOCLAVE_NODES) {
    node.sterilize = 0;
    node.sterilized = false;
  }

  // Reset sealed trays
  for (const tray of SEALED_TRAYS) {
    tray.progress = 0;
    tray.sterilized = false;
  }

  // Hazards & mirror panels: inactive in Level 1, active in Level 2
  const isL2 = levelNum === 2;
  for (const m of MIRROR_PANELS) {
    m.active = isL2;
    m.angleDeg = 0;
  }
  for (const h of HAZARDS) {
    h.active = isL2;
  }
  HAZARDS[0].x = 260;
  HAZARDS[0].dir = 1;
  HAZARDS[1].x = 690;
  HAZARDS[1].dir = -1;

  state.pressure = (AUTOCLAVE_NODES[0].pressure + AUTOCLAVE_NODES[1].pressure) * 0.5;
  state.statusMessage = isL2
    ? "LEVEL 2: Dodge mainspring coils & rotate mirror [R]!"
    : "LEVEL 1: Cycle valves to sterilize both sealed trays";
}

function startGame() {
  configureCanvas();
  initSteam();
  loadLevel(1);
  window.addEventListener("resize", configureCanvas);
  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", handleKeyUp);
  canvas.addEventListener("mousemove", handleMouseMove);
  canvas.addEventListener("mousedown", handleMouseDown);
  state.lastFrameTime = 0;
  state.rafId = requestAnimationFrame(gameLoop);
}

startGame();
