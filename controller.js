// Alfabot v2 — original battle.training Armor controller.
// Dial's cost-aware pathfinding, corner-safe lookahead, exact LOS/friendly-fire checks,
// stationary dispersion braking, front-armor hull orientation, and centre-timing coordination.
const FP = 65536, FULL = 4096;
let rules, map, side, spawn, objList = [], pathFields = [], clearMap = null;
let memory = {}, stuckState = {};
const wpBufX = new Float64Array(16), wpBufY = new Float64Array(16);

const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleTo = (ax, ay, bx, by) => Math.round(Math.atan2(by - ay, bx - ax) / (2 * Math.PI) * FULL) & (FULL - 1);
const angDiff = (a, b) => { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; };
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function passableTile(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}

function buildClearanceAndCosts() {
  const W = map.width, H = map.height, N = W * H;
  const clr = new Uint8Array(N);
  const tCost = new Uint8Array(N);
  const ts = rules.terrainSpeed;
  const terr = map.terrain;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const spd = ts[terr[i]] ?? 0;
      if (spd <= 0) { clr[i] = 0; tCost[i] = 255; continue; }
      let blockedNb = false;
      for (let dy = -1; dy <= 1 && !blockedNb; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || (ts[terr[ny * W + nx]] ?? 0) <= 0) {
            blockedNb = true; break;
          }
        }
      }
      clr[i] = blockedNb ? 1 : 2;
      let c = Math.round((10 * FP) / spd);
      if (blockedNb) c += 4;
      tCost[i] = clamp(c, 4, 60);
    }
  }
  return { clr, tCost };
}

function buildCostPath(ox, oy, tCost) {
  const W = map.width, H = map.height, N = W * H;
  const parent = new Int32Array(N).fill(-2);
  const cost = new Int32Array(N).fill(0x3fffffff);
  let sx = clamp(Math.floor(ox / FP), 0, W - 1), sy = clamp(Math.floor(oy / FP), 0, H - 1);
  if (!passableTile(sx, sy)) {
    outer: for (let r = 1; r < 10; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (passableTile(sx + dx, sy + dy)) { sx += dx; sy += dy; break outer; }
        }
      }
    }
  }
  const start = sy * W + sx;
  cost[start] = 0;
  parent[start] = -1;

  const B = 128;
  const buckets = new Array(B);
  for (let i = 0; i < B; i++) buckets[i] = [];
  buckets[0].push(start);
  let active = 1, curBucket = 0;
  const terr = map.terrain, ts = rules.terrainSpeed;

  while (active > 0) {
    while (buckets[curBucket].length === 0) curBucket = (curBucket + 1) & (B - 1);
    const cur = buckets[curBucket].pop();
    active--;
    const curCost = cost[cur];
    if ((curCost & (B - 1)) !== curBucket) continue;
    const cx = cur % W, cy = (cur / W) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        const tc = tCost[ni];
        if (tc === 255) continue;
        if (dx && dy && ((ts[terr[cy * W + nx]] ?? 0) <= 0 || (ts[terr[ny * W + cx]] ?? 0) <= 0)) continue;
        const step = (dx && dy) ? ((tc * 14) / 10) | 0 : tc;
        const nc = curCost + step;
        if (nc < cost[ni]) {
          cost[ni] = nc;
          parent[ni] = cur;
          buckets[nc & (B - 1)].push(ni);
          active++;
        }
      }
    }
  }
  return { parent, cost };
}

function linePassable(ax, ay, bx, by, needMargin) {
  const dx = bx - ax, dy = by - ay;
  const steps = Math.max(2, Math.ceil(Math.hypot(dx, dy) / (FP * 0.45)));
  let px = Math.floor(ax / FP), py = Math.floor(ay / FP);
  const W = map.width;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const tx = Math.floor((ax + dx * t) / FP), ty = Math.floor((ay + dy * t) / FP);
    if (!passableTile(tx, ty)) return false;
    if (needMargin && i < steps && clearMap[ty * W + tx] < 2) return false;
    if (tx !== px && ty !== py && (!passableTile(tx, py) || !passableTile(px, ty))) return false;
    px = tx; py = ty;
  }
  return true;
}

