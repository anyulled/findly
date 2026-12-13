# Planificador de publicaciones para eventos

Findly es una aplicación personal para preparar anuncios de eventos en varias cuentas sociales. El alcance acordado está en [docs/especificacion.md](docs/especificacion.md); la configuración y los servicios que aún faltan están en [docs/setup.md](docs/setup.md).

![Ilustración de un calendario que conecta comunidades con publicaciones programadas.](docs/assets/findly-community-planning.png)

## Estado

La aplicación incluye:

- Una página de presentación pública con acceso al espacio de trabajo desde la esquina superior derecha.
- Un calendario con vistas quincenal, semanal y mensual. Cuando hay más de tres publicaciones en un día, el control «+N más» muestra todas con su cuenta, red y estado; cada una abre su detalle sin cambiar el intervalo.
- Una pestaña «Revisiones» dedicada que reúne las publicaciones pendientes de revisión y las que tienen incidencias de envío agrupadas por evento próximo, con filtros rápidos («Todas», «Pendientes de revisión», «Fallidas»), aprobación individual o en lote por evento, edición en modal y descarte de borradores. El modal permite reintentar la generación de texto con IA (cadena Groq -> OpenAI -> respaldo) mediante «✨ Reintentar con IA» y reprogramar manualmente la fecha y hora a otro día con selector interactivo, respetando la fecha personalizada en Buffer.
- Alta manual con datos o pegando la URL pública de Meetup/Luma para extraer los datos disponibles, revisarlos y corregirlos antes de guardar. Elige las cuentas destinatarias; la selección se conserva para completar recordatorios.
- Borradores para LinkedIn, X y Bluesky, con fechas recordatorio a 14, 7 y 1 día del evento, a las 13:00 de `Europe/Madrid`. Se omiten las fechas cuyo horario ya pasó.
- Tres cuentas de ejemplo con prompts de voz editables, edición y eliminación de borradores en revisión, y validación local del límite de texto por red. Los recordatorios descartados no vuelven a generarse; los ya aprobados o enviados no se pueden eliminar desde este control.
- El primer acceso persistente crea las tres cuentas mediante una operación de base de datos idempotente; las cargas simultáneas o una recarga tras una creación parcial no duplican cuentas.
- Modos globales de revisión y automático. En revisión, una aprobación programa el texto en Buffer y guarda ese mismo texto como ejemplo de estilo; en automático, los borradores generados por Groq se programan sin convertirse en ejemplos, y los borradores básicos quedan en revisión.
- Detección automática del canal de Buffer por cuenta y red, con selección explícita cuando hay varios destinos. Las publicaciones usan el instante `due_at` (13:00 `Europe/Madrid`) convertido a UTC y la programación exacta `customScheduled`.
- Sistema de notificaciones toast accesible y apilable (shadcn/ui basado en Base UI `@base-ui/react`), anclado en la esquina inferior derecha con colores semánticos diferenciados: verde (`success`) para operaciones exitosas como aprobaciones de posts o creaciones de eventos, amarillo (`warning`) para avisos y conciliaciones pendientes, y rojo (`error`) para fallos. Incluye auto-descarte a los 5 segundos, descarte manual y enlaces/botones interactivos de acción («Ver detalle»).
- Componentes accesibles de interfaz estandarizados con shadcn/ui sobre `@base-ui/react`: botones (`Button` con variantes y tamaños), modal accesible de alta de evento (`Dialog`), panel lateral deslizable de detalle de publicación (`Sheet`), navegación por pestañas (`Tabs`), etiquetas de estado y redes (`Badge`), tarjetas de contenido (`Card`), barras de progreso accesible (`Progress`), marcadores de posición animados (`Skeleton`), casillas de verificación accesibles (`Checkbox`), interruptores (`Switch`), diálogos de confirmación (`AlertDialog`), menús desplegables (`DropdownMenu`), selectores (`Select`), tablas de datos accesibles (`Table`), paneles colapsables (`Accordion`), tooltips (`Tooltip`) y ventanas emergentes (`Popover`).
- Iconografía vectorial coherente (`lucide-react` y componente `NetworkIcon` basado en `shadcn.io/icons`) en el menú lateral, encabezados, vistas de calendario, tarjetas de revisión, cuentas y modales, sustituyendo símbolos y emojis planos por SVG accesibles con soporte `currentColor`.
- Modo oscuro automático sin parpadeo (FOUC), seleccionado automáticamente en base a las preferencias del sistema del usuario (`prefers-color-scheme: dark`) mediante tokens semánticos CSS y ratios de contraste WCAG AA en tablas, métricas KPI, insignias e indicadores de distribución.
- Estados persistentes para envíos en curso, confirmados, rechazados y resultados inciertos. Los resultados inciertos requieren conciliación manual; un envío en curso no se puede liberar como ausente ni reintentar. Las respuestas quedan vinculadas al intento que las originó.
- Un modo demo que guarda datos en el navegador y una ruta de persistencia con Supabase, autenticación de Google y acceso restringido al correo propietario.

