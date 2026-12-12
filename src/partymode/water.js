// SLMP - Simple Local Music Player
// Copyright (C) 2026 catastrophic-impact
// SPDX-License-Identifier: GPL-3.0-or-later

// A sea whose surface follows the spectrum the same way Bars does. A rotating
// cast of little boats floats on it: they tilt with the waves, get tossed by big
// hits and splash back down. Each boat sails one way across the screen; when it
// leaves, a different boat from the pool takes its place. Every boat has hit
// points: landing after a high toss costs HP, nothing heals, and a design keeps
// its damage while off screen. A boat that runs out of HP breaks in half and sinks,
// then starts fresh next time. So every boat breaks eventually; gentle music just
// takes much longer.
registerSaver('water', { label: 'Water', miniScale: 1, create: async (host) => {

  const config = host.config;
  const MINI = host.mini;

  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.container.appendChild(canvas);
  const ctx = canvas.getContext('2d');

  const pickFrom = (list) => list[Math.floor(Math.random() * list.length)];
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  // --- Settings ---
  const BOAT_COUNT = clamp(Math.round(cfg.num(config, 'water.boats', 3)), 1, 6);
  const SMOOTHING = clamp(cfg.num(config, 'water.smoothing', 0.15), 0.01, 1);
  const FALLOFF = clamp(cfg.num(config, 'water.falloff', 0.08), 0.01, 1);
  const SHIFT_SECONDS = Math.max(1, cfg.num(config, 'water.shifting_interval', 8));
  const PARTY_SECONDS = Math.max(0, cfg.num(config, 'water.partymode', 30));
  const TOUGHNESS = clamp(cfg.num(config, 'water.toughness', 100), 0, 500) / 100; // 0 = boats never sink

  const LAYOUTS = ['lefthill', 'righthill', 'mountain', 'valley'];
  const RANDOM_MODES = ['single_random', 'gradient_random', 'shifting'];
  const layoutSetting = cfg.str(config, 'water.layout', 'random');
  const modeSetting = cfg.str(config, 'water.mode', 'gradient');
  const color1 = cfg.color(config, 'water.color1', { r: 10, g: 40, b: 110 });
  const color2 = cfg.color(config, 'water.color2', { r: 30, g: 160, b: 220 });

  let layout = layoutSetting === 'random' ? pickFrom(LAYOUTS) : layoutSetting;
  let mode = modeSetting === 'random' ? pickFrom(RANDOM_MODES) : modeSetting;

  // --- Colours: `top` is the surface, `bottom` the deep water ---
  const randomWater = () => hslToRgb(rand(0, 360), 0.75, rand(0.35, 0.55));
  const deepen = (c) => ({ r: c.r * 0.25, g: c.g * 0.25, b: c.b * 0.3 });
  const rgb = (c, alpha = 1) => `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})`;
  const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });

  let top;
  let bottom;
  let shiftFrom;
  let shiftTo;
  let shiftTime = 0;

  function initColors() {
    if (mode === 'single') {
      top = color1;
      bottom = color1;
    } else if (mode === 'gradient') {
      top = color2;
      bottom = color1;
    } else if (mode === 'gradient_random') {
      top = randomWater();
      bottom = deepen(randomWater());
    } else if (mode === 'shifting') {
      top = randomWater();
      bottom = deepen(top);
    } else {
      top = randomWater();
      bottom = top;
    }
    shiftFrom = top;
    shiftTo = top;
    shiftTime = 0;
  }
  initColors();

  function updateColors(dt) {
    if (mode !== 'shifting') return;
    shiftTime += dt;
    if (shiftTime >= SHIFT_SECONDS) {
      shiftTime = 0;
      shiftFrom = shiftTo;
      shiftTo = randomWater();
    }
    top = mix(shiftFrom, shiftTo, Math.min(1, shiftTime / Math.min(2, SHIFT_SECONDS)));
    bottom = deepen(top);
  }

  // --- Water surface ---
  const POINTS = MINI ? 32 : 64;
  const SEA_LEVEL = 0.2;   // Calm water height, as a share of the screen
  const WAVE_HEIGHT = 0.6; // Extra height of the loudest peak
  const levels = new Array(POINTS).fill(0);  // Smoothed audio, 0..1
  const surface = new Array(POINTS).fill(0); // y in canvas pixels
  const previous = new Array(POINTS).fill(0);
  let clock = 0;

  // Party mode: every PARTY_SECONDS the water drops flat, then rises in a new layout
  let partyTimer = 0;
  let dropping = false;
  let dropTime = 0;

  function reroll() {
    if (layoutSetting === 'random') layout = pickFrom(LAYOUTS.filter((l) => l !== layout));
    if (modeSetting === 'random') mode = pickFrom(RANDOM_MODES);
    initColors();
  }

  // Same band selection and loudness curve as Bars
  function readTargets() {
    if (dropping) return new Array(POINTS).fill(0);
    const raw = host.getAudio();
    const start = 3;
    const length = Math.floor((raw.length - start) * 0.65);
    const active = Array.from(raw).slice(start, start + length);
    return layoutBands(active, POINTS, layout).map((v) => Math.min(1, Math.pow(v, 2.2) * 0.95));
  }

  function updateSurface(dt) {
    if (PARTY_SECONDS > 0 && dt > 0) {
      if (dropping) {
        dropTime += dt;
        if (dropTime > 3 || Math.max(...levels) < 0.04) {
          dropping = false;
          partyTimer = 0;
          reroll();
        }
      } else {
        partyTimer += dt;
        if (partyTimer >= PARTY_SECONDS) {
          dropping = true;
          dropTime = 0;
        }
      }
    }

    const targets = readTargets();
    // SMOOTHING / FALLOFF are per 60fps frame, like Bars
    const rise = 1 - Math.pow(1 - SMOOTHING, dt * 60);
    const fall = 1 - Math.pow(1 - FALLOFF, dt * 60);
    for (let i = 0; i < POINTS; i++) {
      levels[i] += (targets[i] - levels[i]) * (targets[i] >= levels[i] ? rise : fall);
    }
    for (let i = 0; i < POINTS; i++) {
      // Blend with the neighbours so it reads as liquid instead of columns
      const at = (k) => levels[clamp(k, 0, POINTS - 1)];
      const level = (at(i - 2) + 2 * at(i - 1) + 3 * at(i) + 2 * at(i + 1) + at(i + 2)) / 9;
      const ripple = Math.sin(i * 0.45 + clock * 1.8) * 0.012 + Math.sin(i * 0.21 - clock * 1.1) * 0.01;
      previous[i] = surface[i];
      surface[i] = canvas.height * (1 - SEA_LEVEL - level * WAVE_HEIGHT - ripple);
    }
  }

  function sample(values, x) {
    const pos = clamp(x / canvas.width, 0, 1) * (POINTS - 1);
    const i = Math.min(POINTS - 2, Math.floor(pos));
    return values[i] + (values[i + 1] - values[i]) * (pos - i);
  }

  // --- Boat designs ---
  // Drawn in units where (0,0) is the waterline, the bow points to +x and up is
  // negative y. `len` is the half length in those units (the Titanic is about
  // twice as long as the rest). `speed` is screen widths per second, `hp` its hit points.
  const polygon = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
  };
  const WHITE = '#f2f2ee';
  const WOOD = '#8a5a30';

  const DESIGNS = {
    sail: {
      len: 1.15, hp: 90, speed: [0.02, 0.045],
      draw(c) {
        polygon(WOOD, [[-0.06, -0.2], [0.06, -0.2], [0.06, -2], [-0.06, -2]]);
        polygon(WHITE, [[0.12, -1.95], [0.12, -0.45], [1, -0.45]]);
        polygon(c.main, [[-0.12, -1.7], [-0.12, -0.45], [-0.8, -0.45]]);
        polygon(c.dark, [[-1, -0.3], [1.15, -0.3], [0.7, 0.3], [-0.7, 0.3]]);
      }
    },
    tug: {
      len: 1.1, hp: 120, speed: [0.02, 0.04],
      draw(c) {
        polygon(WHITE, [[-0.55, -0.35], [0.35, -0.35], [0.35, -0.95], [-0.55, -0.95]]);
        polygon('#333a44', [[-0.35, -0.5], [0.15, -0.5], [0.15, -0.8], [-0.35, -0.8]]);
        polygon(c.main, [[-0.45, -0.95], [-0.15, -0.95], [-0.15, -1.4], [-0.45, -1.4]]);
        polygon(c.dark, [[-1, -0.45], [1.1, -0.45], [0.8, 0.3], [-0.85, 0.3]]);
        polygon(c.main, [[-1, -0.45], [1.1, -0.45], [1.04, -0.25], [-0.98, -0.25]]);
      }
    },
    row: {
      len: 1.1, hp: 80, speed: [0.02, 0.04],
      draw(c) {
        polygon('#e8c39a', [[-0.18, -0.55], [0.18, -0.55], [0.18, -0.95], [-0.18, -0.95]]);
        polygon(c.main, [[-0.28, -0.1], [0.28, -0.1], [0.2, -0.55], [-0.2, -0.55]]);
        polygon(WOOD, [[-1.1, -0.35], [1.1, -0.35], [0.7, 0.25], [-0.7, 0.25]]);
        polygon(c.dark, [[-1.1, -0.35], [1.1, -0.35], [1.02, -0.22], [-1.02, -0.22]]);
        polygon('#c89a62', [[-0.1, -0.45], [0, -0.5], [0.75, 0.35], [0.55, 0.45]]);
      }
    },
    paper: {
      len: 1.2, hp: 60, speed: [0.015, 0.035],
      draw(c) {
        polygon(WHITE, [[-0.55, -0.3], [0, -1.35], [0.55, -0.3]]);
        polygon('#c9c9c2', [[0, -1.35], [0.55, -0.3], [0, -0.3]]);
        polygon(c.main, [[-1.2, -0.45], [-0.55, -0.3], [0.55, -0.3], [1.2, -0.45], [0.6, 0.3], [-0.6, 0.3]]);
        polygon(c.dark, [[0, -0.3], [0.55, -0.3], [1.2, -0.45], [0.6, 0.3], [0, 0.3]]);
      }
    },
    fishing: {
      len: 1.1, hp: 100, speed: [0.02, 0.04],
      draw(c) {
        polygon('#4a3a2a', [[0.42, -0.45], [0.52, -0.45], [0.52, -1.7], [0.42, -1.7]]);
        polygon('#4a3a2a', [[0.5, -1.55], [1.25, -0.5], [1.19, -0.45], [0.46, -1.48]]);
        polygon(WHITE, [[-0.65, -0.4], [0, -0.4], [0, -1], [-0.65, -1]]);
        polygon(c.main, [[-0.75, -1], [0.1, -1], [0.1, -1.12], [-0.75, -1.12]]);
        polygon(c.dark, [[-1, -0.4], [1.1, -0.5], [0.75, 0.3], [-0.8, 0.3]]);
        polygon(c.main, [[-1, -0.4], [1.1, -0.5], [1.07, -0.34], [-1, -0.26]]);
      }
    },
    speedboat: {
      len: 1.3, hp: 80, speed: [0.05, 0.08],
      draw(c) {
        polygon(c.dark, [[-1, -0.25], [0.9, -0.3], [1.35, -0.38], [0.7, 0.2], [-0.9, 0.2]]);
        polygon(WHITE, [[-1, -0.25], [0.9, -0.3], [0.88, -0.2], [-1, -0.14]]);
        polygon('#9fd8f0', [[0.05, -0.3], [0.5, -0.3], [0.3, -0.7], [0.0, -0.7]]);
        polygon(c.main, [[-0.9, -0.3], [-0.2, -0.3], [-0.2, -0.5], [-0.9, -0.5]]);
      }
    },
    viking: {
      len: 1.35, hp: 140, speed: [0.02, 0.04],
      draw(c) {
        polygon(WOOD, [[-0.05, -0.4], [0.05, -0.4], [0.05, -1.9], [-0.05, -1.9]]);
        polygon(c.main, [[-0.6, -1.8], [0.6, -1.8], [0.6, -0.9], [-0.6, -0.9]]);
        polygon(WHITE, [[-0.2, -1.8], [0.2, -1.8], [0.2, -0.9], [-0.2, -0.9]]);
        polygon('#5a3b1e', [[-1.35, -0.8], [-1.1, -0.3], [-0.6, 0.3], [0.6, 0.3], [1.1, -0.3], [1.35, -0.8], [1.2, -0.45], [-1.2, -0.45]]);
        for (let k = -3; k <= 3; k++) polygon(k % 2 ? c.main : WHITE, [[k * 0.3 - 0.11, -0.45], [k * 0.3 + 0.11, -0.45], [k * 0.3 + 0.11, -0.66], [k * 0.3 - 0.11, -0.66]]);
      }
    },
    canoe: {
      len: 1.3, hp: 60, speed: [0.015, 0.03],
      draw(c) {
        polygon('#e8c39a', [[-0.1, -0.75], [0.12, -0.75], [0.12, -0.5], [-0.1, -0.5]]);
        polygon(c.main, [[-0.16, -0.5], [0.2, -0.5], [0.16, -0.12], [-0.2, -0.12]]);
        polygon(c.dark, [[-1.3, -0.22], [1.3, -0.22], [0.6, 0.16], [-0.6, 0.16]]);
        polygon('#c89a62', [[-0.7, -0.05], [-0.65, -0.12], [0.75, -0.55], [0.8, -0.48]]);
      }
    },
    pirate: {
      len: 1.3, hp: 160, speed: [0.02, 0.04],
      draw(c) {
        polygon('#2a2018', [[-0.45, -0.4], [-0.38, -0.4], [-0.38, -1.9], [-0.45, -1.9]]);
        polygon('#2a2018', [[0.4, -0.4], [0.47, -0.4], [0.47, -1.6], [0.4, -1.6]]);
        polygon('#3b3b44', [[-0.85, -1.7], [-0.02, -1.7], [-0.02, -0.75], [-0.85, -0.75]]);
        polygon('#3b3b44', [[0.0, -1.45], [0.8, -1.45], [0.8, -0.75], [0.0, -0.75]]);
        polygon('#d33', [[-0.38, -1.9], [-0.38, -1.7], [0.0, -1.8]]);
        polygon('#4a2f18', [[-1.25, -0.8], [-0.95, -0.8], [-0.95, -0.4], [1.2, -0.4], [0.8, 0.3], [-0.95, 0.3]]);
        polygon(c.main, [[-1.25, -0.4], [1.2, -0.4], [1.15, -0.25], [-1.2, -0.25]]);
      }
    },
    titanic: {
      len: 2.4, hp: 160, speed: [0.011, 0.02], heavy: true,
      draw() {
        for (const x of [-1.0, -0.35, 0.3, 0.95]) {
          polygon('#d9a64e', [[x - 0.15, -1.2], [x + 0.15, -1.2], [x + 0.12, -2], [x - 0.12, -2]]);
          polygon('#111', [[x - 0.12, -1.85], [x + 0.12, -1.85], [x + 0.12, -2], [x - 0.12, -2]]);
        }
        for (const x of [-2, 1.9]) polygon('#3a3a3a', [[x - 0.04, -0.9], [x + 0.04, -0.9], [x + 0.04, -1.7], [x - 0.04, -1.7]]);
        polygon(WHITE, [[-1.3, -0.95], [1.2, -0.95], [1.2, -1.2], [-1.3, -1.2]]);
        polygon(WHITE, [[-1.9, -0.5], [1.6, -0.5], [1.6, -0.95], [-1.9, -0.95]]);
        polygon('#8e949c', [[-1.8, -0.8], [1.5, -0.8], [1.5, -0.72], [-1.8, -0.72]]);
        polygon('#15171c', [[-2.4, -0.5], [2.2, -0.5], [2.65, -0.2], [2.0, 0.35], [-2.2, 0.35]]);
        polygon(WHITE, [[-2.4, -0.5], [2.2, -0.5], [2.25, -0.42], [-2.4, -0.42]]);
        polygon('#a8322c', [[-2.2, 0.12], [2.1, 0.12], [2.0, 0.35], [-2.2, 0.35]]);
      }
    }
  };
  const DESIGN_NAMES = Object.keys(DESIGNS);

  const boatSize = () => canvas.height * 0.055;
  const margin = (boat) => (boatSize() * boat.size * DESIGNS[boat.type].len * 1.3) / canvas.width;

  // HP each design has left. It never heals and is kept while the boat is off screen, so a
  // design that returns is as damaged as when it left. Only breaking resets it.
  const hpLeft = {};

  function makeBoat(type, x, direction) {
    const design = DESIGNS[type];
    const boat = {
      type,
      hue: Math.floor(rand(0, 360)),
      x,
      y: 1 - SEA_LEVEL,
      vy: 0,
      vw: 0,
      angle: 0,
      airborne: false,
      direction,
      speed: rand(design.speed[0], design.speed[1]),
      size: design.heavy ? 1 : rand(0.8, 1.25),
      hp: hpLeft[type] ?? design.hp * TOUGHNESS,
      maxHp: design.hp * TOUGHNESS,
      apex: 0, // Highest point (smallest y) of the current flight
      sinkTime: null
    };
    return boat;
  }

  // A new boat enters from the edge it is sailing away from
  function spawnBoat() {
    const used = new Set(boats.map((b) => b.type));
    const type = pickFrom(DESIGN_NAMES.filter((n) => !used.has(n)));
    const direction = Math.random() < 0.5 ? -1 : 1;
    const boat = makeBoat(type, 0, direction);
    boat.x = direction > 0 ? -margin(boat) : 1 + margin(boat);
    return boat;
  }

  const boats = [];
  {
    const types = DESIGN_NAMES.slice().sort(() => Math.random() - 0.5);
    for (let i = 0; i < BOAT_COUNT; i++) {
      boats.push(makeBoat(types[i], (i + rand(0.2, 0.8)) / BOAT_COUNT, Math.random() < 0.5 ? -1 : 1));
    }
  }

  const drops = [];

  function splash(x, y, force) {
    const unit = canvas.height;
    const count = Math.round(8 + force * 20);
    for (let i = 0; i < count && drops.length < 300; i++) {
      drops.push({
        x: x + rand(-1, 1) * boatSize(),
        y,
        vx: rand(-0.18, 0.18) * unit,
        vy: -rand(0.1, 0.25 + force * 0.4) * unit,
        life: rand(0.4, 0.9)
      });
    }
  }

  const SINK_SECONDS = 4.5;
  const SINK_SPEED = 0.03;       // Screen heights per second a broken boat settles to
  const FALL_GRACE = 0.05;       // Falls shorter than this (screen heights) are free
  const DAMAGE_PER_FALL = 30;    // HP lost per screen height fallen beyond the grace
  const GRAVITY = 1.6; // Screen heights per second squared

  // Vertical motion of a boat, all in screen heights. In the water it is a springy
  // float that is pushed along with the surface; once the water slows it keeps its
  // momentum and flies under gravity, then is caught by the spring on landing. Only forces are
  // applied (never positions or speeds), so tosses and landings stay fluid.
  // Returns how far the boat fell if it landed this frame, otherwise 0.
  function stepVertical(boat, px, water, waterSpeed, dt) {
    const stiffness = 1500;
    const damping = 46;
    const maxLaunch = 0.7; // Soft limit on how fast it can fly up
    const steps = 4;
    const h = dt / steps;

    boat.vw += (waterSpeed - boat.vw) * Math.min(1, dt * 30); // Removes frame-to-frame noise
    const wasAirborne = boat.airborne;

    for (let i = 0; i < steps; i++) {
      const depth = boat.y - water; // Positive = below the surface
      let accel;
      if (depth >= -0.004) {
        accel = -stiffness * depth - damping * (boat.vy - boat.vw);
      } else {
        accel = GRAVITY;
        const tooFast = -maxLaunch - boat.vy; // Positive when flying up faster than the limit
        if (tooFast > 0) accel += tooFast * 40;
      }
      boat.vy += accel * h;
      boat.y += boat.vy * h;
    }

    boat.airborne = boat.y < water - 0.004;
    if (boat.airborne) boat.apex = wasAirborne ? Math.min(boat.apex, boat.y) : boat.y;
    if (wasAirborne && !boat.airborne) {
      const impact = boat.vy - boat.vw;
      if (impact > 0.5) splash(px, water * canvas.height, Math.min(1, impact));
      return Math.max(0, water - boat.apex); // How far it fell, in screen heights
    }
    return 0;
  }

  // A broken boat never rides the water up. It only falls: under gravity while above the
  // surface (so it drops with a sharply falling wave), otherwise settling to a slow sink.
  function stepSinking(boat, water, dt) {
    if (boat.y < water) boat.vy += GRAVITY * dt;
    else boat.vy += (SINK_SPEED - boat.vy) * Math.min(1, dt * 3);
    boat.vy = Math.max(0, boat.vy);
    boat.y += boat.vy * dt;
  }

  function updateBoats(dt) {
    const W = canvas.width;
    const H = canvas.height;

    for (let n = 0; n < boats.length; n++) {
      const boat = boats[n];
      const design = DESIGNS[boat.type];
      const heavy = Boolean(design.heavy);
      const px = boat.x * W;
      const half = boatSize() * boat.size * design.len;
      const water = sample(surface, px) / H;
      const waterSpeed = (water - sample(previous, px) / H) / dt; // Negative = rising
      const slope = Math.atan2(sample(surface, px + half) - sample(surface, px - half), half * 2);

      if (boat.sinkTime !== null) {
        boat.sinkTime += dt;
        stepSinking(boat, water, dt);
        boat.angle += (clamp(slope, -0.4, 0.4) - boat.angle) * Math.min(1, dt * 5);
        boat.x += boat.direction * boat.speed * 0.3 * dt;
        if (boat.sinkTime > SINK_SECONDS) boats[n] = spawnBoat();
        continue;
      }

      const fall = stepVertical(boat, px, water, waterSpeed, dt);

      // Landing costs HP in proportion to the fall; small hops are free. Nothing heals
      const damage = Math.max(0, fall - FALL_GRACE) * DAMAGE_PER_FALL;
      if (damage > 0) {
        boat.hp -= damage;
        hpLeft[boat.type] = boat.hp;
      }
      if (TOUGHNESS > 0 && boat.hp <= 0 && fall > 0) {
        boat.sinkTime = 0; // Breaks in half as it hits the water
        delete hpLeft[boat.type]; // Its next appearance starts fresh
        boat.vy = Math.max(0, boat.vy);
        splash(px, water * H, 0.8);
      }

      const tilt = boat.airborne
        ? boat.direction * clamp(boat.vy * 0.4, -0.35, 0.35)
        : clamp(slope, heavy ? -0.3 : -0.6, heavy ? 0.3 : 0.6);
      boat.angle += (tilt - boat.angle) * Math.min(1, dt * (boat.airborne ? 3 : heavy ? 4 : 10));

      // Slopes speed boats up or slow them down, but never enough to stop them
      const push = clamp(Math.sin(slope), -0.6, 0.6) * boat.direction;
      boat.x += boat.direction * boat.speed * (1 + push) * dt;

      // Once it has sailed off, another boat takes over
      const edge = margin(boat);
      if (boat.x > 1 + edge || boat.x < -edge) boats[n] = spawnBoat();
    }

    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.life -= dt;
      d.vy += GRAVITY * H * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.life <= 0) drops.splice(i, 1);
    }
  }

  // --- Drawing ---
  function drawBoats() {
    for (const boat of boats) {
      const size = boatSize() * boat.size;
      const colors = { main: `hsl(${boat.hue}, 70%, 55%)`, dark: `hsl(${boat.hue}, 60%, 35%)` };
      const design = DESIGNS[boat.type];

      ctx.save();
      ctx.translate(boat.x * canvas.width, boat.y * canvas.height);
      ctx.rotate(boat.angle);
      ctx.scale(size * boat.direction, size);

      if (boat.sinkTime === null) {
        design.draw(colors);
      } else {
        const t = boat.sinkTime;
        ctx.globalAlpha = 1 - clamp((t - 2.2) / 2.2, 0, 1);
        // Both halves pivot at the break: the bow goes down first, the stern rears up and follows
        const halves = [
          { clip: [0, -4, 8, 8], shift: 0.25 * t, drop: 0.35 * t * t + 0.2 * t, angle: Math.min(0.9, t * 0.5) },
          { clip: [-8, -4, 8, 8], shift: -0.15 * t, drop: 0.35 * Math.max(0, t - 1) ** 2, angle: Math.min(1.2, t * 0.35) }
        ];
        for (const h of halves) {
          ctx.save();
          ctx.translate(h.shift, h.drop);
          ctx.rotate(h.angle);
          ctx.beginPath();
          ctx.rect(...h.clip);
          ctx.clip();
          design.draw(colors);
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }

  function traceSurface() {
    const step = canvas.width / (POINTS - 1);
    ctx.moveTo(0, surface[0]);
    for (let i = 1; i < POINTS - 1; i++) {
      ctx.quadraticCurveTo(i * step, surface[i], (i + 0.5) * step, (surface[i] + surface[i + 1]) / 2);
    }
    ctx.lineTo(canvas.width, surface[POINTS - 1]);
  }

  function drawWater() {
    const gradient = ctx.createLinearGradient(0, canvas.height * (1 - SEA_LEVEL - WAVE_HEIGHT), 0, canvas.height);
    // Slightly see-through so submerged hulls show faintly
    gradient.addColorStop(0, rgb(top, 0.82));
    gradient.addColorStop(1, rgb(bottom, 0.95));

    ctx.beginPath();
    traceSurface();
    ctx.lineTo(canvas.width, canvas.height);
    ctx.lineTo(0, canvas.height);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    const foam = mix(top, { r: 255, g: 255, b: 255 }, 0.55);
    ctx.beginPath();
    traceSurface();
    ctx.strokeStyle = rgb(foam, 0.8);
    ctx.lineWidth = Math.max(1, canvas.height * 0.003);
    ctx.stroke();

    ctx.fillStyle = rgb(foam, 0.85);
    const r = Math.max(1, canvas.height * 0.004);
    for (const d of drops) ctx.fillRect(d.x - r / 2, d.y - r / 2, r, r);
  }

  function resizeCanvas() {
    const dpr = MINI ? (window.devicePixelRatio || 1) : 1;
    canvas.width = Math.max(1, Math.round(host.container.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(host.container.clientHeight * dpr));
    // Re-level at once so the new size doesn't read as a giant wave
    updateSurface(0);
    for (let i = 0; i < POINTS; i++) previous[i] = surface[i];
  }

  let rafId = null;
  let lastTime = null;

  function render(now) {
    const dt = lastTime === null ? 0 : Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (dt > 0) {
      clock += dt;
      updateColors(dt);
      updateSurface(dt);
      updateBoats(dt);
    }

    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawBoats();
    drawWater();

    rafId = requestAnimationFrame(render);
  }

  const resizeObserver = new ResizeObserver(resizeCanvas);
  resizeCanvas();
  resizeObserver.observe(host.container);
  rafId = requestAnimationFrame(render);

  return {
    pause() {
      cancelAnimationFrame(rafId);
      rafId = null;
    },
    resume() {
      if (rafId !== null) return;
      lastTime = null;
      rafId = requestAnimationFrame(render);
    },
    destroy() {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      canvas.remove();
    }
  };
} });
