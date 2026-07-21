import {
  Mesh, Group, LambertMaterial, BasicMaterial, geometryFromData, boxData, coneData,
  Vec3, Quat, quatFromBasis,
} from './engine.js';
import { SEA_LEVEL } from './constants.js';

// SEA LIFE: roaming SHARKS that patrol the ocean and feed on anyone in the water
// (the swimming player, and the bodies of crew who go down with a sinking ship),
// plus a rare KRAKEN that surfaces to maul ships. Lightweight blocky meshes that
// swim along the sea surface under spherical gravity; the manager owns spawning,
// target-seeking, biting (with blood, via the Combat system), and culling.
//
// "Edible targets" are supplied each frame by main: { pos, up, onBite(dmg) } so
// the same shark logic eats the player, floating corpses, and chum alike.

// ---- A floating CORPSE: a dead crewman bobbing at the surface, chum for sharks.
// Spawned when a ship founders (her crew can't all get clear). Drifts, bobs, and
// is removed when eaten or after a while.
export class Corpse {
  constructor(scene, worldPos) {
    this.scene = scene;
    this.position = worldPos.clone();
    this.up = worldPos.clone().normalize();
    this.dead = false;
    this.eaten = false;
    this.life = 50 + Math.random() * 20;
    this._bob = Math.random() * Math.PI * 2;
    const g = new Group(); g.frustumCulled = false;
    // A facedown body: pale torso + a head, lying flat on the water.
    g.add(this._box([0.5, 0.22, 0.9], 0x6b3b3b, 0, 0, 0));
    g.add(this._box([0.3, 0.2, 0.3], 0xc69a73, 0, 0.02, 0.55));
    g.add(this._box([0.16, 0.16, 0.5], 0x5a3030, -0.32, 0, -0.1));
    g.add(this._box([0.16, 0.16, 0.5], 0x5a3030, 0.32, 0, -0.1));
    this.mesh = g;
    scene.add(g);
  }
  _box(size, color, x, y, z) {
    const m = new Mesh(geometryFromData(this.scene.device, boxData(size)), new LambertMaterial({ color }));
    m.position.set(x, y, z); return m;
  }
  update(dt, ocean) {
    this.life -= dt;
    this._bob += dt;
    const up = this.position.clone().normalize();
    this.up = up;
    const r = SEA_LEVEL + (ocean ? ocean.heightAt(up) : 0) - 0.1;
    this.position.copy(up).multiplyScalar(r);
    // Lay flat on the surface, drifting heading.
    const fwd = new Vec3(up.y, -up.x, 0); fwd.addScaledVector(up, -fwd.dot(up));
    if (fwd.lengthSq() < 1e-5) fwd.set(0, 0, 1);
    fwd.normalize();
    const right = new Vec3().crossVectors(up, fwd).normalize();
    const q = quatFromBasis([right.x, right.y, right.z], [up.x, up.y, up.z], [fwd.x, fwd.y, fwd.z]);
    this.mesh.position.copy(this.position).addScaledVector(up, 0.1 + Math.sin(this._bob * 1.5) * 0.05);
    this.mesh.quaternion.set(q[0], q[1], q[2], q[3]);
    if (this.life <= 0) this.dead = true;
  }
  remove() { if (this.mesh) { this.scene.remove(this.mesh); this.mesh = null; } }
}

// ---- SHARK ----
export class Shark {
  constructor(scene, dir) {
    this.scene = scene;
    this.dir = dir.clone().normalize();
    this.position = this.dir.clone().multiplyScalar(SEA_LEVEL);
    this.up = this.dir.clone();
    this.heading = new Vec3(this.up.y, -this.up.x, 0);
    this.heading.addScaledVector(this.up, -this.heading.dot(this.up));
    if (this.heading.lengthSq() < 1e-5) this.heading.set(0, 0, 1);
    this.heading.normalize();
    this.speed = 5;
    this.hp = 60;
    this.dead = false;
    this._biteCd = 0;
    this._target = null;
    this._wander = Math.random() * Math.PI * 2;
    this._tailPhase = Math.random() * Math.PI * 2;
    this.mesh = this._build();
    scene.add(this.mesh);
  }

