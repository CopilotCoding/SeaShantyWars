import { Vec3 } from './engine.js';

// Global WIND for the sea. The wind blows in a world-tangent direction that
// slowly shifts over time, with a strength that gusts and lulls. Sailing ships
// read it: a ship makes best speed running with the wind (heading aligned with
// the wind) and stalls when pointing straight into it (no square-rigger sails
// dead upwind). The wind direction is also exposed for flag/sail flutter VFX.
//
// Because the world is a sphere, "a global wind direction" must be expressed
// per-location in that point's tangent plane. We carry a single fixed great-
// circle axis and derive the local downwind direction at any point from it.
export class Wind {
  constructor() {
    // The wind's heading is an angle that drifts; strength gusts 0.35..1.0.
    this._heading = Math.random() * Math.PI * 2;
    this._targetHeading = this._heading;
    this.strength = 0.7;          // 0..1 normalized
    this._targetStrength = 0.7;
    this._t = 0;
    this._shiftT = 0;
    // A stable reference frame for turning the scalar heading into a 3D dir.
    // (Picked once; the actual downwind dir is recomputed per-location.)
    this._refAxis = new Vec3(0, 1, 0);
  }

  update(dt) {
    this._t += dt;
    this._shiftT -= dt;
    // Every so often, pick a new target heading + strength (a weather change).
    if (this._shiftT <= 0) {
      this._shiftT = 18 + Math.random() * 30;
      this._targetHeading += (Math.random() * 2 - 1) * 1.4; // veer/back a bit
      this._targetStrength = 0.4 + Math.random() * 0.55;
    }
    // Ease toward the targets so shifts are gradual, plus a small fast gust ripple.
    this._heading += (this._targetHeading - this._heading) * Math.min(1, dt * 0.25);
    const gust = Math.sin(this._t * 0.7) * 0.06 + Math.sin(this._t * 1.9 + 1.3) * 0.04;
    this.strength += ((this._targetStrength + gust) - this.strength) * Math.min(1, dt * 0.4);
    this.strength = Math.max(0.2, Math.min(1, this.strength));
  }

  // The DOWNWIND direction (the way the wind pushes) as a unit vector in the
  // tangent plane at world position `pos`. Built from the heading angle in a
  // stable local frame so it's continuous across the sphere.
  downwindAt(pos, out = new Vec3()) {
    const up = pos.clone().normalize();
    let t1 = new Vec3().crossVectors(this._refAxis, up);
    if (t1.lengthSq() < 1e-6) t1 = new Vec3().crossVectors(new Vec3(1, 0, 0), up);
    t1.normalize();
    const t2 = new Vec3().crossVectors(up, t1).normalize();
    return out.copy(t1).multiplyScalar(Math.cos(this._heading))
      .addScaledVector(t2, Math.sin(this._heading)).normalize();
  }

  // Sailing efficiency [0..1] for a ship at `pos` heading `heading` (unit, tangent).
  // Running downwind ≈ 1.0; beam reach good; close-hauled poor; dead into the
  // wind ≈ 0.1 (square sails can't point). Scaled by wind strength.
  sailFactor(pos, heading) {
    const down = this.downwindAt(pos);
    // dot = +1 running with the wind, -1 sailing straight into it.
    const dot = heading.dot(down);
    // A GENTLE point-of-sail bonus, never a hard penalty: running downwind gives
    // a boost, beating to windward is merely a bit slower — but you can ALWAYS
    // make way in any direction (floor 0.7), so the wind nudges your speed rather
    // than locking you out of headings or stalling ships in place. Strength only
    // scales the BONUS, never drops you below the floor.
    const point = 0.7 + 0.3 * ((dot + 1) / 2); // 0.7 (into wind) .. 1.0 (running)
    const bonus = (point - 0.7) * this.strength; // strength affects only the gain
    return Math.max(0.7, Math.min(1.1, 0.7 + bonus + 0.1 * this.strength));
  }

  // A short label + arrow glyph for the HUD (relative to a look direction).
  headingLabel() {
    const kn = Math.round(6 + this.strength * 22); // ~6–28 "knots" of breeze
    return `${kn} kn`;
  }
}
