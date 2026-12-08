# Contexto del proyecto

Versión de producto: **1.2.6.2** (`package.json` y `client/package.json`). En pantalla: `v 1.2.6.2`.

Este archivo describe el sistema tal como está en el código. No reemplaza `AGENTS.md` (cómo trabajar) ni `CHANGELOG.md` (qué cambió).

## Qué es

Plataforma de restaurante (Resto FADEY / restaurant-platform): caja, salón, producción, delivery, inventario, personal, facturación electrónica SUNAT y asistentes de impresión (PC y Android).

El asistente Android **no vive en este repo**. El cliente lo descarga desde `Fadey-Mobile-Assistant` (`client/src/utils/printingAssistantDownload.js`). Ese APK habla con esta API.

## Stack

| Capa | Tecnología |
|---|---|
| API | Node.js `>=22.5.0`, Express, Socket.IO |
| Datos | SQLite. Archivo `restaurant.db` o `DB_PATH`. Motor en `server/database.js` y `server/sqliteEngine.js` (motor nativo `node:sqlite` con WAL en la nube y en el escritorio, porque la API de Electron corre como proceso hijo con `ELECTRON_RUN_AS_NODE`; `sql.js` queda solo como respaldo si el nativo no carga) |
| Cliente | React 18, Vite 5, Tailwind 3, React Router 6, socket.io-client, i18next |
| Escritorio | Electron 37, `electron/main.js`, electron-builder. `appId` `com.restofadey.desktop`. Producto visible: Resto FADEY |
| E-fact | Python en `server/efact` (bot local, puerto típico 8765) |
| Central SaaS | `apps/central-platform` (`@restofadey/central-platform`), paquetes `packages/shared-*` |
| Hora de negocio | `America/Lima` (`server/utils/appDateTime.js`). En Render, SQLite está en UTC |

`README.md` de la raíz está desactualizado (cita `better-sqlite3` como motor único y lista usuarios de demo). La fuente de verdad es el código y este archivo.

## Arranque

- Desarrollo: `npm run dev` → API en el puerto `PORT` (defecto **3001**) y Vite en **5173**.
- `JWT_SECRET` es obligatoria para la API.
- Nube: un Web Service de Render por cliente (`bash scripts/render-build.sh` / `bash scripts/render-start.sh`). Sirve API + `client/dist` en el mismo origen (`/api`). Guía: `DEPLOY_RENDER.md`. No se usa front en Vercel.
- `LISTEN_HOST` es `0.0.0.0` si `RENDER` está definido; si no, `127.0.0.1`.
- App empaquetada: la API embebida escucha en **3001**; el puente de impresión del asistente empieza en **3002** (`electron/main.js`).
- Revisión antes de publicar: `npm run lint` (sintaxis del servidor y ESLint de servidor y cliente, `eslint.config.mjs`; solo los errores frenan, `npm run lint:warnings` muestra la limpieza pendiente) y `npm run test:unit` (flujos de dinero en `tests/moneyFlows.test.js` recepción parcial en `tests/partialReception.test.js` informe de compras en `tests/purchasesReport.test.js`, presentaciones, vencimientos y registro de errores contra el servidor real con una base temporal, más las pruebas de RR. HH.). `npm run preflight` corre los dos.

## Árbol útil

- `client/` — UI. Entrada de rutas: `client/src/App.jsx`. Módulos de menú: `client/src/utils/staffModuleAccess.js`.
- `server/index.js` — montaje de la API y Socket.IO.
- `server/routes/` — un archivo por prefijo.
- `server/services/` — reglas de negocio (jornadas, facturación, inventario, IA, RR. HH.).
- `server/efact/` — emisión SUNAT.
- `server/printing/` — tickets térmicos.
- `electron/` — asistente de impresión de PC y horario de consulta de usuarios.
- `apps/central-platform/` — plataforma central SaaS.
- `scripts/` — build, smoke, semver del instalador.
- `tests/` — pruebas con `node:test`; `tests/helpers/testServer.js` arranca la API sobre una base temporal (nunca `restaurant.db`).
- `.cursor/rules/` — reglas ya activas (idioma, versión, git, remoto).

## Roles

Personal: `admin`, `cajero`, `mozo`, `produccion`, `cocina`, `bar`, `delivery`, `master_admin`. Cliente: `type === 'customer'` (JWT aparte, 7 días). El personal usa JWT largo (`server/utils/staffJwt.js`, defecto 30 días).