  _box(size, color, x, y, z) {
    const m = new Mesh(geometryFromData(this.scene.device, boxData(size)), new LambertMaterial({ color }));
    m.position.set(x, y, z); return m;
  }

  // A blocky torpedo shark: grey body tapering to a snout, dorsal fin, a tail
  // fin that swishes (hinged sub-group), pale belly.
  _build() {
    const grey = 0x5a6470, dgrey = 0x434c56, belly = 0xb9c0c6;
    const g = new Group(); g.frustumCulled = false;
    // Body segments (taper toward the snout +Z).
    g.add(this._box([0.9, 0.8, 1.6], grey, 0, 0, 0.2));
    g.add(this._box([0.7, 0.62, 1.2], grey, 0, 0, 1.5));
    g.add(this._box([0.42, 0.4, 0.9], dgrey, 0, 0, 2.5)); // snout
    g.add(this._box([0.9, 0.3, 1.6], belly, 0, -0.32, 0.2)); // pale belly
    // Dorsal fin (a cone).
    const fin = new Mesh(geometryFromData(this.scene.device, coneData(0.34, 0.9, 6)), new LambertMaterial({ color: dgrey }));
    fin.position.set(0, 0.55, 0.1); g.add(fin);
    // Pectoral fins.
    g.add(this._box([0.9, 0.08, 0.4], dgrey, 0.55, -0.2, 0.6));
    g.add(this._box([0.9, 0.08, 0.4], dgrey, -0.55, -0.2, 0.6));
    // Tail (hinged at the back so it can swish).
    const tail = new Group(); tail.position.set(0, 0, -0.7);
    tail.add(this._box([0.18, 0.3, 1.0], grey, 0, 0, -0.5));
    tail.add(this._box([0.12, 1.2, 0.5], dgrey, 0, 0.1, -1.0)); // caudal fin
    g.add(tail);
    g._tail = tail;
    // A jaw line (dark mouth) near the snout.
    g.add(this._box([0.44, 0.1, 0.1], 0x201416, 0, -0.16, 2.85));
    return g;
  }

