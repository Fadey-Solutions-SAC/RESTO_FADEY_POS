# Changelog

Entradas nuevas arriba. El procedimiento para escribirlas está en `AGENTS.md`. El detalle técnico vive en `PROJECT_CONTEXT.md`. Historial anterior a esta lista: `git log`.

## 1.2.6.2 — 2026-12-07

- Fase 4, punto 18: registro central de errores (lado del POS).
  - El servidor anota en `error_events` cada respuesta 5xx, los errores que llegan al manejador de Express y las excepciones sin capturar; el navegador y la app de escritorio avisan sus errores de pantalla (`window.onerror`, promesas rechazadas y el `ErrorBoundary`) a `POST /api/error-events/client`.
  - Cada error se guarda una vez por huella con su número de repeticiones. Se borran correos, tokens y números largos (DNI, RUC, teléfonos); no se guardan los datos enviados en la petición.
  - Cada 5 minutos se envía al panel central lo nuevo (`POST /api/errors` en la URL del panel). Si el panel aún no tiene ese recibidor, el POS sigue igual y vuelve a intentar a las 6 horas. Lo que no se repite en 30 días se borra.
  - `GET /api/error-events` lista el registro para soporte (solo `master_admin`).
- Pruebas: `tests/errorEvents.test.js` y `tests/errorReportFlush.test.js`.
- Corrección de pruebas: `npm run test:unit` no incluía `tests/expirations.test.js` (1.2.6.1) y una de sus comprobaciones esperaba un valor viejo; ya está incluida y corregida. `npm run test:unit` pasa 39 de 39.
- Verificado en el navegador con una base de prueba: un error de pantalla y una promesa rechazada quedaron registrados con la versión del POS.
- Pendiente: el panel central (otro repositorio) necesita el recibidor `POST /api/errors` y una pantalla para verlos; hasta entonces los errores quedan guardados en cada POS. La anotación de respuestas 5xx del servidor está cubierta por código, no se forzó un 5xx real en la prueba del navegador.

## 1.2.6.1 — 2026-12-07

- Fase 4, punto 15: vencimientos y lotes (diseño aprobado con mockup).
  - Recepción: columnas opcionales «Vence» y «Lote» por producto, también en las filas «Adicional». Una fecha a 30 días o menos se marca al momento (rojo a 15 días o menos).
  - Control de Recursos → Vencimientos (vista nueva): vencidos, vencen en 15 días, vencen en 30 días y valor en riesgo; lista por fecha con lote, estado en color, lo que queda y su valor; filtros por estado y tipo; Excel.
  - «Dar de baja» en un lote vencido saca lo que queda del stock como merma por vencimiento (productos por almacén, insumos en el kardex), con confirmación.
  - Aviso en Escritorio y en Recepción: «N vencidos y M vencen en 15 días · Ver vencimientos». Solo para administradores con el submódulo.
  - Lo que queda de cada lote se estima suponiendo que se usa primero lo más antiguo; ventas, recetas y kardex no cambian.
  - API: `GET /api/inventory/expirations` (`?summary=1`), `POST /api/inventory/expirations/:id/dispose`; `expires_on` y `lot_code` en cada línea de `POST /receptions/receive`. Tabla nueva `inventory_lots`. Submódulo nuevo `almacen:vencimientos` (apagado en plan básico).
- Pruebas: `tests/expirations.test.js`. `npm run test:unit` pasa 30 de 30.
- Verificado en el navegador con una base de prueba: aviso en Escritorio, vista Vencimientos, baja de un lote vencido, campos y aviso en Recepción.
- Pendiente: si en la cocina usan primero un lote nuevo, lo que queda por lote puede no ser exacto (el control exacto por lote es parte del punto 17). Las compras cargadas directo en el kardex no piden vencimiento.

## 1.2.6.0 — 2026-12-07

- Logo viejo en el instalador de PC (causa real): `npm run build` corre `scripts/generate-branding-assets.js`, que volvía a generar los iconos de PWA, navegador e instalador desde `resto-fadey-source.png` (logo anterior) y pisaba los del logo nuevo. Pasaba en cada instalador y en cada build de Render. Ahora, si existe `branding/resto-fadey-app-icon-source.jpg`, el generador deja esos iconos como están (`--force-icons` para regenerarlos).
- Versión: desde 1.2.5.10 se pasó de 9 en el último segmento, contra la regla `A.B.C.D` (0–9), y el instalador no compilaba (`1.2.5.29` no se convierte a semver). Se corrige a 1.2.6.0 (instalador 1.2.60, mayor que el 1.2.51 publicado).
- El programa instalado (`Resto FADEY.exe`) llevaba el icono por defecto de Electron, porque `signAndEditExecutable: false` también omite ponerle el icono. Ahora está en `true` (sin certificado no se firma; solo se pone el icono). En Windows sin permisos de administrador, la herramienta `winCodeSign` se deja ya extraída en la caché de electron-builder (sus enlaces de macOS no se pueden crear y no hacen falta).
- Instalador de PC publicado con aprobación del usuario en el chat.

## 1.2.5.29 — 2026-12-07

- Agotado: en el menú donde se hace el pedido (Caja, Mesas y Auto pedido con sesión de personal), caja y admin hacen clic derecho sobre un producto agotado y eligen «Volver a activar». Se avisa al resto del personal igual que al quitarlo desde las altas. Para otros roles el clic derecho no hace nada (`client/src/components/SoldOutReactivateMenu.jsx`).
- Verificado en el navegador como admin: clic normal no agrega el producto, clic derecho muestra el menú y lo reactiva. El caso de un mozo (sin menú) no se probó en pantalla. Commit local, sin push.

## 1.2.5.28 — 2026-12-07

- Agotado: la etiqueta «Agotado» ya no aparece en la cuenta de la mesa (Caja y Mesas) ni en la comanda de cocina/bar. Solo se ve donde se hace el pedido (menú de Caja, Mesas y Auto pedido). El botón «Marcar agotado» / «Quitar agotado» sigue en el despliegue de altas.
- Verificado en el navegador con una base de prueba. Commit local, sin push.

## 1.2.5.27 — 2026-12-07

- Regla nueva `.cursor/rules/no-subir-sin-aprobacion.mdc`: no hacer `git push` ni publicar instalador o APK sin aprobación explícita en el chat; solo commit local. El usuario actualiza a sus clientes los martes en la noche. Se ajustaron `git-comandos-copia.mdc`, `version-sistema.mdc` y `AGENTS.md`.
- Logo en PC:
  - La bandeja del sistema buscaba el icono en `client/public`, que no viaja en el instalador, y quedaba sin logo. Ahora usa `client/dist/pwa-icon-192.png`.
  - El instalador avisa a Windows que refresque los iconos (`build/installer.nsh`), para que el acceso directo no siga mostrando el logo anterior tras reinstalar.
- Revisión de esta PC: tiene la app 1.1.99 (13-nov), anterior al logo nuevo (1.2.4.6, 20-nov). La 1.2.51 se descargó el 25-nov y quedó pendiente, porque solo se instala sola cuando no hay usuarios.
- Pendiente: probar el instalador nuevo en una PC (no se generó en este turno). Commit local, sin push.

## 1.2.5.26 — 2026-12-07

