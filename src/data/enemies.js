/**
 * Enemy catalogue. Adding an enemy means adding one object here and nothing else.
 *
 * DATA ONLY: no imports from src/game/. Behaviour is named by a `behavior` key that the
 * enemy system resolves; the data never reaches into the engine.
 *
 * Twelve archetypes, each with a recognisable silhouette and a behaviour that asks the
 * player for something different. None of them is another enemy with more health.
 */

/**
 * @typedef {object} EnemyData
 * @property {string} id
 * @property {string} behavior   key resolved by src/game/enemies.js
 * @property {number} health
 * @property {number} speed      logical units per second
 * @property {number} contactDamage
 * @property {number} size       half-extent in logical units
 * @property {string} color
 * @property {number} [range]        preferred distance for ranged behaviours
 * @property {number} [fireRate]     shots per second
 * @property {number} [bulletSpeed]
 * @property {number} [bulletDamage]
 * @property {number} [telegraph]    seconds of wind-up before a dangerous move
 * @property {string} [shape]        'triangle' | 'diamond' | 'pentagon' | 'hexagon' | 'cross' | 'maw' | 'ufo'
 *   The player is the only square in the game — every enemy shape is deliberately something
 *   else, so the silhouette alone always says "not you" before colour or size do.
 * @property {number} [armorArc]     frontal armour half-angle in radians; hits inside it are reduced
 * @property {string} [spawns]       enemy id produced on death or over time
 * @property {number} [spawnCount]
 * @property {number} [auraRadius]   healing or shielding reach
 * @property {number} [groupSize]    spawns this many together as a coordinated unit, sharing
 *   evenly-spaced slots around the player (see the "flank" behaviour); omitted or 1 for a
 *   normal solo spawn
 * @property {string} [behaviorAtHalf]  once health first drops to half or below, the enemy's
 *   own `behavior` key permanently switches to this one — a one-way phase change, the same
 *   idea a boss's own phases use, applied to an ordinary enemy instead
 * @property {number} [regenRate]    fraction of max health healed per second while unhit
 * @property {boolean} [isEscort]    true for an enemy whose presence shields a nearby
 *   `escortedCore` from most incoming damage — see the escort check in damageEnemy()
 * @property {string} [escortId]     enemy id spawned alongside this one as its escort
 * @property {number} [escortCount]  how many of `escortId` spawn with it
 */