  // `targets`: array of { pos, up } edible things; returns the nearest within
  // detection range, or null.
  _seek(targets, range) {
    let best = null, bestD = range * range;
    for (const t of targets) {
      const d = t.pos.clone().sub(this.position).lengthSq();
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  update(dt, ocean, targets, combat) {
    if (this.dead) return;
    this._biteCd = Math.max(0, this._biteCd - dt);
    this._tailPhase += dt * (4 + this.speed * 0.6);
    this._wander += (Math.random() * 2 - 1) * dt * 1.5;

    const up = this.position.clone().normalize();
    this.up = up;
    // Seek prey; chase if found, else wander.
    this._target = this._seek(targets, 34);
    let desired = this.heading.clone();
    if (this._target) {
      const to = this._target.pos.clone().sub(this.position);
      to.addScaledVector(up, -to.dot(up));
      if (to.lengthSq() > 1e-5) desired = to.normalize();
      this.speed += (9 - this.speed) * Math.min(1, dt * 2); // surge toward prey
    } else {
      // Lazy wander: rotate the heading by the wander angle.
      const right = new Vec3().crossVectors(up, this.heading).normalize();
      desired = this.heading.clone().addScaledVector(right, Math.sin(this._wander) * 0.5).normalize();
      this.speed += (5 - this.speed) * Math.min(1, dt * 1.5);
    }
    // Ease heading toward desired (sharks turn smoothly).
    this.heading.addScaledVector(desired.clone().sub(this.heading), Math.min(1, dt * 2.5));
    this.heading.addScaledVector(up, -this.heading.dot(up));
    if (this.heading.lengthSq() < 1e-5) this.heading.set(up.y, -up.x, 0);
    this.heading.normalize();

    // Advance along the sphere surface.
    const arc = (this.speed * dt) / SEA_LEVEL;
    const moveAxis = new Vec3().crossVectors(up, this.heading).normalize();
    rotateAboutAxis(this.dir, moveAxis, arc);
    this.dir.normalize();
    const r = SEA_LEVEL + (ocean ? ocean.heightAt(this.dir) : 0) - 0.35; // ride just under the surface
    this.position.copy(this.dir).multiplyScalar(r);

    // Bite anything in range.
    if (this._target && this._biteCd <= 0) {
      const d = this._target.pos.clone().sub(this.position).length();
      if (d < 2.6) {
        this._biteCd = 1.4;
        if (combat) {
          combat.spawnBlood(this._target.pos.clone(), this._target.up || up, 2.4);
          combat.spawnBloodSlick(this._target.pos.clone(), this._target.up || up);
        }
        if (this._target.onBite) this._target.onBite(this);
        this._target = null;
      }
    }

    // Pose.
    const up2 = this.up;
    const fwd = this.heading.clone();
    const right = new Vec3().crossVectors(up2, fwd).normalize();
    const q = quatFromBasis([right.x, right.y, right.z], [up2.x, up2.y, up2.z], [fwd.x, fwd.y, fwd.z]);
    this.mesh.position.copy(this.position);
    this.mesh.quaternion.set(q[0], q[1], q[2], q[3]);
    if (this.mesh._tail) this.mesh._tail.quaternion.setFromAxisAngle(new Vec3(0, 1, 0), Math.sin(this._tailPhase) * 0.6);
  }

  hurt(n) { this.hp -= n; if (this.hp <= 0) this.dead = true; return this.dead; }
  remove() { if (this.mesh) { this.scene.remove(this.mesh); this.mesh = null; } }
}

// ---- KRAKEN: a rare leviathan. A bulbous mantle + several writhing tentacle
// arms that lash nearby ships. Surfaces, attacks for a while, then sounds (dives)
// and despawns. One at a time, rarely.
export class Kraken {
  constructor(scene, ocean, worldPos) {
    this.scene = scene; this.ocean = ocean;
    this.position = worldPos.clone();
    this.up = worldPos.clone().normalize();
    this.dead = false;
    this.hp = 600;
    this._t = 0;
    this._life = 45;       // seconds on the surface before it sounds
    this._attackCd = 0;
    this._arms = [];
    this.mesh = this._build();
    scene.add(this.mesh);
  }
  _box(size, color, x, y, z) {
    const m = new Mesh(geometryFromData(this.scene.device, boxData(size)), new LambertMaterial({ color }));
    m.position.set(x, y, z); return m;
  }
  _build() {
    const skin = 0x5a2b4a, dark = 0x3c1c33, eye = 0xf2e85a;
    const g = new Group(); g.frustumCulled = false;
    // Mantle (the big pointed head/body).
    g.add(this._box([4.2, 3.4, 4.2], skin, 0, 1.4, 0));
    g.add(this._box([3.0, 2.2, 3.0], dark, 0, 3.4, 0));
    g.add(this._box([2.0, 1.4, 2.0], skin, 0, 4.6, 0)); // pointed top
    // Two big eyes.
    g.add(this._box([0.8, 0.8, 0.3], eye, -1.3, 1.8, 2.1));
    g.add(this._box([0.8, 0.8, 0.3], eye, 1.3, 1.8, 2.1));
    g.add(this._box([0.4, 0.4, 0.32], 0x101010, -1.3, 1.8, 2.25));
    g.add(this._box([0.4, 0.4, 0.32], 0x101010, 1.3, 1.8, 2.25));
    // Eight tentacle arms hinged around the base, each a stack of tapering boxes.
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const arm = new Group();
      arm.position.set(Math.cos(ang) * 1.8, 0.2, Math.sin(ang) * 1.8);
      const baseAng = quatFromBasis([1,0,0],[0,1,0],[0,0,1]); void baseAng;
      let w = 0.7;
      for (let s = 0; s < 6; s++) {
        arm.add(this._box([w, w, 1.0], s % 2 ? dark : skin, 0, -0.2 - s * 0.9, 0));
        w *= 0.82;
      }
      arm._ang = ang;
      g.add(arm);
      this._arms.push(arm);
    }
    return g;
  }

  // `ships`: array of ships to lash; `onLash(ship, worldPos)` applies the hit.
  update(dt, ships, onLash, combat) {
    if (this.dead) return;
    this._t += dt; this._life -= dt;
    this._attackCd = Math.max(0, this._attackCd - dt);
    const up = this.position.clone().normalize();
    this.up = up;
    // Bob on the surface.
    const r = SEA_LEVEL + (this.ocean ? this.ocean.heightAt(up) : 0) - 1.0;
    this.position.copy(up).multiplyScalar(r);
    // Orient upright on the sphere.
    const fwd0 = new Vec3(up.y, -up.x, 0); fwd0.addScaledVector(up, -fwd0.dot(up));
    if (fwd0.lengthSq() < 1e-5) fwd0.set(0, 0, 1); fwd0.normalize();
    const right = new Vec3().crossVectors(up, fwd0).normalize();
    const q = quatFromBasis([right.x, right.y, right.z], [up.x, up.y, up.z], [fwd0.x, fwd0.y, fwd0.z]);
    this.mesh.position.copy(this.position).addScaledVector(up, -1.0 + Math.sin(this._t * 0.6) * 0.4);
    this.mesh.quaternion.set(q[0], q[1], q[2], q[3]);
    // Writhe the arms.
    for (const arm of this._arms) {
      const sway = Math.sin(this._t * 1.6 + arm._ang * 2) * 0.5;
      arm.quaternion.setFromAxisAngle(new Vec3(Math.cos(arm._ang), 0, Math.sin(arm._ang)), 0.7 + sway);
    }
    // Lash the nearest ship within reach.
    if (this._attackCd <= 0 && ships && ships.length) {
      let best = null, bestD = 26 * 26;
      for (const s of ships) {
        if (!s || s.sunk || s._removed) continue;
        const d = s.position.clone().sub(this.position).lengthSq();
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best) {
        this._attackCd = 2.2;
        const hitPos = best.position.clone();
        if (combat) combat.spawnBloodSlick(hitPos, up); // froth/ink
        if (onLash) onLash(best, hitPos);
      }
    }
    if (this._life <= 0) this.dead = true; // sounds & gone
  }
  hurt(n) { this.hp -= n; if (this.hp <= 0) this.dead = true; return this.dead; }
  remove() { if (this.mesh) { this.scene.remove(this.mesh); this.mesh = null; } }
}

// ---- Manager ----
export class SeaLife {
  constructor(scene, ocean, planet, opts = {}) {
    this.scene = scene; this.ocean = ocean; this.planet = planet;
    this.sharks = [];
    this.corpses = [];
    this.kraken = null;
    this.maxSharks = opts.maxSharks || 6;
    this._krakenT = 120 + Math.random() * 180; // first kraken after a couple minutes
    this.combat = opts.combat || null;
    this._spawnTimer = 0;
    this._center = new Vec3(0, 1, 0); // updated to follow the player
  }

