/**
 * Ability engine.
 *
 * Two rules hold this together, and every bug class in a game like this comes from breaking
 * one of them:
 *
 * 1. **Stats are always rebuilt from zero.** `recalcStats()` starts from the class base,
 *    layers meta upgrades, then replays every acquired ability in acquisition order. Nothing
 *    anywhere else may write to `player.stats`. Accumulating modifiers onto the live value is
 *    what makes a build silently drift into infinite fire rate or negative damage.
 *
 * 2. **The engine never names an ability.** Behaviour comes from `apply()` and from hooks the
 *    ability subscribes to. There is not one `if (ability.id === ...)` in this codebase.
 */

import { on } from "../core/events.js";
import { PLAYER_BASE } from "../data/balance.js";
import { ABILITIES, ABILITIES_BY_ID, RARITY_WEIGHTS } from "../data/abilities.js";
import { CLASSES_BY_ID, HANGAR_WEAPONS_BY_ID } from "../data/meta.js";
import { t } from "../data/texts.js";

/**
 * The complete stat sheet. Every field exists from the start with a neutral value, so an
 * ability never has to guard against `undefined` and the shape stays monomorphic.
 */
export function createStats() {
  return {
    // --- Core ---
    maxHealth: PLAYER_BASE.maxHealth,
    speed: PLAYER_BASE.speed,
    damage: PLAYER_BASE.damage,
    fireRate: PLAYER_BASE.fireRate,
    projectileSpeed: PLAYER_BASE.projectileSpeed,
    range: PLAYER_BASE.range,
    critChance: PLAYER_BASE.critChance,
    critMultiplier: PLAYER_BASE.critMultiplier,
    size: PLAYER_BASE.size,
    projectileSize: 3,

    // --- Shot pattern ---
    /** Shots fired forward per volley. */
    projectiles: 1,
    /** Total spread of the forward fan, in radians. */
    spread: 0,
    /** Extra shots fired backwards, sideways and on the diagonals. */
    backShots: 0,
    sideShots: 0,
    diagonalShots: 0,
    /** Enemies a shot passes through before expiring. */
    pierce: 0,
    /** Wall bounces before expiring. */
    bounce: 0,
    /** 0..1 steering strength toward the nearest enemy. */
    homing: 0,
    /** Shots return to the player instead of expiring. */
    boomerang: false,
    /** Extra volleys fired in quick succession. */
    burst: 0,
    /** A second volley fired after a short delay, at reduced damage. */
    echo: 0,

    // --- Elemental and status ---
    burn: 0,
    poison: 0,
    /** Slow applied on hit, 0..0.8. */
    chill: 0,
    freezeChance: 0,
    chainCount: 0,
    chainDamage: 0,
    /** Below this health fraction, an enemy is executed outright. */
    executeThreshold: 0,
    /** Radius of the explosion left by each hit, 0 for none. */
    explosionRadius: 0,
    explosionDamage: 0,
    /** Contagion: status effects spread to nearby enemies on death. */
    contagion: 0,

    // --- Defence and survival ---
    armor: 0,
    /** 0..0.6 chance to ignore a hit entirely. */
    dodge: 0,
    shieldMax: 0,
    shieldRecharge: 0,
    thorns: 0,
    lifesteal: 0,
    regen: 0,
    revives: 0,
    invulnerability: PLAYER_BASE.invulnerability,
    /** A broken shield releases a damaging burst. */
    shieldBurst: false,
    /** A dodge releases a damaging burst. */
    dodgeBlast: false,

    // --- Utility and economy ---
    magnet: 60,
    goldMultiplier: 1,
    luck: 0,
    rerolls: 0,
    shopDiscount: 0,
    /** Number of choices offered on room clear. */
    choiceCount: 3,
    /** Chance an enemy drops a heal on death. */
    scavenge: 0,
    /** Gold the run opens with, from the Lab's Pocket upgrade. */
    startingGold: 0,
    /** Chance of opening a run with a free random ability. */
    startingGiftChance: 0,
    /** Self-damage per volley, paid by the Unstable class. */
    selfDamage: 0,

    // --- Conditional damage. Each is a multiplier added under its own condition. ---
    /** Grows as health drops. */
    adrenaline: 0,
    /** Grows while moving. */
    momentum: 0,
    /** Grows while standing still. */
    steady: 0,
    /** Bonus at close range. */
    pointBlank: 0,
    /** Bonus at long range. */
    marksman: 0,
    /** Bonus per living enemy in the room. */
    crowdDamage: 0,
    /** Bonus when only one enemy remains. */
    duelist: 0,
    /** Bonus against enemies at full health. */
    firstStrike: 0,
    /** Bonus against enemies below 30% health. */
    finisher: 0,
    /** Fire-rate bonus gained briefly on each kill. */
    rage: 0,
    /** Incoming-damage amplification applied to enemies hit. */
    acid: 0,

    // --- Summons ---
    orbs: 0,
    orbDamage: 0,
    /** Orbit rate multiplier; heavy orbs turn slower. */
    orbSpeed: 1,
    drones: 0,
    turrets: 0,
    /** Bullet-eating guards orbiting close in. */
    interceptors: 0,
    /** Ghost copies that fire alongside the player. */
    clones: 0,
    /** Loot-finding drones — never fight, just widen the effective pickup range. */
    collectors: 0,
    /** Periodic shockwave stacks. */
    nova: 0,
    /** Periodic gravity well stacks. */
    blackHole: 0,
    /** Constant damage aura around the player. */
    auraRadius: 0,
    auraDamage: 0,

    // --- Arsenal: heavy weapons bolted on alongside the main gun ---
    // These deliberately run on their own cadence rather than through fireVolley, so they
    // stack with any weapon transform instead of competing with it for the same trigger.
    /** Rockets launched per salvo, and how hard they hit. */
    rockets: 0,
    rocketDamage: 0,
    rocketRadius: 0,
    /** Multiplier on the gap between salvos. Lower is faster. */
    rocketRate: 1,
    /** Proximity mines dropped in the player's wake. */
    mines: 0,
    mineDamage: 0,
    /** Sustained beam: damage per second, and how wide the lance is. */
    beamDamage: 0,
    beamWidth: 0,
    /** Multiplier on the gap between beam sweeps. Lower is faster. */
    beamRate: 1,
    /** Seconds a beam stays open once it fires. */
    beamTime: 0,
    /** Baliza Orbital: 0 disables it entirely. Multiplier on the gap between marks, same
     *  convention as rocketRate/beamRate above — lower is faster. */
    beaconRate: 0,
    /** Canon Magnetico: how hard and how far its own pull reaches. 0 until the weapon is
     *  actually equipped. */
    pullStrength: 0,
    pullRadius: 0,
    /** Vortice Anclado: how big a well it opens and how long it stays open. 0 until equipped. */
    vortexRadius: 0,
    vortexDuration: 0,
    /** Estrella Fugaz: multiplies how fast the shot grows in size/damage the longer it flies.
     *  1 is the weapon's own base rate; 0 (the default, no weapon equipped) means nothing to
     *  multiply — see updateProjectiles()'s own `p.growing` branch. */
    cometGrowth: 0,

    // --- Panic buttons: limited, condition-triggered, and loud ---
    /** Orbital bombardments held in reserve, spent on dropping below the threshold. */
    bombardCharges: 0,
    /** Health fraction that calls one in. */
    bombardThreshold: 0,
    /** Shells per bombardment. */
    bombardShells: 0,

    // --- Star power: the invulnerable, lethal-to-the-touch window ---
    /** Kills needed to charge one activation. 0 disables it entirely. */
    starKills: 0,
    /** How long an activation lasts. */
    starTime: 0,
    /** Contact damage per second while it is up. */
    starDamage: 0,
    /** Speed multiplier while it is up. */
    starSpeed: 1,

    // --- Deflector: the temporary field that throws enemy fire back ---
    /** Seconds of reflect granted by being hit. */
    reflectOnHit: 0,
    /** Flat chance to reflect any incoming bullet, always on. */
    reflectChance: 0,
    /** Damage multiplier applied to a bullet turned around. */
    reflectDamage: 1,

    // --- Companions: wingmen that show up for part of a room and then leave ---
    companions: 0,
    companionTime: 0,
    companionDamage: 0,

    // --- Field effects ---
    /** Radius of the slow field dragging on nearby enemies, 0 for none. */
    timeWarpRadius: 0,
    /** How much it slows them, 0..0.8. */
    timeWarpStrength: 0,

    // --- Overload: damage banked from hits, released as one detonation ---
    /** Fraction of every hit put in the bank. */
    overload: 0,
    /** Bank size that triggers the release. */
    overloadCap: 0,

    // --- Weapon transform, set by legendary abilities. Only one may be active. ---
    /** '' | 'shotgun' | 'sniper' | 'minigun' | 'laser' | 'railgun' | 'swarm' | 'boomerang' | 'blackhole' */
    weapon: "",

    // --- Chaotic abilities: the "rainbow" pool. Wild, unpredictable, engine-checked by flag
    // rather than folded into an ordinary numeric stat, since each one needs real per-shot or
    // per-event randomness rather than a fixed multiplier. See combat.js/run.js for where each
    // flag is actually read. ---
    /** Every shot's damage is re-rolled between 0.3x and 3x instead of being fixed. */
    chaosDamage: false,
    /** Chance on kill to swap the player's position with a random living enemy's. */
    soulSwapChance: 0,
    /** Chance on kill to spawn a short-lived turret at the kill site. */
    parasiteChance: 0,
    /** Every shot is either double damage or none, 50/50. */
    coinflipDamage: false,
    /** Lose max health every second, in exchange for unbounded damage the longer it runs. */
    generousCurse: false,
    /** On a revive, the entire build is discarded and re-rolled from scratch. */
    randomRebirth: false,
    /** The reward screen offers a 4th, off-pool option: a huge but 1-room-only buff. */
    multiverseChoice: false,
    /** Every 15s, damage/fire-rate/speed/crit multipliers are shuffled between each other. */
    jesterShuffle: false,
    /** Grows both size and damage with this run's total kill count, unbounded. */
    angerGrowth: false,
    /** Consecutive shots are linked by a continuous damage beam between them. */
    constellation: false,
    /** Every 15s the screen blacks out for ~1s; every shot fired during it is a guaranteed crit. */
    eclipseBlackout: false,
    /** Kills orbit the player as collected souls; the 10th detonates them all at once. */
    soulCollector: false,
  };
}

