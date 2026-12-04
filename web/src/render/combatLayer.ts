import * as THREE from 'three';
import {
  ENTITY_STRIDE,
  ENT_BULLET,
  ENT_ENEMY,
  ENT_FLARE,
  ENT_MISSILE,
  FLAG_CHARGING,
  type CombatEvent,
  type EnemyView,
} from '../game/combat';

interface Ent {
  kind: number;
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  a: number;
  b: number;
  c: number;
  d: number;
  recvMs: number;
  /** Extrapolated sim position for the current frame. */
  px: number;
  py: number;
  pz: number;
}

interface Particle {
  sprite: THREE.Sprite;
  active: boolean;
  life: number;
  maxLife: number;
  vel: THREE.Vector3;
  s0: number;
  s1: number;
  o0: number;
  drag: number;
}

interface Obj {
  root: THREE.Object3D;
  kind: number;
  seen: boolean;
  trailTimer: number;
  rotors?: THREE.Object3D[];
  glow?: THREE.Sprite;
  bodyMat?: THREE.MeshStandardMaterial;
  baseEmissive?: THREE.Color;
  flame?: THREE.Sprite;
  spin: number;
}

const MAX_EXTRAPOLATE_S = 0.06;
const POOL_ADD = 260;
const POOL_NORMAL = 220;

function makeGlowTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.65)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Renders combat entities (enemy drones, bullets, missiles, flares) and effects.
 * Entity snapshots arrive at the worker cadence; positions are extrapolated from
 * the latest snapshot velocity each frame so motion stays smooth between snapshots.
 */
export class CombatLayer {
  readonly group = new THREE.Group();

  private readonly ents = new Map<number, Ent>();
  private readonly objs = new Map<number, Obj>();
  private readonly addPool: Particle[] = [];
  private readonly normalPool: Particle[] = [];
  private addCursor = 0;
  private normalCursor = 0;

