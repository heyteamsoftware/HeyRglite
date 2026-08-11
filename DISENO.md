# HeyRglite — Documento de diseño

Roguelite de acción vertical para Android. Se juega con un solo dedo. El jugador es un
cuadrado que muta visualmente con cada habilidad que adquiere. Cinco pisos, cinco jefes,
cien habilidades. Al morir se vuelve a empezar conservando una moneda meta.

- **Paquete Android:** `com.heyteamsoftware.heyrglite`
- **Stack:** JavaScript ES2022 + Canvas 2D + Vite + Capacitor. Sin motores, sin dependencias
  en tiempo de ejecución, sin assets externos (formas por código, audio sintetizado).
- **Idiomas:** código y nombres en inglés; textos de interfaz en `src/data/texts.js`,
  con selector español/inglés en el primer arranque.

---

## 1. Arquitectura

Tres capas con una regla dura que las separa:

```
src/data/     declarativo   ← ampliar el juego es tocar SOLO esto
src/game/     simulación    ← lógica pura, no dibuja, no toca el DOM
src/render/   presentación  ← lee el estado y dibuja, nunca lo modifica
src/core/     infraestructura (bucle, lienzo, entrada, audio, RNG, pools, almacén)
src/ui/       pantallas en DOM sobre el canvas
```

**Regla dura:** `src/data/` no importa nada de `src/game/`. Los datos describen *qué* hace
una habilidad mediante una función `apply(stats)` y suscripciones a hooks; el motor no
contiene ni un solo `if (ability === 'x')`.

**Regla dura:** `src/render/` no muta el estado del juego. Si el render necesita algo
derivado, se calcula en el propio render o lo publica la simulación.

### Bucle principal

Timestep fijo a 60 Hz con acumulador y tope de 5 pasos por frame, para evitar la espiral de
la muerte al volver de segundo plano. El render interpola con el alfa sobrante. La lógica
nunca ve un `dt` variable, lo que hace la simulación determinista y reproducible con semilla.

```
frame(now):
  acc += min(now - last, 250ms)
  while acc >= 16.666 and steps < 5:  update(1/60);  acc -= 16.666;  steps++
  render(acc / 16.666)
```

### Máquina de estados

`menu → run → room → (choice | shop | altar) → room … → boss → floor+1 … → victory`
y en cualquier punto `pause` o `death`. Cada estado es un objeto con
`enter/exit/update/render/handleInput`, apilable (la pausa se apila sobre la partida).

### Bus de eventos

`core/events.js` publica los hooks del juego: `onShoot`, `onHit`, `onKill`, `onDamaged`,
`onHeal`, `onEnterRoom`, `onClearRoom`, `onTick`, `onDeath`. Las habilidades con
comportamiento se suscriben; los sistemas de sensación (partículas, screenshake, audio,
vibración) también. Así el motor no conoce a sus clientes.

---

## 2. Estructuras de datos principales

### Estadísticas — regla anti-bug crítica

Las estadísticas **se recalculan siempre desde cero**, nunca se acumulan sobre el estado
actual:

```
recalcStats() = base(class) → meta upgrades → abilities en orden de adquisición
```

Una única función muta estadísticas. Cualquier otra escritura es un bug.

### Habilidad

```js
{
  id, name, desc, category, rarity, maxStacks,
  requires: [], excludes: [],
  mutation: null,        // clave de capa visual
  apply(stats, stacks) {},
  hooks: { onKill(ctx) {} }
}
```

### Entidad

Todas las entidades vivas (jugador, enemigos, proyectiles, partículas, recogibles) son
objetos planos de forma estable, tomados de un **pool**. Cero asignaciones en el bucle
caliente. Borrado por intercambio con el último elemento, nunca `filter` por frame.

### Lienzo

Ancho lógico fijo de 480 unidades. Alto lógico = `480 * (alto / ancho)`, acotado entre 760 y
1080. Todo se dibuja en unidades lógicas y se escala una sola vez. `devicePixelRatio` con
tope en 2.

---

## 3. Bucle de juego

```
MENÚ → PARTIDA → PISO → SALA → oleadas por puertas telegrafiadas → limpiar
     → recompensa/elección de habilidad → siguiente sala → JEFE → siguiente piso
     → JEFE FINAL → VICTORIA
MUERTE → estadísticas + núcleos ganados → LABORATORIO → MENÚ
```

Un piso son 7 salas más la del jefe. La secuencia base se baraja por bloques:
`combate, combate, tesoro|élite, combate, tienda, combate, élite, jefe`.

**Tensión central del control:** el disparo es automático pero **solo mientras el jugador
está quieto**. Moverse o disparar es la decisión que se toma cada segundo de partida.

---

## 4. Reparto por fases

Cada fase deja el juego ejecutable y jugable, y termina en un commit.

| # | Fase | Entrega |
|---|---|---|
| 1 | Base | Vite, lienzo escalado, bucle fijo, entrada de un dedo, cuadrado que se mueve |
| 2 | Combate | Proyectiles, disparo al estar quieto, 4 enemigos, daño, muerte |
| 3 | Salas | Límites, puertas, oleadas, telegrafía, limpieza, transición |
| 4 | Habilidades | Sistema, `recalcStats()`, hooks, pantalla de elección, 34 habilidades |
| 5 | Resto de habilidades | Hasta 100, con mutaciones visuales e invocaciones |
| 6 | Enemigos | 12 arquetipos + modificadores de élite |
| 7 | Jefes | Los 5, uno por commit, con fases y prueba |
| 8 | Pisos | 5 pisos, tipos de sala, tienda, altar, tesoro, final |
| 9 | Meta-progresión | Núcleos, Laboratorio, clases, códice, guardado versionado, Abismo |
| 10 | Sensación | Partículas, screenshake, hitstop, audio, música procedural |
| 11 | QA | Simulador headless, tests de habilidades y jefes, rendimiento, balance |
| 12 | Android | Capacitor, iconos, wake lock, botón atrás, documentación de publicación |

---

## 5. Estado actual

**Fase 1 completada.** Lienzo escalado con safe areas, bucle de timestep fijo con
interpolación, joystick flotante con Pointer Events, jugador con inercia acotado al área
jugable, selector de idioma en el primer arranque y persistencia con tres niveles de
respaldo.