/** @typedef {ReturnType<typeof createStats>} Stats */

/**
 * A systemic, undescribed-on-the-card buff to the two lowest ability rarities — a common pick
 * applies as though it already had 0.4 of a second stack, a rare as though it had 0.25 —
 * specifically to soften the very start of a run, when common/rare is nearly all that is on
 * offer. The bump is proportionally largest at 1 stack and tapers as real stacks pile on, which
 * is exactly the "early game, not the late game" shape the request asked for. Epic and
 * legendary are untouched, and this never rewrites RARITY_COLORS/RARITY_WEIGHTS/desc text —
 * cards still say exactly what one real stack does, this only changes how strong that stack
 * actually is once applied.
 * @type {Record<string, number>}
 */
const EARLY_GAME_BUFF = { common: 0.4, rare: 0.25 };

/** How much each point away from the neutral middle (3) is worth, per Energy Systems stat —
 *  see applyHangarEnergy() below. Shield reads differently: it has no "neutral" to deviate
 *  from, every point spent there is pure gain from a true zero. */
const HANGAR_DAMAGE_PER_POINT = 0.08;
const HANGAR_FIRE_RATE_PER_POINT = 0.06;
const HANGAR_SPEED_PER_POINT = 0.05;
const HANGAR_SHIELD_MAX_PER_POINT = 12;
const HANGAR_SHIELD_RECHARGE_PER_POINT = 1.5;