## Rutas de pantalla

Definidas en `client/src/App.jsx`. No cambiar el path sin autorización (ver `AGENTS.md`).

| Ruta | Uso |
|---|---|
| `/` | Login o redirección según rol |
| `/admin` | Escritorio |
| `/admin/caja` | POS |
| `/admin/ventas` | Ventas |
| `/admin/mesas` | Mesas |
| `/admin/reservas` | Reservas |
| `/admin/auto-pedido` | Auto-pedido (admin) |
| `/admin/creditos` | Créditos |
| `/admin/clientes`, `/admin/clientes/git-cards` | Clientes y Git Cards |
| `/admin/productos` | Productos |
| `/admin/promociones` | Ofertas y descuentos (`/admin/ofertas` y `/admin/descuentos` redirigen aquí) |
| `/admin/almacen` | Almacén |
| `/admin/delivery` | Delivery (admin) |
| `/admin/hoteleria` | Hotelería (habitaciones, cuenta y cobro en su caja) |
| `/admin/produccion/:areaId`, `/admin/cocina`, `/admin/bar` | Producción |
| `/admin/informes` | Informes. Facturación: `?seccion=facturacion` |
| `/admin/indicadores` | Indicadores |
| `/admin/fidelizacion` | Fidelización |
| `/admin/tiempo-trabajado`, `/admin/asistencia` | Jornada y kiosco |
| `/admin/perfil`, `/admin/mi-restaurant`, `/admin/configuracion` | Perfil, empresa, ajustes |
| `/admin/academia` | Academia: videos de YouTube incrustados (cada usuario ve los de sus módulos) |
| `/kitchen`, `/bar`, `/produccion/:areaId` | Producción fuera del layout admin |
| `/delivery` | Panel del repartidor |
| `/master` | Master admin |
| `/customer`, `/customer/cart`, `/customer/orders`, `/customer/orders/:id` | Menú cliente |
| `/auto-pedido`, `/auto-pedido-cliente` | Auto-pedido público |
| `/git-cards/:token`, `/encuesta`, `/firmar-contrato`, `/desbloquear-pago` | Páginas públicas |

## Prefijos de API

Montados en `server/index.js`. El path del prefijo no se renombra sin autorización.

| Prefijo | Área |
|---|---|
| `/api/healthz`, `/api/readyz`, `/api/local`, `/api/printing/bridge` | Salud y descubrimiento |
| `/api/auth` | Login, heartbeat, logout, cliente |
| `/api/public/self-order`, `/api/public/loyalty`, `/api/public/git-cards` | Público |
| `/api/fadey` y `/fadey` | Público Fadey |
| `/api/orders`, `/api/pos`, `/api/tables`, `/api/products`, `/api/categories`, `/api/production-areas` | Operación de salón |
| `/api/delivery` | Delivery |
| `/api/hotel` | Hotelería (habitaciones y cuenta) |
| `/api/academy` | Academia: lista de videos filtrada por los módulos del usuario; alta, edición, orden y baja (admin y maestro) |
| `/api/inventory`, `/api/kardex-inventory` | Stock |
| `/api/billing` | Comprobantes electrónicos |
| `/api/printing`, `/api/print-jobs`, `/printers`, `/api/printers` | Impresión |
| `/api/assistant` | Presencia del asistente y si hay usuarios |
| `/api/users`, `/api/profile`, `/api/hr`, `/api/staff-chat` | Personal |
| `/api/reports`, `/api/admin-modules`, `/api/promotions`, `/api/loyalty`, `/api/git-cards` | Admin comercial |
| `/api/restaurant`, `/api/business-config`, `/api/system`, `/api/license`, `/api/legal-documents`, `/api/contrato` | Empresa, licencia, contratos |
| `/api/fadey-ai` | Asistente de IA interno |
| `/api/push` | Web push |
| `/api/master-admin` | Master |
| `/api/error-events` | Registro de errores: `POST /client` (sin sesión, 20 por minuto por IP) recibe errores de pantalla; `GET /` los lista (solo `master_admin`) |
| `/api/central-sync`, `/api/platform-payments` | Solo si **no** es el proceso Electron (`ELECTRON_RUN_AS_NODE`) |
| `/uploads`, `/imagenes-qr` | Archivos estáticos |