function pickWaypoint(field, x, y, out) {
  const W = map.width, H = map.height;
  const tx = clamp(Math.floor(x / FP), 0, W - 1), ty = clamp(Math.floor(y / FP), 0, H - 1);
  const cur = ty * W + tx;
  if (field.parent[cur] === -2) {
    let best = -1, bestC = 0x3fffffff;
    for (let r = 1; r <= 3 && best < 0; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = tx + dx, ny = ty + dy;
          if (!passableTile(nx, ny)) continue;
          const ni = ny * W + nx;
          if (field.parent[ni] !== -2 && field.cost[ni] < bestC) { bestC = field.cost[ni]; best = ni; }
        }
      }
    }
    if (best >= 0) { out[0] = (best % W) * FP + FP / 2; out[1] = ((best / W) | 0) * FP + FP / 2; return; }
    out[0] = x; out[1] = y; return;
  }
  let len = 0, p = cur;
  while (len < 8 && field.parent[p] >= 0) {
    p = field.parent[p];
    wpBufX[len] = (p % W) * FP + FP / 2;
    wpBufY[len] = ((p / W) | 0) * FP + FP / 2;
    len++;
  }
  if (len === 0) { out[0] = tx * FP + FP / 2; out[1] = ty * FP + FP / 2; return; }
  const needMargin = clearMap[cur] >= 2;
  for (let i = len - 1; i >= 1; i--) {
    if (linePassable(x, y, wpBufX[i], wpBufY[i], needMargin)) { out[0] = wpBufX[i]; out[1] = wpBufY[i]; return; }
  }
  out[0] = wpBufX[0]; out[1] = wpBufY[0];
}

function distSegPoint(ax, ay, bx, by, px, py) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function hasShotLOS(u, spec, tx, ty, o, alreadySeenByU) {
  const ox = u.x, oy = u.y;
  const dx = tx - ox, dy = ty - oy;
  const d = Math.hypot(dx, dy);
  if (d < 1) return true;

  if (!alreadySeenByU) {
    const W = map.width, H = map.height;
    const h0 = map.heights[clamp(oy >> 16, 0, H - 1) * W + clamp(ox >> 16, 0, W - 1)] + spec.eyeHeight;
    const gx1 = clamp(tx >> 16, 0, W - 1), gy1 = clamp(ty >> 16, 0, H - 1);
    const h1 = (map.ground ? map.ground[gy1 * W + gx1] : map.heights[gy1 * W + gx1]) + 3;
    const steps = Math.max(2, Math.ceil(d / (FP * 0.75)));
    const ownTile = clamp(oy >> 16, 0, H - 1) * W + clamp(ox >> 16, 0, W - 1);
    const tgtTile = gy1 * W + gx1;
    let forest = 0, lastTile = -1;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const gx = Math.floor((ox + dx * t) / FP), gy = Math.floor((oy + dy * t) / FP);
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const tile = gy * W + gx;
      if (tile !== ownTile && tile !== tgtTile) {
        const terr = map.terrain[tile];
        if (terr === 4 || terr === 6 || terr === 8) return false;
        const zLine = h0 + (h1 - h0) * t;
        if (map.heights[tile] > zLine + 2) return false;
        if (tile !== lastTile && terr === 1) {
          forest++;
          if (rules.forestStopsShellsAfter > 0 && forest >= rules.forestStopsShellsAfter) return false;
        }
      }
      lastTile = tile;
    }
    const smokes = o.smokes;
    if (smokes) {
      for (let i = 0; i < smokes.length; i++) {
        if (distSegPoint(ox, oy, tx, ty, smokes[i].x, smokes[i].y) <= smokes[i].radius) return false;
      }
    }
  }

  if (rules.friendlyFire) {
    const units = o.units;
    for (let i = 0; i < units.length; i++) {
      const f = units[i];
      if (!f.alive || f.id === u.id) continue;
      const fs = rules.units[f.kind];
      if (fs.air && !spec.gun?.antiAir) continue;
      const proj = ((f.x - ox) * dx + (f.y - oy) * dy) / (d * d);
      if (proj <= 0.05 || proj >= 0.98) continue;
      const cx = ox + dx * proj, cy = oy + dy * proj;
      if (Math.hypot(f.x - cx, f.y - cy) <= (fs.radius || FP * 0.6) + FP * 0.25) return false;
    }
  }
  return true;
}