/**
 * The Hangar's own "Energy Systems" panel: applies whatever the player put their 9 points
 * into. `energy` is `null` for anything that predates the Hangar existing at all (a stray
 * direct recalcStats() call somewhere that hasn't been threaded through yet) — treated as the
 * default 3/3/3/0 split, a true no-op on damage/fireRate/speed and no shield.
 * @param {Stats} stats
 * @param {{damage:number, fireRate:number, speed:number, shield:number}|null} energy
 */
function applyHangarEnergy(stats, energy) {
  const e = energy ?? { damage: 3, fireRate: 3, speed: 3, shield: 0 };
  stats.damage *= 1 + (e.damage - 3) * HANGAR_DAMAGE_PER_POINT;
  stats.fireRate *= 1 + (e.fireRate - 3) * HANGAR_FIRE_RATE_PER_POINT;
  stats.speed *= 1 + (e.speed - 3) * HANGAR_SPEED_PER_POINT;
  stats.shieldMax += e.shield * HANGAR_SHIELD_MAX_PER_POINT;
  stats.shieldRecharge += e.shield * HANGAR_SHIELD_RECHARGE_PER_POINT;
}

/**
 * Rebuilds `player.stats` from scratch. The only function permitted to write stats.
 * @param {import('./player.js').Player} player
 * @param {Array<{id:string, stacks:number}>} acquired in acquisition order
 * @param {Record<string, number>} [metaLevels] permanent upgrade levels
 * @param {string} [classId]
 * @param {number} [altarDebt] @param {number} [curseDebt]
 * @param {{damage:number, fireRate:number, speed:number, shield:number}|null} [hangarEnergy]
 * @param {string} [hangarWeaponId]
 */