- Producto «Agotado» (diseño aprobado con mockup).
  - En el despliegue de altas de un producto (comanda de cocina/bar y cuenta de la mesa en Caja y Mesas) hay un botón «Marcar agotado» / «Quitar agotado». Pueden usarlo admin, cajero, mozo, cocina, bar y producción.
  - El producto muestra la etiqueta «Agotado» en la comanda, en la cuenta y en el menú de Caja, Mesas y Auto pedido (tachado y sin poder agregarlo).
  - El servidor no deja agregarlo a ninguna cuenta (pedido nuevo, sumar a la comanda, subir cantidad al modificar ni dentro de un combo). Lo que ya estaba pedido se queda.
  - Se avisa al resto del personal con un mensaje y sonido, y queda en Avisos de la campana hasta cerrar sesión. Los menús abiertos se actualizan solos.
  - Sigue agotado hasta que alguien lo quite; no se reinicia solo.
  - API: `GET /api/products/sold-out` y `POST /api/products/:id/sold-out` (`{ sold_out: true|false }`); evento de socket `product-sold-out`. Columnas nuevas `products.sold_out_at` y `products.sold_out_by` (aprobadas en el chat).
- Asistente Android: si arma pedidos con productos agotados, el servidor ahora responde con error «X está agotado»; para mostrar la etiqueta allá hay que cambiar ese repositorio.
- Academia (revisión, sin cambio de código): los 23 videos están en `server/academyDefaultVideos.js` desde 1.2.5.13 y se cargan solos. No se ven porque el último instalador publicado (v1.2.51, 23-nov) es anterior; la PC revisada tenía la app 1.1.99. Falta publicar un instalador nuevo.
- Pruebas: `tests/productSoldOut.test.js`. `npm run test:unit` pasa 30 de 30.
- Verificado en el navegador con una base de prueba: marcar desde la comanda, etiqueta en comanda y menú de Mesas, no se agrega al tocarlo, y aviso en vivo cuando otro usuario lo quita.

## 1.2.5.25 — 2026-12-07

- Hora y contador por producto en la comanda y en la cuenta de la mesa (diseño aprobado con mockup).
  - Cocina y bar (`KitchenPanel.jsx`): al tocar un producto de la comanda se ven sus altas («2 · alta 01:29 p. m.») con un contador en vivo (mm:ss).
  - Cuenta de la mesa en Caja (detalle de la mesa y «Pedidos») y en Mesas («Ver pedido»): al tocar una fila se ven todas las altas de ese producto, con hora, número de comanda y contador. Si la estación ya lo marcó, se ve en verde «listo HH:MM · N min» y el contador se detiene.
  - Hora del negocio (America/Lima). Componente nuevo `client/src/components/ItemAdditionsTimers.jsx`.
- Columna nueva `order_items.added_log` (JSON `[{ at, qty }]`, aprobada en el chat): cada alta guarda su hora. Al «Modificar pedido» se conserva; si sube la cantidad se agrega un alta con la hora actual y si baja se quitan primero las más recientes. Cobro o traslado parcial reparte las altas (`server/utils/orderLineAddedLog.js`).
- Las líneas creadas antes de esta versión no tienen el dato: se muestran con la hora de la comanda y «(aprox.)».
- API: los ítems de pedido traen `added_log`. Es un campo nuevo, no rompe el asistente Android; para que lo muestre hay que cambiar ese repositorio.
- Pruebas: `tests/orderLineAddedLog.test.js`. `npm run test:unit` pasa 26 de 26.
- Verificado en el navegador con una base de prueba: comanda en cocina, cuenta en Caja y en Mesas, contador en vivo y «listo» del bar.
- Pendiente: otras áreas de producción (distintas de cocina y bar) no muestran «listo» en las altas; el contador sigue corriendo.

## 1.2.5.24 — 2026-12-07

- Fase 4, punto 14: presentaciones en compras (diseño aprobado con mockup).
  - Recepción: columna «Compra en» por producto del pedido (unidad del inventario o una presentación como «Caja ×12 und» o «Saco ×50 kg»). Cantidad y costo se escriben por presentación y debajo se ve lo que entra al inventario (p. ej. «= 36 und · S/ 2.10 c/und»).
  - Cambiar de presentación convierte cantidad y costo. Cada producto vuelve a la presentación de su última compra.
  - «+ Nueva presentación» abre un modal: nombre, «Contiene» N unidades y la vista previa «1 Caja = 12 und en el inventario».
  - Stock, kardex, costo y deuda siguen en la unidad del inventario: el aviso de alza y «Compras y costos» comparan igual. El historial de costos muestra «3 × Caja».
  - API: `GET/POST /api/inventory/presentations` y `DELETE /api/inventory/presentations/:id`; `presentation_id`, `presentation_qty` y `presentation_cost` en cada línea de `POST /receptions/receive`. Tabla nueva `purchase_presentations` y columnas `presentation_id`, `presentation_name`, `presentation_qty` en `inventory_expenses`.
- Requerimiento no cambia: el pedido sigue en la unidad del inventario.
- Pruebas: `tests/presentations.test.js`. `npm run test:unit` pasa 22 de 22.
- Verificado en el navegador con una base de prueba: presentación recordada, conversión al cambiarla, modal, aviso de alza y stock final.
- Pendiente: las filas «Adicional» de Recepción se compran solo en la unidad del inventario. Todavía no hay pantalla para editar o borrar presentaciones; la API ya permite borrarlas.

## 1.2.5.23 — 2026-12-07

- Fase 4, punto 16: compras por proveedor y aviso de alza de costo (diseño aprobado con mockup).
  - Almacén → Proveedores → pestaña nueva «Compras y costos» (`PurchasesCostsPanel.jsx`): periodo (7, 30, 90 días o este mes), total comprado frente al periodo anterior, número de compras y proveedores, deuda del periodo y cuántos productos subieron 5 % o más.
  - Compras por proveedor con barra de participación, compras y deuda de hoy; lo comprado sin proveedor va aparte en gris. Excel.
  - Cambios de costo: última compra frente al costo anterior distinto (rojo ≥ 10 %, ámbar 5–10 %, verde si bajó). Clic: historial de costos por fecha, proveedor y documento. Excel.
  - Recepción: si el costo escrito sube 5 % o más frente a la última compra, el campo se marca y aparece «Subió X % · antes S/ Y»; en productos de venta sugiere el precio que mantiene el margen (solo sugerencia).
  - API: `GET /api/inventory/purchases/report`, `GET /api/inventory/purchases/cost-history/:productId` y `prev_cost` en `GET /requirements/latest`. Sin cambios de esquema: usa `inventory_expenses` (recepciones y compras de kardex).
- Pruebas: `tests/purchasesReport.test.js`. `npm run test:unit` pasa 18 de 18.
- Verificado en el navegador con una base de prueba: totales, barras, cambios de costo, historial y aviso en Recepción.
- Pendiente: el aviso de alza no aparece en las filas «Adicional» agregadas en Recepción; el umbral del 5 % es fijo.

## 1.2.5.22 — 2026-12-07