/** @type {EnemyData[]} */
export const ENEMIES = [
  {
    id: "chaser",
    behavior: "sidestep",
    health: 30,
    speed: 62,
    contactDamage: 8,
    size: 8,
    color: "#3d7bff",
    shape: "pentagon",
  },
  {
    id: "darter",
    behavior: "chase",
    health: 16,
    speed: 112,
    contactDamage: 6,
    size: 6,
    color: "#2e5cff",
    shape: "triangle",
  },
  {
    id: "shooter",
    behavior: "keepDistance",
    health: 26,
    speed: 48,
    contactDamage: 5,
    size: 8,
    color: "#5b4dff",
    range: 190,
    fireRate: 0.8,
    bulletSpeed: 175,
    bulletDamage: 7,
    shape: "diamond",
  },
  {
    id: "charger",
    behavior: "charge",
    health: 46,
    speed: 44,
    contactDamage: 14,
    size: 10,
    color: "#ff3dcf",
    range: 260,
    telegraph: 0.75,
    shape: "triangle",
  },
  {
    id: "bomber",
    behavior: "bomb",
    health: 22,
    speed: 74,
    contactDamage: 0,
    size: 9,
    color: "#c91fb0",
    range: 46,
    telegraph: 0.7,
    bulletDamage: 26,
    shape: "diamond",
  },
  {
    id: "tank",
    behavior: "chase",
    health: 130,
    speed: 30,
    contactDamage: 16,
    size: 14,
    color: "#1c3fae",
    // Frontal armour: shots landing within this arc of its facing are heavily reduced,
    // so the player has to go around it instead of standing still and holding a line.
    armorArc: Math.PI / 2.2,
    shape: "hexagon",
  },
  {
    id: "splitter",
    behavior: "chase",
    health: 40,
    speed: 52,
    contactDamage: 9,
    size: 12,
    color: "#5a8fff",
    spawns: "splitterling",
    spawnCount: 2,
    shape: "diamond",
  },
  {
    id: "splitterling",
    behavior: "chase",
    health: 14,
    speed: 84,
    contactDamage: 5,
    size: 6,
    color: "#82aeff",
    shape: "diamond",
  },
  {
    id: "turret",
    behavior: "turret",
    health: 54,
    speed: 0,
    contactDamage: 6,
    size: 11,
    color: "#4636e0",
    fireRate: 0.5,
    bulletSpeed: 150,
    bulletDamage: 6,
    shape: "cross",
  },
  {
    id: "healer",
    behavior: "heal",
    health: 34,
    speed: 66,
    contactDamage: 4,
    size: 9,
    color: "#8f7bff",
    auraRadius: 105,
    shape: "pentagon",
  },
  {
    id: "swarmling",
    behavior: "chase",
    health: 6,
    speed: 128,
    contactDamage: 4,
    size: 4,
    color: "#4a6cff",
    shape: "triangle",
  },
  {
    // The swarm boss's own spawn: mechanically a swarmling, but gold and winged so the hive
    // pouring out of a paper nest reads as bees rather than as the same blue chaff every
    // mothership in the game also throws. Kept as its own archetype rather than recolouring
    // swarmling, which the motherships still use and which belongs to the blue family.
    id: "wasp",
    behavior: "chase",
    health: 6,
    speed: 128,
    contactDamage: 4,
    size: 5,
    color: "#ffc23d",
    shape: "bee",
  },
  {
    id: "orbiter",
    behavior: "orbit",
    health: 28,
    speed: 96,
    contactDamage: 7,
    size: 7,
    color: "#7a6bff",
    range: 130,
    fireRate: 0.55,
    bulletSpeed: 165,
    bulletDamage: 6,
    shape: "hexagon",
  },
  {
    id: "invader",
    behavior: "invade",
    health: 8,
    speed: 95,
    contactDamage: 5,
    size: 5,
    color: "#ff6a1a",
    shape: "triangle",
    groupSize: 10,
  },
  {
    id: "eater",
    behavior: "scavenge",
    health: 24,
    speed: 84,
    contactDamage: 7,
    size: 9,
    color: "#d926b0",
    shape: "maw",
  },
  {
    id: "sentry",
    behavior: "sentry",
    health: 60,
    speed: 46,
    contactDamage: 10,
    size: 11,
    color: "#6153f0",
    shape: "hexagon",
  },
  {
    id: "mothershipMini",
    behavior: "mothership",
    health: 140,
    speed: 30,
    contactDamage: 12,
    size: 22,
    color: "#2e5cff",
    shape: "ufo",
    bulletSpeed: 150,
    bulletDamage: 6,
  },
  {
    id: "mothership",
    behavior: "mothership",
    health: 480,
    speed: 24,
    contactDamage: 16,
    size: 34,
    color: "#1c3fae",
    shape: "ufo",
    bulletSpeed: 160,
    bulletDamage: 8,
  },
  {
    // The mothership swarm room's finale: arrives from hyperspace once its three minis are
    // down, sized to fill the screen's width, and pours out swarmlings far faster than any
    // other mothership — see enemies.js's mothership() behaviour for the id-gated tuning.
    id: "mothershipTitan",
    behavior: "mothership",
    health: 2600,
    speed: 16,
    contactDamage: 22,
    size: 72,
    color: "#10245e",
    shape: "ufo",
    bulletSpeed: 170,
    bulletDamage: 10,
  },
  {
    // Modo Oleadas' own true finale — bigger and tougher again than the swarm room's titan,
    // it only ever appears once, at the mode's final wave (see WAVES_MODE_FINAL_WAVE in
    // wavesmode.js), and beating it is Modo Oleadas' actual win condition.
    id: "mothershipMega",
    behavior: "mothership",
    health: 5200,
    speed: 12,
    contactDamage: 30,
    size: 96,
    color: "#081840",
    shape: "ufo",
    bulletSpeed: 180,
    bulletDamage: 13,
  },
  {
    id: "flanker",
    behavior: "flank",
    health: 20,
    speed: 70,
    contactDamage: 6,
    size: 7,
    color: "#ff6be0",
    shape: "pentagon",
    groupSize: 3,
  },
  {
    id: "shielder",
    behavior: "shield",
    health: 38,
    speed: 58,
    contactDamage: 5,
    size: 9,
    color: "#e63dff",
    auraRadius: 95,
    shape: "cross",
  },
  {
    // Faces the player and stays between them and the pack: any ally standing roughly behind
    // it, as seen from wherever the shot came from, takes sharply reduced damage — so a group
    // with a guardian in it has to be flanked, not just focused down from the front.
    id: "guardian",
    behavior: "guard",
    health: 64,
    speed: 40,
    contactDamage: 9,
    size: 12,
    color: "#3dd6e6",
    auraRadius: 90,
    // Half-angle of the cone, behind the guardian as seen from the shooter, that counts as
    // "shielded". Reuses armorArc's field name since it is the exact same kind of number.
    armorArc: Math.PI / 2.6,
    shape: "hexagon",
  },
  {
    // The opposite problem from a splitter: nothing happens to it on death, but leaving it
    // alive too long is what costs you — every few seconds it stands still, it throws off a
    // copy of itself at reduced health, so a slow build watches its own hesitation compound.
    id: "replicant",
    behavior: "replicate",
    health: 22,
    speed: 50,
    contactDamage: 6,
    size: 8,
    color: "#7dffb0",
    shape: "diamond",
  },
  {
    // Always spawns as a full brood (groupSize) that holds a ring around the player and
    // spins it closed together — see the "swarmRing" behaviour. The individual is weak; the
    // formation is the actual threat, which is what tells it apart from a plain swarmling.
    id: "hiveling",
    behavior: "swarmRing",
    health: 7,
    speed: 118,
    contactDamage: 4,
    size: 5,
    color: "#ffd23d",
    shape: "triangle",
    groupSize: 7,
  },
  {
    // Opens as a patient ranged threat, and the instant it is actually hurting — half health
    // — abandons range entirely and charges instead. The read it asks for flips with it: keep
    // your distance early, then suddenly that same distance is the wrong place to be.
    id: "warden",
    behavior: "keepDistance",
    behaviorAtHalf: "charge",
    health: 50,
    speed: 40,
    contactDamage: 12,
    size: 10,
    color: "#ff9d3d",
    range: 220,
    fireRate: 0.6,
    bulletSpeed: 180,
    bulletDamage: 8,
    telegraph: 0.75,
    shape: "pentagon",
  },

  // --- Elites: floor 3+ only, one per elite room, not part of any normal wave pool. ---

  {
    // Doble amenaza: an armed shooter and a melee brawler in the same body, alternating —
    // never lets the player settle into answering just one kind of threat.
    id: "duoElite",
    behavior: "dualThreat",
    // Weighted like the elite room's own mothership (480 base), not like a wave trash mob —
    // this is meant to be the room's featured threat, not one more body in the crowd.
    health: 240,
    speed: 46,
    contactDamage: 14,
    size: 12,
    color: "#ff4d8f",
    range: 200,
    fireRate: 0.8,
    bulletSpeed: 200,
    bulletDamage: 9,
    telegraph: 0.7,
    shape: "hexagon",
  },
  {
    // Elite invocador: keeps its distance and steadily reinforces the room with weak drones
    // instead of fighting directly — left alone, the room only gets harder.
    id: "summonerElite",
    behavior: "summon",
    health: 190,
    speed: 40,
    contactDamage: 6,
    size: 11,
    color: "#b24dff",
    range: 240,
    spawns: "darter",
    shape: "cross",
  },
  {
    // Regenerativo: heals back most of what it takes unless the player keeps the pressure on —
    // a burst-damage build shrugs it off; a slow chip build never actually wins the fight.
    id: "regenElite",
    behavior: "chase",
    health: 190,
    speed: 50,
    contactDamage: 11,
    size: 11,
    color: "#4dffa0",
    regenRate: 0.07,
    shape: "pentagon",
  },
  {
    // Nucleo escoltado: the core itself is soft, but two escort drones orbiting it soak most
    // of any hit that lands while they're alive — kill the escorts first, or waste your shots.
    id: "coreElite",
    behavior: "escortedCore",
    health: 140,
    speed: 34,
    contactDamage: 9,
    size: 13,
    color: "#ffd23d",
    escortId: "escortDrone",
    escortCount: 2,
    shape: "hexagon",
  },
  {
    id: "escortDrone",
    behavior: "keepDistance",
    health: 18,
    speed: 70,
    contactDamage: 5,
    size: 6,
    color: "#ffe27a",
    range: 160,
    fireRate: 0.7,
    bulletSpeed: 190,
    bulletDamage: 6,
    isEscort: true,
    shape: "triangle",
  },
  {
    // Fragmentador: splits into two weaker shards the instant it dies — a kill that isn't
    // actually over, and the shards come out fast enough to punish standing still on the spot.
    id: "fragmenterElite",
    behavior: "chase",
    health: 220,
    speed: 44,
    contactDamage: 10,
    size: 12,
    color: "#ff7a3d",
    spawns: "fragmentShard",
    spawnCount: 2,
    shape: "diamond",
  },
  {
    id: "fragmentShard",
    behavior: "chase",
    health: 14,
    speed: 130,
    contactDamage: 7,
    size: 5,
    color: "#ffab7a",
    shape: "triangle",
  },
  {
    // Distorsion temporal: never a real melee threat on its own — its aura slows the player
    // while they're near it, which is what turns everything else in the room dangerous again.
    id: "temporalElite",
    behavior: "temporalDistort",
    health: 170,
    speed: 36,
    contactDamage: 6,
    size: 12,
    color: "#4dd2ff",
    range: 210,
    fireRate: 0.5,
    bulletSpeed: 170,
    bulletDamage: 7,
    auraRadius: 130,
    shape: "diamond",
  },
  {
    // The bounty hunter: not part of any floor's normal pool — spawned directly by the
    // mid-warp interception event between room 3 and room 4 on floors 1, 3 and 5 (see
    // bountyhunter.js). Base numbers here are the floor 1 encounter; run.js scales health,
    // damage and turret count up for the floor 3 and 5 rematches.
    id: "bountyHunter",
    behavior: "bountyHunter",
    health: 220,
    speed: 50,
    contactDamage: 14,
    size: 20,
    color: "#ffcf1a",
    range: 260,
    fireRate: 1,
    bulletSpeed: 230,
    bulletDamage: 10,
    telegraph: 0.5,
    shape: "triangle",
  },
  {
    // The chainer: a tugboat, not a shooter. It never fires — it closes fast, latches on with
    // its own chain, and hauls hard on whatever it caught, so the real threat is everything
    // else in the room landing hits while the player can barely move. `range` doubles as its
    // latch distance (see the "chainer" behaviour) rather than a fire range. Not part of any
    // floor's normal random pool — see room.js's own concurrent-cap spawn logic for it.
    id: "chainer",
    behavior: "chainer",
    health: 115,
    speed: 240,
    contactDamage: 5,
    size: 13,
    color: "#c9455c",
    range: 46,
    shape: "magnet",
  },
  {
    // The snake: a small cousin of floor 5's own devourer, with the same "only the tail is
    // ever hittable" rule — see the "snake" behaviour and its own custom clamp in
    // damageEnemy() for how that's actually enforced on a single pool entry rather than the
    // boss's own multi-part system. No head, no gun, no interest in the player at all: it
    // just winds around the room. `health` is the combined total across every segment, not
    // any one ball's own share.
    id: "snake",
    behavior: "snake",
    health: 130,
    speed: 130,
    contactDamage: 0,
    size: 12,
    color: "#8a5cff",
    shape: "circle",
  },
];

/** @type {Map<string, EnemyData>} */
export const ENEMIES_BY_ID = new Map(ENEMIES.map((enemy) => [enemy.id, enemy]));