export function recalcStats(
  player,
  acquired,
  metaLevels = {},
  classId = "core",
  altarDebt = 0,
  curseDebt = 0,
  hangarEnergy = null,
  hangarWeaponId = "laser",
) {
  const stats = createStats();

  // Order is the contract: class base (a permanent no-op now that Classes has been replaced
  // by the Hangar — see CLASSES' own `core` entry), then the Hangar's own two panels, then
  // permanent upgrades, then abilities in the order they were acquired, then the permanent
  // costs the player chose to pay.
  CLASSES_BY_ID.get(classId)?.apply(stats);
  applyHangarEnergy(stats, hangarEnergy);
  HANGAR_WEAPONS_BY_ID.get(hangarWeaponId)?.apply(stats);
  applyMetaUpgrades(stats, metaLevels);

  for (const entry of acquired) {
    const ability = ABILITIES_BY_ID.get(entry.id);
    if (!ability) continue;
    try {
      // Common and rare abilities apply as if a fraction of an extra stack were already
      // owned — see EARLY_GAME_BUFF's own doc for why. Every apply() in data/abilities.js
      // uses its stack count as a pure linear/multiplicative scalar (confirmed: none branch
      // or round on it), so a fractional boost here is safe across the whole roster and never
      // changes the ratio between an ability's own upside and downside, just how far along
      // its curve a single copy already sits.
      const buff = EARLY_GAME_BUFF[ability.rarity] ?? 0;
      ability.apply(stats, entry.stacks + buff);
    } catch (error) {
      // A broken ability must not end the run. It is skipped and reported.
      console.error(`Ability "${entry.id}" failed to apply:`, error);
    }
  }

  // Altar sacrifices and the generous-curse drain are both permanent for the run, so they are
  // replayed here rather than subtracted from the live value.
  stats.maxHealth = Math.max(20, stats.maxHealth - altarDebt - curseDebt);

  clampStats(stats);

  const previousMax = player.stats.maxHealth;
  player.stats = stats;

  // Gaining max health grants the difference, so a vitality pick feels immediate rather
  // than lowering the health bar's fill ratio.
  if (stats.maxHealth > previousMax) {
    player.health += stats.maxHealth - previousMax;
  }
  player.health = Math.min(player.health, stats.maxHealth);
  player.mutations = collectMutations(acquired);
}

/**
 * Beyond `threshold`, only `retain` of every extra point still counts. Used to keep a handful
 * of stats climbing forever readable instead of compounding without limit — 24-30 ability
 * picks in a single run, several of them multiplicative on the same stat, otherwise turns the
 * back half of the game into a formality.
 * @param {number} value @param {number} threshold @param {number} retain
 */
function softCap(value, threshold, retain) {
  if (value <= threshold) return value;
  return threshold + (value - threshold) * retain;
}

/**
 * Keeps every stat inside a band the rest of the engine can rely on. Without this, one
 * unlucky combination of multipliers could produce a division by zero or a negative rate.
 * @param {Stats} stats
 */