- Fase 4, punto 13: pedidos por recibir y recepción parcial en Almacén (diseño aprobado con mockup).
  - Varios pedidos abiertos a la vez: generar un requerimiento ya no borra el anterior. «Modificar» reemplaza solo el pedido editado, si todavía no llegó nada.
  - Recepción muestra la lista «Pedidos por recibir» (Pendiente en azul, Parcial en ámbar con barra de avance y lo que falta en soles) y tres totales: pedidos por recibir, recibidos a medias y valor por llegar.
  - Por producto: Pedido, Ya llegó, Llega hoy (parte de lo que falta) y Falta. Lo ya completo se ve en verde sin campos. Un aviso dice si el pedido queda completo o seguirá Parcial.
  - Cada entrega suma a la deuda del pedido con el proveedor (crédito, adelanto o pagado, igual que antes) y conserva el proveedor de la primera entrega. Los documentos de cada entrega se juntan.
  - «Cerrar sin el resto» para un pedido Parcial que el proveedor ya no completará; lo recibido y la deuda se mantienen.
  - API: `GET /api/inventory/requirements/open`, `POST /api/inventory/requirements/:id/close`, `GET /requirements/latest?id=`, `replace_id` al crear y `delivery_key` al recibir (un reintento de la misma entrega no suma dos veces). Columnas nuevas en `inventory_requirements`: `deliveries`, `closed_at`, `short_closed`, `last_delivery_key`.
- Pruebas: `tests/partialReception.test.js` (varios pedidos, entrega parcial, reintento, segunda entrega, deuda acumulada, cierre sin el resto y «Modificar»). `npm run test:unit` pasa 13 de 13.
- Verificado en el navegador con una base de prueba: entrega parcial, aviso, totales, cierre sin el resto y vista de celular sin desborde.
- Pendiente: en pantallas medianas la tabla de productos se desplaza a lo ancho para ver costo y precio de venta.

## 1.2.5.21 — 2026-12-07

- Fase 3 de la propuesta (calidad), puntos 10, 12 y 9.
- Lint de verdad: ESLint 9 para servidor, scripts, Electron, pruebas y cliente React (`eslint.config.mjs`, reglas de hooks de React). `npm run lint` frena solo con errores reales (variable no definida, hooks mal llamados, claves duplicadas, código inalcanzable). Las variables sin usar y las dependencias de efectos quedan como avisos (190 hoy, `npm run lint:warnings`) para limpiarlos al tocar cada archivo.
- Fallos que encontró el lint, ya corregidos:
  - Facturación con Nubefact: el comprobante usaba una variable inexistente (`serie`) y fallaba al emitir. Ahora manda la serie correcta. eFact no estaba afectado.
  - `api.js`: la función interna `useLocalFallback` se llama `localFallback` (no es un hook de React; sin cambio de comportamiento).
  - `gitCardsService`: se quitó un try/catch que solo volvía a lanzar el error.
- Código sin uso eliminado: la pantalla vieja `pages/admin/Dashboard.jsx` (ninguna ruta la abría y llamaba a una función inexistente) y las rutas `POST /api/inventory/requirements/low-stock`, `POST /api/inventory/purchase-orders` y `PUT /api/inventory/purchase-orders/:id/receive`, que ninguna pantalla usaba. La tabla `purchase_orders` se deja en la base.
- Pruebas de los flujos de dinero (`npm run test:unit`, `tests/moneyFlows.test.js`): arrancan el servidor real sobre una base temporal y prueban apertura de caja, egreso, requerimiento, recepción con adelanto (stock, precio de venta, doble clic), pago al proveedor por partes (no deja pagar de más ni pagar dos veces; el efectivo sale de la caja y la transferencia no), cobro de una venta (doble clic no genera otro comprobante) y cierre de caja (efectivo esperado y diferencia). `npm run preflight` las corre.
- Pendiente: pruebas de emisión de comprobante electrónico (necesita el proveedor SUNAT de prueba) y la limpieza de los 190 avisos. La traducción al inglés incompleta y el README desactualizado siguen sin tocar.

## 1.2.5.20 — 2026-12-07

- Academia: cada usuario ve solo los videos de los módulos que tiene habilitados, más los generales (Chat de Pix y Mensajes del equipo). Admin y maestro siguen viendo todos.
  - Nueva columna `academy_videos.screen_module` (moduleId de la pantalla; vacío = todo el personal). El filtro se hace en el API (`GET /api/academy/videos`) con los mismos permisos del menú: permiso del usuario y plan (`userHasModule`), rol por defecto (cajero → Caja, mozo → Mesas, cocina/bar/producción → su estación, recepcionista → Hotelería) y negación explícita.
  - Los 23 videos de fábrica quedan atados a su pantalla; en bases que ya los tenían se asignan una sola vez (`academy_video_screens_v1` en `app_settings`) sin pisar lo que el admin haya elegido.
  - Al agregar o editar un video, el admin elige «Quién lo ve»: todo el personal o solo quien tiene una pantalla. En la lista ve a qué pantalla pertenece cada video.
- Datos: el video se sigue reproduciendo desde YouTube, no desde el servidor del sistema; con el filtro cada usuario baja menos miniaturas.
- Pendiente: no se probó la pantalla en el navegador con un usuario de otro rol; el filtro se probó en el API con cajero, mozo y cocina sobre una base de prueba.

## 1.2.5.19 — 2026-12-07

- Almacén → Requerimiento y Recepción con una interfaz con color y jerarquía (`WarehouseFlowUi.jsx`, clases `rf-wh-*` en `index.css`):
  - Pasos arriba (Requerimiento → Recepción → Pago al proveedor), con el paso actual en azul y los anteriores en verde; también se ven en Proveedores. Cada paso lleva a su vista.
  - Tarjetas con ícono de color, botones principales llenos (azul «Ver sugerencias» e «Ir a Recepción», verde «Generar requerimiento» y «Registrar recepción»; antes heredaban el gris del tema y parecían deshabilitados).
  - Etiquetas de color: tipo (Insumo / Producto), motivo (Stock bajo / Merma / Agregado a mano) y «Adicional» en Recepción. Barra de stock que compara lo que hay con lo que habrá al recibir.
  - Recepción: tres totales destacados (ítems a recibir, total de la compra y lo que queda por pagar), proveedor, documento, fecha y notas en una sola tarjeta, y pago con botones de color (Pagado, Adelanto, Pago pendiente). Sin requerimiento, muestra un botón para ir a crearlo.
  - Modo oscuro y celular revisados (en celular los pasos muestran solo el nombre).
- Sin cambios de lógica, rutas ni API.

## 1.2.5.18 — 2026-12-07

- Velocidad del cliente: las pantallas se cargan por separado al abrirlas (`React.lazy` con `client/src/utils/lazyWithRetry.js`). El archivo principal bajó de 3,5 MB a 788 KB (253 KB comprimido). Login, el marco del menú y los componentes de fondo siguen en el archivo principal.
  - Tras iniciar sesión, Escritorio, Caja, Mesas, Producción, Ventas y Mi perfil se bajan en segundo plano para que sigan abriendo sin conexión (el service worker los guarda).
  - Si después de un deploy falta un archivo de pantalla, la página se recarga una sola vez para traer la versión nueva.
  - El chat de Fadey IA (con los gráficos) también se baja aparte; si se le manda una pregunta mientras carga, espera hasta tenerlo listo.
  - El menú lateral no desaparece al cambiar de pantalla: el indicador de carga va dentro del contenido.
