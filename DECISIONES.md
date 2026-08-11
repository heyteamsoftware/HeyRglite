# Decisiones

Registro de las decisiones de diseño que no venían fijadas en el encargo, o en las que las
tres ideas de partida se contradecían entre sí. Una línea de justificación cada una.

---

### Stack: JavaScript + Canvas 2D + Vite + Capacitor

Las ideas 1 y 2 pedían Kotlin con Jetpack Compose; la idea 3, JavaScript con Canvas. Se elige
JavaScript porque el plan de 12 fases adoptado está construido sobre él: el simulador headless
de QA, `npm run check` y el empaquetado con Capacitor forman parte del mismo tejido, y con
Kotlin se perdería el simulador, que es justamente lo que garantiza que 100 habilidades y 5
jefes no se rompan entre sí.

### Idioma: código en inglés, interfaz en español o inglés a elección del jugador

La idea 3 pedía todo en español. Se separa: los nombres de código siguen la convención del
ecosistema, y los textos viven en `src/data/texts.js` con un selector en el primer arranque,
que además deja el juego listo para más idiomas sin tocar una sola pantalla.

### Disparo automático permanente, también en movimiento

La idea 3 proponía disparar **solo estando quieto**, para crear la tensión de «moverse o
disparar». Se descarta a favor del disparo continuo de las ideas 1 y 2, más inmediato y
accesible. **Consecuencia asumida:** al desaparecer esa tensión, la profundidad tiene que venir
de otro sitio, así que se refuerzan deliberadamente el esquivar (patrones enemigos legibles y
telegrafiados), el posicionamiento (enemigos que castigan quedarse quieto, como el blindado
frontal y el orbitador) y la elección de habilidades. El indicador `isStill` del jugador se
conserva porque varias habilidades futuras dependen de estar quieto o en movimiento.

### Bloqueo de entrada de 250 ms al mostrar una pantalla

Un solo toque atravesaba tres pantallas seguidas: el toque que cierra una pantalla activaba el
botón que quedaba debajo. En Android el problema es peor, porque el `click` sintético llega
mucho después del `pointerup`, sobre un DOM que ya ha cambiado. El bloqueo es la solución
mínima que cubre ambos casos.

### La arena se recorta con las safe areas, no con márgenes fijos

Los insets del dispositivo se suman a los márgenes del diseño en vez de sustituirlos, de forma
que en un móvil con notch se pierde área de juego pero nunca queda un borde jugable oculto bajo
el recorte o la barra de gestos.

### Primera prueba en emulador Android en la fase 12

Se mantiene el plan original: desarrollo íntegro en navegador y empaquetado al final.