En modo demo, el dashboard genera textos con plantillas locales y guarda los datos en el navegador; nunca llama a Buffer. Con Supabase, los eventos nuevos usan Groq en el servidor (descubriendo dinámicamente el modelo de chat activo de menor coste desde `GET /openai/v1/models` con `reasoning_effort: "low"` para modelos de razonamiento) para generar cada borrador con la voz de la cuenta y ejemplos aprobados de la misma cuenta, red e idioma. Cada texto pasa por validación determinista antes de enviarse; si Groq falla o falta `GROQ_API_KEY`, se recurre al fallback configurado (OpenAI o plantilla determinista) y si usa plantilla permanece en revisión. Su detalle indica el motivo seguro y el origen del texto; los borradores anteriores tienen origen desconocido. La sincronización automática de fuentes solo añade eventos y publicaciones con fecha estrictamente posterior al día en que se procesan. En **Ajustes → Fuentes de eventos y publicaciones**, el botón **Sincronizar ahora** consulta los eventos futuros y permite al usuario elegir qué eventos programar. Cada fuente permite configurar las cuentas y los canales específicos (redes) de publicación para cada cuenta asociada (por ejemplo, Substack solo a X y Bluesky, Luma a todos, RSS solo a LinkedIn). Para fuentes de Substack, un panel dedicado muestra las publicaciones en orden cronológico inverso y permite generar los posts en redes a demanda. En revisión, aprobar un texto añade un ejemplo de estilo y programa ese post en Buffer. En automático, los borradores generados por Groq se programan sin añadir ejemplos; los borradores básicos quedan en revisión. Configura `BUFFER_API_KEY_PERSONAL`, `BUFFER_API_KEY_BARCELONA_JUG` y `BUFFER_API_KEY_SOFTWARE_CRAFTERS_BARCELONA` en el servidor, una clave por cuenta. Findly detecta el canal conectado al programar la publicación. Si la clave da acceso a varios canales de la misma red, indica el destino en **Cuentas**. Los rechazos explícitos se pueden corregir y reintentar; si el resultado de Buffer es incierto, revisa la cola y registra su ID o confirma explícitamente que no existe antes de permitir un reintento. Mientras un envío esté en curso no se puede confirmar su ausencia. Si el proceso se interrumpe y la publicación no aparece en Buffer, el estado puede quedar bloqueado en `scheduling`: la aplicación aún no puede probar que el intento original haya terminado y no lo libera automáticamente. El estado `scheduled` indica que Buffer aceptó la programación, no que la red ya lo publicó. `POST /api/cron/sync` importa eventos y publicaciones futuros y genera los recordatorios elegibles; el endpoint acepta una sesión same-origin del propietario para la ejecución manual o `CRON_SECRET` para los invocadores externos; el middleware deja pasar únicamente ese POST para que la ruta aplique esa autorización. Aún no hay una tarea cron externa configurada. Meetup no se sincroniza de forma automática; la extracción manual desde URLs públicas de eventos está limitada a los datos publicados en su HTML.