function safeRetreatGoal(u, rx, ry, out) {
  const away = angleTo(rx, ry, u.x, u.y);
  const stepDist = 4 * FP;
  let found = false, bestScore = -1e9;
  for (let k = -4; k <= 4; k++) {
    const a = (away + k * 256) & (FULL - 1);
    const rad = a / FULL * Math.PI * 2;
    const gx = u.x + Math.cos(rad) * stepDist;
    const gy = u.y + Math.sin(rad) * stepDist;
    const tx = Math.floor(gx / FP), ty = Math.floor(gy / FP);
    if (!passableTile(tx, ty)) continue;
    if (!linePassable(u.x, u.y, gx, gy, false)) continue;
    const clr = clearMap ? clearMap[ty * map.width + tx] : 2;
    const sc = -Math.abs(k) * 0.6 + clr * 1.2 + (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? FP) / FP;
    if (sc > bestScore) { bestScore = sc; out[0] = gx; out[1] = gy; found = true; }
  }
  return found;
}

function leadTarget(u, spec, tgt, out) {
  const spd = spec.gun.shellSpeed || FP;
  let lx = tgt.x, ly = tgt.y;
  const rad = tgt.heading / FULL * 2 * Math.PI;
  const vx = Math.cos(rad) * (tgt.speed || 0);
  const vy = Math.sin(rad) * (tgt.speed || 0);
  for (let iter = 0; iter < 2; iter++) {
    const t = dist(u.x, u.y, lx, ly) / spd;
    lx = tgt.x + vx * t;
    ly = tgt.y + vy * t;
  }
  out[0] = clamp(Math.round(lx), 0, map.width * FP - 1);
  out[1] = clamp(Math.round(ly), 0, map.height * FP - 1);
}

const wpOut = [0, 0], retOut = [0, 0], aimOut = [0, 0];

globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "mbt", "mbt"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side;
    spawn = h.map.spawns[side];
    objList = h.objectives || [];
    const cc = buildClearanceAndCosts();
    clearMap = cc.clr;
    pathFields = objList.map(o => buildCostPath(o.x, o.y, cc.tCost));
    memory = {};
    stuckState = {};
  },
  tick(o) {
    const orders = [];
    const objs = o.objectives && o.objectives.length ? o.objectives : objList;
    const opensAt = rules.centreOpensAt || rules.objectives?.centreOpensAt || 0;
    const centreOpen = !opensAt || o.tick >= opensAt;
    const centreSoon = !opensAt || o.tick >= Math.max(0, opensAt - 180);

    const assign = {};
    const takenCount = new Int32Array(objs.length);
    const liveGround = [];
    for (let i = 0; i < o.units.length; i++) {
      const u = o.units[i];
      if (u.alive && u.kind !== "artillery" && !rules.units[u.kind].air) liveGround.push(u);
    }
    liveGround.sort((a, b) => (rules.units[b.kind].hp - rules.units[a.kind].hp) || (a.id - b.id));

    for (let ui = 0; ui < liveGround.length; ui++) {
      const u = liveGround[ui];
      const spec = rules.units[u.kind];
      const capW = spec.captureWeight ?? 1;
      const utx = clamp(Math.floor(u.x / FP), 0, map.width - 1);
      const uty = clamp(Math.floor(u.y / FP), 0, map.height - 1);
      const uTile = uty * map.width + utx;
      let bestI = -1, bestS = -1e9;
      for (let i = 0; i < objs.length; i++) {
        const ob = objs[i];
        const isCentre = ob.weight >= 4;
        if (isCentre && !centreSoon && u.kind === "scout") continue;
        if (isCentre && !centreOpen && u.kind === "mbt" && o.tick < Math.max(0, opensAt - 280)) continue;
        const pathCost = (pathFields[i]?.cost[uTile] ?? 1000) / 10;
        let s = (ob.weight * (isCentre ? 1.35 : 1.0) * (capW > 1 ? 1.25 : 1.0)) / (4 + pathCost * 0.45);
        if (ob.owner === side && ob.state === "held") s *= (isCentre ? 0.8 : 0.4);
        if (ob.state === "contested") s *= 1.5;
        if (ob.owner !== null && ob.owner !== side) s *= 1.3;
        s /= (1 + takenCount[i] * 1.4);
        if (s > bestS) { bestS = s; bestI = i; }
      }
      if (bestI >= 0) { assign[u.id] = bestI; takenCount[bestI]++; }
    }

    let globalFocus = null;
    for (let i = 0; i < o.contacts.length; i++) {
      const c = o.contacts[i];
      if (!globalFocus || c.hpFrac < globalFocus.hpFrac) globalFocus = c;
    }
    if (globalFocus) memory.focus = { x: globalFocus.x, y: globalFocus.y, tick: o.tick, hpFrac: globalFocus.hpFrac };

    for (let ui = 0; ui < o.units.length; ui++) {
      const u = o.units[ui];
      if (!u.alive) continue;
      const spec = rules.units[u.kind];
      const order = { id: u.id };

      const st = stuckState[u.id] ?? (stuckState[u.id] = { wx: u.x, wy: u.y, wTick: o.tick, blk: 0, unstuckUntil: 0, dir: 1, tryingMove: false });
      if (o.canMove && u.blocked) st.blk++;
      else st.blk = 0;
      if (o.tick - st.wTick >= 15) {
        if (o.canMove && st.tryingMove && dist(u.x, u.y, st.wx, st.wy) < FP * 0.25 && o.tick >= st.unstuckUntil) {
          st.unstuckUntil = o.tick + 10;
          st.dir = -st.dir;
        }
        st.wx = u.x; st.wy = u.y; st.wTick = o.tick;
      }
      if (st.blk >= 4 && o.tick >= st.unstuckUntil) {
        st.unstuckUntil = o.tick + 8;
        st.dir = -st.dir;
        st.blk = 0;
      }

      let bestTgt = null, bestTgtScore = -1e9, near = null, nd = Infinity;
      let aimCandidate = null, aimDist = Infinity;
      for (let ci = 0; ci < o.contacts.length; ci++) {
        const c = o.contacts[ci];
        const cSpec = rules.units[c.kind];
        const d = dist(u.x, u.y, c.x, c.y);
        if (d < nd) { nd = d; near = c; }
        if (cSpec.air && spec.gun.mode === "direct" && !spec.gun.antiAir) continue;
        if (d < aimDist) { aimDist = d; aimCandidate = c; }
        const seenByU = Array.isArray(c.seenBy) && c.seenBy.includes(u.id);
        if (spec.gun.mode === "direct" && !hasShotLOS(u, spec, c.x, c.y, o, seenByU)) continue;
        const inRange = d <= spec.gun.maxRange * 1.05 && d >= (spec.gun.minRange || 0);
        const estHp = Math.max(1, (c.hpFrac / FP) * cSpec.hp);
        const shotsToKill = Math.ceil(estHp / Math.max(1, spec.gun.damage - (cSpec.armor?.[1] ?? 0)));
        let sc = (inRange ? 100 : 15) + 40 / shotsToKill - d / FP * 0.9;
        if (c.kind === "mbt") sc += 8;
        if (c.kind === "apc") sc += 10;
        if (c.kind === "artillery") sc += 12;
        if (sc > bestTgtScore) { bestTgtScore = sc; bestTgt = c; }
      }

      const goalIdx = assign[u.id] ?? -1;
      const gx = goalIdx >= 0 ? objs[goalIdx].x : map.width * FP / 2;
      const gy = goalIdx >= 0 ? objs[goalIdx].y : map.height * FP / 2;

      let dodge = null;
      const incs = o.incoming || [];
      for (let i = 0; i < incs.length; i++) {
        if (incs[i].ticks <= 28 && dist(u.x, u.y, incs[i].x, incs[i].y) < 4.2 * FP) { dodge = incs[i]; break; }
      }

      const objRadius = goalIdx >= 0 ? (objs[goalIdx].radius || 5 * FP) : 5 * FP;
      const distGoal = dist(u.x, u.y, gx, gy);
      const inObjective = goalIdx >= 0 && distGoal <= objRadius * 0.85;
      const isCentreGoal = goalIdx >= 0 && objs[goalIdx].weight >= 4;

      let moveX = gx, moveY = gy, useField = (goalIdx >= 0 && !spec.air);
      let wantBrake = false;
      let faceEnemy = null;

      if (dodge) {
        useField = false;
        if (safeRetreatGoal(u, dodge.x, dodge.y, retOut)) { moveX = retOut[0]; moveY = retOut[1]; }
        else { moveX = u.x * 2 - dodge.x; moveY = u.y * 2 - dodge.y; }
      } else if (u.kind === "artillery") {
        useField = false;
        if (near && nd < spec.gun.minRange * 1.35 && safeRetreatGoal(u, near.x, near.y, retOut)) {
          moveX = retOut[0]; moveY = retOut[1];
        } else if (distGoal <= 38 * FP) {
          wantBrake = true;
        }
      } else if (spec.air) {
        useField = false;
        if (near && nd < 14 * FP) { moveX = u.x * 2 - near.x; moveY = u.y * 2 - near.y; }
      } else if (u.kind === "scout") {
        if (near && nd < 18 * FP && near.kind === "mbt" && !inObjective) {
          useField = false;
          if (safeRetreatGoal(u, near.x, near.y, retOut)) { moveX = retOut[0]; moveY = retOut[1]; }
        } else if (inObjective) {
          if (near && nd < 10 * FP && near.kind === "mbt" && safeRetreatGoal(u, near.x, near.y, retOut)) {
            useField = false; moveX = retOut[0]; moveY = retOut[1];
          } else {
            wantBrake = true;
          }
        }
      } else {
        // MBT / APC: pre-stage near centre, hold objective, or brake early enough for 0-dispersion shots.
        if (isCentreGoal && !centreOpen && distGoal <= 10 * FP) {
          wantBrake = true;
          if (near) faceEnemy = near;
        } else if (inObjective) {
          wantBrake = true;
          if (near) faceEnemy = near;
        } else if (bestTgt && (u.ammo === -1 || u.ammo > 0)) {
          const td = dist(u.x, u.y, bestTgt.x, bestTgt.y);
          const brakeWindow = spec.gun.moveDispersion && td > 14 * FP ? 14 : 4;
          if (td <= spec.gun.maxRange * 0.92 && u.reload <= brakeWindow) {
            wantBrake = true;
            faceEnemy = bestTgt;
          }
        }
      }

      if (o.canMove) {
        if (o.tick < st.unstuckUntil && !dodge) {
          order.throttle = -FP;
          order.steer = FP * st.dir;
          st.tryingMove = true;
        } else if (!wantBrake) {
          let wpx = moveX, wpy = moveY;
          if (useField) {
            pickWaypoint(pathFields[goalIdx], u.x, u.y, wpOut);
            wpx = wpOut[0]; wpy = wpOut[1];
          }
          const want = angleTo(u.x, u.y, wpx, wpy);
          const d = angDiff(u.heading, want);
          order.steer = clamp(Math.round(d / spec.turnRate * FP), -FP, FP);
          order.throttle = Math.abs(d) > 600 ? Math.round(FP * 0.25) : FP;
          if (u.blocked) { order.throttle = -FP; order.steer = FP * st.dir; }
          st.tryingMove = true;
        } else {
          order.throttle = 0;
          st.tryingMove = false;
          if (faceEnemy && (u.reload > 2 || !spec.gun.moveDispersion)) {
            const wantFace = angleTo(u.x, u.y, faceEnemy.x, faceEnemy.y);
            const fd = angDiff(u.heading, wantFace);
            if (Math.abs(fd) > 180) {
              order.steer = clamp(Math.round(fd / spec.turnRate * FP), -FP, FP);
            }
          }
        }
      } else {
        st.tryingMove = false;
      }

      if (spec.gun.mode === "direct") {
        const tgt = bestTgt || aimCandidate;
        if (tgt) {
          leadTarget(u, spec, tgt, aimOut);
          const lx = aimOut[0], ly = aimOut[1];
          order.aimAt = [lx, ly];
          if (bestTgt && u.reload === 0 && (u.ammo === -1 || u.ammo > 0)) {
            const d = dist(u.x, u.y, lx, ly);
            const minR = spec.gun.minRange || 0;
            const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= spec.gun.aimTolerance;
            const seenByU = Array.isArray(bestTgt.seenBy) && bestTgt.seenBy.includes(u.id);
            const dispHold = spec.gun.moveDispersion && d > 16 * FP && u.speed > spec.maxSpeed * 0.55 && !wantBrake;
            if (!dispHold && aimed && d >= minR && d <= spec.gun.maxRange && hasShotLOS(u, spec, lx, ly, o, seenByU)) {
              order.fire = true;
            }
          }
        }
      } else if (spec.gun.mode === "indirect") {
        const aim = globalFocus || (memory.focus && o.tick - memory.focus.tick < 100 ? memory.focus : null);
        if (aim && u.reload === 0 && (u.ammo === -1 || u.ammo > 0)) {
          const d = dist(u.x, u.y, aim.x, aim.y);
          if (d >= spec.gun.minRange && d <= spec.gun.maxRange) {
            order.fire = [clamp(Math.round(aim.x), 0, map.width * FP - 1), clamp(Math.round(aim.y), 0, map.height * FP - 1)];
          }
        }
        if (near && u.reload2 === 0 && spec.secondary && nd <= spec.secondary.maxRange && (!rules.units[near.kind].air || spec.secondary.antiAir)) {
          order.fire = true;
        }
      }

      orders.push(order);
    }
    return { units: orders };
  },
};
