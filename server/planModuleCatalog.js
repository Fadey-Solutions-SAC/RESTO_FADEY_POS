/**
 * Catálogo de módulos por plan + overrides (master_admin_control.service_plan_module_overrides).
 * Claves: módulo (`caja`) o compuesto `caja:cobrar`, `mi_restaurant:facturacion_electronica`.
 */

const {
  MODULE_IDS, PLAN_KEYS, getModuleSetForPlan, isSubInPlan,
} = require('./servicePlan');

const MODULE_LABELS = {
  escritorio: 'Escritorio',
  ventas: 'Ventas',
  caja: 'Caja',
  mesas: 'Mesas',
  reservas: 'Reservas',
  auto_pedido: 'Auto pedido (QR)',
  creditos: 'Créditos',
  clientes: 'Clientes',
  productos: 'Productos',
  ofertas: 'Promociones',
  descuentos: 'Promociones (permiso anterior de Descuentos)',
  almacen: 'Almacenes e inventario',
  delivery: 'Delivery',
  informes: 'Informes',
  indicadores: 'Indicadores',
  fidelizacion: 'Fidelización',
  mi_restaurant: 'Mi empresa',
  configuracion: 'Configuración',
  produccion: 'Producción',
  cocina: 'Cocina',
  bar: 'Bar',
  tiempo_trabajado: 'Recursos humanos',
};

const CAJA_SUBS = [
  { id: 'cobrar', label: 'Cobrar' },
  { id: 'apertura_cierre', label: 'Apertura y cierre' },
  { id: 'cierres_caja', label: 'Cierres de caja' },
  { id: 'ingresos', label: 'Ingresos' },
  { id: 'egresos', label: 'Egresos' },
  { id: 'notas_credito', label: 'Notas de crédito' },
  { id: 'notas_debito', label: 'Notas de débito' },
  { id: 'consulta_precios', label: 'Consulta de precios' },
  { id: 'impresora', label: 'Impresora' },
  { id: 'eliminar_liberar_mesa', label: 'Eliminar y liberar mesa' },
  { id: 'ajuste_bar_auto_dismiss', label: 'Bar: quitar productos tras 30 min' },
];

/** Subpermisos de caja que el admin activa por usuario (opt-in, no vienen del plan). */
const CAJA_USER_OPT_IN_SUBS = new Set(['eliminar_liberar_mesa']);

function cajaSubPermissionKey(subId) {
  return `caja:${String(subId || '').trim()}`;
}

const MI_RESTAURANT_SUBS = [
  { id: 'mi_empresa', label: 'Mi empresa' },
  { id: 'facturacion_electronica', label: 'Facturación electrónica (SUNAT)' },
  { id: 'pagos_sistema', label: 'Pagos de créditos' },
  { id: 'contrato', label: 'Contrato digital del servicio' },
  { id: 'pago_uso_sistema', label: 'Pago de plan' },
  { id: 'informacion', label: 'Información (respaldo)' },
];

const ALMACEN_SUBS = [
  { id: 'movimiento_interno', label: 'Movimiento interno' },
  { id: 'ir_modulo_logistica', label: 'Inventario y kardex' },
  { id: 'requerimiento', label: 'Requerimiento' },
  { id: 'recepcion', label: 'Recepción' },
  { id: 'proveedores', label: 'Proveedores' },
  { id: 'vencimientos', label: 'Vencimientos' },
  { id: 'ir_modulo_gastos', label: 'Gastos' },
];

/** Submódulos de control de recursos que el maestro puede apagar en cualquier plan. */
const ALMACEN_RESOURCE_CONTROL_SUBS = ['requerimiento', 'recepcion', 'proveedores', 'vencimientos', 'ir_modulo_gastos'];

const PARENTS_WITH_SUBS = new Set(['caja', 'mi_restaurant', 'almacen']);

function isTruthyOverride(v) {
  return v === true || v === 1 || v === '1' || v === 'true';
}

function isFalsyOverride(v) {
  return v === false || v === 0 || v === '0' || v === 'false';
}

/** @param {unknown} raw */
function parseModuleOverrides(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim();
    if (!key) continue;
    if (isFalsyOverride(v)) out[key] = false;
    else if (isTruthyOverride(v)) out[key] = true;
  }
  return out;
}

/** Lista completa de submódulos (el plan decide cuáles vienen activos por defecto). */
function getSubmoduleListForPlan(_planKey, parentId) {
  if (parentId === 'caja') return CAJA_SUBS;
  if (parentId === 'mi_restaurant') return MI_RESTAURANT_SUBS;
  if (parentId === 'almacen') return ALMACEN_SUBS;
  return [];
}

const MODULE_ORDER = [
  'escritorio', 'ventas', 'caja', 'mesas', 'produccion', 'cocina', 'bar', 'delivery', 'reservas', 'auto_pedido',
  'clientes', 'fidelizacion', 'creditos', 'ofertas', 'almacen', 'productos', 'informes', 'indicadores',
  'mi_restaurant', 'tiempo_trabajado', 'configuracion',
];

