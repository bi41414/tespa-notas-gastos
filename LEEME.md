# TESPA · Notas de gastos: puesta en marcha

App web personal para registrar gastos de trabajo (operativos y de viaje) con la foto del ticket, y generar cada mes el informe para la compañía en PDF y Excel. Se instala en el móvil con su icono y se entra con usuario (correo) y contraseña.

Funciona igual que la app de control horario: Firebase (plan gratuito Spark, sin tarjeta) para el acceso y los datos, y GitHub Pages para publicarla. Las fotos de los tickets se guardan comprimidas dentro de la base de datos, así que no hace falta Firebase Storage (que exige tarjeta).

## Qué tienes que hacer tú (unos 15 minutos)

Todo se hace con tu cuenta de Google en https://console.firebase.google.com

1. **Crear el proyecto.** "Crear un proyecto" con el nombre `tespa-notas-gastos`. Puedes desactivar Google Analytics. Si Firebase le pone otro ID (por ejemplo `tespa-notas-gastos-1a2b3`), dímelo.
2. **Activar el acceso con correo.** Compilación > Authentication > Comenzar > Correo electrónico/contraseña > Habilitar > Guardar.
3. **Crear tu usuario.** Authentication > Usuarios > Agregar usuario: tu correo y la contraseña que quieras usar en la app. No hay registro público: solo entra quien des de alta aquí.
4. **Crear la base de datos.** Compilación > Firestore Database > Crear base de datos. Edición Standard, modo **producción**. Ubicación: la que te sugiera o `europe-southwest1 (Madrid)`, como la de fichajes.
5. **Poner las reglas de seguridad.** Firestore Database > pestaña Reglas, borra lo que hay, pega el contenido de `firestore.rules` y pulsa Publicar.
6. **Registrar la app web.** Rueda dentada > Configuración del proyecto > Tus apps > icono `</>`. Nombre: `TESPA Gastos`. No marques Firebase Hosting. Copia el bloque `firebaseConfig` y envíamelo (no es secreto).

## Qué hago yo después

- Pongo tu configuración en `firebase-config.js` y la publico en GitHub Pages.
- Te digo qué dominio añadir en Authentication > Configuración > Dominios autorizados (`bi41414.github.io`).
- Te paso el enlace para instalarla.

## Instalar en el móvil

- **Android (Chrome):** abrir el enlace > menú ⋮ > "Instalar aplicación" o "Añadir a pantalla de inicio".
- **iPhone (Safari):** abrir el enlace > botón Compartir > "Añadir a pantalla de inicio".
- Aparece el icono **TESPA Gastos**. La sesión queda abierta hasta que pulses "Cerrar sesión".
- Sin cobertura se pueden seguir registrando gastos: se envían solos al volver la conexión.

## Otras personas

Cualquiera puede usar la app con su propia cuenta:

1. Abre https://bi41414.github.io/tespa-notas-gastos/ en el móvil (Safari en iPhone, Chrome en Android).
2. Pulsa **Crear una cuenta nueva**: nombre, apellidos, correo (será su usuario) y contraseña.
3. Instálala en el móvil como se explica arriba (Compartir > Añadir a pantalla de inicio).

Cada persona solo ve sus propios gastos. La copia en Drive (diaria e informes) es solo para el dueño del script. En **Perfil** cada uno completa sus datos (documento, teléfono, departamento, cargo), que salen en la cabecera del informe, y puede cambiar su contraseña.

Límites del plan gratuito de Firebase (Spark): 1 GB de datos en total (unas 1.500-2.500 fotos de tickets entre todos), 50.000 lecturas y 20.000 escrituras al día. Para cerrar el registro a gente nueva: Firebase > Authentication > Configuración > Acciones del usuario > desmarca **Habilitar la creación (registro)**.

## Cómo se usa

- **Nuevo gasto:** Operativo (comida, combustible, compra material, otros) o Viaje (comida/cena, taxis, tiquetes, otros, con país). Fecha, importe, divisa (EUR por defecto), forma de pago (contado o tarjeta de crédito) y comentarios. Si la divisa no es EUR, la app calcula el total en euros con el cambio del día del gasto (tipos diarios gratuitos de fawazahmed0/exchange-api; respaldo: Banco Central Europeo vía Frankfurter). Se puede corregir a mano, por ejemplo con lo que cobró la tarjeta. Ese total es el que usa el informe. Al guardar pide la foto del ticket; se puede añadir más tarde o marcar "no tiene ticket". Después: "+ Registrar otro gasto" o "Corregir este gasto".
- **Mis gastos:** los gastos de cada mes, con totales por divisa y filtro de pendientes de ticket.
- **Informes:** tasas de cambio a euros, anticipo, descarga del PDF (con los tickets en anexo) y del Excel, y cierre del mes. Un mes cerrado no se puede modificar (también lo impiden las reglas de seguridad); se puede reabrir.
- En el móvil, al descargar se abre el menú Compartir: puedes guardarlo en Archivos o enviarlo por correo directamente.

