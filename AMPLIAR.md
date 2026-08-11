# Cómo ampliar HeyRglite

La arquitectura tiene una sola regla que hace posible todo lo de abajo:

> **Ampliar el juego es tocar `src/data/`. Si para añadir contenido tienes que modificar más
> de un archivo fuera de `src/data/`, la arquitectura está mal y hay que arreglarla, no
> rodearla.**

Los números actuales (5 pisos, 100 habilidades, 12 enemigos) son configuración, no límites
estructurales. El motor lee `FLOORS.length` y `ABILITIES.length`, nunca las cifras.

---

## Añadir una habilidad

Un objeto en `src/data/abilities.js`. Nada más.

```js
ability({
  id: "static_field",
  name: "Campo Estático",
  desc: "Los enemigos cercanos reciben daño y se ralentizan",
  category: "summon",
  rarity: "epic",
  maxStacks: 3,
  requires: ["damage_aura"],   // solo aparece si ya tienes esta
  excludes: [],                 // desaparece si tienes alguna de estas
  mutation: "core",             // capa visual, ver más abajo
  apply(stats, stacks) {
    stats.auraRadius = Math.max(stats.auraRadius, 60);
    stats.auraDamage += 5 * stacks;
    stats.chill = Math.min(0.8, stats.chill + 0.1 * stacks);
  },
})
```

Añádela al array de su categoría al final del archivo y ya está en el juego: aparecerá en las
recompensas, en la tienda, en el códice y en las pruebas automáticas.

**La regla que no puedes romper:** `apply()` solo puede escribir en el objeto `stats` que
recibe. Nunca guardes estado dentro de la habilidad ni modifiques al jugador directamente.
`recalcStats()` vuelve a ejecutar todas las habilidades desde cero cada vez que cambia algo,
así que cualquier estado que guardes se aplicará varias veces.

### Habilidades con comportamiento, no solo estadísticas

Si el efecto es reactivo, suscríbela a un hook en vez de inventar un caso especial:

```js
ability({
  id: "vengeance", name: "Venganza", desc: "Al recibir daño, una onda expansiva",
  category: "defense", rarity: "epic", maxStacks: 2,
  apply: () => {},
  hooks: {
    onDamaged(payload, run) {
      run.effects?.blast?.(payload.x, payload.y, 90);
    },
  },
})
```

Hooks disponibles: `onShoot`, `onHit`, `onKill`, `onDamaged`, `onHeal`, `onEnterRoom`,
`onClearRoom`, `onTick`, `onDeath`, `onPickup`.

---

## Añadir un enemigo

Un objeto en `src/data/enemies.js`:

```js
{
  id: "lancer",
  behavior: "charge",      // reutiliza un comportamiento existente
  health: 40, speed: 70, contactDamage: 12,
  size: 9, color: "#8ad6ff",
  range: 220, telegraph: 0.8,
  shape: "triangle",
}
```

Después añade su `id` al array `enemies` de los pisos donde deba aparecer, en
`src/data/floors.js`. Ya sale por las puertas, con su telegrafía en su propio color.

**Comportamiento nuevo:** añade una entrada al objeto `BEHAVIORS` de `src/game/enemies.js`.
Es la única excepción a la regla de "solo datos", porque un comportamiento es código:

```js
const BEHAVIORS = {
  // ...
  /** Se acerca en zigzag, difícil de predecir. */
  weave(e, target, dt) {
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const distance = Math.hypot(dx, dy) || 1;
    const sway = Math.sin(e.phase += dt * 4) * 0.6;
    e.x += (dx / distance + sway * (dy / distance)) * e.speed * dt;
    e.y += (dy / distance - sway * (dx / distance)) * e.speed * dt;
  },
};
```

---

## Añadir un piso 6 y un jefe 6

El sistema soporta N pisos. Son dos objetos.

**1. El piso**, en `src/data/floors.js`:

```js
{
  index: 6,
  name: "ECO",
  tint: "#2a3f4a", floorColor: "#081116",
  enemies: ["darter", "turret", "shielder", "orbiter", "tank"],
  boss: "echo",
  doors: 3,
  waves: [3, 5],
  healthScale: 3.6,
  damageScale: 2.4,
}
```

**2. El jefe**, en el registro `BOSSES` de `src/game/bosses.js`:

```js
echo: {
  name: "EL ECO",
  health: 3200, radius: 44, color: "#8ad6ff",
  phases: 3, startY: 0.18,
  init(boss) { /* partes destruibles, unidades, lo que necesite */ },
  onPhase(boss, run) { /* opcional: qué pasa al cambiar de fase */ },
  update(boss, run, dt) { /* sus ataques */ },
  hitFactor(boss, x, y) { return 1; },  // opcional: reducción por dirección
}
```

Y su cuerpo en `BODY`, dentro de `src/render/boss_render.js`.

**Las dos reglas que el test de jefes comprueba automáticamente:** ningún ataque puede matar
sin al menos `MIN_TELEGRAPH` segundos de aviso visible, y cada cambio de fase concede
`PHASE_BREATHER` segundos de respiro. Si las rompes, `npm run test:bosses` falla.

---

## Añadir una mutación visual

Dos pasos:

1. Pon la clave en el campo `mutation` de la habilidad que la concede.
2. Añade la capa de dibujo en `src/render/player_render.js`, a `BACK_LAYERS` (detrás del
   cuerpo) o `FRONT_LAYERS` (delante), y mete la clave en `LAYER_ORDER`.

```js
const FRONT_LAYERS = {
  // ...
  antennae(ctx, x, y, half, time) {
    ctx.strokeStyle = "#d6f4ff";
    ctx.lineWidth = 2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + side * half * 0.6, y - half);
      ctx.lineTo(x + side * half * 1.4, y - half * 2.2 + Math.sin(time * 6) * 2);
      ctx.stroke();
    }
  },
};
```

**La regla:** las capas dibujan hacia fuera del cuerpo, nunca sobre su centro, para que seis
mutaciones a la vez sigan leyéndose como el mismo personaje. Y son decorativas: la hitbox es
siempre el cuadrado base, así que la silueta nunca puede mentir sobre dónde te pueden dar.

---

## Añadir un idioma

Un objeto en `TEXTS`, dentro de `src/data/textos` (`src/data/texts.js`), y una entrada en
`LANGUAGES`:

```js
export const LANGUAGES = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
  { code: "pt", label: "Português" },
];

export const TEXTS = {
  // ...
  pt: { title: "HeyRglite", play: "JOGAR", /* ...el resto de claves... */ },
};
```

El type-check (`npm run check`) falla si olvidas una clave, porque el tipo de `t()` se deriva
del objeto en español. Es la red de seguridad: no hay traducciones a medias silenciosas.

---

## Antes de dar nada por bueno

```bash
npm test
```

Eso encadena el type-check, las invariantes de las 100 habilidades, las de los 5 jefes y 120
partidas completas simuladas. El simulador ya ha encontrado bugs reales que no se veían
jugando: proyectiles rápidos que atravesaban enemigos entre fotogramas, un abanico par que
dejaba vacía la línea central y no impactaba a media distancia, y una envoltura de ángulos
incorrecta que hacía a un jefe casi invulnerable.

Si un fallo aparece, el simulador te da la semilla. Reprodúcelo exactamente con:

```bash
node tools/debug-seed.js 42
```
