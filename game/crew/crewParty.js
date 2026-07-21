import { Vec3 } from '../engine.js';
import { CrewMember } from './crewMember.js';
import { crewComplement } from '../crews.js';

// The defending CREW of one ship: a small party of voxel figures scattered on
// the deck. Spawns from the ship's crewComplement (count + melee/ranged mix),
// updates each member when the player is aboard, and reports when the deck is
// CLEARED (all defenders down) — which is what unlocks capture.
//
// Civilians have ~1 weak hand; navy decks are a wall of musketmen + cutlasses.

export class CrewParty {
  // opts.friendly = a FRIENDLY crew (your own hands): they never attack the
  // player, aren't "defenders" to clear, and just work the deck. opts.crewType
  // overrides the appearance (player crew look like pirates by default).
  constructor(scene, ship, opts = {}) {
    this.scene = scene;
    this.ship = ship;
    this.friendly = !!opts.friendly;
    this.crewType = opts.crewType || ship.crewType || 'pirate';
    this.members = [];
    this._spawn();
  }

  _spawn() {
    // Friendly player crew use a fixed complement based on hull size (not faction
    // resistance) — a working watch, not a boarding-defence wall.
    const comp = this.friendly
      ? this._friendlyComplement()
      : crewComplement(this.ship.crewType, this.ship.spec);
    const { melee, ranged } = comp;
    const beam = this.ship.spec.beam, length = this.ship.spec.length;
    // Scatter crew across the deck: ranged toward the stern/rails, melee forward
    // (so they rush boarders). A simple jittered grid keeps them spread out.
    const place = (kind, biasZ, captain = false) => {
      const x = (Math.random() * 2 - 1) * (beam * 0.32);
      const z = biasZ + (Math.random() * 2 - 1) * (length * 0.18);
      const m = new CrewMember(this.scene, this.ship, { x, z }, kind, this.crewType, captain);
      m.friendly = this.friendly;
      this.members.push(m);
      if (captain) this.captain = m;
      return m;
    };
    // The CAPTAIN — a distinctive plumed figure, posted near the helm (aft). Every
    // crewed ship has exactly one; he takes ONE of the melee slots (so the total
    // matches the complement). A derelict with 0 crew has no captain.
    let meleeHands = melee;
    if (melee + ranged > 0) {
      place('melee', -length * 0.28, true); // captain stands by the wheel
      if (meleeHands > 0) meleeHands--;       // captain fills a melee slot
    }
    // Regular hands.
    for (let i = 0; i < meleeHands; i++) place('melee',  length * 0.08);
    for (let i = 0; i < ranged; i++)     place('ranged', -length * 0.22);

    // ---- GUN CREW: one gunner posted AT each manned (upper-deck) cannon. They
    // man their gun while no boarder is aboard; the moment the player sets foot on
    // the deck they DISMOUNT and draw cutlasses to repel boarders, remounting the
    // gun once the deck is clear of the player. Capped LOW so the total figure
    // count across the whole fleet stays within the renderer's per-batch object
    // budget (too many crew meshes overran the GPU object buffer). Friendly crew
    // skip gunners (their own complement already mans the deck).
    // Gun crew on BOTH decks now (the lower deck is walkable). Cap the total so
    // the whole fleet's figure count stays within the renderer's object budget:
    // a few from the upper battery + a couple from the lower.
    const allGuns = this.ship.cannons || [];
    const upperGuns = allGuns.filter(c => c.deck !== 'lower');
    // Lower-deck gunners only on ships that actually HAVE a walkable lower deck to
    // stand on (big hulls). Small ships have no hold, so no lower gun crew.
    const lowerGuns = this.ship.hatchLocal ? allGuns.filter(c => c.deck === 'lower') : [];
    const pickGuns = [...upperGuns.slice(0, 3), ...lowerGuns.slice(0, 2)];
    for (const c of pickGuns) {
      const m = new CrewMember(this.scene, this.ship,
        { x: c.standLocal.x, z: c.standLocal.z }, 'gunner', this.crewType, false);
      m.friendly = this.friendly;
      m.gunCannon = c;                    // the cannon this gunner mans
      m.gunHomeXZ = { x: c.standLocal.x, z: c.standLocal.z };
      // Lower-deck gunners stand DOWN on the 'tween deck, not the weather deck.
      m.standY = (c.deck === 'lower' && this.ship.lowerDeckLocalY)
        ? this.ship.lowerDeckLocalY() : null;
      m._worldFromLocal(); // re-seat at the corrected height
      this.members.push(m);
    }
  }

  // A friendly watch sized to the hull: a captain-less working crew that mans the
  // guns and mills about. Smaller than a full defence complement.
  _friendlyComplement() {
    const crew = this.ship.spec.crew || 4;
    const count = Math.max(2, Math.min(8, Math.round(crew * 0.5)));
    const ranged = Math.round(count * 0.3);
    return { count, ranged, melee: count - ranged };
  }

  // True if no defender is left standing.
  cleared() {
    for (const m of this.members) if (!m.dead) return false;
    return true;
  }

  aliveCount() {
    let n = 0;
    for (const m of this.members) if (!m.dead) n++;
    return n;
  }

  // The nearest LIVING crew member to a world point, within `maxDist`. Used by
  // the player's weapons to pick a target. Returns { member, dist } or null.
  nearestAlive(worldPos, maxDist = Infinity) {
    let best = null, bestD = maxDist;
    for (const m of this.members) {
      if (m.dead) continue;
      const d = m.position.clone().sub(worldPos).length();
      if (d < bestD) { bestD = d; best = m; }
    }
    return best ? { member: best, dist: bestD } : null;
  }

  // Every LIVING crew member within `range` of `origin` AND within `halfAngle`
  // (radians) of the `dir` you're facing — i.e. caught in a forward sword sweep.
  // `dir` should be a unit vector. Members are measured at chest height so a
  // ground-tracked foot position still registers. Returns an array of members.
  aliveInArc(origin, dir, range, halfAngle) {
    const out = [];
    const cosHalf = Math.cos(halfAngle);
    for (const m of this.members) {
      if (m.dead) continue;
      const to = m.position.clone().sub(origin);
      const dist = to.length();
      if (dist > range || dist < 1e-3) continue;
      to.multiplyScalar(1 / dist);
      if (to.dot(dir) >= cosHalf) out.push(m);
    }
    return out;
  }

  update(dt, player, ctx) {
    for (const m of this.members) m.update(dt, player, ctx);
  }

  // Remove all meshes (ship sunk / captured / despawned).
  dispose() {
    for (const m of this.members) m.remove();
    this.members.length = 0;
  }
}
