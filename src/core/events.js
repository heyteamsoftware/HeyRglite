/**
 * Game event bus. Abilities, feel systems (particles, screenshake, audio, haptics) and UI
 * subscribe here, so the engine never needs to know who is listening.
 *
 * Listener lists are copied before dispatch, which keeps a handler that unsubscribes itself
 * from corrupting the iteration.
 */

/** @type {Map<string, Array<(payload:any)=>void>>} */
const listeners = new Map();

/**
 * @param {string} event
 * @param {(payload:any)=>void} handler
 * @returns {() => void} unsubscribe
 */
export function on(event, handler) {
  const list = listeners.get(event);
  if (list) list.push(handler);
  else listeners.set(event, [handler]);
  return () => off(event, handler);
}

/** @param {string} event @param {(payload:any)=>void} handler */
export function off(event, handler) {
  const list = listeners.get(event);
  if (!list) return;
  const index = list.indexOf(handler);
  if (index >= 0) list.splice(index, 1);
}

/** @param {string} event @param {any} [payload] */
export function emit(event, payload) {
  const list = listeners.get(event);
  if (!list || list.length === 0) return;
  for (const handler of list.slice()) {
    try {
      handler(payload);
    } catch (error) {
      // A misbehaving listener must not take down the frame.
      console.error(`Listener for "${event}" threw:`, error);
    }
  }
}

/** Drops every listener. Called when a run ends so nothing leaks into the next one. */
export function clearListeners() {
  listeners.clear();
}

