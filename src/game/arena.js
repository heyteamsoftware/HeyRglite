/**
 * The playable rectangle. One room is one screen: no scrolling, no camera.
 *
 * Bounds are recomputed from the viewport and its safe-area insets, so the play area never
 * hides under a notch or the gesture bar.
 */

import { viewport } from "../core/viewport.js";
import { ROOM } from "../data/balance.js";

export const arena = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };

/** Recomputes the arena from the current viewport. Call on start and on resize. */
export function updateArena() {
  return setArena(viewport.width, viewport.height, viewport.safe);
}

/**
 * Sets the arena from explicit dimensions. The headless QA simulator uses this so it can run
 * the real game logic in Node with no canvas and no DOM at all.
 * @param {number} width @param {number} height
 * @param {{top:number,right:number,bottom:number,left:number}} [safe]
 */
export function setArena(width, height, safe = { top: 0, right: 0, bottom: 0, left: 0 }) {
  arena.left = ROOM.marginX + safe.left;
  arena.right = width - ROOM.marginX - safe.right;
  arena.top = ROOM.marginTop + safe.top;
  arena.bottom = height - ROOM.marginBottom - safe.bottom;
  arena.width = arena.right - arena.left;
  arena.height = arena.bottom - arena.top;
  return arena;
}

/**
 * Clamps an entity with a half-extent inside the arena.
 * @param {{x:number, y:number}} entity
 * @param {number} half
 */
export function confine(entity, half) {
  if (entity.x < arena.left + half) entity.x = arena.left + half;
  else if (entity.x > arena.right - half) entity.x = arena.right - half;
  if (entity.y < arena.top + half) entity.y = arena.top + half;
  else if (entity.y > arena.bottom - half) entity.y = arena.bottom - half;
}

/** @returns {{x:number, y:number}} the arena centre */
export function arenaCenter() {
  return { x: (arena.left + arena.right) / 2, y: (arena.top + arena.bottom) / 2 };
}