function clampStats(stats) {
  stats.maxHealth = Math.max(1, stats.maxHealth);
  // Balance pass: past 4x base damage, only 40% of every further point counts. Nothing before
  // that line changes at all — most runs never reach it — but a build stacking every
  // multiplicative damage pick it's offered no longer compounds without end.
  stats.damage = softCap(Math.max(0.1, stats.damage), PLAYER_BASE.damage * 4, 0.4);
  // Same idea for the zero-input, zero-aim damage sources — an aura or orbit ring you never
  // have to point at anything. These stay strong, they just stop being able to eclipse the
  // weapon you're actually aiming.
  stats.auraDamage = softCap(stats.auraDamage ?? 0, 30, 0.4);
  stats.orbDamage = softCap(stats.orbDamage ?? 0, 40, 0.4);
  stats.thorns = softCap(stats.thorns ?? 0, 60, 0.4);
  // Luck compounds with the run's own floor-based bias (see weightFor() below) — capping it
  // here keeps a heavily-stacked luck build from making every reward screen a guaranteed
  // epic-or-better.
  stats.luck = softCap(Math.max(0, stats.luck ?? 0), 1.2, 0.3);
  // The fire-rate ceiling is a legibility limit as much as a performance one.
  stats.fireRate = Math.min(20, Math.max(0.2, stats.fireRate));
  stats.speed = Math.max(30, Math.min(600, stats.speed));
  stats.projectileSpeed = Math.max(80, stats.projectileSpeed);
  stats.range = Math.max(120, stats.range);
  stats.critChance = Math.min(1, Math.max(0, stats.critChance));
  stats.critMultiplier = Math.max(1, stats.critMultiplier);
  stats.projectiles = Math.max(1, Math.min(24, Math.round(stats.projectiles)));
  stats.size = Math.max(4, Math.min(24, stats.size));
  stats.dodge = Math.min(0.6, Math.max(0, stats.dodge));
  stats.chill = Math.min(0.8, Math.max(0, stats.chill));
  stats.armor = Math.max(0, Math.min(0.75, stats.armor));
  stats.lifesteal = Math.max(0, stats.lifesteal);
  stats.choiceCount = Math.max(2, Math.min(5, Math.round(stats.choiceCount)));
  // Was uncapped (the reroll ability alone could reach +5); combined with wider_choice and a
  // luck build that made every option worth taking anyway, a run could all but eliminate the
  // chance of an unwanted pick. Capped rather than removed — a reroll is still a real, useful
  // pick, it just cannot make the reward screen risk-free.
  stats.rerolls = Math.max(0, Math.min(4, Math.round(stats.rerolls)));

  // Arsenal. Counts are rounded and capped for the same reason projectiles are: past a
  // certain number they stop being readable and start being a performance problem.
  stats.rockets = Math.max(0, Math.min(8, Math.round(stats.rockets)));
  stats.mines = Math.max(0, Math.min(6, Math.round(stats.mines)));
  stats.companions = Math.max(0, Math.min(4, Math.round(stats.companions)));
  stats.bombardCharges = Math.max(0, Math.min(5, Math.round(stats.bombardCharges)));
  stats.bombardShells = Math.max(0, Math.min(14, Math.round(stats.bombardShells)));
  // Rate multipliers are floored well above zero: at zero the cadence would divide by nothing
  // and fire every single frame, which is an instant lock-up rather than a strong build.
  stats.rocketRate = Math.max(0.15, stats.rocketRate);
  stats.beamRate = Math.max(0.15, stats.beamRate);
  // A permanent free reflect would make bullet enemies purely decorative, so it stops short.
  stats.reflectChance = Math.max(0, Math.min(0.85, stats.reflectChance));
  stats.timeWarpStrength = Math.max(0, Math.min(0.8, stats.timeWarpStrength));
  stats.starSpeed = Math.max(1, stats.starSpeed);
}

/**
 * Applies permanent Lab upgrades. Deliberately gentle: the cap across all of them is around
 * a third of a run's power, so the game stays winnable from zero and beatable by skill.
 * @param {Stats} stats @param {Record<string, number>} levels
 */
function applyMetaUpgrades(stats, levels) {
  stats.maxHealth *= 1 + 0.05 * (levels.vitality ?? 0);
  stats.damage *= 1 + 0.04 * (levels.power ?? 0);
  stats.fireRate *= 1 + 0.03 * (levels.cadence ?? 0);
  stats.speed *= 1 + 0.02 * (levels.agility ?? 0);
  stats.armor += 0.02 * (levels.armor ?? 0);
  stats.regen += 0.2 * (levels.regeneration ?? 0);
  stats.goldMultiplier += 0.08 * (levels.fortune ?? 0);
  stats.luck += 0.06 * (levels.luck ?? 0);
  stats.magnet += 18 * (levels.magnet ?? 0);
  stats.shieldMax += 8 * (levels.shield ?? 0);
  stats.rerolls += levels.rerolls ?? 0;
  stats.revives += levels.returnCore ?? 0;
  stats.startingGold += 15 * (levels.pocket ?? 0);
  stats.startingGiftChance = 0.15 * (levels.startingGift ?? 0);
}