  setCenter(worldPos) { if (worldPos) this._center.copy(worldPos).normalize(); }

  // Add chum: a floating corpse at a world position (called when a ship founders).
  addCorpse(worldPos) {
    if (this.corpses.length > 60) return;
    this.corpses.push(new Corpse(this.scene, worldPos));
  }

  // Spawn a shark in open water within a ring of the focus center.
  _spawnShark() {
    if (this.sharks.length >= this.maxSharks) return;
    const base = this._center.clone();
    const t1 = new Vec3(0,1,0).cross(base); if (t1.lengthSq()<0.01) t1.set(1,0,0); t1.normalize();
    const t2 = new Vec3().crossVectors(base, t1).normalize();
    for (let tries = 0; tries < 20; tries++) {
      const a = 0.18 + Math.random() * 0.35; // angular ring (~40..120u)
      const ang = Math.random() * Math.PI * 2;
      const d = base.clone().addScaledVector(t1, Math.cos(ang) * a).addScaledVector(t2, Math.sin(ang) * a).normalize();
      if (this.planet && this.planet.surfaceRadius && this.planet.surfaceRadius(d) > SEA_LEVEL - 4) continue; // not over shallows/land
      this.sharks.push(new Shark(this.scene, d));
      return;
    }
  }

  // `edible`: array of { pos, up, onBite } the sharks may attack (player in water,
  // plus our corpses are added internally). `ships`: for the kraken to attack.
  // `onLash`: kraken's ship-attack callback.
  update(dt, edible, ships, onLash) {
    // Maintain shark population.
    this._spawnTimer -= dt;
    if (this._spawnTimer <= 0) { this._spawnShark(); this._spawnTimer = 6; }

    // Corpses are themselves edible (chum the sharks key on).
    const targets = (edible || []).slice();
    for (const c of this.corpses) {
      if (c.dead || c.eaten) continue;
      targets.push({ pos: c.position, up: c.up, onBite: () => { c.eaten = true; c.dead = true; } });
    }

    for (const s of this.sharks) s.update(dt, this.ocean, targets, this.combat);
    for (const c of this.corpses) c.update(dt, this.ocean);

    // Cull dead sharks / corpses.
    for (let i = this.sharks.length - 1; i >= 0; i--) if (this.sharks[i].dead) { this.sharks[i].remove(); this.sharks.splice(i, 1); }
    for (let i = this.corpses.length - 1; i >= 0; i--) if (this.corpses[i].dead) { this.corpses[i].remove(); this.corpses.splice(i, 1); }

    // Kraken: rare, one at a time. Surfaces near the focus center.
    if (!this.kraken) {
      this._krakenT -= dt;
      if (this._krakenT <= 0) {
        this._krakenT = 180 + Math.random() * 240; // long cooldown till the next
        this._spawnKraken();
      }
    } else {
      this.kraken.update(dt, ships, onLash, this.combat);
      if (this.kraken.dead) { this.kraken.remove(); this.kraken = null; }
    }
  }