- Servidor: los ajustes de esquema (tablas y columnas) de Almacén, numeración de ventas, unión de mesas, firma de contratos, RR. HH. y almacenes de Productos corren una vez por base abierta (`server/utils/schemaOnce.js`) y no en cada petición. Vuelven a correr si se restaura una copia. La creación de los almacenes por defecto sigue revisándose siempre.
- Revisado: el escritorio ya usa SQLite nativo con WAL (no `sql.js`). Se corrigió `PROJECT_CONTEXT.md`.
- Pendiente: no se probó la app de escritorio empaquetada ni el caso real de un deploy con la pestaña abierta.

## 1.2.5.17 — 2026-12-06

- Almacén → nuevo submódulo **Proveedores** (`SuppliersPanel.jsx`, `?view=proveedores`), con el funcionamiento de Punto Fadey:
  - Alta y edición: RUC con botón «Padrón» (trae razón social y dirección), nombre comercial, razón social, condición de pago (Contado o Crédito con días), contacto, teléfono, correo, dirección y notas. No deja repetir RUC ni nombre entre proveedores activos. Activar o desactivar (avisa si tiene saldo).
  - Lista con buscador, «Ver inactivos», Excel, lo comprado y lo que se debe a cada uno, y WhatsApp del teléfono.
  - «Compras y pagos» de cada proveedor: sus recepciones con documento, total, pagos y saldo.
  - Pestaña «Pago pendiente»: total por pagar, vencido según los días de crédito, deuda por proveedor y compras con saldo. «Pagar» registra todo o parte del saldo; el efectivo sale como egreso de la caja abierta (si no hay caja abierta, avisa).
- Mejoras frente a Punto Fadey: vencimiento por días de crédito («Vence en N d» / «Vencida hace N d»), historial de pagos por compra y WhatsApp del proveedor.
- Recepción: el proveedor muestra RUC y «crédito»; un proveedor a crédito deja la compra en «Pago pendiente» por defecto. El pago al recibir queda en el historial de pagos.
- API: `PUT /api/inventory/suppliers/:id`, `GET /api/inventory/suppliers/:id/purchases`, `GET /api/inventory/payables`, `POST /api/inventory/payables/:id/pay`. `GET /api/inventory/suppliers` trae compras y deuda (`?all=1` incluye inactivos); `POST` acepta los campos nuevos.
- Datos: columnas nuevas en `suppliers` (`legal_name`, `tax_id`, `payment_term`, `credit_days`, `notes`) y tabla nueva `inventory_supplier_payments`.
- Permisos: `almacen:proveedores` sigue a Recepción en los planes (apagado en Básico) y el maestro puede apagarlo.
- Pendiente: las compras recibidas antes de esta versión no listan el pago hecho al recibir (sí cuentan en lo pagado). No se probó el pago en efectivo con caja abierta ni la consulta al padrón (requiere el token del servidor).

## 1.2.5.16 — 2026-12-06

- Almacén → Requerimiento con el mismo funcionamiento que Punto Fadey (`RequirementWorkspace.jsx`). Ya no descarga una plantilla CSV:
  - Arriba: qué pedir (No transformables o Insumos), categoría o clase de insumo, y sugerir por «Stock bajo» (en o bajo su mínimo, hasta su máximo) y, en Insumos, por «Mermas» del kardex entre dos fechas.
  - «Ver sugerencias» arma la «Lista para pedir»; un buscador agrega productos o insumos a mano. La cantidad se edita y cada fila se puede quitar. La lista puede mezclar productos e insumos.
  - «Generar requerimiento» lo guarda y lo muestra abajo con Excel, Modificar, Cancelar e Ir a Recepción. Hay uno solo pendiente: generar otro lo reemplaza.
- Almacén → Recepción, como en Punto Fadey: proveedor (lista, «Nuevo proveedor…» o «Sin proveedor»), documento (factura, boleta o guía), costo ya cargado con el último costo, precio de venta editable en productos, total y «Pago al proveedor» (Pagado, Adelanto o Pago pendiente; efectivo, transferencia, Yape, Plin, tarjeta u otro).
  - Solo lo pagado en efectivo sale como egreso de la caja abierta. Antes salía todo el monto de la caja.
  - Al recibir, el costo de compra pasa al producto (`purchase_price`) y el precio de venta se actualiza si cambió.
  - Se mantienen el almacén por fila, los productos adicionales, la fecha de compra y las notas.
- API nueva: `GET /api/inventory/requirements/suggestions` y `POST /api/inventory/requirements`. `POST /api/inventory/receptions/receive` acepta `supplier_id`/`supplier_name`, `document_number`, `pay_mode`, `pay_method`, `pay_amount` y `sale_price` por línea; sin esos datos se comporta como antes. `GET /api/inventory/expenses` trae proveedor, documento y pago de la compra.
- Datos: columnas nuevas en `inventory_requirements` (`supplier_id`, `supplier_name`, `document_number`, `total_amount`, `paid_amount`, `pay_method`) e `inventory_requirement_items` (`unit`, `reason`).
- Pendiente: no hay pantalla de cuentas por pagar a proveedores; el saldo queda guardado en la recepción. No hay recepción «pendiente» (mercadería que aún no llega), presentaciones ni vencimientos, que Resto no maneja. No se probó el egreso en efectivo con una caja abierta (la base de prueba no tenía caja abierta), ni en la app de escritorio.

## 1.2.5.15 — 2026-11-30

- Menú lateral: Hotelería pasa a ser un grupo propio, como Operación, con título «HOTELERÍA» y su resumen, entre Operación y Gestión comercial. Sus submódulos (Dashboard, Habitaciones, Reservas, Huéspedes, Estadías y recepción, Cuentas y cobros, Limpieza y mantenimiento, Informes y Configuración) son ahora módulos con su ícono, y ya no se despliegan bajo «Hotel». El grupo solo aparece con Hotel activado y con el permiso Hotelería, como antes. La ruta sigue siendo `/admin/hoteleria?seccion=`.

## 1.2.5.14 — 2026-11-30

- Hotelería → Dashboard con la misma estructura que el Escritorio del restaurante (`HotelDashboard.jsx`):
  - Monitoreo en vivo con tarjetas compactas como las del Escritorio, una por área y con su botón «Ir a…»: Recepción (cobrado hoy), Ocupación (ocupadas / total y %), Llegadas de hoy, Salidas de hoy (y por cobrar) y Limpieza. Debajo, en casa, reservas y libres.
  - Alertas del hotel: salidas vencidas (sigue ocupada después de su fecha), reservas que llegan hoy sin ingreso y reservas web sin confirmar.
  - Periodo Semana / Mes / Todos, gráfico de ingresos por día (por mes en «Todos») y tarjetas de hospedaje, consumos, noches vendidas, tarifa promedio por noche, descuentos y adelantos cobrados, con la variación frente al periodo anterior.
  - Top habitaciones y métodos de pago (reparte el pago dividido por método). Al final siguen Próximos ingresos, Próximas salidas y Cuentas pendientes.