  private readonly glowTex = makeGlowTexture();
  private readonly bulletGeo = new THREE.BoxGeometry(0.07, 0.07, 4.2);
  private readonly bulletMatPlayer = new THREE.MeshBasicMaterial({
    color: 0xffe58a,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  private readonly bulletMatEnemy = new THREE.MeshBasicMaterial({
    color: 0xff4020,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  private readonly missileBodyGeo = new THREE.CylinderGeometry(0.11, 0.11, 2.2, 8);
  private readonly missileNoseGeo = new THREE.ConeGeometry(0.11, 0.45, 8);
  private readonly missileFinGeo = new THREE.BoxGeometry(0.02, 0.5, 0.35);
  private readonly missileMat = new THREE.MeshStandardMaterial({
    color: 0xcfd3d6,
    roughness: 0.5,
    metalness: 0.4,
  });
  private readonly missileEnemyMat = new THREE.MeshStandardMaterial({
    color: 0x7a1a14,
    roughness: 0.5,
    metalness: 0.4,
  });
  private readonly enemyBodyGeo = new THREE.BoxGeometry(0.95, 0.3, 0.95);
  private readonly enemyArmGeo = new THREE.BoxGeometry(1.5, 0.07, 0.1);
  private readonly enemyRotorGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.02, 14);
  private readonly noseGeo = new THREE.BoxGeometry(0.2, 0.12, 0.25);
  private readonly noseMatHunter = new THREE.MeshBasicMaterial({ color: 0xff3030 });
  private readonly noseMatCourier = new THREE.MeshBasicMaterial({ color: 0xffd060 });
  private readonly rotorMat = new THREE.MeshBasicMaterial({
    color: 0xdddddd,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private lastExplosion = { x: 0, y: 0, z: 0, tMs: -1e9 };
  private enemyList: EnemyView[] = [];
  private incomingList: EnemyView[] = [];

  constructor(scene: THREE.Scene) {
    this.group.name = 'combatLayer';
    this.group.frustumCulled = false;
    scene.add(this.group);

    for (let i = 0; i < POOL_ADD; i++) this.addPool.push(this.makeParticle(true));
    for (let i = 0; i < POOL_NORMAL; i++) this.normalPool.push(this.makeParticle(false));
  }

  private makeParticle(additive: boolean): Particle {
    const mat = new THREE.SpriteMaterial({
      map: this.glowTex,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: !additive,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.frustumCulled = false;
    this.group.add(sprite);
    return {
      sprite,
      active: false,
      life: 0,
      maxLife: 1,
      vel: new THREE.Vector3(),
      s0: 1,
      s1: 1,
      o0: 1,
      drag: 0,
    };
  }

  private spawnParticle(
    additive: boolean,
    pos: THREE.Vector3,
    vel: THREE.Vector3 | null,
    life: number,
    s0: number,
    s1: number,
    color: number,
    opacity: number,
    drag = 0,
  ): void {
    const pool = additive ? this.addPool : this.normalPool;
    let cursor = additive ? this.addCursor : this.normalCursor;
    const p = pool[cursor];
    cursor = (cursor + 1) % pool.length;
    if (additive) this.addCursor = cursor;
    else this.normalCursor = cursor;
    p.active = true;
    p.life = life;
    p.maxLife = life;
    p.s0 = s0;
    p.s1 = s1;
    p.o0 = opacity;
    p.drag = drag;
    if (vel) p.vel.copy(vel);
    else p.vel.set(0, 0, 0);
    p.sprite.position.copy(pos);
    p.sprite.scale.set(s0, s0, 1);
    (p.sprite.material as THREE.SpriteMaterial).color.setHex(color);
    (p.sprite.material as THREE.SpriteMaterial).opacity = opacity;
    p.sprite.visible = true;
  }

  /** Replace the entity set with a fresh snapshot (flat Float64Array, stride 12). */
  setEntities(arr: Float64Array): void {
    const now = performance.now();
    const n = Math.floor(arr.length / ENTITY_STRIDE);
    const next = new Map<number, Ent>();
    for (let i = 0; i < n; i++) {
      const o = i * ENTITY_STRIDE;
      const kind = arr[o];
      const id = arr[o + 1];
      const key = id * 4 + kind;
      const prev = this.ents.get(key);
      const e: Ent = prev ?? {
        kind,
        id,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        a: 0,
        b: 0,
        c: 0,
        d: 0,
        recvMs: now,
        px: 0,
        py: 0,
        pz: 0,
      };
      e.x = arr[o + 2];
      e.y = arr[o + 3];
      e.z = arr[o + 4];
      e.vx = arr[o + 5];
      e.vy = arr[o + 6];
      e.vz = arr[o + 7];
      e.a = arr[o + 8];
      e.b = arr[o + 9];
      e.c = arr[o + 10];
      e.d = arr[o + 11];
      e.recvMs = now;
      if (!prev) {
        e.px = e.x;
        e.py = e.y;
        e.pz = e.z;
      }
      next.set(key, e);
    }
    this.ents.clear();
    for (const [k, v] of next) this.ents.set(k, v);
  }

  handleEvents(events: CombatEvent[]): void {
    const now = performance.now();
    for (const ev of events) {
      const x = typeof ev.x === 'number' ? ev.x : null;
      const y = typeof ev.y === 'number' ? ev.y : null;
      const z = typeof ev.z === 'number' ? ev.z : null;
      if (x === null || y === null || z === null) continue;
      if (ev.type === 'explosion') {
        this.lastExplosion = { x, y, z, tMs: now };
        this.spawnExplosion(x, y, z, ev.owner === 1 ? 0.9 : 1.2);
      } else if (ev.type === 'kill') {
        const l = this.lastExplosion;
        const dup = now - l.tMs < 400 && Math.hypot(l.x - x, l.y - y, l.z - z) < 8;
        if (!dup) this.spawnExplosion(x, y, z, 1.5);
      } else if (ev.type === 'hit') {
        this.spawnSparks(x, y, z, 5, 0xffc060, 14);
      } else if (ev.type === 'impact') {
        const k = typeof ev.k === 'number' ? ev.k : 0;
        this.spawnSparks(x, y, z, k === 0 ? 6 : 8, k === 2 ? 0xff5030 : 0xffd9a0, 10);
        if (k === 0) this.spawnDust(x, y, z);
      }
    }
  }

  private spawnExplosion(x: number, y: number, z: number, scale: number): void {
    const p = new THREE.Vector3(x, z, -y);
    const zero = new THREE.Vector3();
    this.spawnParticle(true, p, zero, 0.55, 4 * scale, 22 * scale, 0xffb040, 1, 0);
    this.spawnParticle(true, p, zero, 0.3, 2 * scale, 12 * scale, 0xffffff, 1, 0);
    this.spawnSparks(x, y, z, Math.round(16 * scale), 0xffa030, 34 * scale);
    const v = new THREE.Vector3();
    for (let i = 0; i < 7; i++) {
      v.set((Math.random() - 0.5) * 8, Math.random() * 5, (Math.random() - 0.5) * 8);
      this.spawnParticle(
        false,
        p,
        v,
        1.6 + Math.random() * 1.2,
        3 * scale,
        (9 + Math.random() * 6) * scale,
        0x3a3632,
        0.55,
        1.2,
      );
    }
  }

  private spawnSparks(
    x: number,
    y: number,
    z: number,
    count: number,
    color: number,
    speed: number,
  ): void {
    const p = new THREE.Vector3(x, z, -y);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.25, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(speed * (0.35 + Math.random() * 0.65));
      this.spawnParticle(true, p, v, 0.35 + Math.random() * 0.5, 0.7, 0.15, color, 1, 1.5);
    }
  }

  private spawnDust(x: number, y: number, z: number): void {
    const p = new THREE.Vector3(x, z, -y);
    const v = new THREE.Vector3(0, 1.5, 0);
    for (let i = 0; i < 2; i++) {
      this.spawnParticle(false, p, v, 1.0, 1.2, 4.5, 0x8a7d6c, 0.4, 1);
    }
  }

  private buildEnemy(type: number): Obj {
    const hunter = type === 0;
    const root = new THREE.Group();
    const bodyColor = hunter ? 0x4a0c0c : 0xc98a12;
    const emissive = new THREE.Color(hunter ? 0x5a0505 : 0x6a3f00);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: bodyColor,
      emissive,
      emissiveIntensity: 0.9,
      roughness: 0.45,
      metalness: 0.35,
    });
    const inner = new THREE.Group();
    inner.scale.setScalar(1.8);
    root.add(inner);
    inner.add(new THREE.Mesh(this.enemyBodyGeo, bodyMat));
    const armA = new THREE.Mesh(this.enemyArmGeo, bodyMat);
    armA.rotation.y = Math.PI / 4;
    const armB = new THREE.Mesh(this.enemyArmGeo, bodyMat);
    armB.rotation.y = -Math.PI / 4;
    inner.add(armA, armB);
    const rotors: THREE.Object3D[] = [];
    const off = 0.53;
    for (const [sx, sz] of [
      [off, off],
      [-off, off],
      [off, -off],
      [-off, -off],
    ]) {
      const r = new THREE.Mesh(this.enemyRotorGeo, this.rotorMat);
      r.position.set(sx, 0.1, sz);
      inner.add(r);
      rotors.push(r);
    }
    // Front marker (nose along -Z)
    const nose = new THREE.Mesh(this.noseGeo, hunter ? this.noseMatHunter : this.noseMatCourier);
    nose.position.set(0, 0, -0.55);
    inner.add(nose);

    const glowMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: hunter ? 0xff2a1a : 0xffb020,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const glow = new THREE.Sprite(glowMat);
    glow.scale.setScalar(6);
    root.add(glow);

    this.group.add(root);
    return {
      root,
      kind: ENT_ENEMY,
      seen: true,
      trailTimer: 0,
      rotors,
      glow,
      bodyMat,
      baseEmissive: emissive.clone(),
      spin: Math.random() * 6,
    };
  }

  private buildBullet(enemyOwned: boolean): Obj {
    const mesh = new THREE.Mesh(this.bulletGeo, enemyOwned ? this.bulletMatEnemy : this.bulletMatPlayer);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { root: mesh, kind: ENT_BULLET, seen: true, trailTimer: 0, spin: 0 };
  }

  private buildMissile(enemyOwned: boolean): Obj {
    const root = new THREE.Group();
    const mat = enemyOwned ? this.missileEnemyMat : this.missileMat;
    const inner = new THREE.Group();
    // Missile built along +Z; the root is oriented so +Z points along velocity.
    const body = new THREE.Mesh(this.missileBodyGeo, mat);
    body.rotation.x = Math.PI / 2;
    const nose = new THREE.Mesh(this.missileNoseGeo, mat);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 1.32;
    inner.add(body, nose);
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(this.missileFinGeo, mat);
      fin.position.z = -0.9;
      fin.rotation.z = (i * Math.PI) / 2;
      inner.add(fin);
    }
    root.add(inner);
    const flame = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: enemyOwned ? 0xff4a20 : 0xffc060,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    flame.scale.setScalar(2.4);
    flame.position.z = -1.3;
    root.add(flame);
    this.group.add(root);
    return { root, kind: ENT_MISSILE, seen: true, trailTimer: 0, flame, spin: 0 };
  }

  private buildFlare(): Obj {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color: 0xfff0c0,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    s.scale.setScalar(5);
    this.group.add(s);
    return { root: s, kind: ENT_FLARE, seen: true, trailTimer: 0, spin: 0 };
  }

  private disposeObj(o: Obj): void {
    this.group.remove(o.root);
    // Shared geometries/materials live on the layer; only per-object materials go here.
    if (o.kind === ENT_ENEMY) {
      o.bodyMat?.dispose();
      if (o.glow) (o.glow.material as THREE.Material).dispose();
    } else if (o.kind === ENT_MISSILE || o.kind === ENT_FLARE) {
      const spr = o.kind === ENT_FLARE ? (o.root as THREE.Sprite) : o.flame;
      if (spr) (spr.material as THREE.Material).dispose();
    }
  }

  /** Advance visuals; call once per rendered frame before the scene renders. */
  update(dt: number): void {
    const now = performance.now();
    for (const o of this.objs.values()) o.seen = false;

    const enemies: EnemyView[] = [];
    const incoming: EnemyView[] = [];

    for (const [key, e] of this.ents) {
      const ex = Math.min(MAX_EXTRAPOLATE_S, Math.max(0, (now - e.recvMs) / 1000));
      e.px = e.x + e.vx * ex;
      e.py = e.y + e.vy * ex;
      e.pz = e.z + e.vz * ex;

      let o = this.objs.get(key);
      if (!o) {
        if (e.kind === ENT_ENEMY) o = this.buildEnemy(e.c);
        else if (e.kind === ENT_BULLET) o = this.buildBullet(e.a === 1);
        else if (e.kind === ENT_MISSILE) o = this.buildMissile(e.a === 1);
        else if (e.kind === ENT_FLARE) o = this.buildFlare();
        else continue;
        this.objs.set(key, o);
        o.root.position.set(e.px, e.pz, -e.py);
      }
      o.seen = true;

      // sim (x,y,z) -> three (x,z,-y)
      this.tmpPos.set(e.px, e.pz, -e.py);
      o.root.position.copy(this.tmpPos);
      const speed = Math.hypot(e.vx, e.vy, e.vz);

      if (e.kind === ENT_ENEMY) {
        enemies.push({
          id: e.id,
          type: e.c,
          x: e.px,
          y: e.py,
          z: e.pz,
          vx: e.vx,
          vy: e.vy,
          vz: e.vz,
          hp: e.a,
          state: e.b,
          flags: e.d,
        });
        const hSpeed = Math.hypot(e.vx, e.vy);
        if (hSpeed > 0.5) {
          // three: forward is -Z; sim (x,y) -> (x,-y). Face along velocity.
          const yawThree = Math.atan2(-e.vx, e.vy);
          this.tmpEuler.set(-Math.min(0.45, hSpeed * 0.018), yawThree, 0, 'YXZ');
          this.tmpQuat.setFromEuler(this.tmpEuler);
          o.root.quaternion.slerp(this.tmpQuat, 1 - Math.exp(-dt * 6));
        }
        o.spin += dt * 55;
        if (o.rotors) {
          for (let i = 0; i < o.rotors.length; i++) {
            o.rotors[i].rotation.y = o.spin * (i % 2 === 0 ? 1 : -1);
          }
        }
        const charging = (e.d & FLAG_CHARGING) !== 0;
        if (o.glow && o.bodyMat && o.baseEmissive) {
          const gm = o.glow.material as THREE.SpriteMaterial;
          if (charging) {
            const blink = 0.5 + 0.5 * Math.sin(now * 0.04);
            o.glow.scale.setScalar(7 + blink * 8);
            gm.opacity = 0.7 + blink * 0.3;
            gm.color.setHex(blink > 0.5 ? 0xffffff : e.c === 0 ? 0xff5030 : 0xffd040);
            o.bodyMat.emissive.setRGB(1, 0.5 + blink * 0.4, 0.3);
            o.bodyMat.emissiveIntensity = 1.5;
          } else {
            o.glow.scale.setScalar(6);
            gm.opacity = 0.42;
            gm.color.setHex(e.c === 0 ? 0xff2a1a : 0xffb020);
            o.bodyMat.emissive.copy(o.baseEmissive);
            o.bodyMat.emissiveIntensity = 0.9;
          }
        }
      } else if (e.kind === ENT_BULLET || e.kind === ENT_MISSILE) {
        if (speed > 0.1) {
          this.tmpDir.set(e.vx, e.vz, -e.vy).multiplyScalar(1 / speed);
          this.tmpQuat.setFromUnitVectors(this.zAxis, this.tmpDir);
          o.root.quaternion.copy(this.tmpQuat);
        }
        if (e.kind === ENT_MISSILE) {
          const enemyOwned = e.a === 1;
          const burning = e.d > 0.5;
          if (o.flame) {
            o.flame.visible = burning;
            if (burning) {
              o.flame.scale.setScalar(2 + Math.random() * 1.1);
            }
          }
          o.trailTimer -= dt;
          if (o.trailTimer <= 0 && speed > 1) {
            o.trailTimer = 0.022;
            // Tail position: 1.2 m behind along -velocity
            const tail = this.tmpPos.clone().addScaledVector(this.tmpDir, -1.3);
            if (burning) {
              this.spawnParticle(true, tail, null, 0.14, 1.6, 0.4, enemyOwned ? 0xff5a28 : 0xffb040, 0.9);
            }
            this.spawnParticle(
              false,
              tail,
              null,
              burning ? 1.7 : 1.0,
              0.7,
              burning ? 4.2 : 2.6,
              0xc9c9c9,
              burning ? 0.45 : 0.25,
            );
          }
          if (enemyOwned && e.b === 2) {
            incoming.push({
              id: e.id,
              type: 2,
              x: e.px,
              y: e.py,
              z: e.pz,
              vx: e.vx,
              vy: e.vy,
              vz: e.vz,
              hp: 0,
              state: 0,
              flags: 0,
            });
          }
        }
      } else if (e.kind === ENT_FLARE) {
        const flick = 0.75 + Math.random() * 0.25;
        (o.root as THREE.Sprite).scale.setScalar(4 + flick * 2);
        o.trailTimer -= dt;
        if (o.trailTimer <= 0) {
          o.trailTimer = 0.035;
          this.spawnParticle(true, this.tmpPos, null, 0.7, 1.4, 0.3, 0xffd890, 0.7);
          this.spawnParticle(false, this.tmpPos, null, 1.2, 0.8, 3.0, 0xd8d8d8, 0.3);
        }
      }
    }

    // Remove objects whose entities are gone
    for (const [key, o] of this.objs) {
      if (!o.seen) {
        this.disposeObj(o);
        this.objs.delete(key);
      }
    }

    this.enemyList = enemies;
    this.incomingList = incoming;

    this.updateParticles(dt);
  }

  private updateParticles(dt: number): void {
    const step = (pool: Particle[]) => {
      for (const p of pool) {
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          p.sprite.visible = false;
          continue;
        }
        const t = 1 - p.life / p.maxLife;
        if (p.drag > 0) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
        p.sprite.position.addScaledVector(p.vel, dt);
        const s = p.s0 + (p.s1 - p.s0) * t;
        p.sprite.scale.set(s, s, 1);
        (p.sprite.material as THREE.SpriteMaterial).opacity = p.o0 * (1 - t) * (1 - t * 0.3);
      }
    };
    step(this.addPool);
    step(this.normalPool);
  }

  /** Enemies at their extrapolated sim position for this frame. */
  getEnemies(): EnemyView[] {
    return this.enemyList;
  }

  /** Enemy-owned missiles that target the player. */
  getIncomingMissiles(): EnemyView[] {
    return this.incomingList;
  }

  getEnemyById(id: number): EnemyView | null {
    for (const e of this.enemyList) if (e.id === id) return e;
    return null;
  }

  clear(): void {
    this.ents.clear();
    for (const o of this.objs.values()) this.disposeObj(o);
    this.objs.clear();
    for (const p of this.addPool) {
      p.active = false;
      p.sprite.visible = false;
    }
    for (const p of this.normalPool) {
      p.active = false;
      p.sprite.visible = false;
    }
    this.enemyList = [];
    this.incomingList = [];
  }

  dispose(): void {
    this.clear();
    this.group.parent?.remove(this.group);
    this.glowTex.dispose();
    this.bulletGeo.dispose();
    this.bulletMatPlayer.dispose();
    this.bulletMatEnemy.dispose();
    this.missileBodyGeo.dispose();
    this.missileNoseGeo.dispose();
    this.missileFinGeo.dispose();
    this.missileMat.dispose();
    this.missileEnemyMat.dispose();
    this.enemyBodyGeo.dispose();
    this.enemyArmGeo.dispose();
    this.enemyRotorGeo.dispose();
    this.rotorMat.dispose();
    this.noseGeo.dispose();
    this.noseMatHunter.dispose();
    this.noseMatCourier.dispose();
    for (const p of [...this.addPool, ...this.normalPool]) {
      (p.sprite.material as THREE.Material).dispose();
    }
  }
}