  _spawnKraken() {
    const base = this._center.clone();
    const t1 = new Vec3(0,1,0).cross(base); if (t1.lengthSq()<0.01) t1.set(1,0,0); t1.normalize();
    const t2 = new Vec3().crossVectors(base, t1).normalize();
    const a = 0.10 + Math.random() * 0.12;
    const ang = Math.random() * Math.PI * 2;
    const d = base.clone().addScaledVector(t1, Math.cos(ang) * a).addScaledVector(t2, Math.sin(ang) * a).normalize();
    if (this.planet && this.planet.surfaceRadius && this.planet.surfaceRadius(d) > SEA_LEVEL - 6) return; // not in shallows
    this.kraken = new Kraken(this.scene, this.ocean, d.clone().multiplyScalar(SEA_LEVEL));
  }
}

// Rotate vector v about a unit axis by angle (in place), Rodrigues' formula.
function rotateAboutAxis(v, axis, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const dot = v.x * axis.x + v.y * axis.y + v.z * axis.z;
  const cx = axis.y * v.z - axis.z * v.y;
  const cy = axis.z * v.x - axis.x * v.z;
  const cz = axis.x * v.y - axis.y * v.x;
  v.x = v.x * c + cx * s + axis.x * dot * (1 - c);
  v.y = v.y * c + cy * s + axis.y * dot * (1 - c);
  v.z = v.z * c + cz * s + axis.z * dot * (1 - c);
  return v;
}