Socket.IO usa el path `/socket.io/`.

## Datos principales

Tablas creadas en `server/database.js` (no es la lista de columnas): `restaurants`, `users`, `user_work_sessions`, `user_work_activity_events`, `customers`, `categories`, `products`, `product_variants`, `orders`, `order_items`, `order_station_state`, `tables`, `hotel_rooms`, `hotel_room_types`, `hotel_bookings`, `hotel_booking_rooms`, `hotel_booking_guests`, `hotel_stays`, `academy_videos`, `reservations`, `cash_registers`, `cash_movements`, `delivery_assignments`, `electronic_documents`, `inventory_logs`, `insumos`, `kardex`, `recetas`, `suppliers`, `purchase_orders` (sin uso desde 1.2.5.21: las compras van en `inventory_requirements`), `promotions`, `loyalty_surveys`, `git_cards_*`, `customer_credits`, `print_jobs`, `printer_routes`, `printer_settings`, `app_settings`, `business_config_*`, `audit_logs`.

- Registro central de errores (`server/services/errorReportService.js`): las respuestas 5xx, el manejador de errores de Express, las excepciones sin capturar del proceso y los errores de pantalla (`client/src/utils/clientErrorReporter.js` y el `ErrorBoundary` de `client/src/main.jsx`) se guardan en `error_events`, uno por huella (origen, mensaje sin números, ruta sin ids y primera línea de la pila) con su número de repeticiones. Se borran correos, tokens y números de 7 cifras o más; no se guardan cuerpos de petición. Cada 5 minutos se envía al panel central lo nuevo con `POST {CENTRAL_PLATFORM_URL}/api/errors` (`syncErrorReports` en `packages/shared-api`): `clientId`, `webServiceId`, `appVersion` y `errors[]` con `fingerprint`, `source`, `message`, `stack`, `route`, `method`, `status`, `count`, `newCount`, `firstAt`, `lastAt`. Si el panel responde 404 se espera 6 horas; lo no enviado queda pendiente. Lo que no se repite en 30 días se borra. **El recibidor y la pantalla del panel central viven en el repositorio del panel, fuera de este workspace.**

## Asistentes de impresión

- **PC** (`electron/main.js`): bandeja. Con vínculo de nube guardado, consulta `GET /api/assistant/operation-status`. Enciende impresión y e-fact si hay usuarios; si no hay, apaga esos servicios y, si hay actualización descargada, la instala. El proceso de bandeja sigue vivo. Horario en `electron/operationWatchSchedule.js` (Lima): encendido, no consulta cada 15 minutos; cada 2 horas intenta apagarse y ahí consulta. Si queda alguien, sigue. Si ya cerraron todos, se apaga. Apagado, de 5:00 a 7:00 cada 30 minutos y el resto cada 2 horas hasta las 5:00.
- **Usuario activo** (`server/assistantOperation.js`): personas distintas (`COUNT(DISTINCT user_id)`) con jornada abierta y actividad en los últimos **6 minutos**, o heartbeat de POS en los últimos **120 segundos**. El mismo usuario en dos equipos cuenta como uno. Una caja abierta sola no enciende el asistente. Las consultas del propio asistente (`operation-status`, `pending-local`, cola de `print-jobs`) no crean ni refrescan jornadas (`server/middleware/auth.js`).
- **Android**: cola ` /api/print-jobs` y facturas ` /api/billing/pending-local`. El horario equivalente está en el repo del APK, no aquí.

## Decisiones que el código ya tomó

- Almacén (Requerimiento, Recepción y Proveedores) usa las piezas de `client/src/components/admin/WarehouseFlowUi.jsx` y las clases `rf-wh-*` de `index.css`, que traen su variante de modo oscuro. Los botones principales del flujo no dependen de `--ui-accent` del tema.
- Pantallas con carga diferida en `client/src/App.jsx` (`lazyWithRetry`). Las del personal de uso diario se precargan tras el login para funcionar sin conexión. Una pantalla nueva se agrega con `lazyWithRetry(() => import(...))`, no con import fijo.
- Ajustes de esquema en rutas o servicios: envolver con `schemaOnce` (`server/utils/schemaOnce.js`) para que no corran en cada petición.