Si Groq limita una solicitud (HTTP 429), Findly prueba los siguientes modelos elegibles de la lista antes de recurrir a OpenAI o a la plantilla. Estadísticas conserva cada intento, aunque un modelo posterior genere el borrador.

Si el proceso se interrumpe después de guardar publicaciones `approved`, la siguiente sincronización recupera hasta 50 pendientes por ejecución, incluso para eventos manuales o sin fuentes Luma activas. La recuperación y los envíos automáticos nuevos de Luma comparten un presupuesto de 10 segundos de tiempo de envío; la lectura de fuentes y la generación de textos no lo consumen. Una solicitud ya iniciada puede tardar hasta su propio timeout. Solo envía las cuentas aún asociadas a la fuente del evento y utiliza la reclamación por publicación; los estados `scheduling`, `failed` y `needs_reconciliation` no se reintentan automáticamente. La recuperación también procesa aprobaciones anteriores si después cambió el modo global a revisión. **Ajustes → Fuentes → Sincronizar ahora** permite ejecutar la sincronización y recuperación manualmente; el resultado indica cuántas se programaron, si hay incidencias y si conviene volver a ejecutar por pendientes. No se crean nuevos ejemplos de estilo durante la recuperación. Si hay envíos rechazados, inciertos o errores inesperados, el endpoint responde HTTP 503 con los contadores para que el monitor del cron pueda avisar.

El repositorio no incluye credenciales de proveedor ni un despliegue de producción. En un espacio conectado, **Ajustes → Fuentes de eventos y publicaciones** permite gestionar fuentes, elegir canales por cuenta, iniciar la sincronización manual y explorar publicaciones de Substack; cron-job.org puede invocar el mismo endpoint cada seis horas con `CRON_SECRET`. La demo no consulta feeds. Las fuentes con eventos importados se retiran (archivan) en lugar de eliminarse, para conservar eventos, publicaciones y ejemplos; la migración `202610310012` añade `archived_at` y `retire_source()`, y `202611020002` añade soporte de canales por cuenta y fuentes Substack nativas. La programación está implementada con pruebas mock; antes de usarla en producción, configura los canales y valida el resultado con cuentas reales. La sincronización de cambios de fecha y cancelaciones queda fuera de la primera fase.

Software Crafters Barcelona tiene destinos para LinkedIn, Bluesky y X.

## Desarrollo local

Requiere la versión de Node.js indicada por el entorno de CI (Node.js 22).

```bash
npm ci
npm run dev
```

Abre http://localhost:3000 para ver la página de presentación; **Acceder** abre el espacio de trabajo en `/workspace`. Sin variables de Supabase, el espacio funciona en modo demo en desarrollo. En producción, el espacio requiere Supabase y la cuenta autorizada. Para configurar persistencia y acceso con Google, sigue [docs/setup.md](docs/setup.md) y usa `.env.example` como referencia; las credenciales reales no deben añadirse al repositorio. La validación y aplicación automática de migraciones se describe en [docs/database-migrations.md](docs/database-migrations.md).

## Comprobaciones

```bash
npm run lint
npm run test:unit
npm run build
npx playwright install chromium
npm run test:e2e
```

Los tests unitarios usan fixtures y `fetch` simulado; los E2E usan el modo demo local. Ninguno verifica integraciones reales con Supabase, Groq, Buffer, Luma ni Meetup. CI ejecuta lint, tests unitarios, build, cobertura de lógica, migraciones contra Postgres local y Playwright. Después de fusionar cambios de migración a `main`, GitHub Actions aplica las migraciones pendientes si las credenciales de despliegue están configuradas. La protección de `main` debe exigir `Coverage (80%)`, `Database migrations`, `Documentation and Sync` y `E2E (Playwright)`.

Para desplegar los cambios de canales y voz por red, aplica primero las [migraciones de ajustes](docs/database-migrations.md#settings-rollout). Son compatibles con la aplicación anterior.
