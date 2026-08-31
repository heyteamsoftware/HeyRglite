/**
 * Enemy simulation. Behaviours are resolved from a lookup table keyed by the `behavior`
 * field in src/data/enemies.js, so adding an enemy that reuses a behaviour needs no code
 * here at all, and adding a new behaviour means adding one entry to BEHAVIORS.
 */

import { createPool } from "../core/pool.js";
import { emit, EVENTS } from "../core/events.js";
import { clamp, angleDelta, TAU } from "../core/math.js";
import { rhythm, timeToBeat, quantiseToBeats } from "../core/rhythm.js";
import { COLORS } from "../data/balance.js";
import { ENEMIES_BY_ID } from "../data/enemies.js";
import { arena, arenaCenter, confine } from "./arena.js";
import { enemyShots, fire, playerShots } from "./projectiles.js";
import { nearestGoldPickup, eatPickup } from "./pickups.js";
import { launchMissileFrom } from "./missiles.js";

/** Beats per full lateral sway cycle for the keepDistance weave. */
const STRAFE_CYCLE_BEATS = 2;
/** How close to a wall the sentry hugs it, in units beyond its own half-extent. */
const SENTRY_WALL_MARGIN = 6;
/** Seconds between one sentry missile and the next. */
const SENTRY_FIRE_INTERVAL = 7;
/** Seconds between one mothership spawn and the next. */
const MOTHERSHIP_SPAWN_INTERVAL = 1.6;
/** Seconds between one cannon volley and the next, for every mothership's own turret(s). */
const MOTHERSHIP_CANNON_INTERVAL = 2.2;
/** Seconds between one titan missile launch and the next. */
const MOTHERSHIP_MISSILE_INTERVAL = 4;
/** Total live enemies at which every mothership on screen holds its spawn, not just its own. */
const MOTHERSHIP_SWARMLING_CAP = 22;
/** Modo Oleadas' own mega finale: the total number of swarmlings it is ever allowed to launch
 *  across the whole fight, not just concurrently — see swarmSpawnBudget's own doc in
 *  createEnemy(). At its own fast titan-tier cadence this is still several minutes' worth of
 *  reinforcements, long enough to feel like a real onslaught, but it does run out, which is
 *  the entire point: the fight is always guaranteed to end in a clean fight against the mega
 *  itself eventually, never an unbroken wall of drones. */
const MEGA_SWARM_BUDGET = 60;
/** Seconds the mega finale takes to fully ease from its own top-of-arena hover down to the
 *  dead centre of the screen — see the `mothership()` behaviour's own `homeY` override. Slow
 *  enough to read as a steady advance, not a lurch. */
const MEGA_CENTER_APPROACH_TIME = 45;

/** Odds a shooting enemy spawns with a second turret instead of just the one. */
const TWIN_TURRET_CHANCE = 0.12;

/** The bounty hunter's own sniper-phase tuning. */
/** Floor 5 only: switches into its sniper phase once health drops to this fraction. */
const BOUNTY_SNIPER_PHASE_AT = 0.5;
/** Floors 1 and 3 only: the chain tug-of-war triggers once at this health fraction. */
const BOUNTY_CHAIN_PHASE_AT = 0.5;
const BOUNTY_SNIPER_CHARGE_TIME = 1.1;
const BOUNTY_SNIPER_COOLDOWN = 3.2;
/** How much harder the charged sniper round hits than an ordinary shot. */
const BOUNTY_SNIPER_DAMAGE_MULT = 3.2;
/** How much the bounty hunter's own recurring shield flicker soaks while it's up — enough to
 *  matter for its one second, nowhere near the flee-threshold shield's own scale. */
const BOUNTY_FLICKER_SHIELD = 40;

/** The chainer's own tuning: how hard it hauls once latched, how long one latch holds before
 *  it lets go on its own, and how long it spends backed off before it can latch again. */
const CHAINER_PULL_FORCE = 320;
const CHAINER_LATCH_TIME = 3;
const CHAINER_COOLDOWN_TIME = 2;
/** How long it holds at the opposite side of the arena, watching, before it commits to a
 *  charge — a fixed beat every chainer shares, so the watch-charge-latch-cooldown cycle reads
 *  as one predictable loop rather than an unreadable random wait. */
const CHAINER_WATCH_TIME = 5;
/** How much faster than its own base speed the locked-in charge itself runs. */
const CHAINER_CHARGE_SPEED_MULT = 1.9;
/** The mini deflector it carries while it isn't latched on — armed fresh every time it returns
 *  to watching, weak and short-lived rather than a real barrier: enough to punish a shot thrown
 *  at it on reflex, not enough to make it worth actually shooting at during the wait. */
const CHAINER_SHIELD_AMOUNT = 26;
const CHAINER_SHIELD_TIME = 1.3;

/** Arms one fresh watch beat: a fixed wait plus a freshly-charged mini deflector. Called at
 *  every transition into "watching" (spawn, post-cooldown, and a charge that ran out without
 *  connecting) rather than relying on a state-change guard, since two of those three
 *  transitions already land on "watching" the instant they fire — a guard keyed off the state
 *  string alone would only ever catch the first of them. */
function armChainerWatch(e) {
  e.state = "watching";
  e.stateTime = CHAINER_WATCH_TIME;
  e.shield = CHAINER_SHIELD_AMOUNT;
  e.shieldFor = CHAINER_SHIELD_TIME;
}

/** How many body segments the snake starts with — floor 5's own devourer boss uses the same
 *  number for its serpent, so this reads as a real (if smaller) relative of it. */
export const SNAKE_SEGMENT_COUNT = 5;

/** Every behaviour that mounts a visible gun barrel (see drawTurrets() in scene.js) — a fixed
 *  emplacement or a UFO's own mounted cannon, never something that just happens to be armed.
 *  The single source of truth for "is this enemy a turret" anywhere that classification
 *  matters — the render layer's own barrel, and missiles.js's tryLaunch(), which restricts the
 *  room-wide missile scheduler to picking one of these rather than any random living enemy. */
export const TURRET_BEHAVIORS = new Set(["keepDistance", "orbit", "turret", "sentry", "mothership"]);

/**
 * Whether the room still has enemies queued or waves left to send. Owned by run.js, which is
 * the only place that can see a room at all — set once per frame, right before updateEnemies()
 * (same shape as the dasher scheduler's own module state just below). The snake is the one
 * thing that reads it: "last one alive" has to mean the room is genuinely down to it, not
 * merely that it arrived a beat before its own wave did — without this it spawned already
 * enraged in every room whose first wave hadn't emerged yet.
 */
let reinforcementsPending = false;

/** @param {boolean} pending */
export function setReinforcementsPending(pending) {
  reinforcementsPending = pending;
}
/** World-unit gap along the trail between one body segment and the next. Exported, along with
 *  sampleSnakeTrail() below, so scene.js can place the segments the generic per-enemy render
 *  pass doesn't cover (see drawSnakeBody() there) using the exact same continuous sampling. */
export const SNAKE_SEGMENT_SPACING = 26;
/** How far from the arena's centre the head is allowed to wander before its own heading gets
 *  nudged back in, blended with its ordinary wobble rather than replacing it. */
const SNAKE_ROAM_RADIUS_FACTOR = 0.42;
/** Once enraged: how hard it actually bites, how much faster than its own base speed it
 *  commits, and how fast it can turn onto the player. */
const SNAKE_ENRAGED_CONTACT_DAMAGE = 9;
const SNAKE_ENRAGED_SPEED_MULT = 1.35;
const SNAKE_ENRAGED_TURN_RATE = 2.6;
/** The room count it actually turns hostile at and drops back to calm at — two different
 *  numbers, not one, so it doesn't flicker in and out of enraged every time a kill nudges the
 *  count across a single boundary. Between the two it just holds whatever it already was. */
const SNAKE_ENRAGE_AT_COUNT = 5;
const SNAKE_CALM_AT_COUNT = 10;
/** Hard cap on recorded trail points — generous relative to what SNAKE_SEGMENT_COUNT could
 *  ever need, just there so the array can't grow without bound. */
const SNAKE_TRAIL_MAX_POINTS = 240;

/**
 * Walks the trail from the head (index 0) and interpolates the exact point `distance` world
 * units behind it — real arc length, not a nearest recorded point, which is what keeps the
 * body reading as one continuous curve instead of snapping between whichever points happen to
 * be on record. A trail recorded every frame (see the "snake" behaviour) is what makes this
 * actually smooth: with a point for every step the head took, no interpolation gap is ever
 * wider than one frame's worth of travel.
 * @param {{x:number,y:number}[]} trail @param {number} distance
 * @returns {{x:number,y:number}|null}
 */