/**
 * Todos los módulos con `included` = viene en el plan por defecto. Orden del menú lateral.
 * @param {string} planKey
 */
function buildPlanModuleTreeForPlan(planKey) {
  const planSet = getModuleSetForPlan(planKey);
  const tree = [];
  for (const id of MODULE_ORDER) {
    if (!MODULE_IDS.includes(id)) continue;
    const node = { id, label: MODULE_LABELS[id] || id, included: planSet.has(id) };
    const children = getSubmoduleListForPlan(planKey, id);
    if (children.length) {
      node.children = children
        .filter((c) => !(id === 'caja' && CAJA_USER_OPT_IN_SUBS.has(c.id)))
        .map((c) => ({ id: c.id, label: c.label, included: isSubInPlan(planKey, `${id}:${c.id}`) }));
    }
    tree.push(node);
  }
  return tree;
}

function buildPlanModuleTrees() {
  return Object.fromEntries(PLAN_KEYS.map((k) => [k, buildPlanModuleTreeForPlan(k)]));
}

function collectAllowedOverrideKeys(planKey) {
  const keys = new Set();
  for (const node of buildPlanModuleTreeForPlan(planKey)) {
    keys.add(node.id);
    for (const ch of node.children || []) keys.add(`${node.id}:${ch.id}`);
  }
  return keys;
}

/** Solo guarda lo que difiere del plan: `true` agrega algo fuera del plan, `false` lo quita. */
function sanitizeModuleOverridesForPlan(planKey, rawOverrides) {
  const parsed = parseModuleOverrides(rawOverrides);
  const allowed = collectAllowedOverrideKeys(planKey);
  const planSet = getModuleSetForPlan(planKey);
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (!allowed.has(k)) continue;
    const included = k.includes(':') ? isSubInPlan(planKey, k) : planSet.has(k);
    if (v !== included) out[k] = v;
  }
  return out;
}

function isModuleEnabledForPlan(planKey, moduleId, overrides) {
  const ov = parseModuleOverrides(overrides);
  if (ov[moduleId] === true) return true;
  if (ov[moduleId] === false) return false;
  return getModuleSetForPlan(planKey).has(moduleId);
}

function isSubEnabledForPlan(planKey, compositeKey, overrides) {
  const ov = parseModuleOverrides(overrides);
  if (ov[compositeKey] === true) return true;
  if (ov[compositeKey] === false) return false;
  return isSubInPlan(planKey, compositeKey);
}

function isPermissionEnabled(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/**
 * @param {string} planKey
 * @param {string} role
 * @param {Record<string, boolean>} rawPerms
 * @param {Record<string, boolean>} moduleOverrides
 */
function getEffectivePermissions(planKey, role, rawPerms = {}, moduleOverrides = {}) {
  const r = String(role || '').toLowerCase();
  const ov = parseModuleOverrides(moduleOverrides);
  return MODULE_IDS.reduce((acc, id) => {
    if (ov[id] === false) {
      acc[id] = false;
      return acc;
    }
    const inPlan = isModuleEnabledForPlan(planKey, id, ov);
    const userGranted = isPermissionEnabled(rawPerms[id]);
    if (r === 'admin') {
      acc[id] = inPlan;
    } else {
      acc[id] = userGranted && inPlan;
    }
    return acc;
  }, {});
}

/**
 * @param {string} planKey
 * @param {Record<string, boolean>} moduleOverrides
 * @param {Record<string, boolean>} topLevelPermissions — resultado de getEffectivePermissions
 */
function buildSubPermissions(planKey, moduleOverrides, topLevelPermissions, rawUserPerms = {}) {
  const ov = parseModuleOverrides(moduleOverrides);
  const out = { caja: {}, mi_restaurant: {}, almacen: {} };
  for (const parent of PARENTS_WITH_SUBS) {
    const parentOn = Boolean(topLevelPermissions[parent]);
    const children = getSubmoduleListForPlan(planKey, parent);
    for (const ch of children) {
      const key = `${parent}:${ch.id}`;
      let subOn = parentOn && isSubEnabledForPlan(planKey, key, ov);
      if (parent === 'caja' && CAJA_USER_OPT_IN_SUBS.has(ch.id)) {
        subOn = parentOn && isPermissionEnabled(rawUserPerms[cajaSubPermissionKey(ch.id)]);
      }
      out[parent][ch.id] = subOn;
    }
  }
  return out;
}

module.exports = {
  MODULE_LABELS,
  PARENTS_WITH_SUBS,
  CAJA_USER_OPT_IN_SUBS,
  ALMACEN_RESOURCE_CONTROL_SUBS,
  cajaSubPermissionKey,
  buildPlanModuleTreeForPlan,
  buildPlanModuleTrees,
  parseModuleOverrides,
  sanitizeModuleOverridesForPlan,
  collectAllowedOverrideKeys,
  getEffectivePermissions,
  buildSubPermissions,
  getSubmoduleListForPlan,
  isPermissionEnabled,
  isModuleEnabledForPlan,
  isSubEnabledForPlan,
};