/** Canonical event names, so a typo becomes an import error instead of silence. */
export const EVENTS = {
  SHOOT: "onShoot",
  HIT: "onHit",
  KILL: "onKill",
  DAMAGED: "onDamaged",
  HEAL: "onHeal",
  ENTER_ROOM: "onEnterRoom",
  CLEAR_ROOM: "onClearRoom",
  TICK: "onTick",
  DEATH: "onDeath",
  PICKUP: "onPickup",
  /** The red orb dropped on a room clear has been collected. */
  ABILITY_ORB: "onAbilityOrb",
  /** A floor's boss has fallen and the run has stepped onto the next floor. */
  FLOOR_CLEAR: "onFloorClear",
  /** The exact instant a boss's health hits zero — the moment for the big payoff. */
  BOSS_DEATH: "onBossDeath",
  /** A pickup destroyed without being collected — eaten by an enemy, or caught in a blast. */
  PICKUP_DESTROYED: "onPickupDestroyed",
  /** A mothership (mini, full or elite) has died — the cue for its triple detonation. */
  MOTHERSHIP_DEATH: "onMothershipDeath",
  /** The room-clear transition just started: the starjump-into-the-black-hole cue. */
  ROOM_TRANSITION: "onRoomTransition",
  /** The ally cruiser has been shot down — its own big detonation, distinct from a departure. */
  CRUISER_DEATH: "onCruiserDeath",
  /** The blue orb an asteroid rarely drops has been collected — calls in the ally squad. */
  ALLY_CALL: "onAllyCall",
  /** The rare violet orb an asteroid can drop has been collected — calls in the cruiser. */
  CRUISER_CALL: "onCruiserCall",
  /** The rare green orb an asteroid can drop has been collected — calls in the medic ship. */
  MEDIC_CALL: "onMedicCall",
  /** Test-menu only: the "protect the allies" distress call, normally just the rescue room's
   *  own announcer line, triggered standalone for the comms-test screen's own orb. */
  EMERGENCY_CALL: "onEmergencyCall",
  /** The medic ship has actually been called in — fires from triggerMedicShip() itself, not
   *  the pickup, so the test-menu button (which calls it directly) gets the same voice line. */
  MEDIC_SHIP_ARRIVE: "onMedicShipArrive",
  /** The medic ship has actually latched onto the player and the shield/heal chain has
   *  started — the moment the arrival itself was only ever leading up to. */
  MEDIC_SHIP_ATTACH: "onMedicShipAttach",
  /** The medic ship has topped the player off and is peeling away. */
  MEDIC_SHIP_LEAVE: "onMedicShipLeave",
  /** The summoned cruiser squad has actually dropped in — fires from triggerCruiserSupport()
   *  itself, same "not the pickup" reasoning as MEDIC_SHIP_ARRIVE above. */
  CRUISER_SQUAD_ARRIVE: "onCruiserSquadArrive",
  /** The ally squad has flown in and stopped, about to speak and then bomb. */
  ALLY_SQUAD_ARRIVE: "onAllySquadArrive",
  /** The ally squad's bombing run — the moment to clear the screen. */
  ALLY_SQUAD_BOMB: "onAllySquadBomb",
  /** One of the orbs a boss sheds per phase has been collected. */
  BOSS_ORB: "onBossOrb",
  /** The boss's own four-explosion sendoff (see BOSS_DEATH's handler in feedback.js) has
   *  finished playing out — the boss room is actually clear now, not just the instant the
   *  killing blow landed. */
  BOSS_STRIKE_COMPLETE: "onBossStrikeComplete",
  /** A shot struck a boss's shield plate instead of the boss. */
  SHIELD_BLOCK: "onShieldBlock",
  /** A boss's last phase ran out: it switches off and drops the golden orb. */
  BOSS_DOWNED: "onBossDowned",
  /** A boss has just cleared phase 2 (moved from phase 2 into phase 3) — fires for any boss,
   *  not a specific one. */
  BOSS_PHASE2_CLEARED: "onBossPhase2Cleared",
  /** One of a boss's shield plates has just shattered, paid out by finishing a phase — purely
   *  presentational, fires alongside the shield's own `.alive = false` in bosses.js so the
   *  break gets a real visual moment instead of the plate just vanishing on the next frame. */
  SHIELD_BREAK: "onShieldBreak",
  /** The room-clear shockwave (see startClearWave() in combat.js) has just swept over and
   *  vaporised one mine or one loose asteroid on its way outward. */
  CLEAR_WAVE_HAZARD: "onClearWaveHazard",
  /** Fires every ~40 units the room-clear shockwave grows, so its own leading edge can push
   *  the floor grid outward as it travels rather than only at the very start. */
  CLEAR_WAVE_PULSE: "onClearWavePulse",
  /** A single blast (an explosion, a chain, anything hitting several enemies at once) has just
   *  killed 10 or more of them in one go — a multi-kill worth its own reward, not just a
   *  bigger version of an ordinary kill. */
  MULTI_KILL: "onMultiKill",
  /** An enemy has just spawned, whatever kind — fires from spawnEnemy() itself, so every spawn
   *  site (room.js, wavesmode.js, bountyhunter.js) reports through the one place. Currently
   *  only listened for by the Lore tab's own discovery tracking (main.js), which cares about a
   *  handful of ids and ignores the rest. */
  ENEMY_SPAWNED: "onEnemySpawned",

  /* --- Player arsenal: the heavy weapons a build can bolt on --- */
  /** A player rocket left the rail. */
  ROCKET_FIRE: "onRocketFire",
  /** A proximity mine finished arming and is now live. */
  MINE_ARM: "onMineArm",
  /** An orbital bombardment was called in by dropping to low health. */
  BOMBARD_CALL: "onBombardCall",
  /** One shell of a bombardment landed. */
  BOMBARD_HIT: "onBombardHit",
  /** A sustained beam opened up. */
  BEAM_FIRE: "onBeamFire",
  /** Star power came on: brief invulnerability that also kills on contact. */
  STAR_START: "onStarStart",
  /** Star power ran out. */
  STAR_END: "onStarEnd",
  /** An enemy bullet was reflected back by the deflector field. */
  REFLECT_HIT: "onReflectHit",
  /** El Coleccionista de Almas: an orbiting soul threw itself in front of a hit instead of the
   *  ship taking it. */
  SOUL_BLOCK: "onSoulBlock",
  /** El Coleccionista de Almas: the orbit filled up and every soul launched outward at once. */
  SOUL_DISCHARGE: "onSoulDischarge",
  /** Temporary wingmen dropped into formation at the start of a room. */
  COMPANION_ARRIVE: "onCompanionArrive",
  /** The player blinked: a short teleport that leaves a shockwave behind. */
  BLINK: "onBlink",
  /** Banked damage was released as a single detonation. */
  OVERLOAD_RELEASE: "onOverloadRelease",
  /** A minefield room's static mine went off under the player. */
  MINE_DETONATE: "onMineDetonate",
  /** Vortice Anclado just opened a new gravity well. */
  VORTEX_OPEN: "onVortexOpen",
  /** Baliza Orbital has just marked a target — the strike itself lands after its own delay. */
  BEACON_MARK: "onBeaconMark",
  /** Baliza Orbital's marked strike has actually landed. */
  BEACON_STRIKE: "onBeaconStrike",
  /** The comet event's warning line just finished — the comet itself is about to cross. */
  COMET_INCOMING: "onCometIncoming",
  /** The bounty hunter has intercepted the jump between room 3 and room 4. */
  BOUNTY_HUNTER_ENCOUNTER: "onBountyHunterEncounter",
  /** The bounty hunter has actually been destroyed — floor 5 only. */
  BOUNTY_HUNTER_DEFEATED: "onBountyHunterDefeated",
  /** The bounty hunter has fled the fight — floors 1 and 3. */
  BOUNTY_HUNTER_FLED: "onBountyHunterFled",
  /** The girlfriend pickup was just collected — she flies in from the bottom of the screen. */
  GIRLFRIEND_JOIN: "onGirlfriendJoin",
  /** Her own two-room escort is up: she says goodbye and leaves. */
  GIRLFRIEND_DEPART: "onGirlfriendDepart",
};