## Copia de seguridad diaria en Google Drive

Una sola vez, desde el ordenador y con la misma cuenta de Google de Firebase:

1. Abre https://script.google.com y pulsa **Nuevo proyecto**. Ponle de nombre `TESPA gastos copia de seguridad`.
2. Borra el contenido de `Código.gs` y pega el de `copia-seguridad/Codigo.gs`. Si el ID del proyecto de Firebase no es `tespa-notas-gastos`, cámbialo en la línea `const PROYECTO`.
3. Rueda dentada **Configuración del proyecto** > marca **Mostrar el archivo de manifiesto "appsscript.json"**. Vuelve al editor, abre `appsscript.json` y sustituye su contenido por el de `copia-seguridad/appsscript.json`.
4. Arriba, en el desplegable de funciones, elige **instalar** y pulsa **Ejecutar**. Acepta los permisos (Google avisará de que la app no está verificada: es tu propio script; pulsa "Configuración avanzada" > "Ir a…").
5. Listo: en la carpeta **TESPA Notas de gastos** de tu Drive aparece "Copia de seguridad", con la hoja **Copia de seguridad gastos** (una pestaña por mes) y las fotos de los tickets. Se actualiza cada noche a las 3:00 (hora de Bogotá).

### Enviar el informe por correo

En **Informes**, escribe el correo de la compañía y pulsa **Enviar por correo (PDF y Excel)**.

- Si el script está publicado como aplicación web (siguiente apartado), el correo sale solo, desde la cuenta de Gmail del dueño del script, con el PDF y el Excel adjuntos, copia al usuario y "responder a" su correo.
- Las demás personas de la app pueden usar el mismo envío si la URL del script está en `firebase-config.js` (`export const scriptUrl = '...'`), pero solo hacia las direcciones de `DESTINOS_PERMITIDOS` en `Codigo.gs`. Así nadie puede usar tu Gmail para escribir a otras direcciones.
- Sin script, la app abre el correo del móvil (menú Compartir) con los dos archivos, o en el ordenador los descarga y abre un correo nuevo para adjuntarlos.

### Guardar los informes en Drive al generarlos

Con el mismo script (después de los pasos anteriores):

1. En el editor de Apps Script, arriba a la derecha: **Implementar** > **Nueva implementación**.
2. En la rueda dentada de "Seleccionar tipo" elige **Aplicación web**.
3. Descripción: `Informes`. **Ejecutar como: Yo**. **Quién tiene acceso: Cualquier usuario**. Pulsa **Implementar** (y acepta permisos si los pide).
4. Copia la **URL de la aplicación web** (empieza por `https://script.google.com/macros/s/` y termina en `/exec`).
5. En la app, pestaña **Informes**, pégala en **Copia de los informes en Google Drive**.

Desde entonces, cada PDF o Excel que generes se guarda también en **TESPA Notas de gastos / Informes / AAAA**. Si generas otra vez el mismo mes, se sustituye; al cerrar el mes, el borrador se quita. Solo se aceptan envíos de tu usuario de la app (el primero que envía un informe). Si cambias el código del script, haz **Implementar > Gestionar implementaciones > editar > Versión nueva** para que la URL siga igual.

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | La app |
| `informes.js` | Generación del informe en PDF y Excel |
| `firebase-config.js` | Datos de tu proyecto de Firebase (ya configurado) |
| `firestore.rules` | Reglas de seguridad: cada uno solo ve lo suyo; un mes cerrado no se toca |
| `manifest.webmanifest`, `sw.js`, `icons/` | Instalación en el móvil con el icono TESPA Gastos |
| `vendor/` | jsPDF, jsPDF-AutoTable y ExcelJS (licencia MIT) |
| `copia-seguridad/` | Script de Google Apps Script para la copia diaria en Drive |
| `pruebas/` | Pruebas de las reglas (`npx firebase emulators:exec --only firestore --project demo-gastos "node pruebas/reglas.test.mjs"`) |

## Cómo se guardan los datos

- `usuarios/{uid}`: nombre y departamento para el informe.
- `usuarios/{uid}/gastos/{id}`: `tipo`, `fecha`, `categoria`, `importe`, `divisa`, `pais`, `comentario`, `ticket` (id de la foto), `sinTicket`, `creado`, `pago` (`Contado` o `Tarjeta de crédito`), `importeEur` (total en euros cuando la divisa no es EUR).
- `usuarios/{uid}/tickets/{id}`: foto del ticket (`img`, JPEG comprimido de menos de 1 MB).
- `usuarios/{uid}/meses/{AAAA-MM}`: `tasas` a euros, `fuente`, `anticipo`, `cerrado`, `fechaCierre`.
