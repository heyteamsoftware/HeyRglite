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

## 5. Sinergias

Las sinergias no son un sistema aparte. Salen de que las habilidades escriben en el mismo
pliego de estadísticas, así que combinar dos produce un resultado mayor que la suma sin que el
motor tenga que saber nada. Estas son las que están diseñadas a propósito:

| Combinación | Por qué es más que la suma |
|---|---|
| Veneno + Plaga | El veneno se propaga al morir el portador; en una oleada densa se encadena |
| Quemadura + Incendio | Igual que la anterior, pero premia agrupar enemigos con el agujero negro |
| Rebote + salas pequeñas | Un proyectil que rebota recorre la sala entera y multiplica sus impactos |
| Perforación + Abanico | Cada proyectil del abanico atraviesa varios enemigos alineados |
| Escudo + Descarga | Romper el escudo pasa de ser una pérdida a ser un ataque en área |
| Esquiva + Estela | Cada esquiva se convierte en daño; la evasión se vuelve ofensiva |
| Crítico + Verdugo | Los críticos ejecutan por debajo del 12%, saltándose la vida restante |
| Ácido + cualquier fuente de daño | El ácido amplifica todo lo que llega después, incluidas cadenas y auras |
| Cadena + Conductivo | La cadena pasa de ser un extra a ser la fuente principal de daño |
| Aura + Agujero Negro | El pozo gravitatorio mete a todos dentro del aura a la vez |
| Nova + Corona | Dos fuentes de onda expansiva que se solapan y limpian la sala |
| Adrenalina + Pacto de Sangre | Menos vida máxima significa estar siempre en el tramo de bonificación |
| Robo de Vida + Cadencia | El robo escala con impactos por segundo, no con daño por impacto |
| Escarcha + Congelación | La ralentización mantiene a los enemigos dentro del radio de congelación |
| Imán + Codicia | Recoger más oro y que valga más se compone en la economía de la tienda |
| Francotirador + Tirador | Bonificación a larga distancia sobre un arma diseñada para esa distancia |

**Costes reales.** Diez habilidades cobran algo a cambio, para que elegir duela: Núcleo Denso,
Sobrecarga, Cañón Recortado, Cañón de Cristal, Titán, Diminuto, Baluarte, Pacto de Sangre,
Jugador y Sombra.

---

## 6. Estado actual

**Las doce fases completadas.** El juego se recorre de principio a fin: menú → 5 pisos →
5 jefes → victoria, y al morir se conservan los núcleos con los que comprar mejoras
permanentes.

Verificación automática, encadenada en `npm test`:

- Type-check con JSDoc sobre todo `src/` y `tools/`, sin errores.
- 867 pliegos de estadísticas validados: cada habilidad sola hasta su tope, en parejas
  aleatorias, y una build absurda con las 100 al máximo a la vez.
- Los 5 jefes instanciados y llevados por todas sus fases, comprobando que ninguna deja
  ataques huérfanos y que se respetan la telegrafía mínima y el respiro entre fases.
- 150 partidas completas simuladas sin un solo fallo, con las **100 habilidades** apareciendo
  al menos una vez y algo más de la mitad de las partidas llegando al piso 5.

### Bugs que encontró el simulador y no se veían jugando

Merece la pena dejarlos anotados, porque justifican el coste de haber construido el simulador
antes que el contenido:

1. **Envoltura de ángulos con el operador resto.** En JavaScript `%` conserva el signo del
   dividendo, así que el truco habitual `((a + PI) % TAU) - PI` devuelve basura con entradas
   negativas. Como los ángulos acumulados crecen sin límite, la comprobación de exposición del
   Relojero era casi siempre falsa y el jefe resultaba prácticamente invulnerable.
2. **Proyectiles rápidos que atravesaban enemigos.** Comprobar solo la posición final del paso
   deja pasar cualquier proyectil que recorra más que el tamaño del objetivo: a 60 Hz, un
   disparo de 900 u/s avanza 15 unidades por paso. Ahora la colisión es barrida.
3. **Abanico con número par de proyectiles.** Dejaba vacía la línea central, así que un blanco
   pequeño a media distancia se colaba entre los disparos y no recibía nada. La volea converge
   sobre el objetivo.
4. **Sanadores curándose entre sí** indefinidamente en una esquina, impidiendo limpiar la sala.
5. **Enemigos exactamente superpuestos** que nunca se separaban, porque el caso de distancia
   cero estaba excluido del código de separación.
6. **El disparo automático no consideraba al jefe** como objetivo, lo que hacía las salas de
   jefe literalmente imposibles de limpiar.