export function sampleSnakeTrail(trail, distance) {
  if (trail.length === 0) return null;
  let remaining = distance;
  for (let i = 0; i < trail.length - 1; i++) {
    const a = trail[i];
    const b = trail[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 0.0001;
    if (remaining <= segLen) {
      const t = remaining / segLen;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= segLen;
  }
  return trail[trail.length - 1];
}

/** How far the mothership hovers below the top wall. */
const MOTHERSHIP_HOVER_Y = 70;
/** How fast (radians/sec) a flying enemy can turn onto a new heading — never a snap. */
const FLIGHT_TURN_RATE = 6;

/** Radians per second the flanker trio's spiral angle sweeps. */
const FLANK_ANGULAR_SPEED = 0.8;
/**
 * The golden spiral's decay constant: r = r0 * e^(-b*theta), with b derived from the golden
 * ratio (ln(phi) per quarter turn) so the curve is an actual golden spiral, not merely "some"
 * logarithmic spiral.
 */
const FLANK_SPIRAL_B = Math.log(1.618) / (Math.PI / 2);
/** Starting radius of the spiral, in logical units — wide enough to read as circling in. */
const FLANK_START_RADIUS = 170;
/** How much visual spin one unit of movement speed adds per second. */
const FLANK_SPIN_PER_UNIT_SPEED = 0.045;

/**
 * Every plain "chase" enemy is individually one of three temperaments, decided once at
 * spawn from a deterministic hash of its own spawn point (never Math.random — the hash keeps
 * the pool reproducible from the run's seed the same way everything else here is): aggressive
 * (faster, beelines straight in), dodger (slower, but flinches out of the way of incoming
 * player fire with a quick burst), and evasive (tries to hold distance from the player
 * without ever leaving the arena — confine() already guarantees the boundary part).
 */
const TEMPERAMENT_WEIGHTS = { aggressive: 0.4, dodger: 0.35 };
const TEMPERAMENT_SPEED = { aggressive: 1.25, dodger: 0.75, evasive: 1 };
/** How far a dodger looks for an incoming player shot worth flinching away from. */
const DODGE_RADIUS = 70;
/** How hard the flinch steers sideways, and how much faster the burst itself moves. */
const DODGE_STRENGTH = 1.4;
const DODGE_BURST_MULTIPLIER = 1.9;
/**
 * An evasive enemy holds a band of distance rather than fleeing forever: it backs away once
 * the player is closer than the near edge, and follows back in once the player has drifted
 * past the far edge — the same shape of behaviour keepDistance already uses for ranged
 * enemies, just applied to something that never shoots.
 */
const EVASIVE_NEAR_DISTANCE = 160;
const EVASIVE_FAR_DISTANCE = 260;
/** How close evasive enemies have to be to count toward each other's courage. */
const EVASIVE_COURAGE_RADIUS = 90;
/**
 * How a shy enemy's nerve builds: not a fixed headcount, but a clock that runs down on its
 * own and speeds up for every other evasive enemy nearby — a cluster is never a hard trigger,
 * just consistently faster than one alone, which is what makes a whole group tend to break at
 * roughly the same moment without ever being a synchronised event.
 */
const COURAGE_PATIENCE_MIN = 3.5;
const COURAGE_PATIENCE_SPREAD = 5;
/** Each additional nearby evasive enemy cuts the remaining patience clock by this fraction. */
const COURAGE_NEARBY_FACTOR = 0.35;
/** An emboldened evasive charges harder than even the aggressive temperament does. */
const EVASIVE_CHARGE_MULTIPLIER = 1.4;

/** How long an enemy can go without actually taking damage before it gets yanked to the
 *  arena's own centre — see the `timeSinceHit` field's own doc and the check in
 *  updateEnemies(). Short enough to actually fix a stalled room instead of just eventually
 *  fixing it: a rocket-armed enemy (sentry, bounty hunter) that drifts to the far side of the
 *  arena and out of the player's own effective range used to be able to sit there, confined to
 *  the grid but still functionally unreachable, for a full minute before the old alive-timer
 *  version of this caught it. Keyed on damage rather than survival time so a genuinely tanky
 *  enemy taking regular chip damage is never yanked mid-fight for no reason. */
const STALL_TELEPORT_TIME = 20;
/** Behaviours deliberately exempt from the stall teleport — the chainer and the snake's own
 *  mechanics assume a continuous, un-teleported position (the chain's tension math, the
 *  snake's own segment trail), so teleporting either mid-fight would corrupt state a position
 *  jump can't just be reset from. Sentries and motherships used to be exempt too, for "holding
 *  position is the whole point of the archetype" — but that predictability is a softer
 *  requirement than "a room must never be permanently unreachable", so they no longer are. */
const STALL_TELEPORT_EXEMPT = new Set(["chainer", "snake"]);
/** The slowest an enemy is ever allowed to walk in from its outside-the-grid spawn point to
 *  its actual door position — see the `entering` branch of updateEnemies(). A stationary
 *  enemy's own `speed` (the turret's is 0) describes how it behaves once it has arrived, not
 *  how fast it gets there; using it for the walk-in too left the turret stuck outside the
 *  arena forever, `entering` never clearing and its real behaviour never once running. */
const ENTRY_WALK_MIN_SPEED = 90;
/** The two "screen-filling finale" motherships — the swarm room's own titan, and Modo
 *  Oleadas' mega finale that caps it off — both get the same double-cannon, fast-pouring
 *  tuning below rather than the ordinary mothership's single barrel and slower spawn rate. */
const TITAN_TIER_MOTHERSHIPS = new Set(["mothershipTitan", "mothershipMega"]);

/**
 * The 10-unit invader swarm: enters as a single connected row, Galaga-style, sweeping and
 * wobbling through an erratic shared flight path without attacking, then breaks apart into
 * individual chasers once its formation timer runs out.
 */
const INVADE_FORMATION_TIME = 3.2;
/** Seconds a replicant survives before it throws off a copy of itself. */
const REPLICATE_INTERVAL = 5.5;
/** Hard ceiling on how much a room's own headcount a chain of replicants can eat on its own. */
const MAX_REPLICANTS_ALIVE = 24;
/** How long the summoner elite waits between each spawn. */
const SUMMON_INTERVAL = 6;
/** How long "Doble amenaza" spends in its ranged phase before switching to a melee charge. */
const DUAL_THREAT_RANGED_DURATION = 4;
/** Seconds a regenerating elite must go without taking damage before its regen resumes. */
const REGEN_PAUSE_AFTER_HIT = 2.5;
/** How close an escort drone must stay to its core for the core to benefit from the reduction. */
const ESCORT_PROTECT_RADIUS = 160;
/** Multiplier on incoming damage to an escorted core while at least one of its escorts lives. */
const ESCORT_DAMAGE_REDUCTION = 0.4;
/** Seconds the swarm ring takes to close from its starting radius down to its lunge range. */
const SWARM_RING_CLOSE_TIME = 3.4;
const SWARM_RING_START_RADIUS = 220;
const SWARM_RING_MIN_RADIUS = 60;
// A single row of ten, not a grid — this is what makes the swarm read as one connected line
// flying in together, Galaga-style, instead of a loose block.
const INVADE_COLS = 10;
const INVADE_COL_SPACING = 22;
const INVADE_SWAY_SPEED = 1.1;
const INVADE_SWAY_AMPLITUDE = 90;
// A second, faster and smaller wobble layered on top of the main sway — same formula for
// every member, so the whole row still moves as one body, but the combined path reads as
// erratic rather than a single clean sine sweep.
const INVADE_WOBBLE_SPEED = 2.7;
const INVADE_WOBBLE_AMPLITUDE = 24;
const INVADE_DESCEND_SPEED = 18;

function createEnemy() {
  return {
    id: "",
    behavior: "chase",
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    vx: 0,
    vy: 0,
    health: 1,
    maxHealth: 1,
    speed: 0,
    contactDamage: 0,
    size: 8,
    color: COLORS.hostile,
    range: 0,
    fireRate: 0,
    bulletSpeed: 0,
    bulletDamage: 0,
    telegraph: 0,
    /** Seconds until the next shot or action. */
    cooldown: 0,
    /** The mothership's own turret cooldown — independent of `cooldown`, which times its
     * swarmling spawns instead. */
    cannonCooldown: 0,
    /** The mothership titan's missile-launcher cooldown. */
    missileCooldown: 0,
    /** Generic per-behaviour timer, meaning depends on `state`. */
    stateTime: 0,
    /** Behaviour-local state name, e.g. 'approach' | 'winding' | 'dashing'. */
    state: "",
    /** Seconds of white flash left after being hit. Read by the renderer only. */
    flash: 0,
    /** Locked dash direction, set during the wind-up. */
    aimX: 0,
    aimY: 0,
    /** Facing angle, used by the tank's frontal armour and by shaped rendering. */
    facing: 0,
    /** Silhouette key. Behaviour and shape are independent on purpose. */
    shape: "square",
    /** Half-angle of frontal armour, 0 when unarmoured. */
    armorArc: 0,
    /** Enemy id spawned on death, and how many. */
    spawns: "",
    spawnCount: 0,
    /** Healing or shielding reach. */
    auraRadius: 0,
    /** Absorbs damage before health does. Granted by shielders. */
    shield: 0,
    /** Seconds left on a time-limited `shield` — the chainer's own mini deflector uses this to
     *  make its shield fade out on its own instead of only ever wearing down to shots. */
    shieldFor: 0,
    /** Orbit phase, so a group of orbiters does not move as one. */
    phase: 0,
    /** Which beat of the musical cycle this enemy acts on. Splits a group into voices. */
    beatOffset: 0,
    /** 1 or 2, fixed at spawn: how many turret barrels this enemy fires from and renders. */
    turretCount: 1,
    /** The mothership's turret aim: tracks the player independently of `facing`, which stays
     * fixed — the hull never turns, but its mounted cannons do, like a shooter's own barrel. */
    turretAim: Math.PI / 2,
    /** --- Status effects. Damage per second and seconds remaining. --- */
    burnDps: 0,
    burnTime: 0,
    poisonDps: 0,
    poisonTime: 0,
    /** Movement multiplier from chill, 1 means unaffected. */
    slow: 1,
    slowTime: 0,
    /** Frozen enemies do not act at all. */
    frozenTime: 0,
    /** Incoming damage multiplier from acid. */
    vulnerable: 0,
    vulnerableTime: 0,
    /**
     * The reality-blink dash: '' | 'winding' | 'dashing'. Independent of `state`, which
     * already belongs to whatever archetype behaviour this enemy runs — the dash is an
     * overlay any archetype can be picked for, not a behaviour of its own.
     */
    dashPhase: "",
    dashTimer: 0,
    dashAimX: 0,
    dashAimY: 0,
    /**
     * The "flank" behaviour's golden-spiral approach. `groupSlot`/`groupTotal` place this
     * enemy within its trio so they spread out to opposite sides instead of stacking on one
     * spiral; `spiralAngle` is the swept angle driving both the inward radius and the
     * rotation of the whole formation as it closes in.
     */
    groupSlot: 0,
    groupTotal: 1,
    spiralAngle: 0,
    /** True for the brief window of a mini-turbo burst. Read by the renderer for the flare. */
    turboActive: false,
    /** Visual spin, independent of facing — turns faster the faster this enemy is moving. */
    spinAngle: 0,
    /** The "chase" behaviour's individual temperament: 'aggressive' | 'dodger' | 'evasive'. */
    temperament: "aggressive",
    /** An evasive enemy whose nerve has given out, and now charges instead of holding off. */
    emboldened: false,
    /** Seconds this individual has spent evasive and un-emboldened so far. */
    shyTime: 0,
    /** How long its nerve holds on its own; a nearby cluster shortens the effective wait. */
    courageThreshold: COURAGE_PATIENCE_MIN,
    /** Fixed left/right bias for the "sidestep" behaviour's flanking curve: 1 or -1. */
    flankSide: 1,
    /** Seconds since this individual last actually took damage — see STALL_TELEPORT_TIME: an
     *  enemy nothing can land a hit on for that long (stuck behind cover, camped in a corner
     *  the player's own range never reaches, whatever the reason) is yanked to the arena's own
     *  centre instead of letting the room stall forever. Reset in damageEnemy(), not just on a
     *  kill — a tanky enemy taking regular chip damage never trips this, only one that has
     *  genuinely gone untouched. */
    timeSinceHit: 0,
    /** The "invade" behaviour's own state: 'formation' | 'dispersed'. */
    invadePhase: "formation",
    invadeTimer: INVADE_FORMATION_TIME,
    /**
     * True for the brief walk-in every wave spawn opens with: a fresh enemy always starts
     * outside the grid and steers straight for its own door's position before its real
     * behaviour ever runs — see updateEnemies()'s own check for this, ahead of the dash/frozen
     * dispatch. False for anything spawned mid-fight instead (a replicant's clone, a
     * fragmenter's shard, an escort) — those belong exactly where they appear.
     */
    entering: false,
    enterTargetX: 0,
    enterTargetY: 0,
    /** Set by a behaviour to request silent removal next frame — no death path, no loot, no
     * kill credit. The bounty hunter's own escape uses this. */
    despawn: false,
    /** True while actively fleeing — exempts this enemy from the "nothing may leave the
     * arena" confine() the rest of the pool is held to. */
    fleeing: false,
    /** The bounty hunter only: whether this encounter is allowed to end in a flee instead of
     * a kill — true on floors 1 and 3, false on floor 5. Set post-spawn, not from data. */
    canFlee: false,
    fleeDirX: 0,
    fleeDirY: 0,
    /** The bounty hunter only: seconds left holding its shield up before it actually leaves —
     * see the "shielding" state in the bountyHunter behaviour. */
    shieldTimer: 0,
    /** The bounty hunter only: whether its own death/flee voice line has already fired, so
     * floor 5's early taunt at 2% health doesn't play a second time at its real death. */
    bountyVoiceFired: false,
    /** The bounty hunter only: which floor this encounter is on — the death line only ever
     * plays for the floor-1 flee, so the behaviour needs to know which one this is. */
    bountyFloor: 0,
    /** The bounty hunter only: seconds until it next picks a manoeuvre (a charge or a barrel
     * roll) or, once in its sniper phase, until it next lines up a shot. */
    bountyManeuverTimer: 3,
    /** The bounty hunter only: floor 5's own second phase, once past the halfway mark — trades
     * its usual manoeuvres for holding station and lining up a heavy charged shot instead. */
    bountySniperPhase: false,
    /** Floors 1 and 3 only: whether the chain tug-of-war has already fired this encounter —
     * a one-shot, win or lose. */
    bountyChainUsed: false,
    /** The bounty hunter only: seconds until its own recurring shield flicker next toggles. */
    bountyShieldTimer: 3,
    /** The bounty hunter only: seconds until it next lobs in a random missile. */
    bountyMissileTimer: 6,
    /** A physics impulse layered on top of whatever the behaviour itself is doing — an
     * explosion or a landed shot shoving this body off its own line, bled off by friction
     * rather than steered anywhere. See applyKnockback(). */
    knockX: 0,
    knockY: 0,
    /** Spin from the same impulse — a body thrown clear by a real explosion tumbles as it
     * goes, not just slides. `knockSpin` is the accumulated visual angle, `knockSpinRate` its
     * own decaying angular velocity. */
    knockSpin: 0,
    knockSpinRate: 0,
    /** The snake only: how many body segments remain (shrinks tail-first as it's damaged, see
     * damageEnemy()'s own clamp) and how many it started with — 0 means "not yet spawned in",
     * since the real count is set the instant spawnEnemy() actually creates one (see
     * room.js's eliteSpawns processing). */
    snakeSegments: 0,
    snakeTotalSegments: 0,
    /** True once it's the last living thing in the room — see the "snake" behaviour. Read by
     * the renderer for the red enraged tint. */
    snakeEnraged: false,
    /** The snake only: the actual leading point that wanders the room — `e.x/e.y` themselves
     * are the current *tail* position instead (the one hittable point), sampled off this
     * trail a fixed number of points behind the head. */
    snakeHeadX: 0,
    snakeHeadY: 0,
    snakeHeadAngle: 0,
    /** @type {{x:number,y:number}[]} */
    snakeTrail: [],
    /** How many more swarmlings this mothership is still allowed to launch — Infinity for
     *  every ordinary mothership, but set to a real, finite number for Modo Oleadas' own mega
     *  finale (see MEGA_SWARM_BUDGET) so the fight can never turn into a permanent wall of
     *  reinforcements the player has no way to ever punch through to the mega itself. */
    swarmSpawnBudget: Infinity,
  };
}

/** @param {ReturnType<typeof createEnemy>} e */
function resetEnemy(e) {
  e.vx = 0;
  e.vy = 0;
  e.cooldown = 0;
  e.cannonCooldown = 0;
  e.missileCooldown = 0;
  e.stateTime = 0;
  e.state = "";
  e.flash = 0;
  e.aimX = 0;
  e.aimY = 0;
  e.facing = 0;
  e.turretAim = Math.PI / 2;
  e.shield = 0;
  e.shieldFor = 0;
  e.phase = 0;
  e.dashPhase = "";
  e.dashTimer = 0;
  e.dashAimX = 0;
  e.dashAimY = 0;
  e.groupSlot = 0;
  e.groupTotal = 1;
  e.spiralAngle = 0;
  e.turboActive = false;
  e.spinAngle = 0;
  e.temperament = "aggressive";
  e.emboldened = false;
  e.timeSinceHit = 0;
  e.shyTime = 0;
  e.courageThreshold = COURAGE_PATIENCE_MIN;
  e.flankSide = 1;
  e.invadePhase = "formation";
  e.invadeTimer = INVADE_FORMATION_TIME;
  e.burnDps = 0;
  e.burnTime = 0;
  e.poisonDps = 0;
  e.poisonTime = 0;
  e.slow = 1;
  e.slowTime = 0;
  e.frozenTime = 0;
  e.vulnerable = 0;
  e.vulnerableTime = 0;
  e.entering = false;
  e.enterTargetX = 0;
  e.enterTargetY = 0;
  e.despawn = false;
  e.fleeing = false;
  e.canFlee = false;
  e.fleeDirX = 0;
  e.fleeDirY = 0;
  e.shieldTimer = 0;
  e.bountyVoiceFired = false;
  e.bountyFloor = 0;
  e.bountyManeuverTimer = 3;
  e.bountySniperPhase = false;
  e.bountyChainUsed = false;
  e.bountyShieldTimer = 3;
  e.bountyMissileTimer = 6;
  // How much faster than base its missiles reload, set per meeting by spawnBountyHunterShip()
  // in bountyhunter.js — 1 until then, so nothing here divides by zero for any other enemy
  // that happens to share this reset function.
  e.bountyMissileRate = 1;
  e.knockX = 0;
  e.knockY = 0;
  e.knockSpin = 0;
  e.knockSpinRate = 0;
  e.snakeSegments = 0;
  e.snakeTotalSegments = 0;
  e.snakeEnraged = false;
  e.snakeHeadX = 0;
  e.snakeHeadY = 0;
  e.snakeHeadAngle = 0;
  // Reused in place rather than replaced, same reasoning as hitList — recycling a pooled
  // enemy allocates nothing.
  e.snakeTrail.length = 0;
  e.swarmSpawnBudget = Infinity;
}

export const enemies = createPool(createEnemy, resetEnemy, 128);

/** @typedef {ReturnType<typeof createEnemy>} Enemy */

/**
 * Spawns an enemy from its data definition.
 * @param {string} id
 * @param {number} x @param {number} y
 * @param {number} [healthScale] floor/room difficulty multiplier
 * @returns {Enemy|null}
 */
export function spawnEnemy(id, x, y, healthScale = 1) {
  const data = ENEMIES_BY_ID.get(id);
  if (!data) {
    // Unknown id: skip the spawn rather than crash the room.
    console.warn(`Unknown enemy id "${id}".`);
    return null;
  }

  emit(EVENTS.ENEMY_SPAWNED, { id });

  const groupTotal = Math.max(1, Math.round(data.groupSize ?? 1));
  const primary = buildEnemy(data, x, y, healthScale, 0, groupTotal);

  // A grouped enemy (currently only the flanker trio) brings its companions in on the same
  // spawn: this is what makes "comes in threes" a data property (`groupSize`) rather than a
  // hardcoded id check, and what lets the door/wave system stay unaware that one slot just
  // became three.
  for (let slot = 1; slot < groupTotal; slot++) {
    // A small jitter so the trio doesn't spawn as three exactly-overlapping bodies; their
    // own spiral behaviour fans them out properly within its first second anyway.
    const jitterAngle = (slot / groupTotal) * Math.PI * 2;
    buildEnemy(
      data,
      x + Math.cos(jitterAngle) * 10,
      y + Math.sin(jitterAngle) * 10,
      healthScale,
      slot,
      groupTotal,
    );
  }

  // An escorted core brings its own escorts in on the same spawn, same idea as groupSize
  // above — the wave/door system stays unaware that one slot became several.
  if (data.escortId && data.escortCount) {
    for (let i = 0; i < data.escortCount; i++) {
      const angle = (i / data.escortCount) * Math.PI * 2;
      spawnEnemy(data.escortId, x + Math.cos(angle) * 60, y + Math.sin(angle) * 60, healthScale);
    }
  }

  // The snake's own segment count, set here rather than left to its first behaviour tick —
  // every spawn path (the floor's guaranteed one, a themed special room, the test menu) goes
  // through this one function, so this is the one place that's guaranteed to run before
  // anything could possibly hit it.
  if (id === "snake" && primary) {
    primary.snakeTotalSegments = SNAKE_SEGMENT_COUNT;
    primary.snakeSegments = SNAKE_SEGMENT_COUNT;
    // health/maxHealth track the *currently exposed segment*, not the whole body — the data
    // entry's own `health` is the combined total, split evenly here, so destroying all five
    // costs exactly that total rather than the total plus four extra refills. Keeping
    // maxHealth per-segment is also what makes the generic damage-reddening read right: the
    // tail reddens as that one segment wears down and resets to full when the next is
    // exposed, instead of the whole snake looking about-to-die from its first break onward.
    primary.maxHealth /= SNAKE_SEGMENT_COUNT;
    primary.health = primary.maxHealth;
    primary.snakeHeadX = primary.x;
    primary.snakeHeadY = primary.y;
  }

  // Modo Oleadas' own mega finale: a real cap on how many swarmlings it can ever call in, not
  // just the shared concurrent-count throttle every mothership already respects (see
  // MOTHERSHIP_SWARMLING_CAP) — that throttle alone still lets it top itself back up forever,
  // which is exactly the permanent wall of reinforcements this exists to rule out. Every other
  // mothership keeps the Infinity default from resetEnemy().
  if (id === "mothershipMega" && primary) {
    primary.swarmSpawnBudget = MEGA_SWARM_BUDGET;
  }

  return primary;
}

/**
 * Builds one enemy entity from its data definition. Factored out of spawnEnemy() so a
 * grouped spawn (see `groupSize`) can build several without duplicating the field mapping.
 * @param {import('../data/enemies.js').EnemyData} data
 * @param {number} x @param {number} y @param {number} healthScale
 * @param {number} groupSlot @param {number} groupTotal
 */
function buildEnemy(data, x, y, healthScale, groupSlot, groupTotal) {
  const e = enemies.spawn();
  e.id = data.id;
  e.behavior = data.behavior;
  e.x = x;
  e.y = y;
  e.prevX = x;
  e.prevY = y;
  e.temperament = pickTemperament(x, y);
  // Same deterministic-hash trick as the temperament, just a different pair of constants, so
  // it stays independent of it rather than always landing on the same side together.
  e.flankSide = Math.sin(x * 39.34 + y * 11.13) >= 0 ? 1 : -1;
  // How long this individual can stay shy before its nerve gives out on its own — a third
  // deterministic hash, independent of the two above, so it is not tied to its temperament
  // or its flanking side. See updateEvasiveCourage() for how a cluster shortens this.
  const patienceHash = Math.abs(Math.sin(x * 5.27 + y * 91.7) * 24634.634);
  e.courageThreshold =
    COURAGE_PATIENCE_MIN + (patienceHash - Math.floor(patienceHash)) * COURAGE_PATIENCE_SPREAD;
  e.maxHealth = data.health * healthScale;
  e.health = e.maxHealth;
  e.speed = data.speed;
  e.contactDamage = data.contactDamage;
  e.size = data.size;
  e.color = data.color;
  e.range = data.range ?? 0;
  e.fireRate = data.fireRate ?? 0;
  e.bulletSpeed = data.bulletSpeed ?? 0;
  e.bulletDamage = data.bulletDamage ?? 0;
  e.telegraph = data.telegraph ?? 0;
  // The player is the only square in the game. An enemy added without a `shape` falls back
  // to pentagon rather than the drawing code's own default, so forgetting to set one cannot
  // silently produce another square.
  e.shape = data.shape ?? "pentagon";
  e.armorArc = data.armorArc ?? 0;
  e.behaviorAtHalf = data.behaviorAtHalf ?? "";
  e.spawns = data.spawns ?? "";
  e.spawnCount = data.spawnCount ?? 0;
  e.auraRadius = data.auraRadius ?? 0;
  e.regenRate = data.regenRate ?? 0;
  e.regenPauseTime = 0;
  e.isEscort = data.isEscort ?? false;
  e.state = "approach";
  // Derived from the spawn point rather than Math.random(), so a seeded run stays
  // byte-for-byte reproducible while a group of orbiters still fans out.
  e.phase = (x * 0.37 + y * 0.11) % (Math.PI * 2);
  e.beatOffset = Math.abs(Math.floor(x + y)) % 3;
  // A second turret is rare — most enemies that shoot mount just the one.
  const turretHash = Math.abs(Math.sin(x * 4.17 + y * 9.53) * 12543.7);
  // The titan always mounts its full double cannon — it is the swarm room's finale, not a
  // roll of the dice.
  e.turretCount =
    TITAN_TIER_MOTHERSHIPS.has(data.id) ? 2 : turretHash - Math.floor(turretHash) < TWIN_TURRET_CHANCE ? 2 : 1;
  // Without this, cooldown's default of 0 would make a fresh replicant clone itself the
  // instant it exists — it needs the same head start every other cooldown-driven behaviour
  // gets explicitly, just set here instead of at first use since "just spawned" and "timer
  // ran out" must not look the same to it.
  if (data.behavior === "replicate") e.cooldown = REPLICATE_INTERVAL;
  if (data.behavior === "summon") e.cooldown = SUMMON_INTERVAL;
  e.groupSlot = groupSlot;
  e.groupTotal = groupTotal;
  // Spiral progress starts slightly staggered per slot too, on top of the angular offset
  // groupSlot already gives the "flank" behaviour — belt and braces against three enemies
  // that spawned close together ever reading as perfectly synchronised.
  e.spiralAngle = groupSlot * 0.15;
  return e;
}

/**
 * Fires one bullet per turret this enemy carries, aimed the same direction — a lone turret
 * fires from the body's own centre, a twin pair fires from either side of it, matching the
 * lateral offset the renderer draws the barrels at.
 * @param {Enemy} e @param {number} dirX @param {number} dirY unit aim direction
 */
function fireEnemyShot(e, dirX, dirY) {
  const lateral = e.turretCount === 2 ? e.size * 0.45 : 0;
  const perpX = -dirY;
  const perpY = dirX;
  const offsets = e.turretCount === 2 ? [-1, 1] : [0];
  for (const side of offsets) {
    fire(
      enemyShots,
      e.x + perpX * lateral * side,
      e.y + perpY * lateral * side,
      dirX * e.bulletSpeed,
      dirY * e.bulletSpeed,
      e.bulletDamage,
      6,
      COLORS.enemyBullet,
      4,
    );
  }
}

/**
 * Behaviour table. Each entry advances one enemy by one fixed step.
 * @type {Record<string, (e: Enemy, target: {x:number,y:number}, dt: number) => void>}
 */
const BEHAVIORS = {
  /** Damage on contact. Movement depends on the individual's temperament — see below. */
  chase(e, target, dt) {
    if (e.temperament === "dodger") {
      dodgerChase(e, target, dt);
    } else if (e.temperament === "evasive") {
      evasiveChase(e, target, dt);
    } else {
      aggressiveChase(e, target, dt);
    }
  },

  /**
   * Never a straight line at the player: aims at a point out to one side of them instead, the
   * offset shrinking as it closes in, so the approach reads as curving around to arrive from
   * behind rather than beelining head-on. `flankSide` is fixed per enemy at spawn, so it
   * commits to one side instead of wavering.
   */
  sidestep(e, target, dt) {
    e.stateTime += dt;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // Evasive holds a band like every other evasive temperament does, backing off outright
    // once the player gets close rather than curving in — otherwise "evasive" only ever
    // showed up as a slightly slower version of the same beeline-with-a-curve everyone else
    // ran, which read as no personality at all. Once its nerve gives out (see
    // updateEvasiveCourage), it charges instead, same as an emboldened chaser does.
    if (e.temperament === "evasive" && !e.emboldened && distance < EVASIVE_NEAR_DISTANCE) {
      const speed = e.speed;
      steerVelocity(e, (-dx / distance) * speed, (-dy / distance) * speed, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = Math.atan2(dy, dx);
      return;
    }
    if (e.temperament === "evasive" && e.emboldened) {
      const speed = e.speed * EVASIVE_CHARGE_MULTIPLIER;
      steerVelocity(e, (dx / distance) * speed, (dy / distance) * speed, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = Math.atan2(dy, dx);
      return;
    }

    const perpX = -dy / distance;
    const perpY = dx / distance;
    // A wide, committed arc out at range, still curving rather than straightening even once
    // close — this is meant to read as trying to get around the player, not a beeline with a
    // wobble on it. An erratic sine layered on top keeps the arc from reading as a single
    // clean circle, so it looks like it is genuinely hunting for an opening rather than
    // orbiting on rails. Aggressive tightens that arc into something much closer to a direct
    // charge, on top of its own speed bonus, so it visibly commits harder than the rest.
    const curve = clamp(distance / 400, 0.35, 1);
    const erratic = Math.sin(e.stateTime * 2.3 + e.phase) * 70;
    const widthMul = e.temperament === "aggressive" ? 0.5 : 1;
    const offset = e.flankSide * 220 * curve * widthMul + erratic;
    const aimX = target.x + perpX * offset;
    const aimY = target.y + perpY * offset;

    const adx = aimX - e.x;
    const ady = aimY - e.y;
    const adist = Math.hypot(adx, ady) || 1;
    steerVelocity(e, (adx / adist) * e.speed, (ady / adist) * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(dy, dx);
  },

  /**
   * Ranged enemies never walk straight at the player. They strafe sideways, close a little,
   * then strafe the other way, which makes them read as something that is aiming at you
   * rather than something that is chasing you, and keeps them hard to line up against.
   *
   * `aimX` holds the strafe direction (+1 or -1) and flips on every cycle.
   */
  keepDistance(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // Radial component: hold the preferred range. Retreat when crowded, close in when out
    // of range, hold the line in between.
    const nearBand = e.range * 0.8;
    let radial = 0;
    if (distance < nearBand) radial = -1;
    else if (distance > e.range) radial = 1;

    // Lateral component: a continuous sway instead of a state machine that snapped between
    // discrete moves — that hard grid-locked feel was the actual complaint. Its frequency is
    // tied to the counted beat, so it visibly speeds up on a faster floor without ever
    // stepping. Each enemy carries its own phase offset so a room full of them sways as a
    // loose group, not as one block.
    const phase = (rhythm.beat / STRAFE_CYCLE_BEATS) * TAU + e.beatOffset * (TAU / 3);
    const lateral = Math.sin(phase);

    let moveX = (dx / distance) * radial + (-dy / distance) * lateral;
    let moveY = (dy / distance) * radial + (dx / distance) * lateral;
    // Normalise so having both components pointing the same way this instant never reads as
    // a burst of extra speed.
    const moveLength = Math.hypot(moveX, moveY) || 1;
    moveX /= moveLength;
    moveY /= moveLength;

    steerVelocity(e, moveX * e.speed, moveY * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(dy, dx);

    // Shots land on the beat too: the cadence is rounded to whole beats, so a volley is a
    // note rather than something that happens to overlap one.
    e.cooldown -= dt;
    if (e.cooldown <= 0 && e.fireRate > 0) {
      e.cooldown = quantiseToBeats(1 / e.fireRate);
      fireEnemyShot(e, dx / distance, dy / distance);
    }
  },

  /**
   * The bounty hunter's own fight — a duel with a repertoire, not a top-down blob that drifts
   * toward the player. Between shots it holds its usual orbit, but every few seconds it picks
   * a real manoeuvre off the player's own range: too close and it barrel-rolls sideways clear
   * (a short, telegraphed dash perpendicular to the player — the generic dash overlay every
   * archetype can use, see the DASH_* constants below), far enough out and it charges straight
   * through instead (the same dash, aimed at the player). Floor 5 only, past the halfway mark
   * of its health, it drops both manoeuvres for a sniper phase instead: holds its orbit,
   * periodically stopping dead to line up one heavy charged shot.
   *
   * Fights to an actual death only on floor 5 (canFlee false there). On floors 1 and 3, a
   * floor-specific low-health threshold instead raises the same bullet-bouncing shield every
   * other shielded enemy carries, so it genuinely cannot be finished off from here, and after
   * a couple of seconds breaks off into a straight hyperspace climb out the top of the grid —
   * its own death line playing the instant the shield goes up, not at the moment it actually
   * leaves. Floor 5's own line just fires early, a beat before the real kill.
   */
  bountyHunter(e, target, dt) {
    if (e.state === "fleeing") {
      // A hyperspace climb, not a dash away from the player — straight up and out the top of
      // the grid, same direction every time. The renderer's own off-grid clip (see scene.js)
      // is what actually hides it once it crosses arena.top, the same way it hides on the way
      // in — there is nothing extra to do here for that.
      // A real interstellar bolt for it, not just a brisk retreat — much faster than its own
      // ordinary top speed.
      e.fleeing = true;
      e.vx = 0;
      e.vy = -e.speed * 6.5;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = -Math.PI / 2;
      if (e.y < arena.top - 90) e.despawn = true;
      return;
    }

    // The sniper phase's own charge-up: held completely still while it lines up the shot,
    // reusing the bomber's own "priming" telegraph (a swelling ring) so the tell is already a
    // familiar contract rather than a new one the player has to learn mid-duel.
    if (e.bountySniperPhase && e.state === "priming") {
      e.stateTime += dt;
      e.vx = 0;
      e.vy = 0;
      e.facing = Math.atan2(target.y - e.y, target.x - e.x);
      if (e.stateTime >= e.telegraph) {
        e.state = "";
        const dx = target.x - e.x;
        const dy = target.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        const baseDamage = e.bulletDamage;
        e.bulletDamage = baseDamage * BOUNTY_SNIPER_DAMAGE_MULT;
        fireEnemyShot(e, dx / dist, dy / dist);
        e.bulletDamage = baseDamage;
        e.bountyManeuverTimer = BOUNTY_SNIPER_COOLDOWN;
      }
      return;
    }

    // The chain tug-of-war: it holds dead still — the chain itself is what's doing the work,
    // not its own engines — and just faces the player the whole time. Every actual bit of the
    // pull physics (the tension value, the pull force on the player, winning or losing it)
    // lives in updateBountyEncounter() in run.js instead, since that's the one place with
    // access to the player's own input and the room-transition machinery a loss needs.
    if (e.state === "chaining") {
      e.vx = 0;
      e.vy = 0;
      e.facing = Math.atan2(target.y - e.y, target.x - e.x);
      return;
    }

    // Anchored to the player, not wandering off on its own: a true circle at its own preferred
    // range, centred on wherever the player actually is right now, eased rather than snapped
    // so the orbit itself still reads as smooth.
    const margin = e.size + 40;
    const orbitAngle = e.stateTime * 0.6 + e.phase;
    const wantedX = clamp(
      target.x + Math.cos(orbitAngle) * e.range,
      arena.left + margin,
      arena.right - margin,
    );
    const wantedY = clamp(
      target.y + Math.sin(orbitAngle) * e.range,
      arena.top + margin,
      arena.bottom - margin,
    );
    e.stateTime += dt;
    const prevX = e.x;
    const prevY = e.y;
    e.x += (wantedX - e.x) * Math.min(1, dt * 1.8);
    e.y += (wantedY - e.y) * Math.min(1, dt * 1.8);
    e.vx = (e.x - prevX) / dt;
    e.vy = (e.y - prevY) / dt;
    // Always aimed at the player, whatever the orbit itself is doing — a locked-on turret
    // circling its target, not a ship banking into its own travel.
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    e.facing = Math.atan2(dy, dx);

    e.cooldown -= dt;
    if (e.cooldown <= 0 && e.fireRate > 0) {
      e.cooldown = quantiseToBeats(1 / e.fireRate);
      fireEnemyShot(e, dx / distance, dy / distance);
    }

    // A shield that flickers on and off at random, one second at a time — the same
    // bullet-bouncing barrier every shielded enemy carries, just cycling rather than a fixed
    // gate the player can time around. Independent of the flee-threshold shield below (that
    // one is permanent for the rest of the encounter; this one is a recurring nuisance the
    // whole fight through).
    e.bountyShieldTimer -= dt;
    if (e.bountyShieldTimer <= 0) {
      if (e.shield > 0) {
        e.shield = 0;
        e.bountyShieldTimer = 2.5 + 2.5 * Math.abs(Math.sin(e.stateTime * 0.47 + e.phase * 1.3));
      } else {
        e.shield = BOUNTY_FLICKER_SHIELD;
        e.bountyShieldTimer = 1;
      }
    }

    // A missile lobbed in at its own random interval, on top of whatever its guns are doing —
    // one more thing to track during the duel rather than a scripted extra attack pattern.
    e.bountyMissileTimer -= dt;
    if (e.bountyMissileTimer <= 0) {
      launchMissileFrom(e.x, e.y, target.x, target.y);
      e.bountyMissileTimer =
        (6 + 4 * Math.abs(Math.sin(e.stateTime * 0.31 + e.phase * 2.1))) / e.bountyMissileRate;
    }

    // Once the shield is up it is genuinely just running — no manoeuvre, no sniper phase, no
    // fresh charge, nothing but holding its own orbit and counting down to the climb-out. This
    // has to sit ahead of every check below, or a manoeuvre already mid-decision could still
    // fire on the very same frame the shield goes up (or any frame after, since this function
    // runs again every frame while shielding — the earlier version let exactly that happen).
    if (e.state === "shielding") {
      e.shieldTimer -= dt;
      if (e.shieldTimer <= 0) {
        e.state = "fleeing";
        e.fleeing = true;
      }
      return;
    }

    // Floor 5 only, once it's actually taken real damage: trades manoeuvres for the sniper
    // phase instead — a one-way switch, same spirit as the phase change every other archetype
    // gets, just triggered by health rather than a fixed script.
    if (!e.canFlee && !e.bountySniperPhase && e.health <= e.maxHealth * BOUNTY_SNIPER_PHASE_AT) {
      e.bountySniperPhase = true;
      e.bountyManeuverTimer = 1.2;
    }

    // Floors 1 and 3 only, once past the halfway mark, and only the one time: it locks a
    // chain onto the player and tries to haul them through a portal instead of continuing the
    // ordinary fight. See updateBountyEncounter() in run.js for the tug itself.
    if (e.canFlee && !e.bountyChainUsed && e.health <= e.maxHealth * BOUNTY_CHAIN_PHASE_AT) {
      e.bountyChainUsed = true;
      e.state = "chaining";
    }

    // The charge/barrel-roll dash pair was pulled entirely — it kept breaking the chain
    // tug-of-war's own distance assumptions (see the "chaining" state below), snapping the
    // hunter somewhere the chain visual and the pull physics hadn't accounted for. All that's
    // left on this timer now is the sniper phase's own charge-up trigger.
    if (e.bountySniperPhase) {
      e.bountyManeuverTimer -= dt;
      if (e.bountyManeuverTimer <= 0) {
        e.state = "priming";
        e.stateTime = 0;
        e.telegraph = BOUNTY_SNIPER_CHARGE_TIME;
      }
    }

    if (e.canFlee && e.health <= e.maxHealth * 0.2) {
      // The shield is the same bullet-bouncing barrier any other shielded enemy carries (see
      // its own check up in damageEnemy()) — genuinely impenetrable now rather than just very
      // high, so there is no burst of damage large enough to burn through it before the
      // climb-out actually starts.
      e.state = "shielding";
      e.shieldTimer = 2;
      e.shield = Infinity;
      e.bountyVoiceFired = true;
      emit(EVENTS.BOUNTY_HUNTER_FLED, { floorIndex: e.bountyFloor });
    } else if (!e.canFlee && !e.bountyVoiceFired && e.health <= e.maxHealth * 0.02) {
      // Floor 5 never flees — this just resets the combat-bark timer a beat before the kill.
      e.bountyVoiceFired = true;
      emit(EVENTS.BOUNTY_HUNTER_DEFEATED, { floorIndex: e.bountyFloor });
    }
  },

  /**
   * Closes in, stops, telegraphs a line, then dashes along it.
   * The wind-up is the contract: the player always gets a readable warning.
   */
  charge(e, target, dt) {
    e.stateTime -= dt;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (e.state === "approach") {
      e.vx = (dx / distance) * e.speed;
      e.vy = (dy / distance) * e.speed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (distance < e.range) {
        e.state = "winding";
        // The wind-up ends on a beat, so the charge fires like a downbeat. Never shorter
        // than the archetype's own telegraph, which is the fairness floor.
        e.stateTime = Math.max(e.telegraph, timeToBeat(1));
        // Lock the aim now: dashing at a live target would be unfair to dodge.
        e.aimX = dx / distance;
        e.aimY = dy / distance;
      }
    } else if (e.state === "winding") {
      e.vx = 0;
      e.vy = 0;
      if (e.stateTime <= 0) {
        e.state = "dashing";
        e.stateTime = 0.45;
      }
    } else if (e.state === "dashing") {
      const dashSpeed = e.speed * 6;
      e.x += e.aimX * dashSpeed * dt;
      e.y += e.aimY * dashSpeed * dt;
      if (e.stateTime <= 0) {
        e.state = "approach";
        e.stateTime = 0;
      }
    }
  },

  /**
   * Closes to point-blank, telegraphs, then detonates. It deals no contact damage: the
   * explosion is the whole threat, and it is always announced.
   */
  bomb(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    if (e.state === "approach") {
      e.vx = (dx / distance) * e.speed;
      e.vy = (dy / distance) * e.speed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (distance < e.range) {
        e.state = "priming";
        e.stateTime = e.telegraph;
      }
    } else if (e.state === "priming") {
      e.vx = 0;
      e.vy = 0;
      e.stateTime -= dt;
      if (e.stateTime <= 0) {
        // Detonation is modelled as a ring of short-lived bullets, so it goes through the
        // same collision path as everything else instead of being a special case.
        const BLAST_RADIUS = 62;
        const shards = 14;
        for (let i = 0; i < shards; i++) {
          const angle = (i / shards) * Math.PI * 2;
          const speed = BLAST_RADIUS / 0.28;
          fire(
            enemyShots,
            e.x,
            e.y,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed,
            e.bulletDamage,
            0.28,
            COLORS.enemyBullet,
            5,
          );
        }
        e.health = 0;
        e.state = "spent";
      }
    }
  },

  /** Fixed emplacement firing a slow fan. Forces the player to move rather than duel it. */
  turret(e, target, dt) {
    e.vx = 0;
    e.vy = 0;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    e.facing = Math.atan2(dy, dx);

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = quantiseToBeats(1 / e.fireRate);

    const SPREAD = 0.34;
    for (let i = -1; i <= 1; i++) {
      const angle = e.facing + i * SPREAD;
      fire(
        enemyShots,
        e.x,
        e.y,
        Math.cos(angle) * e.bulletSpeed,
        Math.sin(angle) * e.bulletSpeed,
        e.bulletDamage,
        6,
        COLORS.enemyBullet,
        4,
      );
    }
  },

  /** Heals nearby allies and runs from the player. Kill it first or fight forever. */
  heal(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // Always retreating, which is what makes it a positioning problem. Steered rather than
    // snapped: the flee direction flips the instant the player crosses to its other side, and
    // an unsteered flip is exactly the hard direction change nothing that flies may make.
    steerVelocity(e, (-dx / distance) * e.speed, (-dy / distance) * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1;

    const HEAL_PER_PULSE = 6;
    const items = enemies.items;
    for (let i = 0; i < enemies.count; i++) {
      const ally = items[i];
      if (ally === e || ally.health >= ally.maxHealth) continue;
      // Healers never heal each other. A pair of them in a corner otherwise sustains each
      // other indefinitely and the room can never be cleared, which is a stalemate rather
      // than a fight. Making them fragile to each other's absence is the whole point:
      // kill the healer first.
      if (ally.behavior === "heal") continue;
      const ax = ally.x - e.x;
      const ay = ally.y - e.y;
      if (ax * ax + ay * ay > e.auraRadius * e.auraRadius) continue;
      ally.health = Math.min(ally.maxHealth, ally.health + HEAL_PER_PULSE);
    }
  },

  /**
   * The flanker trio's approach: never a straight line at the player. Each of the three
   * (`groupSlot` 0, 1, 2 of `groupTotal`) is aimed at its own point spaced evenly around the
   * player, and closes on it along a logarithmic ("golden") spiral — wide and unhurried at
   * first, tightening hard as it commits — so the group reads as surrounding rather than
   * rushing. A short, periodic speed burst is layered on top, offset per slot so the trio's
   * boosts don't all fire together.
   */
  flank(e, target, dt) {
    // Phase one: get to the player's side before committing to anything — no spiral, no
    // closing in, just a direct line to a point out on the flank (`flankSide` fixes left or
    // right per enemy at spawn, so the trio doesn't dither about which side to take). The aim
    // point is recomputed off the player's live position every frame, so a moving player
    // doesn't leave the flanker chasing a stale spot — it only reads as "in position" once it
    // has actually caught up to be beside wherever the player currently is.
    if (e.state !== "closing") {
      const sideAngle = e.flankSide > 0 ? 0 : Math.PI;
      const stagger = (e.groupSlot - (e.groupTotal - 1) / 2) * 26;
      const aimX = target.x + Math.cos(sideAngle) * FLANK_START_RADIUS;
      const aimY = target.y + Math.sin(sideAngle) * FLANK_START_RADIUS + stagger;

      const dx = aimX - e.x;
      const dy = aimY - e.y;
      const distance = Math.hypot(dx, dy) || 1;
      steerVelocity(e, (dx / distance) * e.speed, (dy / distance) * e.speed, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = Math.atan2(target.y - e.y, target.x - e.x);

      // In position: the spiral takes over from here, starting wide from exactly this side.
      if (distance < e.size + 30) {
        e.state = "closing";
        e.spiralAngle = 0;
      }
      return;
    }

    // Phase two: the golden-spiral tightening — wide and unhurried at first, committing hard
    // as it closes — now starting from the side it just earned instead of wherever it spawned.
    e.spiralAngle += dt * FLANK_ANGULAR_SPEED;

    // A logarithmic spiral: radius shrinks exponentially with the angle swept. FLANK_SPIRAL_B
    // is derived from the golden ratio, the constant that gives an actual golden spiral its
    // shape rather than an arbitrary logarithmic curve.
    const radius = FLANK_START_RADIUS * Math.exp(-FLANK_SPIRAL_B * e.spiralAngle);
    const baseAngle = e.flankSide > 0 ? 0 : Math.PI;
    const angle = baseAngle + e.spiralAngle * e.flankSide;

    // Floored so the formula degrades into a direct approach once the spiral has fully
    // closed, rather than asking the enemy to orbit a phantom point forever.
    const aimRadius = Math.max(radius, e.size + 6);
    const desiredX = target.x + Math.cos(angle) * aimRadius;
    const desiredY = target.y + Math.sin(angle) * aimRadius;

    const dx = desiredX - e.x;
    const dy = desiredY - e.y;
    const distance = Math.hypot(dx, dy) || 1;

    // The mini-turbo: a brief burst every so often, staggered per slot.
    const turboPhase = (e.spiralAngle * 0.9 + e.groupSlot * 1.7) % 1.6;
    e.turboActive = turboPhase < 0.22;
    // Three times normal speed during the burst, exactly as asked — and since visual spin
    // below is driven off this same step, the spin triples right along with it for free.
    const turboMultiplier = e.turboActive ? 3 : 1;

    const step = Math.min(distance, e.speed * turboMultiplier * dt);
    e.x += (dx / distance) * step;
    e.y += (dy / distance) * step;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);

    // Visual spin, tied to how fast it is actually moving right now rather than to the
    // spiral's own angular speed — a burst of turbo visibly speeds up the spin too.
    const currentSpeed = step > 0 ? step / dt : 0;
    e.spinAngle += currentSpeed * FLANK_SPIN_PER_UNIT_SPEED * dt;
  },

  /** Circles the player at a fixed radius, shooting inward. Punishes standing still. */
  orbit(e, target, dt) {
    e.phase += dt * 1.1;
    const desiredX = target.x + Math.cos(e.phase) * e.range;
    const desiredY = target.y + Math.sin(e.phase) * e.range;

    const dx = desiredX - e.x;
    const dy = desiredY - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const step = Math.min(distance, e.speed * dt);
    e.x += (dx / distance) * step;
    e.y += (dy / distance) * step;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1 / e.fireRate;

    const tx = target.x - e.x;
    const ty = target.y - e.y;
    const toTarget = Math.hypot(tx, ty) || 1;
    fireEnemyShot(e, tx / toTarget, ty / toTarget);
  },

  /**
   * Projects a shield onto another enemy and hides behind it. The shielded target has to be
   * reached, or the shielder killed first.
   */
  shield(e, target, dt) {
    // Keeps its distance behind the pack rather than leading it.
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const move = distance < e.auraRadius ? -1 : 0.35;
    steerVelocity(e, (dx / distance) * e.speed * move, (dy / distance) * e.speed * move, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;

    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = 1.5;

    const SHIELD_AMOUNT = 18;
    const items = enemies.items;
    for (let i = 0; i < enemies.count; i++) {
      const ally = items[i];
      if (ally === e || ally.shield > 0) continue;
      const ax = ally.x - e.x;
      const ay = ally.y - e.y;
      if (ax * ax + ay * ay > e.auraRadius * e.auraRadius) continue;
      ally.shield = SHIELD_AMOUNT;
      break;
    }
  },

  /**
   * Advances like an ordinary chase, but `facing` is pinned to point straight at the player
   * rather than following the steered heading the way aggressiveChase's does — the frontal
   * cone this unlocks (see damageEnemy's directional-guard check) only means anything if it
   * reliably points away from the player, not wherever momentum happens to carry the body.
   */
  guard(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    steerVelocity(e, (dx / distance) * e.speed, (dy / distance) * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(dy, dx);
  },

  /**
   * A stationary/orbiting hazard, not a melee threat on its own — its actual danger is the
   * slow field it projects (see temporalAuraSlow(), read every frame before the player moves).
   * Movement is just keepDistance's own weave, so it never sits still enough to be a free kill.
   */
  temporalDistort(e, target, dt) {
    BEHAVIORS.keepDistance(e, target, dt);
  },

  /**
   * A tank that leans on its escort drones instead of its own health bar — see the escort
   * damage-reduction check in damageEnemy(). Movement is an ordinary chase; the escorts (data
   * `escortId`/`escortCount`, spawned alongside it) are what actually make it worth avoiding.
   */
  escortedCore(e, target, dt) {
    aggressiveChase(e, target, dt);
  },

  /**
   * Elite invocador: holds its range like a keepDistance shooter instead of closing in, and on
   * its own clock throws off a weaker ally (its data's `spawns` id) rather than reinforcing
   * itself directly — the room gets harder over time even if this one enemy is left alone.
   */
  summon(e, target, dt) {
    BEHAVIORS.keepDistance(e, target, dt);
    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = SUMMON_INTERVAL;
    if (!e.spawns || enemies.count >= MAX_REPLICANTS_ALIVE) return;
    const hash = Math.abs(Math.sin(e.x * 7.91 + e.y * 3.14 + e.stateTime) * 65432.1);
    const angle = (hash - Math.floor(hash)) * Math.PI * 2;
    spawnEnemy(e.spawns, e.x + Math.cos(angle) * e.size * 2.5, e.y + Math.sin(angle) * e.size * 2.5, 1);
  },

  /**
   * Doble amenaza: alternates a keepDistance ranged phase with a full charge-dash phase (the
   * same approach/winding/dashing steps `charge` uses, just namespaced under `chargeX` so the
   * two phases' state strings never collide) — the two threats a player has to answer are
   * never simultaneous, but neither ever lets up on its own.
   */
  dualThreat(e, target, dt) {
    if (e.state === "approach" || e.state === "") {
      e.state = "ranged";
      e.stateTime = 0;
    }

    if (e.state === "ranged") {
      BEHAVIORS.keepDistance(e, target, dt);
      e.stateTime += dt;
      if (e.stateTime > DUAL_THREAT_RANGED_DURATION) {
        e.state = "chargeApproach";
        e.stateTime = 0;
      }
      return;
    }

    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    if (e.state === "chargeApproach") {
      steerVelocity(e, (dx / distance) * e.speed * 1.3, (dy / distance) * e.speed * 1.3, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.stateTime += dt;
      if (distance < e.range * 0.6 || e.stateTime > 2.2) {
        e.state = "chargeWinding";
        e.stateTime = Math.max(e.telegraph, timeToBeat(1));
        e.aimX = dx / distance;
        e.aimY = dy / distance;
      }
    } else if (e.state === "chargeWinding") {
      e.vx = 0;
      e.vy = 0;
      e.stateTime -= dt;
      if (e.stateTime <= 0) {
        e.state = "chargeDashing";
        e.stateTime = 0.45;
      }
    } else if (e.state === "chargeDashing") {
      const dashSpeed = e.speed * 5;
      e.x += e.aimX * dashSpeed * dt;
      e.y += e.aimY * dashSpeed * dt;
      e.stateTime -= dt;
      if (e.stateTime <= 0) {
        e.state = "ranged";
        e.stateTime = 0;
      }
    }
    e.facing = Math.atan2(dy, dx);
  },

  /**
   * Chases normally, but every REPLICATE_INTERVAL seconds it is still alive it throws off a
   * copy of itself at the same health scale it spawned with — so a build too weak to kill it
   * quickly watches the problem multiply instead of just enduring one enemy a little longer.
   * The clone's own timer restarts fresh, so a truly ignored one can compound more than once.
   */
  replicate(e, target, dt) {
    aggressiveChase(e, target, dt);
    e.cooldown -= dt;
    if (e.cooldown > 0) return;
    e.cooldown = REPLICATE_INTERVAL;
    // A hard ceiling on the room's own enemy count already exists in the pool itself; this
    // just keeps a single ignored replicant from being the thing that fills it on its own.
    if (enemies.count >= MAX_REPLICANTS_ALIVE) return;
    const scale = e.maxHealth / Math.max(1, ENEMIES_BY_ID.get(e.id)?.health ?? 1);
    // Same deterministic-hash trick pickTemperament() uses — this file never reaches for
    // Math.random(), so a run replays byte-for-byte from its seed.
    const hash = Math.abs(Math.sin(e.x * 12.9898 + e.y * 78.233) * 43758.5453);
    const angle = Math.atan2(e.vy, e.vx) + Math.PI * (0.5 + (hash - Math.floor(hash)));
    spawnEnemy(e.id, e.x + Math.cos(angle) * e.size * 2.5, e.y + Math.sin(angle) * e.size * 2.5, scale);
  },

  /**
   * A whole brood (see `groupSize`) holding an evenly-spaced ring around the player and
   * spinning it closed together, rather than each one beelining independently — the ring
   * itself is the threat: there is no gap to slip through until it breaks. Once it has
   * tightened all the way in, every member switches to an ordinary individual chase for the
   * final lunge, same as the invader swarm's own formation-then-break structure.
   */
  swarmRing(e, target, dt) {
    if (e.state === "lunging") {
      aggressiveChase(e, target, dt);
      return;
    }
    e.stateTime += dt;
    const closeProgress = Math.min(1, e.stateTime / SWARM_RING_CLOSE_TIME);
    const radius = SWARM_RING_START_RADIUS * (1 - closeProgress) + SWARM_RING_MIN_RADIUS * closeProgress;
    // The whole ring turns together as it tightens, rather than every member holding a fixed
    // bearing — a slowly rotating noose reads as coordinated in a way a static ring does not.
    const angle = (e.groupSlot / e.groupTotal) * TAU + e.stateTime * 0.9;
    const aimX = target.x + Math.cos(angle) * radius;
    const aimY = target.y + Math.sin(angle) * radius;
    const dx = aimX - e.x;
    const dy = aimY - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    steerVelocity(e, (dx / distance) * e.speed, (dy / distance) * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);
    if (closeProgress >= 1) e.state = "lunging";
  },

  /**
   * The 10-unit invader swarm. While in formation it does not attack at all: the whole row
   * sweeps and wobbles across the top of the arena and slowly descends, staying visibly
   * connected — then its shared timer runs out and every member breaks off to chase
   * individually, arriving from spread-out directions instead of as one wall.
   */
  invade(e, target, dt) {
    if (e.invadePhase === "dispersed") {
      aggressiveChase(e, target, dt);
      return;
    }

    e.invadeTimer -= dt;
    e.stateTime += dt;
    if (e.invadeTimer <= 0) {
      e.invadePhase = "dispersed";
      aggressiveChase(e, target, dt);
      return;
    }

    // Every member reads the same two waves off its own stateTime — which all ten started in
    // lockstep at spawn — so the whole row sways and wobbles as a single connected body
    // instead of ten enemies independently seeking their own point.
    const swayX = Math.sin(e.stateTime * INVADE_SWAY_SPEED) * INVADE_SWAY_AMPLITUDE;
    const wobbleX = Math.sin(e.stateTime * INVADE_WOBBLE_SPEED + 1.7) * INVADE_WOBBLE_AMPLITUDE;
    const wobbleY = Math.cos(e.stateTime * INVADE_WOBBLE_SPEED * 0.8) * INVADE_WOBBLE_AMPLITUDE * 0.4;
    const anchorX = arena.left + arena.width / 2 + swayX + wobbleX;
    const anchorY = arena.top + 60 + e.stateTime * INVADE_DESCEND_SPEED + wobbleY;
    const slotX = anchorX + (e.groupSlot - (INVADE_COLS - 1) / 2) * INVADE_COL_SPACING;

    const dx = slotX - e.x;
    const dy = anchorY - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const desiredSpeed = Math.min(distance / dt, e.speed * 1.4);
    // The formation's own target point wobbles every frame, so without a turn-rate cap here
    // this is exactly the sharp direction flip that was the actual complaint — the row itself
    // still sways as one body, but each member now banks toward its slot instead of snapping.
    steerVelocity(e, (dx / distance) * desiredSpeed, (dy / distance) * desiredSpeed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);
  },

  /**
   * The eater: hunts loose gold instead of the player. It beelines for the nearest coin and
   * eats it on contact — a real economic threat, not just another body to shoot through —
   * and only turns on the player directly once there is no gold left worth chasing.
   */
  scavenge(e, target, dt) {
    const gold = nearestGoldPickup(e);
    if (!gold) {
      aggressiveChase(e, target, dt);
      return;
    }

    const dx = gold.x - e.x;
    const dy = gold.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    if (distance < e.size + 10) {
      eatPickup(gold.index);
      return;
    }

    // Steered: the nearest coin can change from one frame to the next as others are eaten or
    // collected, and snapping onto each new one read as teleporting its heading.
    steerVelocity(e, (dx / distance) * e.speed, (dy / distance) * e.speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(dy, dx);
  },

  /**
   * The sentry: a small tank that hugs whichever wall it is nearest and slides along it,
   * firing homing missiles on its own clock. It never enters the room proper, which is the
   * point — it forces the player to keep tracking the edges instead of only the middle, and
   * its missiles are what actually punish standing still to focus a different target.
   */
  sentry(e, target, dt) {
    const distLeft = e.x - arena.left;
    const distRight = arena.right - e.x;
    const distTop = e.y - arena.top;
    const distBottom = arena.bottom - e.y;
    const minDist = Math.min(distLeft, distRight, distTop, distBottom);
    const margin = e.size + SENTRY_WALL_MARGIN;

    // Snap onto whichever wall is nearest, then slide along it. A per-enemy phase offset
    // keeps a room full of sentries from sliding in lockstep.
    const phase = (rhythm.beat / STRAFE_CYCLE_BEATS) * TAU + e.beatOffset * (TAU / 3);
    const slide = Math.sin(phase) * e.speed * dt;
    if (minDist === distTop || minDist === distBottom) {
      e.y = minDist === distTop ? arena.top + margin : arena.bottom - margin;
      e.x = clamp(e.x + slide, arena.left + margin, arena.right - margin);
    } else {
      e.x = minDist === distLeft ? arena.left + margin : arena.right - margin;
      e.y = clamp(e.y + slide, arena.top + margin, arena.bottom - margin);
    }
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);

    e.cooldown -= dt;
    if (e.cooldown <= 0) {
      e.cooldown = SENTRY_FIRE_INTERVAL;
      launchMissileFrom(e.x, e.y, target.x, target.y);
    }
  },

  /**
   * The mothership: a stationary bulk that hovers near the top wall and never chases —
   * instead it drifts side to side and steadily launches small triangle swarmlings, so the
   * player has to keep clearing what it spawns instead of only watching it. It never fires at
   * the player directly; its own health bar reddening as it takes damage is the only warning
   * it needs, since everything it sends is telegraphed by the swarmling spawns themselves.
   */
  mothership(e, target, dt) {
    // Spawned just inside the top edge, it glides down to its hover point slowly, like a UFO
    // settling into position, rather than simply appearing there already in place. Modo
    // Oleadas' own mega finale doesn't stop there — see MEGA_CENTER_APPROACH_TIME below, it
    // keeps easing further down toward the dead centre of the arena for as long as the fight
    // runs, reading as it steadily closing the distance rather than sitting up top the whole
    // time the way every other mothership does.
    let homeY = arena.top + e.size + MOTHERSHIP_HOVER_Y;
    if (e.id === "mothershipMega") {
      const approach = Math.min(1, e.stateTime / MEGA_CENTER_APPROACH_TIME);
      const centerY = arena.top + arena.height * 0.5;
      homeY = homeY + (centerY - homeY) * approach;
    }
    e.y += (homeY - e.y) * Math.min(1, dt * 0.6);
    // Its own local clock, not the shared musical one: `rhythm.beat` gets hard re-anchored
    // whenever the audio position it's tracking jumps (a loop, a seek, a track switch), and
    // that snap used to show up here as `sin(phase)` flipping sign in one frame — the actual
    // source of the mothership's reported "jump", since a strafe built on a velocity that can
    // reverse instantly reads as a teleport even though the position step itself was small.
    // `stateTime` is otherwise unused by this behaviour, so it's free to serve as that clock.
    e.stateTime += dt;
    const phase = (e.stateTime / (STRAFE_CYCLE_BEATS * 0.6)) * TAU + e.beatOffset * (TAU / 3);
    e.x = clamp(
      e.x + Math.sin(phase) * e.speed * dt,
      arena.left + e.size + 10,
      arena.right - e.size - 10,
    );

    // Badly hurt, its own drifting glide starts breaking down into a shudder — a failing hull
    // rather than a clean strafe. Deterministic, like every other wobble in the game: a faster
    // sine layered on top, scaled by how close to dead it is.
    const hurtRatio = 1 - e.health / e.maxHealth;
    if (hurtRatio > 0.6) {
      const shake = (hurtRatio - 0.6) / 0.4;
      e.x = clamp(
        e.x + Math.sin(e.stateTime * 9 + e.phase) * e.speed * shake * dt,
        arena.left + e.size + 10,
        arena.right - e.size - 10,
      );
      e.y += Math.cos(e.stateTime * 11 + e.phase * 1.6) * e.speed * 0.6 * shake * dt;
    }

    // Never turns to track the player — it always faces straight down into the room, the
    // small side-to-side drift above is the only movement it ever shows. Its mounted
    // cannons do track, though — same model as a shooter's own barrel, just riding a hull
    // that itself never rotates.
    e.facing = Math.PI / 2;
    e.turretAim = Math.atan2(target.y - e.y, target.x - e.x);

    e.cooldown -= dt;
    // A room with more than one mothership active (the 3-ship swarm room) multiplies this
    // rate by however many ships are still alive — without a shared ceiling, a player who
    // falls behind on a weak build faces an unbounded pile-up rather than a hard fight.
    // Every mothership shares the same cap rather than each getting its own budget, so three
    // ships throttle each other down instead of each still pumping out a full rate of their own.
    if (e.cooldown <= 0 && enemies.count < MOTHERSHIP_SWARMLING_CAP && e.swarmSpawnBudget > 0) {
      // The titan pours ships out far faster than any other mothership — it is the swarm
      // room's finale, meant to read as an overwhelming wave, not one more spawner. The
      // cooldown multiplier (rather than the burst size) is what's tuned here, so the total
      // swarmling count moves without changing how any one burst reads. Was cut once already
      // (0.35/0.75); the player still couldn't hold fire on the titan itself through the
      // swarm, so this is a second, independent 25% cut on top of that one.
      const isTitan = TITAN_TIER_MOTHERSHIPS.has(e.id);
      e.cooldown = isTitan ? MOTHERSHIP_SPAWN_INTERVAL * (0.35 / 0.75 / 0.75) : MOTHERSHIP_SPAWN_INTERVAL;
      const launches = isTitan ? 3 : 1;
      // Same health-scale ratio the splitter uses for its children, so a mothership on a
      // later floor sends out swarmlings that are still a real threat.
      const scale = e.maxHealth / Math.max(1, ENEMIES_BY_ID.get(e.id)?.health ?? 1);
      const offset = e.size + 10;
      for (
        let i = 0;
        i < launches && enemies.count < MOTHERSHIP_SWARMLING_CAP && e.swarmSpawnBudget > 0;
        i++
      ) {
        e.phase += 1.7;
        e.swarmSpawnBudget--;
        const angle = e.phase;
        spawnEnemy(
          "swarmling",
          e.x + Math.cos(angle) * offset,
          e.y + Math.sin(angle) * offset,
          scale,
        );
      }
    }

    // Every mothership carries at least one cannon of its own, firing ordinary shots at the
    // player on its own slower, independent cadence — separate from the swarmling spawner
    // above. The titan doubles up: two cannon barrels, and a pair of missile launchers besides.
    const isTitan = TITAN_TIER_MOTHERSHIPS.has(e.id);
    e.cannonCooldown -= dt;
    if (e.cannonCooldown <= 0 && e.bulletSpeed > 0) {
      e.cannonCooldown = MOTHERSHIP_CANNON_INTERVAL;
      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const distance = Math.hypot(dx, dy) || 1;
      const dirX = dx / distance;
      const dirY = dy / distance;
      const perpX = -dirY;
      const perpY = dirX;
      const barrels = isTitan ? 2 : 1;
      const lateral = e.size * 0.5;
      for (let i = 0; i < barrels; i++) {
        const side = barrels === 2 ? (i === 0 ? -1 : 1) : 0;
        fire(
          enemyShots,
          e.x + perpX * lateral * side,
          e.y + e.size * 0.6 + perpY * lateral * side,
          dirX * e.bulletSpeed,
          dirY * e.bulletSpeed,
          e.bulletDamage,
          6,
          COLORS.enemyBullet,
          4,
        );
      }
    }

    if (isTitan) {
      e.missileCooldown -= dt;
      if (e.missileCooldown <= 0) {
        e.missileCooldown = MOTHERSHIP_MISSILE_INTERVAL;
        launchMissileFrom(e.x - e.size * 0.5, e.y, target.x, target.y);
        launchMissileFrom(e.x + e.size * 0.5, e.y, target.x, target.y);
      }
    }
  },

  /**
   * The chainer: a fast tugboat that never fires a shot. It doesn't rush straight in — it
   * first pulls back to roughly the opposite side of the arena from its target and just holds
   * there, watching, for a fixed CHAINER_WATCH_TIME beat, then commits to one straight,
   * locked-in charge. Connecting hooks it on,
   * at which point it holds its own `range` as a latch distance and hauls a strong, continuous
   * pull on the target's own knockback layer, the same one an explosion uses — real physics,
   * not a scripted drag. The actual danger is never the chainer itself (light contact damage,
   * no gun at all) — it's that everything *else* in the room gets a much easier hit while its
   * target can barely fight the pull. Breaks off on its own after CHAINER_LATCH_TIME, backs off
   * through a short cooldown, then returns to watching from a fresh distance — a real fight to
   * shake off permanently, not an unbreakable grab.
   */
  chainer(e, target, dt) {
    // The mini deflector fades on its own clock, independent of the state machine below — it
    // can run out mid-watch just as easily as it can survive into the charge.
    if (e.shield > 0) {
      e.shieldFor -= dt;
      if (e.shieldFor <= 0) e.shield = 0;
    }

    if (e.state === "chaining") {
      // Latched on: no shield while it's actually hauling on its target, whatever was left of
      // one from the watch beforehand.
      e.shield = 0;
      e.stateTime -= dt;
      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      e.facing = Math.atan2(dy, dx);

      // Holds its own latch distance rather than crowding all the way in — the chain is what
      // does the pulling, so closing the last few units would just look like ordinary contact.
      const holdError = dist - e.range;
      if (Math.abs(holdError) > 4) {
        const correction = holdError * 4;
        e.x += (dx / dist) * correction * dt;
        e.y += (dy / dist) * correction * dt;
      }
      e.vx = 0;
      e.vy = 0;

      // The chain itself: a real, continuous pull on the target's own knockback layer. Only
      // the actual player carries one — latching onto the ally ship instead (see
      // updateEnemies()'s own closer-of-the-two targeting) still holds and faces correctly,
      // it just has nothing physical to haul on.
      const knockTarget = /** @type {any} */ (target);
      if (typeof knockTarget.knockX === "number") {
        knockTarget.knockX += (-dx / dist) * CHAINER_PULL_FORCE * dt;
        knockTarget.knockY += (-dy / dist) * CHAINER_PULL_FORCE * dt;
      }

      if (e.stateTime <= 0) {
        e.state = "cooldown";
        e.stateTime = CHAINER_COOLDOWN_TIME;
      }
      return;
    }

    if (e.state === "cooldown") {
      e.stateTime -= dt;
      // Backs off during the cooldown so re-latching isn't instant — the same steering its own
      // charge uses, just aimed away.
      const dx = e.x - target.x;
      const dy = e.y - target.y;
      const dist = Math.hypot(dx, dy) || 1;
      steerVelocity(e, (dx / dist) * e.speed, (dy / dist) * e.speed, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = Math.atan2(target.y - e.y, target.x - e.x);
      if (e.stateTime <= 0) armChainerWatch(e);
      return;
    }

    if (e.state === "charging") {
      // A locked, straight-line throw at wherever the target was the instant it committed —
      // not a homing chase, so a player who breaks line of sight or dodges hard enough can
      // actually make it whiff.
      const dx = e.aimX - e.x;
      const dy = e.aimY - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const chargeSpeed = e.speed * CHAINER_CHARGE_SPEED_MULT;
      e.vx = (dx / dist) * chargeSpeed;
      e.vy = (dy / dist) * chargeSpeed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.facing = Math.atan2(e.vy, e.vx);

      const distToTarget = Math.hypot(target.x - e.x, target.y - e.y);
      if (distToTarget <= e.range + e.size) {
        e.state = "chaining";
        e.stateTime = CHAINER_LATCH_TIME;
        return;
      }
      // Ran the whole length of its own throw without connecting — the charge has a real end,
      // not an infinite beeline, so a dodge is worth something.
      if (dist <= chargeSpeed * dt + 4) armChainerWatch(e);
      return;
    }

    // "" (fresh spawn) or "watching": holds roughly the opposite side of the arena from the
    // target, studying it, rather than announcing itself by charging on sight.
    if (e.state !== "watching") armChainerWatch(e);
    e.stateTime -= dt;
    e.facing = Math.atan2(target.y - e.y, target.x - e.x);

    const margin = e.size + 30;
    const center = arenaCenter();
    const wantedX = clamp(2 * center.x - target.x, arena.left + margin, arena.right - margin);
    const wantedY = clamp(2 * center.y - target.y, arena.top + margin, arena.bottom - margin);
    const dx = wantedX - e.x;
    const dy = wantedY - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    if (dist > 6) {
      steerVelocity(e, (dx / dist) * e.speed, (dy / dist) * e.speed, dt);
      e.x += e.vx * dt;
      e.y += e.vy * dt;
    } else {
      e.vx = 0;
      e.vy = 0;
    }

    if (e.stateTime <= 0) {
      e.state = "charging";
      e.aimX = target.x;
      e.aimY = target.y;
    }
  },

  /**
   * The snake: a small, harmless-looking cousin of floor 5's devourer, with the same "only the
   * tail is ever hittable" rule the boss's serpent uses — enforced here by a custom clamp in
   * damageEnemy() rather than the boss's own multi-part system, since this is one ordinary pool
   * enemy, not a boss with its own units/parts arrays. `e.x/e.y` — and so every generic system
   * that reads them (collision, contact damage, the standard per-enemy render pass) — are kept
   * on the current *tail* position, not the head; the head is tracked separately in
   * `snakeHeadX/Y` and only ever used to lay down the trail the visible body follows. It reads
   * the room emptying out around it rather than caring about the player directly — see
   * `snakeEnraged` below.
   */
  snake(e, target, dt) {
    e.stateTime += dt;
    // Two thresholds, not one: it turns hostile (stops wandering, turns red, comes straight for
    // whoever it's chasing — see the red tint in scene.js) once the room is down to
    // SNAKE_ENRAGE_AT_COUNT things left alive, and only calms back down once the count climbs
    // back up to SNAKE_CALM_AT_COUNT — a real gap between the two, so it can't flicker in and
    // out of enraged every time one more kill nudges the count across a single number. Held
    // off entirely while reinforcements are still queued (see setReinforcementsPending()),
    // same reasoning the old single-threshold version had: a low count that's about to be
    // topped up by the room's own next wave was never really "the room clearing out".
    if (enemies.count <= SNAKE_ENRAGE_AT_COUNT && !reinforcementsPending) {
      e.snakeEnraged = true;
    } else if (enemies.count >= SNAKE_CALM_AT_COUNT) {
      e.snakeEnraged = false;
    }

    if (e.snakeEnraged) {
      const dx = target.x - e.snakeHeadX;
      const dy = target.y - e.snakeHeadY;
      const desired = Math.atan2(dy, dx);
      let diff = desired - e.snakeHeadAngle;
      while (diff > Math.PI) diff -= TAU;
      while (diff < -Math.PI) diff += TAU;
      e.snakeHeadAngle += clamp(diff, -SNAKE_ENRAGED_TURN_RATE * dt, SNAKE_ENRAGED_TURN_RATE * dt);
      e.contactDamage = SNAKE_ENRAGED_CONTACT_DAMAGE;
    } else {
      // Serpentine wander: a slow, deterministic wobble on its own heading, nudged back toward
      // the arena's centre only once it's wandered far enough out — never a snap correction, so
      // the curve itself never reads as artificial.
      e.snakeHeadAngle += Math.sin(e.stateTime * 0.7 + e.phase * 5) * 1.6 * dt;

      const center = arenaCenter();
      const dcx = center.x - e.snakeHeadX;
      const dcy = center.y - e.snakeHeadY;
      const roamRadius = Math.min(arena.width, arena.height) * SNAKE_ROAM_RADIUS_FACTOR;
      if (dcx * dcx + dcy * dcy > roamRadius * roamRadius) {
        const towardCenter = Math.atan2(dcy, dcx);
        let diff = towardCenter - e.snakeHeadAngle;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        e.snakeHeadAngle += clamp(diff, -1.4 * dt, 1.4 * dt);
      }
      e.contactDamage = 0;
    }

    const speed = e.speed * (e.snakeEnraged ? SNAKE_ENRAGED_SPEED_MULT : 1);
    e.snakeHeadX += Math.cos(e.snakeHeadAngle) * speed * dt;
    e.snakeHeadY += Math.sin(e.snakeHeadAngle) * speed * dt;

    // A hard wall, not just the soft roam-radius nudge above: without this the head could
    // still wander past the visible grid, which used to strand the tail — the one hittable
    // ball, since it's what the generic per-enemy confine() clamps — right at the edge while
    // the rest of the body (drawn straight off the trail, uncomforted) carried on past it.
    // Bouncing the head itself off the wall keeps the whole body, tail included, always
    // somewhere the player can actually reach.
    const wallMargin = e.size + 16;
    if (e.snakeHeadX < arena.left + wallMargin) {
      e.snakeHeadX = arena.left + wallMargin;
      e.snakeHeadAngle = Math.PI - e.snakeHeadAngle;
    } else if (e.snakeHeadX > arena.right - wallMargin) {
      e.snakeHeadX = arena.right - wallMargin;
      e.snakeHeadAngle = Math.PI - e.snakeHeadAngle;
    }
    if (e.snakeHeadY < arena.top + wallMargin) {
      e.snakeHeadY = arena.top + wallMargin;
      e.snakeHeadAngle = -e.snakeHeadAngle;
    } else if (e.snakeHeadY > arena.bottom - wallMargin) {
      e.snakeHeadY = arena.bottom - wallMargin;
      e.snakeHeadAngle = -e.snakeHeadAngle;
    }

    // A fresh trail point every single frame — a real recorded path, not a coarse one sampled
    // every few units, which is what let the body freeze between points and then visibly jump
    // to the next one. sampleSnakeTrail() below is what actually turns this into a smooth
    // curve rather than a fixed spacing of the trail itself.
    e.snakeTrail.unshift({ x: e.snakeHeadX, y: e.snakeHeadY });
    if (e.snakeTrail.length > SNAKE_TRAIL_MAX_POINTS) e.snakeTrail.length = SNAKE_TRAIL_MAX_POINTS;

    // The tail — the one point that's actually `e.x/e.y`, and so the one point every other
    // enemy's own body actually collides against (see resolveBodyCollisions() in run.js) —
    // sampled the current segment count behind the head, so it shortens the instant a segment
    // is actually destroyed. Eased toward that sample rather than snapped onto it: a straight
    // overwrite here would silently undo whatever push resolveBodyCollisions gave it last
    // frame the moment another enemy leaned on it, which is exactly what let it sit inside
    // other bodies instead of actually being solid.
    const tailDistance = (e.snakeSegments - 1) * SNAKE_SEGMENT_SPACING;
    const tail = sampleSnakeTrail(e.snakeTrail, tailDistance) ?? { x: e.snakeHeadX, y: e.snakeHeadY };
    const followT = Math.min(1, 14 * dt);
    e.x += (tail.x - e.x) * followT;
    e.y += (tail.y - e.y) * followT;
    e.facing = e.snakeHeadAngle;
  },
};

/**
 * Turns an enemy's current heading toward a desired velocity at a capped angular rate,
 * instead of snapping straight onto it. Every "flying" archetype reads as banking around
 * rather than teleporting its facing, which is what a target that itself darts around (a
 * wobbling swarm, a curving flank) needs to not look broken.
 * @param {Enemy} e @param {number} desiredVX @param {number} desiredVY @param {number} dt
 * @param {number} [turnRate]
 */
function steerVelocity(e, desiredVX, desiredVY, dt, turnRate = FLIGHT_TURN_RATE) {
  const speed = Math.hypot(desiredVX, desiredVY);
  if (speed < 0.001) return;
  const desired = Math.atan2(desiredVY, desiredVX);
  const current = e.vx === 0 && e.vy === 0 ? desired : Math.atan2(e.vy, e.vx);
  let delta = desired - current;
  while (delta > Math.PI) delta -= TAU;
  while (delta < -Math.PI) delta += TAU;
  const maxTurn = turnRate * dt;
  const turned = current + clamp(delta, -maxTurn, maxTurn);
  e.vx = Math.cos(turned) * speed;
  e.vy = Math.sin(turned) * speed;
}

/**
 * Aggressive: straight at the player.
 *
 * `e.speed` already carries this enemy's temperament multiplier — updateEnemies applies it
 * once, for every archetype — so none of the three temperament movers below may apply it a
 * second time. Doing so squared it: an aggressive chaser ran at 1.56x instead of 1.25x and a
 * dodger crawled at 0.56x instead of 0.75x.
 */
function aggressiveChase(e, target, dt) {
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const distance = Math.hypot(dx, dy) || 1;
  const speed = e.speed;
  steerVelocity(e, (dx / distance) * speed, (dy / distance) * speed, dt);
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  // Facing follows the actual (steered) heading, not the raw target direction, so the shape
  // doesn't snap to face a new way faster than the body is actually turning.
  e.facing = Math.atan2(e.vy, e.vx);
}

/** Dodger: slower on approach, but flinches out of the way of nearby incoming player fire. */
function dodgerChase(e, target, dt) {
  const dx = target.x - e.x;
  const dy = target.y - e.y;
  const distance = Math.hypot(dx, dy) || 1;
  let moveX = dx / distance;
  let moveY = dy / distance;

  const dodge = dodgeVector(e);
  const dodging = dodge.x !== 0 || dodge.y !== 0;
  if (dodging) {
    moveX += dodge.x * DODGE_STRENGTH;
    moveY += dodge.y * DODGE_STRENGTH;
    const mag = Math.hypot(moveX, moveY) || 1;
    moveX /= mag;
    moveY /= mag;
  }

  // The burst multiplier is the dodge's own bonus and stacks on top; the temperament's own
  // multiplier is already baked into e.speed by updateEnemies.
  const speed = e.speed * (dodging ? DODGE_BURST_MULTIPLIER : 1);
  // A dodge burst is allowed to snap — that flinch is meant to read as sudden — but the
  // ordinary approach still banks like everything else.
  if (dodging) {
    e.vx = moveX * speed;
    e.vy = moveY * speed;
  } else {
    steerVelocity(e, moveX * speed, moveY * speed, dt);
  }
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  e.facing = Math.atan2(e.vy, e.vx);
}

/**
 * Evasive: holds distance from the player instead of closing it, staying inside the arena —
 * until its nerve gives out (see updateEvasiveCourage), at which point it charges instead,
 * harder than any other temperament does.
 */
function evasiveChase(e, target, dt) {
  if (e.emboldened) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const speed = e.speed * EVASIVE_CHARGE_MULTIPLIER;
    steerVelocity(e, (dx / distance) * speed, (dy / distance) * speed, dt);
    e.x += e.vx * dt;
    e.y += e.vy * dt;
    e.facing = Math.atan2(e.vy, e.vx);
    return;
  }

  const dx = e.x - target.x;
  const dy = e.y - target.y;
  const distance = Math.hypot(dx, dy) || 1;

  let moveX;
  let moveY;
  if (distance < EVASIVE_NEAR_DISTANCE) {
    // The player closed in: back away.
    moveX = dx / distance;
    moveY = dy / distance;
  } else if (distance > EVASIVE_FAR_DISTANCE) {
    // The player backed off: follow back in, at the same shy remove.
    moveX = -dx / distance;
    moveY = -dy / distance;
  } else {
    // Inside the band either way: hold the line, drifting sideways rather than freezing.
    moveX = Math.cos(e.facing + Math.PI / 2) * 0.4;
    moveY = Math.sin(e.facing + Math.PI / 2) * 0.4;
  }

  const speed = e.speed;
  steerVelocity(e, moveX * speed, moveY * speed, dt);
  e.x += e.vx * dt;
  e.y += e.vy * dt;
  // Still faces the player, e.g. for armoured variants that might use this temperament later.
  e.facing = Math.atan2(target.y - e.y, target.x - e.x);
}

/**
 * A weighted repulsion away from any player shot that is actually heading toward this enemy
 * and close enough to matter — not a true trajectory solve, just enough to read as "flinching
 * out of the way" rather than walking straight through incoming fire.
 * @param {Enemy} e
 */
function dodgeVector(e) {
  let ax = 0;
  let ay = 0;
  const items = playerShots.items;
  for (let i = 0; i < playerShots.count; i++) {
    const s = items[i];
    const dx = e.x - s.x;
    const dy = e.y - s.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > DODGE_RADIUS * DODGE_RADIUS || distSq < 1) continue;

    const dist = Math.sqrt(distSq);
    const shotSpeed = Math.hypot(s.vx, s.vy) || 1;
    // How directly the shot's own velocity points at this enemy, in [-1, 1].
    const approach = (s.vx * -dx + s.vy * -dy) / (shotSpeed * dist);
    if (approach <= 0.2) continue;

    const weight = (1 - dist / DODGE_RADIUS) * approach;
    ax += (dx / dist) * weight;
    ay += (dy / dist) * weight;
  }

  // Near death, a dodger is getting hit by exactly the fire it would otherwise be flinching
  // away from, so it triggers this far more often than usual purely as a side effect of
  // taking damage — which read as the enemy suddenly turning timid right before it died. This
  // damps the flinch back down as health drops, rather than letting it spike right when the
  // enemy has the least health left to justify it.
  const critical = e.maxHealth > 0 && e.health / e.maxHealth < 0.3;
  if (critical) {
    ax *= 0.4;
    ay *= 0.4;
  }
  return { x: ax, y: ay };
}

/**
 * Picks a temperament deterministically from the enemy's own spawn point — never
 * Math.random, so replaying the same seed always produces the same mix. Not a uniform split:
 * aggressive and dodger each get a fixed share, evasive gets whatever is left.
 * @param {number} x @param {number} y
 */
function pickTemperament(x, y) {
  const h = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453);
  const frac = h - Math.floor(h);
  if (frac < TEMPERAMENT_WEIGHTS.aggressive) return "aggressive";
  if (frac < TEMPERAMENT_WEIGHTS.aggressive + TEMPERAMENT_WEIGHTS.dodger) return "dodger";
  return "evasive";
}

/** Whether this enemy's evasive branch actually reads `emboldened`. */
function readsCourage(e) {
  return (e.behavior === "chase" || e.behavior === "sidestep") && e.temperament === "evasive";
}

/**
 * Runs every un-emboldened evasive enemy's own patience clock down, faster the more of its
 * own kind are clustered nearby — never a headcount trigger, just a clock that a crowd makes
 * tick faster, so a cluster tends to break at close to the same moment without ever being a
 * synchronised, hard-coded event. Once emboldened it stays that way — courage does not clear
 * as the cluster scatters while charging.
 * @param {number} dt
 */
function updateEvasiveCourage(dt) {
  const items = enemies.items;
  const n = enemies.count;
  const radiusSq = EVASIVE_COURAGE_RADIUS * EVASIVE_COURAGE_RADIUS;

  for (let i = 0; i < n; i++) {
    const e = items[i];
    if (!readsCourage(e) || e.emboldened) continue;

    // Counted rather than collected: this runs for every evasive enemy every frame, and
    // collecting a fresh cluster array each time would just be churn.
    let nearby = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const o = items[j];
      if (!readsCourage(o)) continue;
      const dx = o.x - e.x;
      const dy = o.y - e.y;
      if (dx * dx + dy * dy <= radiusSq) nearby++;
    }

    e.shyTime += dt * (1 + nearby * COURAGE_NEARBY_FACTOR);
    if (e.shyTime >= e.courageThreshold) e.emboldened = true;
  }
}

/**
 * Advances every live enemy.
 * @param {{x:number, y:number}} target
 * @param {number} dt
 */
/** How much a temporal-distortion elite slows the player while they stand in its aura. */
const TEMPORAL_DISTORT_SLOW = 0.55;

/**
 * The player's movement multiplier from every living temporal-distortion elite in range —
 * multiple auras stack multiplicatively, so standing between two is genuinely worse than one.
 * Read before the player moves each step, so it always reflects last frame's enemy positions.
 * @param {number} px @param {number} py
 * @returns {number} 1 with no aura in range, smaller the deeper inside one (or several)
 */
export function temporalAuraSlow(px, py) {
  let slow = 1;
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    if (e.behavior !== "temporalDistort" || e.auraRadius <= 0) continue;
    const dx = px - e.x;
    const dy = py - e.y;
    if (dx * dx + dy * dy > e.auraRadius * e.auraRadius) continue;
    slow *= TEMPORAL_DISTORT_SLOW;
  }
  return slow;
}

/**
 * @param {{x:number,y:number}} target the player, always the default
 * @param {number} dt
 * @param {{x:number,y:number}|null} [altTarget] a second thing worth chasing — right now only
 *   the "Tu novia se une a la batalla" ship (see girlfriend.js). Each enemy independently picks
 *   whichever of the two is actually closer to it this frame, so a room with her active reads
 *   as genuinely splitting its attention rather than the two being one shared blob.
 */
export function updateEnemies(target, dt, altTarget = null) {
  updateEvasiveCourage(dt);
  resolveMothershipBlasts();
  const items = enemies.items;
  for (let i = 0; i < enemies.count; ) {
    const e = items[i];
    e.prevX = e.x;
    e.prevY = e.y;

    tickStatuses(e, dt);

    if (e.entering) {
      // A straight walk from wherever it actually spawned (outside the grid) to its own
      // door's position — no behaviour runs yet, so nothing can fire, dash or aggro before
      // it has actually arrived. Once it crosses that point, its real behaviour takes over
      // exactly as if it had spawned there in the first place.
      const dx = e.enterTargetX - e.x;
      const dy = e.enterTargetY - e.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 6) {
        e.entering = false;
      } else {
        // The turret's own speed is 0 — it never moves again once it's actually in the room,
        // but that same 0 used for this walk-in would mean it never actually got there either:
        // stuck outside the grid forever, `entering` never clearing, so its real turret()
        // behaviour (see enemies.js) never once runs. Floored to a real walking pace here, same
        // as every other enemy's own arrival — it only sits still starting the instant it
        // actually arrives.
        const walkSpeed = Math.max(e.speed, ENTRY_WALK_MIN_SPEED);
        e.vx = (dx / dist) * walkSpeed;
        e.vy = (dy / dist) * walkSpeed;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        e.facing = Math.atan2(dy, dx);
        i++;
        continue;
      }
    }

    e.timeSinceHit += dt;
    if (e.timeSinceHit >= STALL_TELEPORT_TIME && !STALL_TELEPORT_EXEMPT.has(e.behavior)) {
      const center = arenaCenter();
      e.x = center.x;
      e.y = center.y;
      e.prevX = e.x;
      e.prevY = e.y;
      // Counts from zero again rather than staying pinned at the threshold — still untouched
      // 20s after landing at the centre gets another free teleport instead of firing every
      // single frame from here on.
      e.timeSinceHit = 0;
    }

    if (e.dashPhase === "winding") {
      // Held still through its own telegraph — the wind-up is the warning, and a warning
      // that also slides across the floor is not much of one.
      e.vx = 0;
      e.vy = 0;
      e.dashTimer -= dt;
      if (e.dashTimer <= 0) {
        e.dashPhase = "dashing";
        e.dashTimer = DASH_DURATION;
      }
    } else if (e.dashPhase === "dashing") {
      const dashSpeed = DASH_DISTANCE / DASH_DURATION;
      e.vx = e.dashAimX * dashSpeed;
      e.vy = e.dashAimY * dashSpeed;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.dashTimer -= dt;
      if (e.dashTimer <= 0) e.dashPhase = "";
    } else if (e.frozenTime <= 0) {
      const behavior = BEHAVIORS[e.behavior] ?? BEHAVIORS.chase;
      // The sentry and the mothership stay predictable on purpose — a wall-hugging turret or
      // a hovering spawner reading as "aggressive" or "evasive" wouldn't mean anything.
      // Every other basic archetype carries its temperament into whatever it already does.
      const temperamented = e.behavior !== "sentry" && e.behavior !== "mothership";

      // Everything surges slightly on the beat and eases off between them, so the whole
      // room moves with the music rather than only the enemies that were written to.
      // Only speed is scaled, never dt: scaling dt would drag the attack cooldowns along
      // with it and pull the shots back off the grid they were just quantised onto.
      const baseSpeed = e.speed;
      let speed = baseSpeed * (0.86 + 0.42 * rhythm.pulse);
      if (temperamented) speed *= TEMPERAMENT_SPEED[e.temperament] ?? 1;
      e.speed = speed;

      // Whichever of the two is actually closer to this specific enemy right now — every
      // behaviour here only ever reads target.x/y, so handing it a different point is enough
      // to make an enemy chase and fire at her instead, with no per-archetype change needed.
      let effectiveTarget = target;
      if (altTarget) {
        const dPlayer = (target.x - e.x) ** 2 + (target.y - e.y) ** 2;
        const dAlt = (altTarget.x - e.x) ** 2 + (altTarget.y - e.y) ** 2;
        if (dAlt < dPlayer) effectiveTarget = altTarget;
      }

      // Chill scales the step, so a slowed enemy covers less ground without its logic
      // needing to know anything about status effects.
      behavior(e, effectiveTarget, dt * e.slow);
      e.speed = baseSpeed;

      // A dodger's flinch away from incoming fire layers on top of whatever its own
      // behaviour already did, for every archetype except "chase" (which already handles the
      // dodge internally, since it has to blend it into a single movement direction).
      if (temperamented && e.temperament === "dodger" && e.behavior !== "chase") {
        const dodge = dodgeVector(e);
        if (dodge.x !== 0 || dodge.y !== 0) {
          e.x += dodge.x * DODGE_STRENGTH * baseSpeed * dt;
          e.y += dodge.y * DODGE_STRENGTH * baseSpeed * dt;
        }
      }
    }

    // Knockback from an explosion or a landed shot: an independent drift added on top of
    // whatever the behaviour above already decided, so it never has to know physics exists.
    // Friction bleeds it off over a fraction of a second rather than it persisting forever.
    if (e.knockX !== 0 || e.knockY !== 0) {
      e.x += e.knockX * dt;
      e.y += e.knockY * dt;
      const decay = Math.max(0, 1 - KNOCKBACK_FRICTION * dt);
      e.knockX *= decay;
      e.knockY *= decay;
      if (Math.abs(e.knockX) < 2) e.knockX = 0;
      if (Math.abs(e.knockY) < 2) e.knockY = 0;
    }
    if (e.knockSpinRate !== 0) {
      e.knockSpin += e.knockSpinRate * dt;
      const spinDecay = Math.max(0, 1 - KNOCKBACK_FRICTION * dt);
      e.knockSpinRate *= spinDecay;
      if (Math.abs(e.knockSpinRate) < 0.05) e.knockSpinRate = 0;
    }

    // A behaviour can quietly remove itself without dying — the bounty hunter fleeing rather
    // than being destroyed, on the floors it survives. No death path, no loot, no kill credit:
    // it simply isn't here any more.
    if (e.despawn) {
      enemies.release(i);
      continue;
    }

    // A behaviour can end its own life, as the bomber does when it detonates. Reaping here
    // means self-destruction still runs the normal death path, splits included.
    if (e.health <= 0) {
      onEnemyDeath(e);
      enemies.release(i);
      continue;
    }

    // Nothing may leave the arena, whatever its behaviour did — except something actively
    // fleeing, which is deliberately trying to get past it.
    if (!e.fleeing) confine(e, e.size);
    if (e.flash > 0) e.flash = Math.max(0, e.flash - dt);
    i++;
  }
  separate();
}

/**
 * Nudges overlapping enemies apart so a pack does not collapse into one square.
 * O(n²) but n is bounded by the room budget, and it runs on plain numbers.
 */
function separate() {
  const items = enemies.items;
  const count = enemies.count;
  for (let i = 0; i < count; i++) {
    const a = items[i];
    for (let j = i + 1; j < count; j++) {
      const b = items[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const minDistance = a.size + b.size;
      let distanceSq = dx * dx + dy * dy;
      if (distanceSq >= minDistance * minDistance) continue;

      // Exactly coincident entities used to be skipped, which let two stationary enemies
      // stack into one and stay there forever. Nudge them apart deterministically instead.
      if (distanceSq === 0) {
        dx = (i % 2 === 0 ? 1 : -1) * 0.5;
        dy = (j % 2 === 0 ? 1 : -1) * 0.5;
        distanceSq = dx * dx + dy * dy;
      }

      const distance = Math.sqrt(distanceSq);
      const nx = dx / distance;
      const ny = dy / distance;
      // The mothership is anchored against everything else, not merely large: its own
      // position advances by a tiny fraction of the distance to its hover point each frame,
      // so any outside push here was never smoothed away and instead showed up as a visible
      // jump every time a spawned swarmling clipped it. It absorbs none of that push; the
      // swarmling takes all of it. Two motherships against each other are the one exception —
      // neither can out-anchor the other, so without splitting the push between them here (the
      // normal case below) a 3-ship swarm room could park two ships on top of one another
      // forever.
      const aFixed = a.behavior === "mothership";
      const bFixed = b.behavior === "mothership";
      const bothFixed = aFixed && bFixed;
      const push = (minDistance - distance) / (aFixed !== bFixed ? 1 : 2);
      if (!aFixed || bothFixed) {
        a.x -= nx * push;
        a.y -= ny * push;
        confine(a, a.size);
      }
      if (!bFixed || bothFixed) {
        b.x += nx * push;
        b.y += ny * push;
        confine(b, b.size);
      }
    }
  }
}

/**
 * Applies damage to an enemy and releases it if it dies.
 * @param {number} index index into the pool
 * @param {number} amount
 * @param {boolean} [crit]
 * @returns {boolean} whether the enemy died
 */
/** How fast a knockback impulse bleeds off — high enough that it reads as a shove, not a
 *  sustained push. */
const KNOCKBACK_FRICTION = 8;

/**
 * Shoves one enemy off its own line — a landed shot deflecting it slightly, a strong explosion
 * throwing it clear. Purely additive on top of whatever its behaviour does that same frame
 * (see updateEnemies()'s own knockback step), so nothing about a behaviour has to change to
 * support this.
 * @param {number} index @param {number} dirX @param {number} dirY unit direction to push along
 * @param {number} strength
 */
export function applyKnockback(index, dirX, dirY, strength) {
  const e = enemies.items[index];
  e.knockX += dirX * strength;
  e.knockY += dirY * strength;
  // Thrown clear, not just shoved — a real explosion sets it tumbling too. Spin direction
  // comes from the impulse's own horizontal component, so a blast pushing it rightward spins
  // it the opposite way from one pushing it left, rather than everything always tumbling the
  // same direction regardless of where the hit actually came from.
  e.knockSpinRate += -dirX * strength * 0.03;
}

export function damageEnemy(index, amount, crit = false, fromX = 0, fromY = 0, finisher = false) {
  const e = enemies.items[index];

  // Any real hit resets the stall-teleport clock — see STALL_TELEPORT_TIME's own doc.
  e.timeSinceHit = 0;

  // A shy (evasive) enemy's nerve breaks the instant it actually takes a hit, not just once
  // its own patience clock runs out (see updateEvasiveCourage()) — getting shot at is a much
  // more direct reason to stop being cautious than a timer no one on screen can see ticking.
  if (e.temperament === "evasive" && !e.emboldened) e.emboldened = true;

  // Frontal armour: a hit arriving inside the armoured arc is mostly absorbed, which is
  // what turns the tank into a positioning problem rather than a health sponge.
  let incoming = amount;
  if (e.armorArc > 0) {
    // The shot's own direction of travel, compared against where the enemy is facing.
    const incomingAngle = Math.atan2(e.y - fromY, e.x - fromX);
    if (angleDelta(incomingAngle, e.facing) < e.armorArc) incoming *= 0.15;
  }

  // Directional guard: a guardian standing between the shooter and this target — this target
  // sitting roughly in the guardian's own shadow, cone-wise — soaks most of the hit instead.
  // Checked against every living guardian in the room, not just one, so a pack with two of
  // them covering different angles is genuinely harder to punch through than either alone.
  for (let i = 0; i < enemies.count; i++) {
    const guard = enemies.items[i];
    if (guard === e || guard.behavior !== "guard") continue;
    const gx = e.x - guard.x;
    const gy = e.y - guard.y;
    if (gx * gx + gy * gy > guard.auraRadius * guard.auraRadius) continue;
    const towardTarget = Math.atan2(gy, gx);
    const towardShooter = Math.atan2(fromY - guard.y, fromX - guard.x);
    // The target counts as shielded when it sits on the far side of the guardian from the
    // shooter — i.e. roughly opposite the direction the shot actually came from.
    if (angleDelta(towardTarget, towardShooter + Math.PI) < guard.armorArc) {
      incoming *= 0.3;
      break;
    }
  }

  // Nucleo escoltado: soaks most of a hit while at least one of its escorts is still alive and
  // close enough to be the one doing the shielding, not just anywhere in the room.
  if (e.behavior === "escortedCore") {
    for (let i = 0; i < enemies.count; i++) {
      const other = enemies.items[i];
      if (!other.isEscort) continue;
      const dx = other.x - e.x;
      const dy = other.y - e.y;
      if (dx * dx + dy * dy <= ESCORT_PROTECT_RADIUS * ESCORT_PROTECT_RADIUS) {
        incoming *= ESCORT_DAMAGE_REDUCTION;
        break;
      }
    }
  }

  // Acid makes the target take more from every source, applied after armour so it is a
  // genuine answer to armoured enemies rather than a flat multiplier on nothing.
  if (e.vulnerable > 0) incoming *= 1 + e.vulnerable;

  // Shields granted by a shielder soak damage before health does.
  if (e.shield > 0) {
    const absorbed = Math.min(e.shield, incoming);
    e.shield -= absorbed;
    incoming -= absorbed;
  }

  e.health -= incoming;
  protectFleeingBountyHunter(e);

  // The snake's own tail-only rule: a killing blow on the current tail doesn't actually kill
  // the whole thing while segments remain — it destroys that one segment and moves the
  // exposed point one further up the body, refilling health by exactly one segment's share
  // each time. A single very strong hit can still eat through more than one segment in the
  // same blow — the `while` carries the overflow forward rather than capping it at one.
  if (e.behavior === "snake" && e.snakeTotalSegments > 0) {
    // maxHealth is one segment's own share, not the whole body's (see spawnEnemy) — so a
    // refill of exactly maxHealth is what exposing the next segment costs.
    while (e.health <= 0 && e.snakeSegments > 1) {
      e.snakeSegments--;
      e.health += e.maxHealth;
    }
  }

  e.flash = 0.06;
  // Regenerativo: any real hit resets its own cooldown, so a player who can't keep up their
  // dps never gets to out-heal it, but a hit-and-run playstyle still lets it recover.
  if (e.regenRate > 0) e.regenPauseTime = REGEN_PAUSE_AFTER_HIT;
  emit(EVENTS.HIT, { enemy: e, amount: incoming, crit, fromX, fromY });

  // A one-way phase change, the instant health first crosses half — reset the state fields
  // the old behaviour owned so the new one starts clean rather than inheriting a stale
  // telegraph or formation slot from whatever it was doing a moment ago.
  if (e.behaviorAtHalf && e.health > 0 && e.health <= e.maxHealth * 0.5) {
    e.behavior = e.behaviorAtHalf;
    e.behaviorAtHalf = "";
    // "approach" is what every behaviour that reads `state` treats as its own fresh-start
    // value (see buildEnemy) — resetting to that, not to empty, is what makes the new
    // behaviour actually begin instead of falling through every one of its own state checks.
    e.state = "approach";
    e.stateTime = 0;
  }

  if (e.health <= 0) {
    onEnemyDeath(e, finisher);
    enemies.release(index);
    return true;
  }
  return false;
}

/**
 * Advances damage-over-time and expiring debuffs.
 *
 * Status damage bypasses armour on purpose: it is the answer the player buys for armoured
 * enemies, so routing it through the armour arc would defeat its whole reason to exist.
 * @param {Enemy} e @param {number} dt
 */
/**
 * Before floor 5, the bounty hunter can never actually die — a single overkill hit (or a tick
 * of burn/poison, which lands outside the ordinary hit-damage path entirely — see tickStatuses()
 * below) crossing straight through its own 20% flee threshold in one step must still leave it
 * alive to shield up and escape, never explode. Its own behaviour is what notices the threshold
 * and starts the shield/flee sequence (see the bountyHunter behaviour in the BEHAVIORS table);
 * this only guarantees there is still a ship left for it to run on once that happens. Called
 * from every place enemy health can drop, not just damageEnemy() — a status tick that skipped
 * this the same overkill could still slip through and kill it outright.
 * @param {Enemy} e
 */
function protectFleeingBountyHunter(e) {
  if (e.id === "bountyHunter" && e.canFlee && e.health <= 0) {
    e.health = 1;
  }
}

function tickStatuses(e, dt) {
  if (e.burnTime > 0) {
    e.burnTime -= dt;
    e.health -= e.burnDps * dt;
    e.timeSinceHit = 0;
    if (e.burnTime <= 0) e.burnDps = 0;
    protectFleeingBountyHunter(e);
  }
  if (e.poisonTime > 0) {
    e.poisonTime -= dt;
    e.health -= e.poisonDps * dt;
    e.timeSinceHit = 0;
    if (e.poisonTime <= 0) e.poisonDps = 0;
    protectFleeingBountyHunter(e);
  }
  if (e.slowTime > 0) {
    e.slowTime -= dt;
    if (e.slowTime <= 0) e.slow = 1;
  }
  if (e.frozenTime > 0) e.frozenTime -= dt;
  if (e.vulnerableTime > 0) {
    e.vulnerableTime -= dt;
    if (e.vulnerableTime <= 0) e.vulnerable = 0;
  }
  if (e.regenRate > 0) {
    if (e.regenPauseTime > 0) e.regenPauseTime -= dt;
    else e.health = Math.min(e.maxHealth, e.health + e.regenRate * e.maxHealth * dt);
  }
}

/**
 * Applies the player's on-hit status package to an enemy.
 * @param {Enemy} e
 * @param {import('./abilities.js').Stats} stats
 * @param {() => number} random
 */
export function applyStatuses(e, stats, random) {
  if (stats.burn > 0) {
    // Refreshing rather than stacking keeps the numbers bounded no matter the fire rate.
    e.burnDps = Math.max(e.burnDps, stats.burn);
    e.burnTime = 3;
  }
  if (stats.poison > 0) {
    e.poisonDps = Math.max(e.poisonDps, stats.poison);
    e.poisonTime = 4;
  }
  if (stats.chill > 0) {
    e.slow = Math.min(e.slow, 1 - stats.chill);
    e.slowTime = 2;
  }
  if (stats.freezeChance > 0 && random() < stats.freezeChance) {
    e.frozenTime = Math.max(e.frozenTime, 1.2);
  }
  if (stats.acid > 0) {
    e.vulnerable = Math.max(e.vulnerable, stats.acid);
    e.vulnerableTime = 4;
  }
}

/**
 * Spreads active statuses from a dying enemy to its neighbours. Powers Wildfire and Plague.
 * @param {Enemy} source @param {number} radius
 */
export function spreadStatuses(source, radius) {
  const items = enemies.items;
  for (let i = 0; i < enemies.count; i++) {
    const other = items[i];
    if (other === source) continue;
    const dx = other.x - source.x;
    const dy = other.y - source.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (source.burnDps > 0 && other.burnDps < source.burnDps) {
      other.burnDps = source.burnDps;
      other.burnTime = 3;
    }
    if (source.poisonDps > 0 && other.poisonDps < source.poisonDps) {
      other.poisonDps = source.poisonDps;
      other.poisonTime = 4;
    }
  }
}

/**
 * Motherships queue their kill-radius here instead of applying it immediately, since death is
 * always discovered mid-iteration over the enemy pool (either `updateEnemies`'s own loop or
 * `damageEnemy`'s caller) and releasing other enemies right then would shift indices out from
 * under whichever loop is currently running. Resolved once per frame, from a clean loop, at
 * the top of `updateEnemies` instead.
 * @type {{x:number, y:number, radius:number}[]}
 */
const pendingMothershipBlasts = [];

/** How far a mothership's death blast reaches, as a multiple of its own radius. */
const MOTHERSHIP_BLAST_RADIUS_SCALE = 4.5;

/** Applies every mothership blast queued since the last frame, killing anything caught in it. */
function resolveMothershipBlasts() {
  if (pendingMothershipBlasts.length === 0) return;
  for (const blast of pendingMothershipBlasts) {
    const radiusSq = blast.radius * blast.radius;
    for (let i = 0; i < enemies.count; ) {
      const e = enemies.items[i];
      const dx = e.x - blast.x;
      const dy = e.y - blast.y;
      if (dx * dx + dy * dy <= radiusSq && damageEnemy(i, e.maxHealth, false, blast.x, blast.y)) {
        continue;
      }
      i++;
    }
  }
  pendingMothershipBlasts.length = 0;
}

/**
 * Death effects that belong to the enemy itself, such as splitting.
 * @param {Enemy} e
 * @param {boolean} [finisher] true when this kill is the one that clears the room — the
 *   presentation layer upgrades the death burst for it, since it is the room's punctuation
 *   mark, not just one more kill in the middle of a wave.
 */
function onEnemyDeath(e, finisher = false) {
  // The body's own velocity and silhouette go out with the event, so the debris can carry the
  // momentum it died with and come apart into pieces of the shape it actually was.
  emit(EVENTS.KILL, {
    x: e.x, y: e.y, color: e.color, size: e.size, id: e.id, finisher,
    vx: e.vx, vy: e.vy, shape: e.shape, facing: e.facing, behavior: e.behavior,
  });

  if (e.behavior === "mothership") {
    // A triple detonation, and death to anything else it takes with it.
    emit(EVENTS.MOTHERSHIP_DEATH, { x: e.x, y: e.y, color: e.color, size: e.size });
    pendingMothershipBlasts.push({ x: e.x, y: e.y, radius: e.size * MOTHERSHIP_BLAST_RADIUS_SCALE });
  }

  if (!e.spawns || e.spawnCount <= 0) return;
  // Children inherit the parent's health scale so a splitter on floor 5 stays dangerous.
  const scale = e.maxHealth / Math.max(1, ENEMIES_BY_ID.get(e.id)?.health ?? 1);
  for (let i = 0; i < e.spawnCount; i++) {
    const angle = (i / e.spawnCount) * Math.PI * 2;
    const offset = e.size + 6;
    spawnEnemy(
      e.spawns,
      e.x + Math.cos(angle) * offset,
      e.y + Math.sin(angle) * offset,
      scale,
    );
  }
}


/**
 * Finds the closest enemy within range. Returns -1 when there is nothing to shoot.
 * @param {number} x @param {number} y @param {number} range
 */
export function findNearestEnemy(x, y, range) {
  const items = enemies.items;
  let best = -1;
  let bestSq = range * range;
  for (let i = 0; i < enemies.count; i++) {
    const dx = items[i].x - x;
    const dy = items[i].y - y;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq < bestSq) {
      bestSq = distanceSq;
      best = i;
    }
  }
  return best;
}

export function clearEnemies() {
  enemies.clear();
}

/* ------------------------------------------------------------------ *
 * The dasher: one enemy at a time (more on deeper floors) blinks across the room in a hard,
 * telegraphed burst, roughly every 5 seconds, snapped onto the beat.
 *
 * Any archetype can be picked — it is an overlay on whatever that enemy already does, not a
 * behaviour of its own — which is what keeps it from needing a dedicated new enemy type.
 * ------------------------------------------------------------------ */

/** Roughly how often a new dash is attempted, before snapping onto the beat grid. */
const DASH_INTERVAL = 5;
/** Seconds of stillness and flash before the dash — the fairness floor every telegraph gets. */
const DASH_TELEGRAPH = 0.4;
/** Seconds the burst itself lasts. */
const DASH_DURATION = 0.16;
/** Logical units covered in one dash. */
const DASH_DISTANCE = 230;
/** How many enemies may be mid-dash at once, indexed by floor - 1. Escalates with depth. */
const DASH_CAPACITY = [1, 1, 2, 2, 3];
/** Angular range, off the direct line to the player, that a dash's aim is rotated by. */
const DASH_ANGLE_MIN = 0.4;
const DASH_ANGLE_MAX = 0.85;

let dasherTimer = DASH_INTERVAL;

/** Resets the dasher scheduler. Call whenever the enemy pool is cleared for a new room. */
export function resetDashers() {
  dasherTimer = DASH_INTERVAL;
}

/**
 * Advances the dash scheduler: tries to start one more dash, on the beat, whenever there is
 * a free slot and something alive and mobile to spend it on.
 * @param {{x:number, y:number}} target
 * @param {number} floorIndex
 * @param {import('../core/rng.js').Rng} rng
 * @param {number} dt
 */
export function updateDashers(target, floorIndex, rng, dt) {
  dasherTimer -= dt;
  if (dasherTimer > 0) return;
  // Always re-scheduled, whether or not a slot was actually free this time, so a full room
  // keeps trying every cycle instead of falling silent.
  dasherTimer = quantiseToBeats(DASH_INTERVAL);

  const capacity = DASH_CAPACITY[clamp(floorIndex, 1, DASH_CAPACITY.length) - 1];
  const items = enemies.items;

  let active = 0;
  for (let i = 0; i < enemies.count; i++) if (items[i].dashPhase) active++;
  if (active >= capacity) return;

  /** @type {any[]} */
  const eligible = [];
  for (let i = 0; i < enemies.count; i++) {
    const e = items[i];
    // Immobile archetypes (turrets) have nothing to gain from a dash that is, by definition,
    // movement, and both the sentry and every mothership stay predictable on purpose — a
    // wall-hugging turret or a hovering UFO suddenly teleport-bursting through the room would
    // break the read either way.
    // The bounty hunter, the chainer and the snake are excluded too — a generic dash would
    // fight the chainer's own state machine (or the bounty's chain-tug) the same way it would
    // yank the snake's own tail position away from wherever its trail actually says it is.
    if (
      !e.dashPhase &&
      e.speed > 0 &&
      e.behavior !== "sentry" &&
      e.behavior !== "mothership" &&
      e.behavior !== "bountyHunter" &&
      e.behavior !== "chainer" &&
      e.behavior !== "snake"
    ) {
      eligible.push(e);
    }
  }
  if (eligible.length === 0) return;

  const chosen = rng.pick(eligible);
  chosen.dashPhase = "winding";
  chosen.dashTimer = DASH_TELEGRAPH;

  // Aim is locked in now, at the wind-up, exactly like the charger's dash: re-aiming
  // mid-burst at a moving target would make it undodgeable.
  //
  // It is deliberately not a beeline at the player. A dead-straight dash reads as "stand
  // anywhere off this one line and you're safe", which is a single trivial dodge, not a
  // threat. Rotating the aim by a random angle off the direct line instead makes it sweep
  // past or alongside the player, so reading the wind-up's line actually matters.
  const dx = target.x - chosen.x;
  const dy = target.y - chosen.y;
  const distance = Math.hypot(dx, dy) || 1;
  const directAngle = Math.atan2(dy, dx);
  const swing = rng.range(DASH_ANGLE_MIN, DASH_ANGLE_MAX) * (rng.chance(0.5) ? 1 : -1);
  const aimAngle = directAngle + swing;
  chosen.dashAimX = Math.cos(aimAngle);
  chosen.dashAimY = Math.sin(aimAngle);
}