- `GET /api/reports/hoteleria`: cada fila trae además `payment_method`, `payment_breakdown` y `advance_paid`.
- Pendiente: el servidor del 3001 lo levantó otra sesión y no se reinició; hasta reiniciarlo, «Métodos de pago» muestra todo como efectivo y «Adelantos cobrados» en 0.

## 1.2.5.13 — 2026-11-30

- Nuevo módulo Academia (`/admin/academia`): en el menú, ADMINISTRACIÓN, justo después de Mi empresa, con la etiqueta «NUEVO». Videos de YouTube que se reproducen dentro del sistema (reproductor incrustado de `youtube-nocookie.com`), sin salir a youtube.com.
- Trae de fábrica los 23 tutoriales «Resto Fadey» del canal de Fadey (`server/academyDefaultVideos.js`), en orden del 1 al 23 y agrupados como el menú: Primeros pasos, Operación, Gestión comercial, Control y análisis, Administración, Pix y equipo y Lo que ve el cliente. Los 23 se pasaron a «Oculto» en YouTube para que se vean sin la cuenta del canal.
- Pantalla: buscador, filtros por grupo, reproductor grande y lista con miniaturas; al tocar un video se reproduce ahí mismo. Mismos botones en PC, tablet y celular; en tablet y celular va en una columna.
- El admin y el maestro pueden agregar videos pegando el enlace de YouTube (watch, youtu.be, shorts, embed o live), editarlos, cambiar el orden y quitarlos. Los ve todo el personal (cajero, mozo, producción, recepcionista).
- Datos: tabla nueva `academy_videos` y API nueva `/api/academy`. No se tocaron tablas existentes.
- Pendiente: no se probó con sesión de cajero, mozo o producción (sin contraseñas de prueba), ni en la app de escritorio. Configuración no tiene un interruptor para ocultar Academia a un usuario. No se muestra la duración del video (YouTube no la da sin clave de API).

## 1.2.5.12 — 2026-11-30

- Hotelería → Dashboard con aspecto más formal y con color: los seis cuadros con íconos grandes pasan a indicadores con fondo suave, franja superior y texto en el color de su estado (verde disponibles, ámbar ocupadas, azul reservadas, gris mantenimiento, violeta por cobrar, turquesa cobrado hoy). La cifra se ve completa (ya no se corta en «S…») y lleva un dato de apoyo (ocupación %, próxima llegada, cuentas, salidas del día).
- Próximos ingresos (azul), Próximas salidas (ámbar) y Cuentas pendientes (violeta): cabecera de color con contador, número de habitación en pastilla, huésped y fecha corta (02/12) o monto, orden por fecha. Cada fila lleva a su sección.
- Tarjetas de habitación (Habitaciones, Estadías, Cuentas y Limpieza) con estilo premium, mismos datos y misma ubicación: cabecera azul marino con ícono en círculo, número en blanco, tipo y piso, y etiqueta de estado de color (verde disponible, ámbar ocupada, gris mantenimiento). Cuerpo con íconos; tarifa por noche y cuenta en azul grande. Borde de la tarjeta del color del estado. Botones de 40 px redondeados con color por función: verde Ingreso/Activar, azul Salida, celeste Pedido, ámbar Mantenimiento. «Nueva habitación» en azul.
- Caja «COBRAR MESA» y Hotelería «COBRAR HABITACIÓN»: «Emitir comprobante» pasa al inicio de la columna de cobro. En celular queda debajo de Productos; en PC y tablet, arriba del cuadro Cobro.
- «COBRAR HABITACIÓN»: botón «Padrón» junto al N° de documento (DNI o RUC), igual que en Caja.
- Datos del comprobante (Caja y Hotelería): el tipo deja de ser una lista y pasa a tres botones en fila: Nota de venta, Boleta y Factura. Cada uno pone su documento por defecto: Nota de venta → sin documento, Boleta → DNI, Factura → RUC. En Hotelería también llena el número con el DNI o RUC del huésped si coincide; si no, solo conserva el número escrito cuando tiene el largo correcto (8 u 11 dígitos).
- WhatsApp al cobrar: con boleta o factura y un celular válido (9 dígitos), al pulsar «COBRAR» se abre el chat de ese cliente con el PDF del comprobante listo (copiado para Ctrl+V, compartido en el celular o descargado para adjuntar). Antes el botón «Enviar por WhatsApp» quedaba dentro de la ventana de cobro, que se cierra al terminar, y no se llegaba a usar. La ventana se abre en el mismo clic para que el navegador no la bloquee; si la emisión falla, se cierra. Vale para Caja y Hotelería (`openWhatsappWindowForCheckout` y `sendCheckoutWhatsapp` en `billingDocumentActions.js`).
- Pendiente: el envío por WhatsApp no se probó de punta a punta; la base local no tiene RUC del emisor y no emite boletas. WhatsApp Web no permite adjuntar el archivo solo: en PC el PDF queda copiado o descargado y hay que pegarlo o arrastrarlo al chat.
- Los azules de Hotelería usan color hexadecimal: el tema dorado (`gold_premium`) pasa a gris con `!important` todo botón con clase `bg-blue-*` o `bg-sky-*`.
- Encabezado del Dashboard: «Resumen del día» con la fecha de Lima y el total de habitaciones. La fecha de «hoy» del módulo sale de America/Lima, no del reloj del equipo.
- Mismos datos en PC (6 columnas), tablet (3) y celular (2). `ModuleKpiCard` no cambia (lo usan RR. HH. y Tiempo trabajado).

## 1.2.5.11 — 2026-11-30

- Hotelería → Reservas: «Nueva reserva» y «Confirmar» (reserva web) piden el adelanto y su medio (efectivo, Yape, Plin, tarjeta). No puede superar el hospedaje. La lista muestra el adelanto.
- Al dar ingreso desde la reserva, el adelanto queda en la estadía de la primera habitación (`hotel_stays.advance_paid`, `advance_method`, `booking_code`; `hotel_bookings.paid_method`).
- Salida: nueva ventana «COBRAR HABITACIÓN» con la misma estética que «COBRAR MESA» de Caja (`HotelCheckoutModal.jsx`). Productos (Ver/Ocultar), adelanto en verde restando, total a pagar, método de pago con Multimétodo, Nota, «Paga con» con montos sugeridos, vuelto y falta, «Emitir comprobante» (boleta, factura o nota de venta con los datos del huésped) y «Agregar descuento» con motivo.
- El adelanto entra a la caja en el cobro de salida como una línea más del pago. La venta y el comprobante salen por el total. Ej.: cuenta S/ 408, adelanto Yape S/ 100 → desglose Yape 100 + efectivo 308.
- Pendiente: el cobro de una habitación desde Caja (habitación vinculada a una caja) todavía no descuenta el adelanto; use la Salida de Hotelería. No se probó la emisión de boleta/factura (la base local no tiene SUNAT configurado) ni la vista en celular.

## 1.2.5.10 — 2026-11-30