/** Visual layer keys contributed by the acquired abilities, in acquisition order. */
function collectMutations(acquired) {
  /** @type {string[]} */
  const layers = [];
  for (const entry of acquired) {
    const mutation = ABILITIES_BY_ID.get(entry.id)?.mutation;
    if (mutation && !layers.includes(mutation)) layers.push(mutation);
  }
  return layers;
}

/**
 * Renacer aleatorio: discards the entire build and draws the same number of abilities fresh
 * from the pool. Used on a revive rather than on death, since a dead run has nothing left to
 * rebuild for.
 * @param {import('./run.js').Run} run
 */
export function rerollEntireBuild(run) {
  const previousCount = run.acquired.length;
  run.acquired = [];
  const picks = rollChoices(run, previousCount);
  for (const pick of picks) acquireAbility(run, pick.id);
}

/**
 * The name to actually show for an ability offer or purchase: plain the first time, "Name V2",
 * "Name V3"... once the player already owns it and this is the next stack they're about to
 * take. Never mutates the ability itself — every card, pedestal and shop shelf shares the same
 * canonical `Ability` objects from data/abilities.js, so the level has to be computed fresh
 * per offer rather than baked into the name once.
 * @param {import('../data/abilities.js').Ability} ability
 * @param {{id:string, stacks:number}[]} acquired
 * @returns {string}
 */
export function abilityLevelName(ability, acquired) {
  const owned = acquired.find((entry) => entry.id === ability.id);
  const nextLevel = (owned?.stacks ?? 0) + 1;
  const baseName = t(/** @type {any} */ (`ability_${ability.id}_name`));
  return nextLevel > 1 ? `${baseName} V${nextLevel}` : baseName;
}

/**
 * Grants an ability, wiring up any hooks it declares.
 * @param {import('./run.js').Run} run
 * @param {string} id
 */
export function acquireAbility(run, id) {
  const ability = ABILITIES_BY_ID.get(id);
  if (!ability) return;

  const existing = run.acquired.find((entry) => entry.id === id);
  if (existing) {
    if (existing.stacks >= ability.maxStacks) return;
    existing.stacks++;
  } else {
    run.acquired.push({ id, stacks: 1 });
    // Hooks are subscribed once, on first acquisition. They read the current stack count
    // from the run, so stacking never double-subscribes.
    if (ability.hooks) {
      for (const [event, handler] of Object.entries(ability.hooks)) {
        on(event, (payload) => handler(payload, run));
      }
    }
  }

  recalcStats(
    run.player,
    run.acquired,
    run.metaLevels,
    run.classId,
    run.altarDebt,
    run.curseDebt,
    run.hangarEnergy,
    run.hangarWeapon,
  );
}

/**
 * Picks the choices offered on room clear.
 *
 * Filters out anything maxed, excluded by an owned ability, or whose requirements are not
 * met, then draws by rarity weight biased by luck and floor depth.
 * @param {import('./run.js').Run} run
 * @param {number} [count]
 * @param {string} [minRarity] '' for any, otherwise the lowest rarity allowed
 * @param {boolean} [allowForbidden] whether Multiverso's off-pool 4th option may be appended —
 *   true only at an actual reward screen, never for a free gift, a shop restock or a rebuild.
 * @returns {import('../data/abilities.js').Ability[]}
 */
export function rollChoices(run, count = run.player.stats.choiceCount, minRarity = "", allowForbidden = false) {
  const owned = new Map(run.acquired.map((entry) => [entry.id, entry.stacks]));
  const RARITY_ORDER = ["common", "rare", "epic", "legendary"];
  const floorRarity = minRarity ? RARITY_ORDER.indexOf(minRarity) : -1;

  // Everything the build already owns has ruled out, by its own `excludes`. An exclusion is a
  // statement about a *pair* — "these two contradict each other" — so it has to hold whichever
  // of the two was picked up first. Reading it from both directions here is what makes that
  // true: declaring it on one side of the pair in data is enough, and the seven pairs that
  // were only ever declared one-way (short/long barrel, tiny/titan, steady aim/momentum...)
  // stop being takeable together depending on the order they happened to be offered in.
  const ruledOut = new Set();
  for (const entry of run.acquired) {
    const held = ABILITIES_BY_ID.get(entry.id);
    if (held) for (const id of held.excludes) ruledOut.add(id);
  }

  const pool = ABILITIES.filter((ability) => {
    // The altar guarantees a rarity floor, which is what the player paid health for.
    if (floorRarity >= 0 && RARITY_ORDER.indexOf(ability.rarity) < floorRarity) return false;
    const stacks = owned.get(ability.id) ?? 0;
    if (stacks >= ability.maxStacks) return false;
    if (ability.requires.some((id) => !owned.has(id))) return false;
    if (ability.excludes.some((id) => owned.has(id))) return false;
    if (ruledOut.has(ability.id)) return false;
    // Weapon transforms are mutually exclusive: owning one removes the rest from the pool.
    if (ability.category === "legendary" && hasWeaponTransform(run)) return false;
    return true;
  });

  /** @type {import('../data/abilities.js').Ability[]} */
  const picks = [];
  const taken = new Set();

  for (let i = 0; i < count && pool.length > taken.size; i++) {
    const choice = weightedPick(pool, taken, run);
    if (!choice) break;
    taken.add(choice.id);
    picks.push(choice);
  }

  // Multiverso: a 4th option outside the normal pool entirely, offered alongside whatever the
  // roll above found — never instead of one of them, since losing an ordinary pick to a very
  // situational effect would make the ability actively punish taking it.
  if (allowForbidden && run.player.stats.multiverseChoice) picks.push(FORBIDDEN_CHOICE);

  return picks;
}

