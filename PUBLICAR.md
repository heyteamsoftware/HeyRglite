# Publicar HeyRglite en Google Play

- **Nombre:** HeyRglite
- **Paquete (`applicationId`):** `com.heyteamsoftware.heyrglite`
- **Orientación:** vertical fija
- **Conexión:** ninguna. El juego funciona completamente sin red.

---

## 1. Compilar

```bash
npm test
```

No publiques nada si esto falla. Encadena el type-check, las invariantes de las 100
habilidades, las de los 5 jefes y 120 partidas completas simuladas.

```bash
npm run build
npx cap sync android
```

`build` genera `dist/` y `sync` lo copia al proyecto Android y actualiza los plugins.
**Hay que ejecutar `sync` después de cada `build`**, o el APK llevará la versión anterior del
juego.

### APK de depuración, para probar en un dispositivo o emulador

```bash
cd android && ./gradlew assembleDebug
```

Sale en `android/app/build/outputs/apk/debug/app-debug.apk`. Instalar con
`adb install -r <ruta>`.

### AAB firmado, para Play

Play exige un Android App Bundle firmado, no un APK.

1. Crea el almacén de claves una sola vez y **guárdalo fuera del repositorio**. Si lo pierdes
   no podrás volver a actualizar la aplicación nunca:

   ```bash
   keytool -genkey -v -keystore heyrglite.keystore -alias heyrglite \
     -keyalg RSA -keysize 2048 -validity 10000
   ```

2. Crea `android/keystore.properties` (ya está en `.gitignore`):

   ```properties
   storeFile=../../heyrglite.keystore
   storePassword=...
   keyAlias=heyrglite
   keyPassword=...
   ```

3. En `android/app/build.gradle`, dentro de `android { }`:

   ```gradle
   def keystoreProperties = new Properties()
   def keystorePropertiesFile = rootProject.file("keystore.properties")
   if (keystorePropertiesFile.exists()) {
       keystoreProperties.load(new FileInputStream(keystorePropertiesFile))
   }

   signingConfigs {
       release {
           storeFile file(keystoreProperties['storeFile'])
           storePassword keystoreProperties['storePassword']
           keyAlias keystoreProperties['keyAlias']
           keyPassword keystoreProperties['keyPassword']
       }
   }
   buildTypes {
       release {
           signingConfig signingConfigs.release
           minifyEnabled true
           shrinkResources true
       }
   }
   ```

4. ```bash
   cd android && ./gradlew bundleRelease
   ```

   Sale en `android/app/build/outputs/bundle/release/app-release.aab`.

### Versionado

En `android/app/build.gradle`. `versionCode` es un entero que **debe subir en cada envío**;
`versionName` es lo que ve el jugador.

```gradle
versionCode 1
versionName "1.0.0"
```

---

## 2. Declaración de seguridad de los datos

Es la parte que suele bloquear publicaciones, y aquí es trivial porque el juego no recoge
nada. Responde en la consola de Play:

| Pregunta | Respuesta |
|---|---|
| ¿La app recoge o comparte datos de usuario? | **No** |
| ¿Los datos se cifran en tránsito? | No aplica, no hay transmisión |
| ¿El usuario puede solicitar el borrado? | No aplica, no hay datos en servidor |

El progreso se guarda **solo en el dispositivo**, con `Capacitor Preferences` y respaldo en
`localStorage`. No hay analíticas, ni publicidad, ni SDK de terceros, ni peticiones de red.

**Permisos en el manifiesto:** ninguno más allá de los que Capacitor añade por defecto.
Antes de enviar, revisa `android/app/src/main/AndroidManifest.xml` y elimina cualquier
`<uses-permission>` que no necesites. `INTERNET` no hace falta y conviene quitarlo: reduce la
superficie de la declaración y es coherente con que el juego sea offline.

---

## 3. Clasificación por edades

Cuestionario IARC. El contenido es **violencia fantástica abstracta**: formas geométricas que
se destruyen, sin sangre, sin figuras humanas, sin texto ofensivo, sin compras, sin chat ni
interacción entre usuarios.

Resultado esperado: **PEGI 7 / ESRB Everyone 10+** o inferior.

---

## 4. Ficha de la tienda

- **Título (30 caracteres):** `HeyRglite`
- **Descripción breve (80):** `Un cuadrado. Cinco pisos. Cien habilidades. Un solo dedo.`
- **Descripción completa:** el gancho es la mutación. Cuenta que empiezas siendo un cuadrado
  blanco y terminas convertido en una criatura irreconocible, y que cada partida construye una
  distinta.

### Recursos gráficos que hay que preparar

| Recurso | Requisito |
|---|---|
| Icono | 512×512 PNG, 32 bits, sin transparencia |
| Gráfico de cabecera | 1024×500 PNG o JPEG |
| Capturas de teléfono | mínimo 2, entre 320 px y 3840 px de lado |

El icono adaptativo de Android vive en `android/app/src/main/res/mipmap-*`. Capacitor genera
uno por defecto: **sustitúyelo antes de publicar**. Las capturas se sacan directamente del
emulador con `adb shell screencap`.

---

## 5. Lista de comprobación antes de enviar

- [ ] `npm test` sin fallos
- [ ] `npm run build && npx cap sync android` ejecutados en ese orden
- [ ] `versionCode` incrementado
- [ ] AAB firmado con el almacén de claves de producción
- [ ] `webContentsDebuggingEnabled` en `false` (ya lo está en `capacitor.config.json`)
- [ ] Icono adaptativo propio, no el de plantilla
- [ ] Permisos innecesarios eliminados del manifiesto
- [ ] Probado en un dispositivo real, no solo en el emulador
- [ ] Probado el botón atrás: pausa en partida, dos pulsaciones para salir en el menú
- [ ] Probado cerrar y reabrir: el progreso permanente se conserva