- Hotelería: con Hotel activado en Mi empresa → Hotel, el maestro en vista de dueño ve «Hotel» en el menú y entra a `/admin/hoteleria`. Antes quedaba oculto porque Hotelería no está en el plan y la sesión del maestro no trae ese permiso. Si el permiso está negado a propósito, sigue oculto. El admin ya lo veía por su rol.
- El aviso «Hotel no quedó guardado. Reinicie el servidor…» salía porque en el puerto 3001 corría la app instalada (del 13/11), anterior a `hotel_enabled`. Con el servidor del repo, «Activar» guarda bien. No hubo cambio de código para esto.
- Pendiente: en el Dashboard de Hotelería, los íconos de las tarjetas tapan el título y el valor se corta («S…»). No se probó en tablet ni celular.

## 1.2.5.9 — 2026-11-30

- Caja → modal «COBRAR MESA», con los mismos botones y funciones en PC, tablet y celular (solo cambia cómo se acomodan):
  - Arriba, en una fila, «Productos» (Ver/Ocultar) y «Asociar cliente GIT». En PC la lista abre desplegada; en tablet y celular, cerrada.
  - «Agregar a cuenta» ahora dice «Cliente».
  - Efectivo → «Paga con»: campo a mano y dos montos sugeridos según el total (43 → S/ 50 y S/ 100; 78 → S/ 80 y S/ 100), más «Completo».
  - «Falta» va a la derecha del vuelto.
  - «Emitir comprobante» es un botón; encendido muestra el tipo (Nota de venta, Boleta o Factura) con ✕ para quitarlo.
  - Contorno de color en Propina, Cliente, Nota y en los montos de «Paga con».
  - El método de pago por defecto es el más usado en los últimos 30 días (dato de Informes → métodos de pago). Sin datos o sin permiso (mozo), efectivo.
  - En celular el cobro ocupa una sola columna con los productos plegados.
- Avisos: el botón «Quitar» no respondía a veces porque el gesto de deslizar se quedaba con el clic. Ahora un toque sobre un botón llega al botón y el deslizamiento solo empieza al arrastrar. Deslizar rápido también quita el aviso.
- Ventas → «Anular venta»: en una cuenta con varias comandas abría el detalle (que solo ofrece «Editar método de pago»). Ahora abre siempre la anulación y anula todas las comandas activas de la cuenta.
- Pendiente: no se probó con ventas reales el método más usado ni la anulación de una cuenta con varias comandas (la base local no tiene ventas pagadas). «Quitar» se probó con un aviso emergente de prueba; no había avisos del sistema en la base local.

## 1.2.5.8 — 2026-11-27

- Menú lateral → Caja: nuevo primer submódulo «Operar caja» (en inglés «Operate register»). Lleva a la vista principal, con el mapa de mesas y el cobro (`/admin/caja?view=cobrar`), y queda marcado en esa vista o si falta `view`. Lo ve todo el que tiene acceso a Caja, también el cajero. Los demás submódulos no cambian.
- Pendiente: no se probó en el navegador porque no se pudo abrir el servidor local.

## 1.2.5.7 — 2026-11-26

- GIT Cards → Nueva promoción, rediseño del asistente:
  - Las opciones van a la izquierda y la tarjeta abajo a la derecha, con tamaño fijo. La tarjeta muestra los cambios mientras se escribe.
  - En Reglas y Recompensa la tarjeta se voltea sola para mostrar las condiciones.
  - Solo la columna de opciones tiene scroll; la página, la tarjeta y los botones quedan fijos.
  - Los pasos se ven con número y nombre y avisan lo que falta.
  - Formularios más compactos: atajos 3/5/8/10 para la meta, interruptores para encuesta y reinicio, ayuda corta junto a cada etiqueta.
  - La Revisión permite volver a cada paso con «Cambiar». «Activar promoción» se bloquea si falta algo.
  - La fecha de inicio por defecto es la de Lima. Antes, de noche salía el día siguiente.
- `.claude/launch.json` suma la configuración `server` para la vista previa local.
- Pendiente: probado en local a 955×622, 1280×720 y 1920×1000. Falta probarlo en el celular.

## 1.2.5.6 — 2026-11-23

- Una zona de mesas con id interno `hotel` (creada con el nombre "HOTEL") vuelve a mostrar su nombre y sus mesas en Mesas y Caja. Antes se confundía con la vista de habitaciones de Hotelería, que ahora usa el id `@hotel-rooms`.

## 1.2.5.5 — 2026-11-23

- Avisos y notificaciones: al deslizar se van directo. Ya no queda el fondo rojo con «Quitar» detrás del aviso. Un deslizamiento corto lo devuelve a su sitio.

## 1.2.5.4 — 2026-11-23

- XML de boleta y factura: CityName lleva la provincia guardada (antes repetía el distrito). Departamento, provincia, distrito y ubigeo salen tal como están en el bloque Emisor.
- Pendiente: leyenda de la Amazonía (catálogo 52) y aviso si el ubigeo no tiene 6 dígitos.

## 1.2.5.3 — 2026-11-23

- Productos: el impuesto por defecto al crear pasa de Inafecto a Exonerado (código 20, tributo EXO). Al arrancar, una sola vez, los productos Inafecto quedan Exonerado. Si el emisor tiene departamento AMAZONAS (Ley 27037), también los que estaban con IGV.
- Pendiente: falta la leyenda de la Amazonía (catálogo 52) en el XML y que CityName lleve la provincia.

## 1.2.5.2 — 2026-11-23

- Facturación electrónica: en el bloque Emisor se pueden editar departamento, provincia, distrito y ubigeo del domicilio fiscal. Antes no había campo y el XML salía con LIMA / 150101 por defecto. Los guarda el maestro o el admin con permiso del bot, igual que las series.
- Ventas: al emitir boleta o factura, si el cliente no tiene dirección el campo queda vacío. Ya no se copia la dirección del local al cliente.
- Pendiente: no se probó la pantalla en el navegador; solo compila.

## 1.2.5.1 — 2026-11-23

- Impresión USB del asistente (GDI): el ticket ahora va centrado en el papel. Antes el bloque quedaba pegado al borde izquierdo y salía corrido (se notaba en la Epson TM-T20IV-L con Punto Fadey). Cambio en `electron/main.js`, columna con `margin:0 auto`.
- Pendiente: falta probarlo impreso en una ticketera real. Llega a las PC solo cuando se publique el instalador en GitHub Releases.

## 1.2.5.0 — 2026-11-23

- PIX: «¿qué productos vendí más?» (con tilde en «vendí») vuelve a dar los productos más vendidos. Antes respondía con la carta de precios y decía «No encontré productos». El detector de «más vendidos» ahora quita las tildes antes de comparar, y la pregunta de carta cede cuando es de más vendidos.
- Pendiente: se probó en una copia local sin productos ni ventas. El ruteo es correcto, pero no se vio una lista real de productos.

## 1.2.4.9 — 2026-11-23

- PIX (IA Fadey) suma 32 guías nuevas en `server/services/fadeyAi/fadeyAiModuleGuides.js`:
  - «Para qué sirve» cada módulo del menú (20 módulos).
  - Hotel: ingreso, pedido, salida y mantenimiento; habitaciones, tipos y tarifas; reservas.
  - GIT Cards; Mi perfil (cambiar contraseña); Pagos de créditos; Contrato.
  - Lo que ve el cliente final: QR de mesa y de habitación, carta web con carrito y seguimiento, encuesta, reserva web de hotel y un resumen de esas páginas.