/**
 * Multiverso's forbidden pick — not a real ability, never added to `run.acquired`. Picking it
 * is special-cased in chooseAbility(), which applies its buff directly and clears
 * `run.forbiddenDamageMult` back to 1 the instant the room changes (see enterRoom() in run.js).
 */
/** @type {import('../data/abilities.js').Ability} */
export const FORBIDDEN_CHOICE = {
  id: "__forbidden__",
  name: "Anomalia Prohibida",
  desc: "x3.5 de daño hasta que cambies de sala. Muy inestable.",
  category: "chaos",
  rarity: "legendary",
  chaotic: true,
  maxStacks: 1,
  requires: [],
  excludes: [],
  mutation: null,
  // Never called: chooseAbility() special-cases this id before acquireAbility() would ever
  // reach it. Present only so this satisfies the same Ability shape everything else does.
  apply: () => {},
};
/** Multiplier the forbidden pick applies — see combat.js's updateAutoFire. */
export const FORBIDDEN_DAMAGE_MULT = 3.5;

/** @param {import('./run.js').Run} run */
function hasWeaponTransform(run) {
  return run.acquired.some(
    (entry) => ABILITIES_BY_ID.get(entry.id)?.category === "legendary",
  );
}

/** Draws one ability by rarity weight, skipping anything already taken this roll. */
function weightedPick(pool, taken, run) {
  // Luck and depth both push the distribution toward the rare end, but never to certainty.
  // Balance pass: the floor term used to keep climbing all the way to floor 5, so depth alone
  // stacked with a luck build made the back half of the run roll epics and legendaries almost
  // for free — on top of every other way the run's power was already compounding there. Capped
  // at floor 3's worth so the second half doesn't also get an easier reward screen than the
  // first.
  const luckBias = 1 + run.player.stats.luck + Math.min(2, run.floorIndex - 1) * 0.12;

  const familiarity = run.abilityFamiliarity ?? {};

  let total = 0;
  for (const ability of pool) {
    if (taken.has(ability.id)) continue;
    total += weightFor(ability, luckBias, familiarity);
  }
  if (total <= 0) return null;

  let roll = run.rng.next() * total;
  for (const ability of pool) {
    if (taken.has(ability.id)) continue;
    roll -= weightFor(ability, luckBias, familiarity);
    if (roll <= 0) return ability;
  }
  return null;
}

/** Softens (never removes) an ability's odds the more recently the player has actually taken
 *  it, across their whole save rather than this one run — see abilityFamiliarity's own doc in
 *  storage.js. Capped well short of ruling anything out: a real favourite stays very pickable,
 *  it just stops crowding out everything else quite as hard for a while. */
const FAMILIARITY_MAX_PENALTY = 0.25;

/** @param {import('../data/abilities.js').Ability} ability @param {number} luckBias
 *  @param {Record<string, number>} familiarity */
function weightFor(ability, luckBias, familiarity) {
  const base = RARITY_WEIGHTS[ability.rarity] ?? 1;
  // Common weight shrinks as luck rises; everything else grows.
  const rarityWeighted = ability.rarity === "common" ? base / luckBias : base * luckBias;
  const recency = familiarity[ability.id] ?? 0;
  return rarityWeighted * (1 - recency * FAMILIARITY_MAX_PENALTY);
}