- La versión de UI es de cuatro segmentos `A.B.C.D` (cada uno 0–9). El instalador Electron la convierte a semver de tres segmentos (`scripts/electron-builder-with-semver.mjs`): `1.2.0.1` → `1.2.1`.
- La dirección del cliente en el comprobante no se rellena con la del restaurante.
- El color del nombre comercial en el login se guarda en el perfil de Mi restaurante (`general.login_name_color`). Vacío sigue en blanco.
- Instalar la PWA: `beforeinstallprompt` se guarda en `window` desde `index.html`. El botón de Mi perfil llama a `prompt()`. Si Chrome ya tiene esa app instalada, no hay evento y el perfil lo indica.
- El auto-pedido por QR pide un nombre antes de la carta. Se guarda en `orders.ticket_guest_name`. Se ve en la comanda de cocina, en la cuenta de la mesa y al cobrar, y se imprime en la comanda y en la precuenta. No reemplaza la mesa ni el cliente de facturación.
- La hora de emisión del comprobante usa la zona del restaurante, no el reloj UTC del servidor.
- La disponibilidad horaria de productos (desayuno, almuerzo, cena) usa la misma zona (`America/Lima` o la de Configuración). Caja, mesas, delivery, hotel y el QR filtran con `available_now` en el servidor.
- Un área de producción nueva recibe un color de una paleta fija, persistido en el registro del área.
- Los permisos POS listan las áreas de producción activas del local. Cada área se guarda como `prodarea:<id>`. Cocina y Bar siguen reflejados en `cocina` y `bar`.
- En Movimiento interno, cada producto puede moverse a otro almacén de productos (`POST /api/inventory/warehouse-move`). La cantidad parte de todo el stock del origen y se puede bajar o subir hasta ese tope. El stock total del producto sigue igual. Los insumos de kardex siguen en su almacén de insumos.
- Almacén → Requerimiento y Recepción siguen el flujo de Punto Fadey. Requerimiento (`client/src/components/admin/RequirementWorkspace.jsx`): sugerencias por stock bajo o mermas del kardex (`GET /api/inventory/requirements/suggestions`), lista editable y varios pedidos abiertos a la vez (`POST /api/inventory/requirements` crea uno nuevo; con `replace_id`, desde «Modificar», reemplaza ese pedido si sigue pendiente; `DELETE /api/inventory/requirements/:id` cancela uno pendiente). Recepción lista los pedidos por recibir (`GET /api/inventory/requirements/open`: estados `pending` y `partial`, avance y valor de lo que falta) y recibe por entregas (`POST /api/inventory/receptions/receive`): cada entrega suma a `received_qty` por línea y a `total_amount` / `paid_amount` del pedido, que queda `partial` mientras falte algo y `received` al completarse. `delivery_key` evita sumar dos veces la misma entrega. `POST /api/inventory/requirements/:id/close` cierra un pedido parcial sin el resto (`short_closed`). Las compras y la deuda con proveedores cuentan `received` y `partial`; solo lo pagado en efectivo sale de la caja abierta. El costo de compra queda en `products.purchase_price` y el precio de venta se corrige ahí mismo.
- Almacén → Proveedores (`client/src/components/admin/SuppliersPanel.jsx`, submódulo `almacen:proveedores`): ficha con RUC, condición de pago y días de crédito en `suppliers`. La deuda sale de las recepciones (`inventory_requirements.total_amount - paid_amount`); `GET /api/inventory/payables` la agrupa y `POST /api/inventory/payables/:id/pay` paga saldos, guardando cada pago en `inventory_supplier_payments` (el efectivo sale de la caja abierta). La pestaña «Compras y costos» (`client/src/components/admin/PurchasesCostsPanel.jsx`) usa `GET /api/inventory/purchases/report?from&to` (compras del periodo por proveedor, comparación con el periodo anterior y cambios de costo: última compra frente al costo distinto anterior) y `GET /api/inventory/purchases/cost-history/:productId`. Todo sale de `inventory_expenses` (recepciones y compras de kardex), con el proveedor tomado de `inventory_requirements`. En Recepción, cada línea trae `prev_cost` (costo de la última compra) y avisa si el costo sube 5 % o más, con un precio de venta sugerido que mantiene el margen. Presentaciones de compra: tabla `purchase_presentations` (`item_id`, `name`, `factor` = cuántas unidades del inventario trae, baja lógica con `is_active`), API `GET/POST /api/inventory/presentations` y `DELETE /api/inventory/presentations/:id`. En Recepción cada fila del pedido elige «Compra en» (unidad o presentación) y vuelve a la de su última compra; al recibir, el servidor convierte `presentation_qty` y `presentation_cost` a la unidad base (stock, kardex, costo y deuda siguen en esa unidad) y guarda `presentation_id`, `presentation_name` y `presentation_qty` en `inventory_expenses`.
- Almacén → Vencimientos (`client/src/components/admin/ExpirationsPanel.jsx`, submódulo `almacen:vencimientos`, apagado en plan básico como Recepción): cada línea recibida en Recepción crea un registro en `inventory_lots` (producto o insumo, cantidad y costo en la unidad del inventario, `expires_on` y `lot_code` opcionales). Lo que queda de cada lote no se descuenta en ventas ni recetas: `GET /api/inventory/expirations` reparte el stock actual entre los lotes más nuevos (se supone que se usa primero lo más antiguo) y marca vencido, 15 días, 30 días o consumido con la fecha de negocio de Lima; `?summary=1` da solo los totales para el aviso de Escritorio y Recepción (`ExpirationsAlert`). `POST /api/inventory/expirations/:id/dispose` da de baja lo que queda: en productos baja el stock por almacén con `inventory_logs` «Merma por vencimiento», en insumos registra una salida `merma` en el kardex. Las compras cargadas directo en el kardex y el stock anterior a esta versión no crean lotes.
- Cada caja descuenta los productos no transformados de su almacén (`product_warehouse_id` en la caja). Por defecto es Almacén Principal, y el de insumos queda vinculado aparte. Caja, mesas y la cuenta de habitación muestran el stock de ese almacén; en cero el producto sigue en la carta.
- Los PDF de boleta y factura del flujo Android los arma el servidor (`server/billingFormalReceiptPdf.js`), no el teléfono.
- Hotel se enciende con `restaurants.hotel_enabled`, en su pestaña Hotel. Delivery queda solo en la pestaña Delivery. El recepcionista es el encargado: entra a Hotel y nace con el permiso Hotelería activo. La ruta sigue siendo `/admin/hoteleria`; los submódulos van en `?seccion=` (dashboard, habitaciones, reservas, huéspedes, estadías, cuentas, limpieza, informes, configuración). En el menú lateral forman el grupo HOTELERÍA (entre Operación y Gestión comercial, `navMenuGroups.js`): cada sección es un enlace con su ícono (`HOTEL_SECTION_ICONS` en `Sidebar.jsx`). El informe de estadías vive ahí y ya no en el menú de Informes. No queda bloqueado por la caja al dar salida. En Caja, la habitación vinculada a esa caja abre la misma cuenta que una mesa: pedir, modificar, precuenta y cobrar. En Mesas solo se agregan y ven productos. La zona se llama HOTEL y solo lista habitaciones con caja. Recepción (`caja_station_id` vacío) no se vincula a ninguna caja y la habitación queda solo en Hotel; ahí Pedido usa el mismo pedido. Cada producto va al `production_area` del producto. Al cobrar, la habitación pasa a mantenimiento hasta que se active. Cada habitación guarda huésped, costo por noche y `caja_station_id`. El ingreso abre un pedido (`orders.hotel_room_id`) que suma las noches y los productos. El QR usa `selfOrderUrl(..., 'habitacion')` y el mismo auto pedido de la mesa. El cobro es `POST /api/pos/checkout-table`. Con caja, entra en esa caja. En Recepción, entra en el turno abierto. Las reservas futuras viven en `hotel_bookings` y no usan la tabla `reservations` de mesas. La web pública es `/reservar` y la API es `/api/public/hotel`. Al hacer ingreso de una reserva se usa el mismo `checkIn`. Al cobrar, la habitación de esa reserva queda libre para otra fecha. El adelanto de la reserva (`hotel_bookings.paid_total` y `paid_method`) pasa al ingreso como `hotel_stays.advance_paid`/`advance_method` de la primera habitación. La Salida de Hotelería (`HotelCheckoutModal.jsx`, misma estética que «COBRAR MESA») lo suma como línea del `payment_breakdown`, así la venta y el comprobante salen por el total. El tema `gold_premium` pasa a gris (con `!important`) todo botón con clase `bg-blue-*` o `bg-sky-*`; para un azul que se vea, usar color hexadecimal (`bg-[#185FA5]`). Al cobrar con boleta o factura y celular, Caja y Hotelería abren WhatsApp con el PDF (`openWhatsappWindowForCheckout` / `sendCheckoutWhatsapp` en `billingDocumentActions.js`); la ventana se abre en el mismo clic para que el navegador no la bloquee.
- Academia (`/admin/academia`, moduleId `academia`) va en ADMINISTRACIÓN, después de Mi empresa, con la etiqueta «NUEVO». La ve todo el personal del layout admin (no el repartidor, que usa `/delivery`); no entra al catálogo de planes y solo se oculta con `academia: false` en los permisos. Los videos se guardan en `academy_videos` y se reproducen con `youtube-nocookie.com/embed`. Los 23 tutoriales del canal de Fadey vienen de fábrica en `server/academyDefaultVideos.js`: se cargan una vez por clave (`academy_default_videos_v1` en `app_settings`) y no se reponen si el admin los quita. Para sumar videos en otra versión, agregarlos a esa lista y cambiar la clave. En YouTube deben estar en Oculto o Público; un video privado no se ve en el sistema. Los filtros son los grupos del menú (`MODULE_KEYS` en `server/routes/academy.js`). Cada video tiene además `screen_module` (moduleId de `SCREEN_MODULES`; vacío = todo el personal): el API solo devuelve a cada usuario los videos de las pantallas que puede abrir (`buildScreenFilter`: permiso y plan vía `userHasModule`, rol por defecto como `ADMIN_MODULE_PATHS`, negación explícita); admin y maestro reciben todos.
- El Dashboard de Hotelería (`HotelDashboard.jsx`) sigue la estructura del Escritorio: monitoreo por área, alertas, periodo, ingresos por día, montos, top habitaciones y métodos de pago; calcula todo con `GET /api/reports/hoteleria` (cada fila trae `payment_breakdown` y `advance_paid`).
- El informe de hotelería lo arma `buildHotelReport` (`GET /api/reports/hoteleria`) a partir de `hotel_stays` y la cuenta. Se ve en Hotelería → Informes. Un enlace viejo `Informes?view=hoteleria` redirige ahí.
- Facturación electrónica en Informes filtra `GET /api/billing/documents` con `from` y `to` (fecha de emisión en hora del restaurante). Por defecto es del día 1 del mes a hoy. Sin esas fechas, el listado sigue siendo el más reciente.
- La IA Fadey responde el paso a paso de mover a almacén, vincular el almacén de la caja y consultar comprobantes por fecha desde `server/services/fadeyAi/fadeyAiGuides.js`. Se refresca al abrir el chat. Las guías de «para qué sirve» cada módulo, Hotel, GIT Cards y lo que ve el cliente final viven en `fadeyAiModuleGuides.js` (ids `guide-modulo-*` y `guide-cliente-*`). Su permiso por módulo está en `GUIDE_MODULES` de `fadeyAiAccess.js`. Una pregunta «para qué sirve…» se resuelve con la guía del módulo antes que con los datos en vivo (`modulePurposeAnswer` en `fadeyAiChatService.js`).
- En el detalle del cliente, Hacer pedido (a la derecha del QR) abre su auto-pedido ya identificado: `POST /api/public/self-order/client-staff-open` entrega la sesión al personal (admin o cajero). No pide contraseña ni nombre. El QR del cliente sigue pidiendo ambos.
- La confirmación de impresión tras cobrar (`confirmPrint` de caja) es global del restaurante en `app_settings` (`caja_sale_print_confirm`), vía `GET/PUT /api/printing/caja-confirm-print`. No depende del asistente local; USB/IP del asistente siguen en el bridge.

## Dependencias de runtime (raíz)

`express`, `socket.io`, `sql.js`, `jsonwebtoken`, `bcryptjs`, `pdfkit`, `qrcode`, `multer`, `nodemailer`, `web-push`, `node-forge`, `jimp`, `electron-updater`. Cliente: `react`, `react-router-dom`, `tailwindcss` (dev), `exceljs`, `i18next`, `recharts`, `socket.io-client`.