- Las preguntas «¿para qué sirve…?» van a la guía del módulo antes que a los datos en vivo; por ejemplo, «para qué sirve ventas» ya no responde con las ventas de hoy. Cada guía respeta los permisos por módulo del usuario.
- Pendiente: se probó con 41 preguntas en una copia local de la base, no en el chat del navegador. «¿Qué productos vendí más?» responde «No encontré productos…»; es anterior a este cambio y no se tocó.

## 1.2.4.8 — 2026-11-23

- Control de Recursos (Inventario y kardex): las seis pestañas (Insumos, Compras, Recetas, Kardex, transformables y no transformables) pasan a una columna lateral izquierda con sus colores, iconos e indicador de activa; el contenido queda a la derecha. En pantallas angostas van arriba en una fila desplazable, sin scroll horizontal de la página. La ruta `/kardex-inventory` no cambia.
- Pendiente: no se verificó en el navegador con sesión iniciada (solo compila con `vite build`).

## 1.2.4.7 — 2026-11-20

- Boletas y facturas: se corrigen las observaciones del CDR de SUNAT 4252, 4255, 4256 y 4097. El tipo de documento usa `listName="Tipo de Documento"`. El código de tributo (`TaxScheme/ID`) usa el catálogo 05 de SUNAT (`Codigo de tributos`, `PE:SUNAT` y su `schemeURI`). El departamento del emisor solo se lee de la dirección fiscal si termina en un departamento real del Perú (se ignora «Perú» al final) y sale recortado a 30 caracteres.
- Pendiente: los comprobantes ya emitidos conservan sus observaciones. Falta confirmarlo en SUNAT beta con un comprobante real. `CityName` sigue llevando el distrito y no la provincia. Para que llegue al restaurante hay que reiniciar el bot e-fact o actualizar el instalador.

## 1.2.4.6 — 2026-11-20

- Nuevo logo Resto Fadey POS (RF dorado con gorro de chef) en la pestaña del navegador, el icono al instalar la app (PWA, Android/iOS) y el instalador de escritorio. Fuente: `client/public/branding/resto-fadey-app-icon-source.jpg`. La pantalla de entrada (splash) no cambia.
- Pendiente: `scripts/generate-branding-assets.js` sigue usando la fuente antigua; correrlo con `FORCE_BRANDING=1` volvería a poner el icono anterior. Los dispositivos con la app ya instalada pueden tardar en refrescar el icono o requerir reinstalarla.

## 1.2.4.5 — 2026-11-19

- La confirmación de impresión tras cobrar se activa o desactiva sin el asistente y vale para todo el sistema (se guarda en el servidor del restaurante).

## 1.2.4.4 — 2026-11-19

- Se quitaron restos de Vercel (`vercel.json`, guía vieja). El despliegue documentado es un solo Web Service en Render (API + front). En unificado, `/api` en el mismo origen es válido (respaldos e impresión local incluidos).

## 1.2.4.3 — 2026-11-19

- En detalle del cliente, la cuenta pendiente y «Ir a caja a cobrar» quedan dentro de Deuda pendiente y se abren al pulsar esa tarjeta.
- En el bloque de auto-pedido del cliente, el texto queda arriba y Copiar a la derecha.
- Todos los avisos toast se pueden quitar deslizando; el tiempo de auto-cierre baja un poco.

## 1.2.4.2 — 2026-11-17

- La disponibilidad horaria de productos usa la hora del restaurante (Lima). Un desayuno de 7 a 11 vuelve a verse a las 9 aunque el servidor esté en UTC.

## 1.2.4.1 — 2026-11-17

- Los submódulos de Hotelería quedan solo en el panel lateral. Se quitó la fila de botones de arriba.

## 1.2.4.0 — 2026-11-17

- Hotelería se abre en submódulos: dashboard, habitaciones, reservas, huéspedes, estadías, cuentas, limpieza, informes y configuración. El informe de estadías sale del menú general de Informes y queda en Hotelería. La ruta `/admin/hoteleria` no cambia.

## 1.2.3.9 — 2026-11-16

- El recepcionista entra con Hotelería marcada. En permisos el interruptor queda encendido; si el administrador lo apaga, se respeta.

## 1.2.3.8 — 2026-11-16

- La reserva de Hotel se abre en una ventana encima de la pantalla. Totales, estados y botones de hotelería usan el verde, el azul, el naranja y el violeta de Informes.

## 1.2.3.7 — 2026-11-16

- Al cobrar una habitación, la pantalla dice Cobrar habitación y muestra el nombre de la habitación. Las mesas siguen igual.

## 1.2.3.6 — 2026-11-16

- Hotel puede apartar una habitación antes del ingreso, sin cambiar la cuenta ni la caja. En recepción la reserva queda confirmada. La página `/reservar` lee el origen de la red social y aparta 15 minutos. Al cobrar, esa habitación vuelve a poder reservarse.

## 1.2.3.5 — 2026-11-16

- En Caja, la habitación vinculada a esa caja se opera como una mesa: pedir, modificar, precuenta y cobrar. En Mesas queda igual. La zona se llama HOTEL, como los demás salones.

## 1.2.3.4 — 2026-11-16

- En Hotel, junto a las cajas, está Recepción. Esa habitación no se vincula a ninguna caja y solo se ve en el módulo de Hotel. En la habitación ocupada, Pedido abre el mismo pedido de Caja y Mesas. Cada producto sale al área de producción que tiene configurada.

## 1.2.3.3 — 2026-11-16

- En Mi empresa, Delivery y Hotel tienen cada uno su botón. Al abrir uno no se muestra el otro.

## 1.2.3.2 — 2026-11-16

- En Hotel, la salida no se bloquea por la caja de la habitación. El rol Recepcionista es el encargado del hotel. Al cobrar, la habitación queda en mantenimiento hasta activarla. En Caja y Mesas el pedido de la habitación usa el mismo formato que la mesa.

## 1.2.3.1 — 2026-11-16

- En el detalle del cliente, a la derecha del QR, Hacer pedido abre su auto-pedido con el nombre ya puesto. Sirve para cargar la pensión sin contraseña ni escribir el nombre uno por uno. El QR del cliente no cambia.

## 1.2.3.0 — 2026-11-16

- El QR de la habitación se abre al pulsar Ver QR y desde ahí se descarga. En Caja y Mesas hay una zona Hotel, con habitaciones en forma de puerta: ahí solo se ven y se cargan productos. En Hotel quedan a la vista Ingreso, Salida y Mantenimiento o Activar; el resto está en el menú de tres puntos.

## 1.2.2.9 — 2026-11-16

- La IA explica cómo mover un producto a otro almacén, cómo vincular el almacén de una caja y cómo consultar los comprobantes por fecha en Informes.

## 1.2.2.8 — 2026-11-16

- En Mi restaurante, Hotel es un interruptor igual al de Delivery y queda a su lado. Activarlo guarda `hotel_enabled` al momento y muestra Hotel en Operaciones y en Informes.

## 1.2.2.7 — 2026-11-16

- En Informes → Facturación electrónica, a la derecha del buscador hay Desde y Hasta. Arranca en el primer día del mes y llega hasta hoy. La lista y el conteo de comprobantes siguen ese periodo.
- El formulario de la caja vuelve a abrir. El aviso del almacén de productos impedía que el cliente compilara.

