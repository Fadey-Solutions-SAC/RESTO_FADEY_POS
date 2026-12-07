/**
 * Videos de fábrica de la Academia: tutoriales del canal de Fadey en YouTube.
 * Se cargan una sola vez por versión de la lista (`ACADEMY_SEED_KEY` en app_settings).
 * Para sumar videos en otra versión: agregarlos aquí y cambiar la clave (v2, v3…);
 * solo se insertan los que la base todavía no tiene.
 */
const ACADEMY_SEED_KEY = 'academy_default_videos_v1';
/** Asigna la pantalla (`screen_module`) a los videos de fábrica que ya estaban cargados sin ella. */
const ACADEMY_SCREEN_SEED_KEY = 'academy_video_screens_v1';

/**
 * module_key = grupo del menú lateral (mismas claves que `MODULE_KEYS` de routes/academy.js).
 * screen_module = moduleId de la pantalla: solo lo ve quien tiene ese módulo ('' = todo el personal).
 */
const ACADEMY_DEFAULT_VIDEOS = [
  { youtube_id: 'Ntw4d9lB6wQ', title: '1. Escritorio', module_key: 'primeros_pasos', screen_module: 'escritorio' },
  { youtube_id: 'uHwNF_DGUSg', title: '2. Caja', module_key: 'operacion', screen_module: 'caja' },
  { youtube_id: 'B96M-pY7aQA', title: '3. Mesas', module_key: 'operacion', screen_module: 'mesas' },
  { youtube_id: 'Zzd0Jdi8BsI', title: '4. Cocina', module_key: 'operacion', screen_module: 'cocina' },
  { youtube_id: 'TJYZs_HB44U', title: '5. Reservas', module_key: 'operacion', screen_module: 'reservas' },
  { youtube_id: 's6VS3w2F7Bg', title: '6. Auto pedido', module_key: 'operacion', screen_module: 'auto_pedido' },
  { youtube_id: '7TLwRYIZnY4', title: '7. Ventas', module_key: 'comercial', screen_module: 'ventas' },
  { youtube_id: 'RKQhQuZo8r4', title: '8. Productos', module_key: 'comercial', screen_module: 'productos' },
  { youtube_id: 'k1scjIlLvN0', title: '9. Clientes y GIT Cards', module_key: 'comercial', screen_module: 'clientes' },
  { youtube_id: 'o8M3VP1-EjM', title: '10. Fidelización', module_key: 'comercial', screen_module: 'fidelizacion' },
  { youtube_id: 'YfE5GBZ5JzY', title: '11. Créditos', module_key: 'comercial', screen_module: 'creditos' },
  { youtube_id: 'OS8rL-UUa3I', title: '12. Promociones', module_key: 'comercial', screen_module: 'ofertas' },
  { youtube_id: 'XEIBQjo0tWA', title: '13. Control de recursos', module_key: 'control', screen_module: 'almacen' },
  { youtube_id: 'WvJv6DRzpLI', title: '14. Inventario y kardex', module_key: 'control', screen_module: 'almacen' },
  { youtube_id: '07JdsjUW3G0', title: '15. Indicadores', module_key: 'control', screen_module: 'indicadores' },
  { youtube_id: 'g8tbdf1867I', title: '16. Informes', module_key: 'control', screen_module: 'informes' },
  { youtube_id: 'MJdTvg23ik0', title: '17. Recursos humanos', module_key: 'administracion', screen_module: 'tiempo_trabajado' },
  { youtube_id: 'Ct39Ab9o9LQ', title: '18. Configuración', module_key: 'administracion', screen_module: 'configuracion' },
  { youtube_id: 'tZU3nSY5qU0', title: '19. Chat de Pix', module_key: 'equipo', screen_module: '' },
  { youtube_id: 'ex3YOUQ6HwA', title: '20. Mensajes del equipo', module_key: 'equipo', screen_module: '' },
  { youtube_id: 'UZVmDpa_3-o', title: '21. Cliente: QR de mesa', module_key: 'cliente', screen_module: 'auto_pedido' },
  { youtube_id: 'egXE2siAhwI', title: '22. Cliente: encuesta y GIT Card', module_key: 'cliente', screen_module: 'fidelizacion' },
  { youtube_id: 'DZZMwkLzq-8', title: '23. Carta web', module_key: 'cliente', screen_module: 'configuracion' },
];

module.exports = { ACADEMY_SEED_KEY, ACADEMY_SCREEN_SEED_KEY, ACADEMY_DEFAULT_VIDEOS };