## 1.2.2.6 — 2026-11-16

- Informes tiene el submódulo Informe de Hotelería. Trae huésped, documento, noches, hospedaje, productos, total, caja y cobro. Solo se ve si Hotelería está activa.

## 1.2.2.5 — 2026-11-16

- Cada caja descuenta sus ventas del almacén que tenga configurado. Por defecto es el principal y el de insumos. En caja y mesas, el producto sigue visible si ese almacén está en cero.

## 1.2.2.4 — 2026-11-16

- Hotelería entra en Operaciones. Se activa o desactiva en Mi restaurante, como Delivery. Cada habitación lleva huésped, costo por noche y su caja. La cuenta suma las noches y los productos. El QR de auto pedido es el de la mesa.

## 1.2.2.3 — 2026-11-16

- En Movimiento interno, cada producto tiene Mover a almacén. La cantidad empieza en todo el stock del origen y se puede subir o bajar.

## 1.2.2.2 — 2026-11-16

- Si Chrome ya tiene el sistema instalado, el botón del perfil lo indica. Si no lo tiene, el clic abre el cuadro de instalación.

## 1.2.2.1 — 2026-11-16

- El botón Instalar el sistema del perfil abre el cuadro de instalación de Chrome. Ya no deja solo el aviso del menú.

## 1.2.2.0 — 2026-11-16

- En Mi perfil hay un botón al final para instalar el sistema, aunque Chrome no muestre su aviso.

## 1.2.1.9 — 2026-11-15

- La IA explica Mover mesa, Mover pedidos y Unir mesas como botones fijos del mapa (arriba en el celular, arriba a la derecha en la PC), sin pedir que se abra la mesa antes.

## 1.2.1.8 — 2026-11-14

- Junto al nombre comercial hay un botón de color. Ese color se usa en el nombre del inicio de sesión.

## 1.2.1.7 — 2026-11-14

- El login vuelve a mostrar el nombre comercial del local (Mi restaurante), debajo del logo.

## 1.2.1.6 — 2026-11-14

- Permisos POS muestra las áreas de producción reales del local, no solo Cocina y Bar. El acceso queda por área.

## 1.2.1.5 — 2026-11-14

- El botón que abre las secciones de Productividad POS queda solo en el celular. En la PC vuelve la lista al costado.

## 1.2.1.4 — 2026-11-14

- En Productividad POS el menú de secciones se guarda en un botón arriba a la izquierda. Al tocarlo se abre para elegir otra y al tocarlo de nuevo se cierra.

## 1.2.1.3 — 2026-11-13

- En Cobrar mesa, el nombre del producto queda en el mismo color sólido que la cantidad y el total.

## 1.2.1.2 — 2026-11-13

- El nombre del auto-pedido se ve en la comanda de cocina, en la cuenta de la mesa y al cobrar. Sirve para identificar quién pidió por QR.

## 1.2.1.1 — 2026-11-13

- El auto-pedido por QR pide un nombre antes de la carta. Ese nombre sale en la comanda y en la cuenta del pedido.

## 1.2.1.0 — 2026-11-13

- El asistente de PC encendido ya no consulta usuarios cada 15 minutos. Cada 2 horas intenta apagarse: si queda alguien, sigue; si ya cerraron todos, se apaga.
- Un usuario con el sistema abierto en dos equipos cuenta como uno.

## 1.2.0.9 — 2026-11-13

- Por área, en Productividad POS, muestra Caja, Cocina, Delivery y Mesas con la misma ficha de color que Ventas.

## 1.2.0.8 — 2026-11-13

- Las cifras de Recursos humanos (panel y Productividad POS) usan la misma ficha de color que Ventas: degradado, círculo e icono.

## 1.2.0.7 — 2026-11-13

- Recursos humanos usa las mismas pestañas, tarjetas redondeadas y colores del tema que el resto del sistema. El donut de áreas ya no fuerza azul, verde y naranja.

## 1.2.0.6 — 2026-11-13

- El auto pedido vuelve a mostrar el botón **Hacer pedido** en la cabecera, con la cantidad del carrito.

## 1.2.0.5 — 2026-11-13

- El menú público de auto pedido (mesa y cliente) pasa a grilla de dos columnas: pastillas, ficha con foto y botón naranja, carrito en la cabecera. El recuadro «Tu pedido» solo aparece cuando ya hay productos.

## 1.2.0.4 — 2026-11-13

- El logo del login queda 1.5 veces más grande.

## 1.2.0.3 — 2026-11-13

- El login vuelve a mostrar el logo principal de cada negocio (Mi empresa → Identidad visual). «Sistema de gestión gastronómica» queda abajo, al centro.

## 1.2.0.2 — 2026-11-13

- Login sin logo ni nombre: campos con icono, «Recordarme» (solo el usuario, en este equipo) y aviso para pedir el restablecimiento al administrador. Encima: «Sistema de gestión gastronómica» y la versión real. Sin marco alrededor del formulario.

## 1.2.0.1 — 2026-11-13

- Consulta de usuarios con el sistema ya cerrado: cada 2 horas hasta las 5:00 (Lima), en `electron/operationWatchSchedule.js`. De 5:00 a 7:00 sigue cada 30 minutos.
- El mismo criterio quedó en el repo del APK (`OperationWatchScheduler`, versión de código 1.0.11). Ese APK no se publicó en esta tarea.

## 1.2.0.0 — 2026-11-13

- `activeUsers` cuenta personas (`COUNT(DISTINCT user_id)`), no cada fila de `user_work_sessions`.
- El poll del asistente ya no abre ni refresca jornadas.
- Jornadas de más duplicadas por el mismo usuario se cierran al consultar el estado.

## 1.1.9.9 — 2026-11-13

- El asistente de PC sigue el horario de Lima: enciende con usuarios y se apaga al confirmar que no queda nadie. La actualización se instala en ese apagado.
- Instalador publicado aparte: tag `v1.1.99`. No incluye 1.2.0.0 ni 1.2.0.1.

## 1.1.9.8 — 2026-11-13

- El asistente de PC dejó de cerrarse al abrir para instalar una actualización ya descargada.

## 1.1.9.7 — 2026-11-13

- El asistente móvil solo permanece activo si hay un usuario activo en el sistema.

## 1.1.9.6 — 2026-11-13

- Copiar URL y token del vínculo Android por separado.
- Enviar boleta o factura por WhatsApp cuando el cliente tiene teléfono.

## 1.1.9.5 — 2026-11-13

- Hora de emisión en zona del restaurante.
- Dirección del cliente vacía si no se escribió. El emisor no repite la línea de distrito.

## 1.1.9.4 — 2026-11-13

- PDF formal de boleta y factura para el flujo del asistente Android.
- Color distinto y persistido al crear un área de producción.

## Pendiente conocido

- El instalador de PC que está en GitHub (`v1.1.99`) no trae el conteo de personas ni la consulta cada 2 horas. Esos cambios están en `main` desde 1.2.0.0 y 1.2.0.1.
- `README.md` de la raíz no coincide con el motor de base ni con el mapa actual. No usarlo como especificación.
