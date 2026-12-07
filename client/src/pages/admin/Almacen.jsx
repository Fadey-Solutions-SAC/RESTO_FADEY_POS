import { useState, useEffect, useMemo } from 'react';
import { useSocket } from '../../hooks/useSocket';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api, formatCurrency, formatDate, formatDateKey, formatInsumoQty, formatInsumoWithUnit } from '../../utils/api';
import { UI_BADGE } from '../../utils/uiBadges';
import { useAuth } from '../../context/AuthContext';
import toast from 'react-hot-toast';
import {
  MdSearch, MdWarning, MdClose, MdAdd, MdRemove, MdDownload, MdDeleteOutline, MdEdit,
  MdViewInAr, MdMonetizationOn, MdSwapHoriz, MdInventory2,
  MdStorefront, MdWarehouse, MdChevronRight, MdExpandMore,
  MdArrowForward, MdMoveToInbox, MdShoppingCart, MdPayments, MdLocalShipping, MdReceiptLong,
} from 'react-icons/md';
import { FaCoins } from 'react-icons/fa';
import Modal from '../../components/Modal';
import LogisticaKardexModule from '../../components/LogisticaKardexModule';
import InsumoCreateModal from '../../components/InsumoCreateModal';
import InventoryExpensesDashboard from '../../components/admin/InventoryExpensesDashboard';
import DownloadExcelTxtButtons from '../../components/admin/DownloadExcelTxtButtons';
import RequirementWorkspace from '../../components/admin/RequirementWorkspace';
import { WarehouseCardHead, WarehouseFlowSteps, WarehouseStockBar, WarehouseTypeChip } from '../../components/admin/WarehouseFlowUi';
import SuppliersPanel from '../../components/admin/SuppliersPanel';
import ExpirationsPanel, { ExpirationsAlert } from '../../components/admin/ExpirationsPanel';
import { formatCatalogNameInput } from '../../utils/catalogNameFormat';
import {
  isUnidadUm,
  insumoStockEnUnidades,
  insumoStockEnMasa,
  insumoEstaBajoMinimo,
  insumoValorInventario,
} from '../../utils/insumoUnidadMedida';
import { isProductLowStock, productStockStatus, effectiveProductMinStock, DEFAULT_NON_TRANSFORMED_MIN_STOCK } from '../../utils/productStockDisplay';
import { INFORME_EXCEL_NAVY, INFORME_EXCEL_LABEL, INFORME_EXCEL_TOTAL } from '../../utils/informeExcelHtml';
import {
  downloadBlobFile,
  downloadExcelFile,
  buildPurchaseExcelHtml,
  buildPurchaseTxt,
  mapPurchaseInformeRows,
} from '../../utils/inventoryCuadreExport';

const WAREHOUSE_CATEGORY_NAMES = {
  products: 'PRODUCTOS ALMACEN',
  supplies: 'INSUMOS',
};

function localDateInputValue(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Aviso junto a la fecha de vencimiento escrita en Recepción (rojo a 15 días o menos, ámbar a 30). */
function ReceptionExpiryHint({ value }) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const days = Math.round((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${localDateInputValue()}T00:00:00Z`)) / 86400000);
  if (days > 30) return null;
  const text = days < 0 ? 'Ya vencido' : days === 0 ? 'Vence hoy' : `En ${days} día${days === 1 ? '' : 's'}`;
  return <span className={`rf-wh-chip mt-1 ${days <= 15 ? 'rf-wh-chip--low' : 'rf-wh-chip--merma'}`}>{text}</span>;
}

/** Vacío cuando es 0: el cero se muestra solo como placeholder (evita "03"). */
function receptionNumberFromQty(qty) {
  const n = Number(qty || 0);
  return n > 0 ? String(n) : '';
}

/** Redondeo a 4 decimales para pasar cantidades y costos entre presentación y unidad base. */
function roundPresentationNumber(n) {
  return Math.round(Number(n || 0) * 10000) / 10000;
}

/** Cuánto falta por llegar de una línea del pedido (pedido − ya recibido, sin bajar de 0). */
function receptionItemMissing(item) {
  const left = Number(item?.suggested_qty || 0) - Number(item?.received_qty || 0);
  return left > 0.0001 ? Math.round(left * 1000) / 1000 : 0;
}

/** Clave única de una entrega: si se reintenta el mismo envío, el API no suma dos veces. */
function newDeliveryKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `d-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatShortDate(value) {
  const text = String(value || '');
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : '';
}

const DEFAULT_STOCK_WAREHOUSE = '';

function parseWarehouseMeta(description, fallbackStock) {
  const raw = description || '';
  const transformedMatch = raw.match(/\[WAREHOUSE_PROCESS:(transformed|non_transformed)\]/);
  const mainMatch = raw.match(/\[STOCK_MAIN:(-?\d+)\]/);
  const kitchenMatch = raw.match(/\[STOCK_KITCHEN:(-?\d+)\]/);
  const notes = raw.replace(/\[(WAREHOUSE_PROCESS|STOCK_MAIN|STOCK_KITCHEN):[^\]]+\]\s*/g, '').trim();

  const fallback = Math.max(0, Number(fallbackStock || 0));
  let stockMain = mainMatch ? Math.max(0, parseInt(mainMatch[1], 10) || 0) : fallback;
  let stockKitchen = kitchenMatch ? Math.max(0, parseInt(kitchenMatch[1], 10) || 0) : 0;

  if (!mainMatch && kitchenMatch) {
    stockMain = Math.max(0, fallback - stockKitchen);
  }
  if (!mainMatch && !kitchenMatch) {
    stockMain = fallback;
    stockKitchen = 0;
  }

  return {
    process: transformedMatch ? transformedMatch[1] : 'non_transformed',
    stockMain,
    stockKitchen,
    notes,
  };
}

function buildWarehouseDescription(notes, process, stockMain, stockKitchen) {
  const cleanNotes = (notes || '').trim();
  const tags = [
    `[WAREHOUSE_PROCESS:${process}]`,
    `[STOCK_MAIN:${Math.max(0, parseInt(stockMain, 10) || 0)}]`,
    `[STOCK_KITCHEN:${Math.max(0, parseInt(stockKitchen, 10) || 0)}]`,
  ].join('\n');
  return cleanNotes ? `${tags}\n${cleanNotes}` : tags;
}

function formatDateTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-PE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function insumoUnidadMedidaDisplay(insumo) {
  return (String(insumo?.unidad_medida || 'kg').replace(/[0-9]/g, '') || 'kg').trim();
}

/** Estado visual alineado con KPI stock bajo del kardex. */
function insumoEstadoStock(insumo) {
  if (insumoEstaBajoMinimo(insumo)) return 'bajo';
  const uAct = insumoStockEnUnidades(insumo);
  const sAct = isUnidadUm(insumo?.unidad_medida) ? uAct : Number(insumo.stock_actual ?? 0);
  if (sAct <= 1e-9 && uAct <= 1e-9) return 'agotado';
  return 'normal';
}

/** Almacén que muestra lista y KPI de insumos kardex (columna linked_insumos o nombre heredado). */
function isInsumosWarehouse(warehouse) {
  if (!warehouse) return false;
  if (Number(warehouse.linked_insumos) === 1) return true;
  return String(warehouse.name || '').toLowerCase().includes('insumos');
}

/** Producto de catálogo asociado a un almacén (por defecto o con fila de stock). */
function productInventoryInvestment(p) {
  const pc = p.purchase_price;
  if (pc == null || pc === '' || !Number.isFinite(Number(pc)) || Number(pc) <= 0) return 0;
  return Number(pc) * Number(p.stock || 0);
}

function productStockTotal(p) {
  const rows = p?.warehouse_stocks || [];
  if (!rows.length) return Number(p?.stock || 0);
  return rows.reduce((sum, ws) => sum + Number(ws.quantity || 0), 0);
}

function productQtyInWarehouse(p, warehouseId) {
  const row = (p?.warehouse_stocks || []).find((ws) => String(ws.warehouse_id) === String(warehouseId));
  return Number(row?.quantity || 0);
}

function productStockBreakdown(p) {
  const parts = (p?.warehouse_stocks || [])
    .filter((ws) => Number(ws.quantity || 0) > 0)
    .map((ws) => `${ws.warehouse_name}: ${Number(ws.quantity)}`);
  return parts.length ? parts.join(' · ') : '—';
}

function productLinkedToWarehouse(p, whId) {
  if (!whId) return true;
  if (String(p.stock_warehouse_id || '') === String(whId)) return true;
  return (p.warehouse_stocks || []).some((ws) => String(ws.warehouse_id) === String(whId));
}

function CreateProductModal({
  isOpen,
  onClose,
  itemForm,
  setItemForm,
  categoryOptionsForCreate,
  getCategoryIdByType,
  warehouses,
  handleCreateItem,
}) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Nuevo producto" size="sm" placement="right">
      <form onSubmit={handleCreateItem} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Nombre</label>
          <input
            value={itemForm.name}
            onChange={e => setItemForm({ ...itemForm, name: formatCatalogNameInput(e.target.value) })}
            className="input-field"
            required
            placeholder="Ej: Gaseosa 500ml o Harina x Kg"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Descripción</label>
          <input
            value={itemForm.description}
            onChange={e => setItemForm({ ...itemForm, description: e.target.value })}
            className="input-field"
            placeholder="Descripción breve"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Precio venta</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={itemForm.price}
              onChange={e => setItemForm({ ...itemForm, price: e.target.value })}
              className="input-field"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Precio compra (opc.)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={itemForm.purchase_price}
              onChange={e => setItemForm({ ...itemForm, purchase_price: e.target.value })}
              className="input-field"
              placeholder="Inversión en inventario"
            />
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Stock inicial</label>
          <input
            type="number"
            min="0"
            value={itemForm.stock}
            onChange={e => setItemForm({ ...itemForm, stock: e.target.value })}
            className="input-field"
            required
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Stock mínimo</label>
          <input
            type="number"
            min="0"
            step="1"
            value={itemForm.min_stock}
            onChange={e => setItemForm({ ...itemForm, min_stock: e.target.value })}
            className="input-field"
            placeholder={`Vacío = ${DEFAULT_NON_TRANSFORMED_MIN_STOCK} (global)`}
          />
          <p className="text-xs text-[var(--ui-muted)] mt-1">
            Alerta y requerimientos usan este mínimo por producto. Si queda en 0, aplica el mínimo global ({DEFAULT_NON_TRANSFORMED_MIN_STOCK}).
          </p>
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Stock máximo</label>
          <input
            type="number"
            min="0"
            step="1"
            value={itemForm.max_stock}
            onChange={e => setItemForm({ ...itemForm, max_stock: e.target.value })}
            className="input-field"
            placeholder="Vacío = sin máximo"
          />
          <p className="text-xs text-[var(--ui-muted)] mt-1">
            Requerimientos y la IA sugieren reponer hasta este tope. Sin máximo, se repone al doble del mínimo.
          </p>
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Categoría de producto</label>
          <select
            value={itemForm.category_id}
            onChange={e => setItemForm({ ...itemForm, category_id: e.target.value })}
            className="input-field"
          >
            <option value="">Sin categoría (solo almacén)</option>
            {categoryOptionsForCreate.length === 0 && (
              <option value="">No hay categorías disponibles</option>
            )}
            {categoryOptionsForCreate.map(c => (
              <option key={c.id} value={c.id}>
                {c.id === getCategoryIdByType('products') ? 'PRODUCTOS ALMACEN (solo almacén)' : c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Almacén destino</label>
          <select
            value={itemForm.stock_warehouse}
            onChange={e => setItemForm({ ...itemForm, stock_warehouse: e.target.value })}
            className="input-field"
          >
            {warehouses.map(w => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--ui-body-text)] cursor-pointer">
          <input
            type="checkbox"
            checked={Number(itemForm.note_required || 0) === 1}
            onChange={(e) => setItemForm({ ...itemForm, note_required: e.target.checked ? 1 : 0 })}
            className="rounded"
          />
          <span>Nota obligatoria al pedir</span>
        </label>
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="btn-secondary flex-1">Cancelar</button>
          <button type="submit" className="btn-primary flex-1">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

const ALMACEN_VIEWS = [
  { id: 'movimiento_interno', label: 'Movimiento interno' },
  { id: 'ir_modulo_logistica', label: 'Inventario y kardex' },
  { id: 'requerimiento', label: 'Requerimiento' },
  { id: 'recepcion', label: 'Recepción' },
  { id: 'proveedores', label: 'Proveedores' },
  { id: 'vencimientos', label: 'Vencimientos' },
  { id: 'ir_modulo_gastos', label: 'Gastos' },
];

const ALL_WAREHOUSES_VIEW = 'all';

function isAllWarehousesView(view) {
  return !view || view === ALL_WAREHOUSES_VIEW;
}

const STAT_ICON_TONES = {
  blue: 'bg-blue-50 text-blue-600',
  green: 'bg-emerald-50 text-emerald-600',
};

function MovimientoInternoStatCard({ label, value, icon: Icon, tone = 'blue', valueClassName = 'text-slate-900' }) {
  return (
    <div className="flex-auto rounded-2xl border border-slate-100 bg-white px-3 py-3 shadow-sm flex items-center gap-2.5">
      {Icon && (
        <span className={`shrink-0 w-9 h-9 xl:w-10 xl:h-10 rounded-full flex items-center justify-center ${STAT_ICON_TONES[tone] || STAT_ICON_TONES.blue}`}>
          <Icon className="text-lg xl:text-xl" />
        </span>
      )}
      <div>
        <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wide text-slate-500 leading-tight whitespace-nowrap">
          {label}
        </p>
        <p className={`text-base sm:text-lg font-bold mt-1 whitespace-nowrap tabular-nums leading-none ${valueClassName}`}>
          {value}
        </p>
      </div>
    </div>
  );
}

const WAREHOUSE_CARD_TONES = [
  { card: 'bg-emerald-50/60 border-emerald-100', icon: 'bg-emerald-100 text-emerald-600', title: 'text-slate-800', action: 'text-emerald-600 hover:text-emerald-700', ring: 'border-emerald-400 ring-2 ring-emerald-200' },
  { card: 'bg-violet-50/60 border-violet-100', icon: 'bg-violet-100 text-violet-600', title: 'text-violet-700', action: 'text-violet-600 hover:text-violet-700', ring: 'border-violet-400 ring-2 ring-violet-200' },
  { card: 'bg-amber-50/60 border-amber-100', icon: 'bg-amber-100 text-amber-600', title: 'text-slate-800', action: 'text-amber-600 hover:text-amber-700', ring: 'border-amber-400 ring-2 ring-amber-200' },
  { card: 'bg-sky-50/60 border-sky-100', icon: 'bg-sky-100 text-sky-600', title: 'text-slate-800', action: 'text-sky-600 hover:text-sky-700', ring: 'border-sky-400 ring-2 ring-sky-200' },
];

function downloadGastoGroup(group, format = 'excel', { usuario } = {}) {
  if (!group?.items?.length) {
    toast.error('No hay líneas para descargar');
    return;
  }
  const idShort = String(group.id || 'gasto').slice(0, 8);
  const dateKey = String(group.purchase_date || group.created_at || '').slice(0, 10);
  const baseName = `gasto-${idShort}-${dateKey || new Date().toISOString().slice(0, 10)}`;
  const opts = {
    formatCurrency,
    formatDate,
    formatDateKey,
    usuario,
    title: 'INFORME DE GASTOS',
    sheetName: 'Gastos',
  };
  if (format === 'txt') {
    downloadBlobFile(`${baseName}.txt`, buildPurchaseTxt(group, opts));
    toast.success('Gasto descargado (TXT)');
    return;
  }
  downloadExcelFile(baseName, buildPurchaseExcelHtml(group, opts));
  toast.success('Gasto descargado (Excel)');
}

export default function Almacen() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const planAllowsAlmacenAvanzado = user?.sub_permissions?.almacen?.ir_modulo_logistica !== false;
  const almacenViewsForPlan = useMemo(() => {
    const subAlmacen = user?.sub_permissions?.almacen || {};
    return ALMACEN_VIEWS.filter((v) => subAlmacen[v.id] !== false);
  }, [user?.sub_permissions?.almacen]);

  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeView, setActiveView] = useState(searchParams.get('view') || 'movimiento_interno');
  const [selectedWarehouseView, setSelectedWarehouseView] = useState(ALL_WAREHOUSES_VIEW);
  const [search, setSearch] = useState('');
  const [showLowStockList, setShowLowStockList] = useState(false);
  const [stockModal, setStockModal] = useState(null);
  const [moveTarget, setMoveTarget] = useState(null);
  const [moveFromId, setMoveFromId] = useState('');
  const [moveToId, setMoveToId] = useState('');
  const [moveQty, setMoveQty] = useState(0);
  const [moveSaving, setMoveSaving] = useState(false);
  const [stockChange, setStockChange] = useState('');
  const [stockReason, setStockReason] = useState('');
  const [showDeleteFlow, setShowDeleteFlow] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [stockWarehouse, setStockWarehouse] = useState(DEFAULT_STOCK_WAREHOUSE);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showInsumoModal, setShowInsumoModal] = useState(false);
  const [editingInsumo, setEditingInsumo] = useState(null);
  const [showWarehouseModal, setShowWarehouseModal] = useState(false);
  const [latestRequirement, setLatestRequirement] = useState(null);
  /** Pedidos por recibir (pendientes y parciales) y la clave de la entrega en curso (evita sumar dos veces). */
  const [openRequirements, setOpenRequirements] = useState({ requirements: [], open_count: 0, partial_count: 0, remaining_value: 0 });
  const [receptionDeliveryKey, setReceptionDeliveryKey] = useState('');
  const [receptionClosing, setReceptionClosing] = useState(false);
  const [receptionForm, setReceptionForm] = useState({});
  /** Presentaciones de compra por producto del pedido: { [id]: { presentations, default_presentation_id } }. */
  const [receptionPresentations, setReceptionPresentations] = useState({});
  const [presentationDraft, setPresentationDraft] = useState(null);
  const [receptionExtraLines, setReceptionExtraLines] = useState([]);
  const [showReceptionAddModal, setShowReceptionAddModal] = useState(false);
  const [receptionAddDraft, setReceptionAddDraft] = useState({
    source: 'non_transformed',
    category_id: '',
    insumo_clase: '',
    pickValue: '',
    warehouse_id: '',
    quantity: '1',
    unit_cost: '',
  });
  const [createModalAfterReception, setCreateModalAfterReception] = useState(false);
  const [receptionNotes, setReceptionNotes] = useState('');
  const [receptionPurchaseDate, setReceptionPurchaseDate] = useState(() => localDateInputValue());
  /** Filas marcadas para incluir en el registro de recepción (`req:productId` | `extra:lineId`). */
  const [receptionSelectedKeys, setReceptionSelectedKeys] = useState([]);
  const [receptionSubmitting, setReceptionSubmitting] = useState(false);
  /** Compra (como Punto Fadey): proveedor, documento y pago al proveedor. */
  const [suppliers, setSuppliers] = useState([]);
  const [receptionSupplierId, setReceptionSupplierId] = useState('');
  const [receptionNewSupplier, setReceptionNewSupplier] = useState('');
  const [receptionDocument, setReceptionDocument] = useState('');
  const [receptionPayMode, setReceptionPayMode] = useState('full');
  const [receptionPayMethod, setReceptionPayMethod] = useState('cash');
  const [receptionPayAmount, setReceptionPayAmount] = useState('');
  const [expenseHistory, setExpenseHistory] = useState([]);
  const [expenseEditGroupId, setExpenseEditGroupId] = useState(null);
  const [expenseEditDraft, setExpenseEditDraft] = useState({});
  const [expenseEditNotes, setExpenseEditNotes] = useState('');
  const [expenseEditPurchaseDate, setExpenseEditPurchaseDate] = useState('');
  const [showExpensePasswordModal, setShowExpensePasswordModal] = useState(false);
  const [expenseAdminPassword, setExpenseAdminPassword] = useState('');
  const [expenseSavePending, setExpenseSavePending] = useState(false);
  const [kardexBajoMin, setKardexBajoMin] = useState([]);
  const [kardexInsumos, setKardexInsumos] = useState([]);
  /** En almacén de insumos: ver todos, solo cocina o solo bar. */
  const [insumosVistaArea, setInsumosVistaArea] = useState('all');
  const [warehouseForm, setWarehouseForm] = useState({ name: '', description: '', linkedInsumos: false });
  const [itemForm, setItemForm] = useState({
    name: '',
    description: '',
    price: '',
    purchase_price: '',
    stock: '0',
    min_stock: '',
    max_stock: '',
    category_id: '',
    stock_warehouse: DEFAULT_STOCK_WAREHOUSE,
    note_required: 0,
  });
  const [stockPurchasePrice, setStockPurchasePrice] = useState('');

  const getCategoryIdByType = (type) => categories.find(c => c.name === WAREHOUSE_CATEGORY_NAMES[type])?.id || '';
  const productCategoryOptions = categories.filter(c => {
    const name = (c.name || '').toUpperCase();
    return name !== WAREHOUSE_CATEGORY_NAMES.supplies && name !== WAREHOUSE_CATEGORY_NAMES.products;
  });
  const categoryOptionsForCreate = [
    ...categories.filter(c => c.id === getCategoryIdByType('products')),
    ...productCategoryOptions,
    ...categories.filter(c => (c.name || '').toUpperCase() === WAREHOUSE_CATEGORY_NAMES.supplies),
  ];
  const principalWarehouse = warehouses.find(w => w.name === 'Almacen Principal') || warehouses[0];
  /** Ítems ya listados en el requerimiento (producto o insumo kardex comparten `product_id` en la fila). */
  const receptionRequirementIds = useMemo(
    () => new Set((latestRequirement?.items || []).map((i) => i.product_id).filter(Boolean)),
    [latestRequirement]
  );

  const receptionPickProducts = useMemo(() => {
    if (receptionAddDraft.source === 'insumos') return [];
    const extraIds = new Set(receptionExtraLines.map((l) => l.product_id));
    let list = products.filter((p) => (
      p.process === 'non_transformed'
      && !receptionRequirementIds.has(p.id)
      && !extraIds.has(p.id)
    ));
    const cat = String(receptionAddDraft.category_id || '');
    if (cat) {
      list = list.filter((p) => {
        if (cat === '__none__') return !String(p.category_id || '').trim();
        return String(p.category_id || '') === cat;
      });
    }
    return list
      .slice()
      .sort((a, b) => String(a.name || '').localeCompare(b.name || '', 'es'));
  }, [products, receptionRequirementIds, receptionExtraLines, receptionAddDraft.source, receptionAddDraft.category_id]);

  const receptionPickInsumos = useMemo(() => {
    if (receptionAddDraft.source !== 'insumos') return [];
    const extraIds = new Set(receptionExtraLines.map((l) => l.product_id));
    const clase = String(receptionAddDraft.insumo_clase || '');
    return kardexInsumos
      .filter((ins) => Number(ins.activo) !== 0 && ins.id && !receptionRequirementIds.has(ins.id) && !extraIds.has(ins.id))
      .filter((ins) => {
        if (!clase) return true;
        const actual = String(ins.insumo_clase || 'directo').toLowerCase() === 'doble' ? 'doble' : 'directo';
        return actual === clase;
      })
      .slice()
      .sort((a, b) => String(a.nombre || '').localeCompare(b.nombre || '', 'es'));
  }, [kardexInsumos, receptionRequirementIds, receptionExtraLines, receptionAddDraft.source, receptionAddDraft.insumo_clase]);

  const receptionPickListEmpty = receptionPickProducts.length === 0 && receptionPickInsumos.length === 0;
  const sameWarehouseId = (a, b) => String(a || '') === String(b || '');

  const receptionReqKey = (productId) => `req:${productId}`;
  const receptionExtraKey = (lineId) => `extra:${lineId}`;

  const allReceptionRowKeys = useMemo(() => {
    const reqKeys = (latestRequirement?.items || [])
      .filter((item) => receptionItemMissing(item) > 0)
      .map((item) => receptionReqKey(item.product_id));
    const extraKeys = receptionExtraLines.map((line) => receptionExtraKey(line.lineId));
    return [...reqKeys, ...extraKeys];
  }, [latestRequirement, receptionExtraLines]);

  const selectAllReceptionRows = () => setReceptionSelectedKeys(allReceptionRowKeys);
  const deselectAllReceptionRows = () => setReceptionSelectedKeys([]);

  const toggleReceptionRow = (key) => {
    setReceptionSelectedKeys((prev) => (
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    ));
  };

  const isReceptionRowSelected = (key) => receptionSelectedKeys.includes(key);
  const getDefaultCreateWarehouseId = () => {
    if (
      selectedWarehouseView
      && !isAllWarehousesView(selectedWarehouseView)
      && warehouses.some(w => sameWarehouseId(w.id, selectedWarehouseView))
    ) {
      return String(selectedWarehouseView);
    }
    if (stockWarehouse && warehouses.some(w => sameWarehouseId(w.id, stockWarehouse))) {
      return String(stockWarehouse);
    }
    return String(principalWarehouse?.id || warehouses[0]?.id || '');
  };

  const load = async () => {
    try {
      const [currentCategories, warehouseData, dashK, insK] = await Promise.all([
        api.get('/categories'),
        api.get('/inventory/warehouse-stock'),
        planAllowsAlmacenAvanzado
          ? api.get('/kardex-inventory/dashboard').catch(() => null)
          : Promise.resolve(null),
        api.get('/kardex-inventory/insumos').catch(() => []),
      ]);
      setKardexBajoMin(dashK?.insumos_bajo_minimo && Array.isArray(dashK.insumos_bajo_minimo) ? dashK.insumos_bajo_minimo : []);
      setKardexInsumos(Array.isArray(insK) ? insK : []);
      setCategories(currentCategories);
      setWarehouses(warehouseData.warehouses || []);
      const warehouseProducts = (warehouseData.products || [])
        .filter(p => {
          const categoryName = (p.category_name || '').toUpperCase();
          const isSupply = categoryName === WAREHOUSE_CATEGORY_NAMES.supplies;
          const isNonTransformed = p.process_type === 'non_transformed';
          return isSupply || isNonTransformed;
        })
        .map(p => {
          const parsed = parseWarehouseMeta(p.description, p.stock);
          return {
            ...p,
            process: p.process_type === 'non_transformed' ? 'non_transformed' : (p.process_type === 'transformed' ? 'transformed' : parsed.process),
            stock: Number(p.total_stock || 0),
            notes: parsed.notes,
            warehouse_stocks: p.warehouse_stocks || [],
          };
        });
      setProducts(warehouseProducts);
    } catch (err) {
      console.error(err);
      toast.error(err.message || 'No se pudo cargar almacén');
    } finally {
      setLoading(false);
    }
  };

  useSocket('inventory-update', () => {
    void load();
  });
  useSocket('staff-data-update', (p) => {
    if (p?.domain === 'catalog') void load();
  });

  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (activeView === 'recepcion') {
      setReceptionExtraLines([]);
    }
  }, [activeView]);
  /** Abre un pedido en Recepción: «Llega hoy» parte de lo que falta y el proveedor del pedido queda elegido. */
  const openReceptionRequirement = async (id, supplierList = suppliers) => {
    const requirement = id ? await api.get(`/inventory/requirements/latest?id=${encodeURIComponent(id)}`) : null;
    setLatestRequirement(requirement);
    setReceptionExtraLines([]);
    setReceptionNotes('');
    setReceptionDocument('');
    setReceptionNewSupplier('');
    setReceptionPayAmount('');
    setReceptionDeliveryKey(newDeliveryKey());
    const supplierId = requirement?.supplier_id || '';
    const supplier = supplierList.find((x) => x.id === supplierId);
    setReceptionSupplierId(supplier ? supplierId : '');
    setReceptionPayMode(supplier?.payment_term === 'CREDITO' ? 'credit' : 'full');
    const itemIds = [...new Set((requirement?.items || []).map((item) => item.product_id).filter(Boolean))];
    let presMap = {};
    if (itemIds.length) {
      try {
        const res = await api.get(`/inventory/presentations?item_ids=${encodeURIComponent(itemIds.join(','))}`);
        presMap = res?.items || {};
      } catch {
        presMap = {};
      }
    }
    setReceptionPresentations(presMap);
    const nextForm = {};
    (requirement?.items || []).forEach(item => {
      const isInsumo = item.item_type === 'insumo';
      // Cada producto vuelve a la presentación de su última compra (caja, saco…), si sigue activa.
      const presId = presMap[item.product_id]?.default_presentation_id || '';
      const pres = (presMap[item.product_id]?.presentations || []).find((p) => p.id === presId);
      const factor = Number(pres?.factor) > 0 ? Number(pres.factor) : 1;
      const missing = receptionItemMissing(item);
      const baseCost = Number(item.unit_cost) > 0 ? Number(item.unit_cost) : Number(item.last_cost || 0);
      nextForm[item.product_id] = {
        presentation_id: pres ? pres.id : '',
        quantity: receptionNumberFromQty(factor === 1 ? missing : Math.ceil(missing / factor - 1e-9)),
        // El costo parte del último costo conocido; se corrige si cambió.
        unit_cost: receptionNumberFromQty(roundPresentationNumber(baseCost * factor)),
        sale_price: isInsumo ? '' : receptionNumberFromQty(item.price),
        warehouse_id: item.warehouse_id || '',
      };
    });
    setReceptionForm(nextForm);
    setReceptionSelectedKeys(
      (requirement?.items || [])
        .filter((item) => receptionItemMissing(item) > 0)
        .map((item) => receptionReqKey(item.product_id))
    );
  };

  /** Recarga la lista de pedidos por recibir y abre `preferId`, el que estaba abierto o el más reciente. */
  const loadReceptionData = async (preferId = '') => {
    const [openData, supplierList] = await Promise.all([
      api.get('/inventory/requirements/open'),
      api.get('/inventory/suppliers').catch(() => []),
    ]);
    const list = Array.isArray(supplierList) ? supplierList : [];
    setSuppliers(list);
    const data = openData && Array.isArray(openData.requirements)
      ? openData
      : { requirements: [], open_count: 0, partial_count: 0, remaining_value: 0 };
    setOpenRequirements(data);
    const ids = data.requirements.map((r) => r.id);
    const nextId = ids.includes(preferId) ? preferId : ids[0] || '';
    await openReceptionRequirement(nextId, list);
  };

  useEffect(() => {
    if (activeView !== 'recepcion') return;
    loadReceptionData().catch((err) => toast.error(err.message || 'No se pudo cargar la información'));
  }, [activeView]);
  useEffect(() => {
    if (!warehouses.length) return;
    if (!itemForm.stock_warehouse) {
      setItemForm(prev => ({ ...prev, stock_warehouse: getDefaultCreateWarehouseId() }));
    }
    if (!stockWarehouse) {
      setStockWarehouse(principalWarehouse?.id || warehouses[0].id);
    }
  }, [warehouses, selectedWarehouseView]);
  useEffect(() => {
    if (!showCreateModal) return;
    const defaultWarehouseId = getDefaultCreateWarehouseId();
    if (!defaultWarehouseId) return;
    setItemForm(prev => ({ ...prev, stock_warehouse: defaultWarehouseId }));
  }, [showCreateModal, selectedWarehouseView, stockWarehouse, warehouses]);
  useEffect(() => {
    if (!categories.length) return;
    if (itemForm.category_id) return;
    setItemForm(prev => ({ ...prev, category_id: '' }));
  }, [categories]);
  useEffect(() => {
    if (!almacenViewsForPlan.some((v) => v.id === activeView)) {
      setActiveView(almacenViewsForPlan[0]?.id || 'movimiento_interno');
      setSearchParams({ view: almacenViewsForPlan[0]?.id || 'movimiento_interno' }, { replace: true });
    }
  }, [almacenViewsForPlan, activeView, setSearchParams]);

  useEffect(() => {
    const requestedView = searchParams.get('view');
    const isValidView = almacenViewsForPlan.some(option => option.id === requestedView);
    if (isValidView && requestedView !== activeView) {
      setActiveView(requestedView);
      return;
    }
    if (!isValidView && activeView !== 'movimiento_interno') {
      setSearchParams({ view: activeView }, { replace: true });
      return;
    }
    if (!isValidView && !requestedView) {
      setSearchParams({ view: 'movimiento_interno' }, { replace: true });
    }
  }, [activeView, searchParams, setSearchParams, almacenViewsForPlan]);

  useEffect(() => {
    window.scrollTo(0, 0);
    const main = document.querySelector('.rf-main-content');
    if (main) main.scrollTop = 0;
  }, [activeView]);

  useEffect(() => {
    const w = warehouses.find((x) => sameWarehouseId(x.id, selectedWarehouseView));
    if (!isInsumosWarehouse(w)) {
      setInsumosVistaArea('all');
    }
  }, [selectedWarehouseView, warehouses]);

  const scopedProducts = products.filter(p => {
    const matchSearch = p.name.toLowerCase().includes(search.toLowerCase());
    return matchSearch;
  });
  const lowFromWarehouse = products.filter(
    (p) => p.process === 'non_transformed' && isProductLowStock(p.stock, p.min_stock)
  );
  const lowFromKardex = (kardexBajoMin || []).map((i) => {
    const porUnidad = isUnidadUm(i.unidad_medida);
    const uMin = Number(i.minimo_unidades) || 0;
    const sMin = Number(i.stock_minimo) || 0;
    const uAct = insumoStockEnUnidades(i);
    const sAct = Number(i.stock_actual) || 0;
    return {
      id: i.id,
      name: i.nombre,
      stock: porUnidad || (uMin > 0 && uAct < uMin) ? uAct : sAct,
      minimo: porUnidad || (uMin > 0 && uAct < uMin) ? uMin : sMin,
      isKardex: true,
      kardexPorU: porUnidad || (uMin > 0 && uAct < uMin),
      umed: String(i.unidad_medida || 'kg').replace(/[0-9]/g, '').trim() || 'kg',
    };
  });
  const lowStockGlobal = [...lowFromWarehouse, ...lowFromKardex];

  const nonTransformedProducts = useMemo(
    () => products.filter((p) => p.process === 'non_transformed'),
    [products],
  );

  const requirementCategoryOptions = useMemo(() => {
    const map = new Map();
    for (const p of nonTransformedProducts) {
      const cid = String(p.category_id || '').trim();
      if (!cid) {
        map.set('__none__', 'Sin categoría');
      } else {
        map.set(cid, String(p.category_name || 'Sin categoría').trim() || 'Sin categoría');
      }
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [nonTransformedProducts]);

  const productsForSelectedWarehouse = isAllWarehousesView(selectedWarehouseView)
    ? scopedProducts
    : scopedProducts.filter(p => productQtyInWarehouse(p, selectedWarehouseView) > 0);

  const warehouseUsageMap = products.reduce((acc, product) => {
    (product.warehouse_stocks || []).forEach(ws => {
      const qty = Number(ws.quantity || 0);
      if (!acc[ws.warehouse_id]) acc[ws.warehouse_id] = 0;
      if (qty > 0) acc[ws.warehouse_id] += 1;
    });
    return acc;
  }, {});

  const lowStock = productsForSelectedWarehouse.filter(
    (p) => p.process === 'non_transformed' && isProductLowStock(p.stock, p.min_stock)
  );
  const selectedWarehouse = warehouses.find((w) => sameWarehouseId(w.id, selectedWarehouseView));
  const selectedIsInsumosWarehouse = isInsumosWarehouse(selectedWarehouse);
  const productWarehouses = warehouses.filter((w) => !isInsumosWarehouse(w));
  const moveAvailable = moveTarget
    ? Math.max(0, Math.floor(productQtyInWarehouse(moveTarget, moveFromId)))
    : 0;
  const moveOriginOptions = moveTarget
    ? productWarehouses.filter((w) => productQtyInWarehouse(moveTarget, w.id) > 0)
    : [];
  const moveDestOptions = productWarehouses.filter((w) => !sameWarehouseId(w.id, moveFromId));
  const insumosActivos = (kardexInsumos || []).filter((i) => Number(i.activo) !== 0);
  const insumosPorVista =
    !selectedIsInsumosWarehouse || insumosVistaArea === 'all'
      ? insumosActivos
      : insumosActivos.filter((i) => {
          const a = String(i.insumo_area || 'cocina').toLowerCase() === 'bar' ? 'bar' : 'cocina';
          return a === insumosVistaArea;
        });
  const insumosTablaFiltrados = selectedIsInsumosWarehouse
    ? insumosPorVista.filter((i) =>
        String(i.nombre || '')
          .toLowerCase()
          .includes(search.toLowerCase())
      )
    : [];
  const insumosTotalValue = insumosPorVista.reduce(
    (s, i) => s + insumoValorInventario(i),
    0
  );
  const insumosTotalValueAll = insumosActivos.reduce(
    (s, i) => s + insumoValorInventario(i),
    0
  );
  const insumosTotalUnits = insumosPorVista.reduce((s, i) => s + insumoStockEnUnidades(i), 0);
  const totalValue = selectedIsInsumosWarehouse
    ? insumosTotalValue
    : isAllWarehousesView(selectedWarehouseView)
      ? products.reduce((s, p) => s + (p.price * productStockTotal(p)), 0)
      : productsForSelectedWarehouse.reduce((s, p) => s + (p.price * productQtyInWarehouse(p, selectedWarehouseView)), 0);
  const totalInventoryInvestment = selectedIsInsumosWarehouse
    ? insumosTotalValue
    : isAllWarehousesView(selectedWarehouseView)
      ? products.reduce((s, p) => s + productInventoryInvestment(p), 0)
      : productsForSelectedWarehouse.reduce((s, p) => s + productInventoryInvestment(p), 0);
  const expenseGroups = Object.values(
    (expenseHistory || []).reduce((acc, expense) => {
      const key = expense.requirement_id || expense.id;
      if (!acc[key]) {
        acc[key] = {
          id: key,
          requirement_id: expense.requirement_id || null,
          created_at: expense.created_at,
          purchase_date: expense.purchase_date || String(expense.created_at || '').slice(0, 10),
          notes: expense.notes || '',
          total: 0,
          items: [],
        };
      }
      acc[key].items.push(expense);
      acc[key].total += Number(expense.total_cost || 0);
      if (expense.created_at && expense.created_at > acc[key].created_at) {
        acc[key].created_at = expense.created_at;
      }
      if (expense.purchase_date) {
        acc[key].purchase_date = expense.purchase_date;
      }
      return acc;
    }, {})
  ).sort((a, b) => new Date(b.purchase_date || b.created_at || 0) - new Date(a.purchase_date || a.created_at || 0));
  const reportUsuario = user?.full_name || user?.username || '—';

  const startExpenseGroupEdit = (group) => {
    const draft = {};
    (group.items || []).forEach((item) => {
      draft[item.id] = {
        quantity: String(Number(item.quantity || 0)),
        unit_cost: String(Number(item.unit_cost || 0)),
      };
    });
    setExpenseEditGroupId(group.id);
    setExpenseEditDraft(draft);
    setExpenseEditNotes(String(group.notes || ''));
    setExpenseEditPurchaseDate(String(group.purchase_date || localDateInputValue()).slice(0, 10));
  };

  const cancelExpenseGroupEdit = () => {
    setExpenseEditGroupId(null);
    setExpenseEditDraft({});
    setExpenseEditNotes('');
    setExpenseEditPurchaseDate('');
    setExpenseAdminPassword('');
    setShowExpensePasswordModal(false);
  };

  const expenseEditDraftTotal = (group) => (group.items || []).reduce((sum, item) => {
    const row = expenseEditDraft[item.id] || {};
    const qty = Number(row.quantity || 0);
    const cost = Number(row.unit_cost || 0);
    return sum + qty * cost;
  }, 0);

  const requestSaveExpenseGroup = (group) => {
    if (!group?.items?.length) return;
    for (const item of group.items) {
      const row = expenseEditDraft[item.id] || {};
      const qty = Number(row.quantity || 0);
      const cost = Number(row.unit_cost || 0);
      if (!Number.isFinite(qty) || qty < 0) {
        toast.error('Revisa las cantidades ingresadas');
        return;
      }
      if (!Number.isFinite(cost) || cost < 0) {
        toast.error('Revisa los precios unitarios ingresados');
        return;
      }
    }
    setShowExpensePasswordModal(true);
  };

  const saveExpenseGroupEdit = async (group) => {
    if (!group?.items?.length) return;
    const pwd = String(expenseAdminPassword || '').trim();
    if (!pwd) {
      toast.error('Ingresa la contraseña de administrador');
      return;
    }
    setExpenseSavePending(true);
    try {
      await api.put('/inventory/expenses', {
        admin_password: pwd,
        requirement_id: group.requirement_id || null,
        notes: expenseEditNotes,
        purchase_date: expenseEditPurchaseDate,
        updates: group.items.map((item) => ({
          id: item.id,
          quantity: Number(expenseEditDraft[item.id]?.quantity || 0),
          unit_cost: Number(expenseEditDraft[item.id]?.unit_cost || 0),
        })),
      });
      toast.success('Gasto actualizado');
      cancelExpenseGroupEdit();
      const expenses = await api.get('/inventory/expenses');
      setExpenseHistory(expenses || []);
    } catch (err) {
      toast.error(err.message || 'No se pudo guardar');
    } finally {
      setExpenseSavePending(false);
    }
  };

  const handleStock = async (type) => {
    const amount = parseInt(stockChange);
    if (!amount || amount <= 0) return toast.error('Cantidad inválida');
    const selectedWarehouse = warehouses.find(w => w.id === stockWarehouse);
    if (!selectedWarehouse) return toast.error('Selecciona un almacén válido');
    const signedQty = type === 'add' ? amount : -amount;
    try {
      await api.put(`/inventory/warehouse-adjust/${stockModal.id}`, {
        warehouse_id: selectedWarehouse.id,
        quantity_change: signedQty,
        reason: stockReason || (type === 'add' ? 'Ingreso manual' : 'Descuento manual'),
      });
      toast.success(`Stock ${type === 'add' ? 'agregado' : 'reducido'} en ${selectedWarehouse.name}`);
      setStockModal(null); setStockChange(''); setStockReason(''); setStockWarehouse(principalWarehouse?.id || ''); load();
    } catch (err) { toast.error(err.message); }
  };

  const closeStockModal = () => {
    setStockModal(null);
    setStockChange('');
    setStockReason('');
    setStockPurchasePrice('');
    setShowDeleteFlow(false);
    setDeleteReason('');
  };

  const openMoveModal = (product) => {
    const origins = productWarehouses.filter((w) => productQtyInWarehouse(product, w.id) > 0);
    let fromId = '';
    if (!isAllWarehousesView(selectedWarehouseView)) {
      const inView = origins.find((w) => sameWarehouseId(w.id, selectedWarehouseView));
      if (inView) fromId = String(inView.id);
    }
    if (!fromId && origins.length) {
      const best = origins.reduce((a, b) => (
        productQtyInWarehouse(product, b.id) > productQtyInWarehouse(product, a.id) ? b : a
      ));
      fromId = String(best.id);
    }
    const dest = productWarehouses.find((w) => !sameWarehouseId(w.id, fromId));
    setMoveTarget(product);
    setMoveFromId(fromId);
    setMoveToId(dest ? String(dest.id) : '');
    setMoveQty(fromId ? Math.floor(productQtyInWarehouse(product, fromId)) : 0);
  };

  const changeMoveFrom = (nextFromId) => {
    setMoveFromId(nextFromId);
    const available = moveTarget ? Math.floor(productQtyInWarehouse(moveTarget, nextFromId)) : 0;
    setMoveQty(Math.max(0, available));
    setMoveToId((prev) => {
      if (prev && !sameWarehouseId(prev, nextFromId) && productWarehouses.some((w) => sameWarehouseId(w.id, prev))) {
        return prev;
      }
      const next = productWarehouses.find((w) => !sameWarehouseId(w.id, nextFromId));
      return next ? String(next.id) : '';
    });
  };

  const closeMoveModal = () => {
    if (moveSaving) return;
    setMoveTarget(null);
    setMoveFromId('');
    setMoveToId('');
    setMoveQty(0);
  };

  const handleMoveWarehouse = async () => {
    if (!moveTarget || moveSaving) return;
    if (!moveFromId || !moveToId || sameWarehouseId(moveFromId, moveToId)) {
      toast.error('Elige un almacén de destino distinto al origen');
      return;
    }
    const qty = Math.floor(Number(moveQty));
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error('Indica la cantidad a mover');
      return;
    }
    if (qty > moveAvailable) {
      toast.error('La cantidad supera el stock del origen');
      return;
    }
    setMoveSaving(true);
    try {
      const moved = await api.post('/inventory/warehouse-move', {
        product_id: moveTarget.id,
        from_warehouse_id: moveFromId,
        to_warehouse_id: moveToId,
        quantity: qty,
      });
      const destName = moved?.to_name || productWarehouses.find((w) => sameWarehouseId(w.id, moveToId))?.name || 'el almacén';
      toast.success(`Se movieron ${qty} a ${destName}`);
      setMoveSaving(false);
      setMoveTarget(null);
      setMoveFromId('');
      setMoveToId('');
      setMoveQty(0);
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo mover el producto');
      setMoveSaving(false);
    }
  };

  const handleSavePurchasePrice = async () => {
    if (!stockModal?.id) return;
    const raw = String(stockPurchasePrice ?? '').trim();
    try {
      await api.put(`/products/${stockModal.id}`, {
        purchase_price: raw === '' ? null : parseFloat(raw),
      });
      toast.success('Precio de compra actualizado');
      closeStockModal();
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo guardar el precio de compra');
    }
  };

  const handleDeleteProductFromAdjust = async () => {
    if (!stockModal) return;
    const reason = (deleteReason || '').trim();
    if (!reason) return;
    try {
      await api.delete(`/products/${stockModal.id}`);
      closeStockModal();
      load();
    } catch {}
  };

  const handleCreateItem = async (e) => {
    e.preventDefault();
    try {
      const initialStock = parseInt(itemForm.stock || '0') || 0;
      const selectedWarehouseId = itemForm.stock_warehouse;

      const rawPurchase = String(itemForm.purchase_price ?? '').trim();
      const minStockValue = Math.max(0, Math.floor(Number(itemForm.min_stock || 0)));
      const maxStockValue = Math.max(0, Math.floor(Number(itemForm.max_stock || 0)));
      if (maxStockValue > 0 && maxStockValue < minStockValue) {
        toast.error('El stock máximo no puede ser menor que el mínimo');
        return;
      }
      const created = await api.post('/products', {
        name: itemForm.name,
        description: buildWarehouseDescription(itemForm.description, 'non_transformed', initialStock, 0),
        price: parseFloat(itemForm.price || '0'),
        purchase_price: rawPurchase === '' ? null : parseFloat(rawPurchase),
        stock: 0,
        category_id: itemForm.category_id || null,
        process_type: 'non_transformed',
        stock_warehouse_id: selectedWarehouseId || '',
        min_stock: minStockValue,
        max_stock: maxStockValue,
        note_required: Number(itemForm.note_required || 0) === 1 ? 1 : 0,
      });

      if (selectedWarehouseId) {
        await api.post('/inventory/warehouse-stock', {
          product_id: created.id,
          warehouse_id: selectedWarehouseId,
          quantity: initialStock,
        });
      }
      toast.success('Producto creado');
      if (createModalAfterReception) {
        const newLineId = `rx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setCreateModalAfterReception(false);
        setReceptionExtraLines((prev) => [
          ...prev,
          {
            lineId: newLineId,
            lineKind: 'product',
            product_id: created.id,
            product_name: created.name || itemForm.name,
            warehouse_id: String(selectedWarehouseId || principalWarehouse?.id || ''),
            quantity: '1',
            unit_cost: receptionNumberFromQty(itemForm.purchase_price || itemForm.price),
          },
        ]);
        setReceptionSelectedKeys((prev) => [...prev, receptionExtraKey(newLineId)]);
      }
      setShowCreateModal(false);
      setItemForm({
        name: '',
        description: '',
        price: '',
        purchase_price: '',
        stock: '0',
        min_stock: '',
        max_stock: '',
        category_id: '',
        stock_warehouse: getDefaultCreateWarehouseId(),
        note_required: 0,
      });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleCreateWarehouse = async (e) => {
    e.preventDefault();
    if (!warehouseForm.name.trim()) return toast.error('Ingresa nombre de almacén');
    try {
      await api.post('/inventory/warehouses', {
        name: warehouseForm.name.trim(),
        description: warehouseForm.description,
        linked_insumos: !!warehouseForm.linkedInsumos,
      });
      toast.success('Almacén creado');
      setShowWarehouseModal(false);
      setWarehouseForm({ name: '', description: '', linkedInsumos: false });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDeleteInsumo = async (insumo) => {
    if (!insumo?.id) return;
    if (!confirm(`¿Eliminar insumo "${insumo.nombre}"?`)) return;
    try {
      await api.delete(`/kardex-inventory/insumos/${insumo.id}`);
      toast.success('Insumo eliminado');
      await load();
    } catch (err) {
      toast.error(err.message || 'No se pudo eliminar el insumo');
    }
  };

  const handleDeleteWarehouse = async (warehouse) => {
    if (!warehouse) return;
    if ((warehouseUsageMap[warehouse.id] || 0) > 0) {
      return toast.error('No se puede eliminar: el almacén tiene productos con stock');
    }
    if (!confirm(`¿Eliminar almacén "${warehouse.name}"?`)) return;
    try {
      await api.delete(`/inventory/warehouses/${warehouse.id}`);
      toast.success('Almacén eliminado');
      if (stockWarehouse === warehouse.id) {
        setStockWarehouse(principalWarehouse?.id || '');
      }
      if (itemForm.stock_warehouse === warehouse.id) {
        setItemForm(prev => ({ ...prev, stock_warehouse: principalWarehouse?.id || '' }));
      }
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const deletePendingRequirement = async () => {
    if (!latestRequirement?.id) return;
    if (latestRequirement.status !== 'pending') {
      toast.error('Solo se puede eliminar un requerimiento pendiente');
      return;
    }
    if (!window.confirm('¿Eliminar este pedido pendiente? No se puede deshacer.')) return;
    try {
      await api.delete(`/inventory/requirements/${latestRequirement.id}`);
      toast.success('Pedido eliminado');
      await loadReceptionData();
    } catch (err) {
      toast.error(err.message || 'No se pudo eliminar la plantilla');
    }
  };

  const closeRequirementShort = async () => {
    if (!latestRequirement?.id || latestRequirement.status !== 'partial' || receptionClosing) return;
    const missing = (latestRequirement.items || []).filter((item) => receptionItemMissing(item) > 0).length;
    if (!window.confirm(`¿Cerrar este pedido? ${missing} producto(s) ya no llegarán. Lo recibido y lo que se debe al proveedor se mantienen.`)) return;
    setReceptionClosing(true);
    try {
      await api.post(`/inventory/requirements/${latestRequirement.id}/close`, {});
      toast.success('Pedido cerrado sin el resto');
      await loadReceptionData();
    } catch (err) {
      toast.error(err.message || 'No se pudo cerrar el pedido');
    } finally {
      setReceptionClosing(false);
    }
  };

  /** Presentación elegida en la fila del pedido (null = unidad del inventario). */
  const receptionPresentationOf = (productId) => {
    const id = receptionForm[productId]?.presentation_id || '';
    if (!id) return null;
    return (receptionPresentations[productId]?.presentations || []).find((p) => p.id === id) || null;
  };
  const receptionFactor = (productId) => {
    const f = Number(receptionPresentationOf(productId)?.factor);
    return f > 0 ? f : 1;
  };
  /** Cantidad y costo en la unidad del inventario (lo que entra al stock y al kardex). */
  // A 3 decimales, como el stock: 0,8333 paquetes ×6 cuentan como 5 und y no como 4,9998.
  const receptionBaseQty = (productId) => Math.round(Number(receptionForm[productId]?.quantity || 0) * receptionFactor(productId) * 1000) / 1000;
  const receptionBaseCost = (productId) => Number(receptionForm[productId]?.unit_cost || 0) / receptionFactor(productId);

  /** Cambia la presentación de una fila convirtiendo cantidad y costo a través de la unidad base. */
  const changeReceptionPresentation = (productId, nextId, presentationsOverride) => {
    const list = presentationsOverride || receptionPresentations[productId]?.presentations || [];
    const next = nextId ? list.find((p) => p.id === nextId) : null;
    const fromFactor = receptionFactor(productId);
    const toFactor = Number(next?.factor) > 0 ? Number(next.factor) : 1;
    setReceptionForm((prev) => {
      const row = prev[productId] || {};
      const baseQty = Number(row.quantity || 0) * fromFactor;
      const baseCost = Number(row.unit_cost || 0) / fromFactor;
      return {
        ...prev,
        [productId]: {
          ...row,
          presentation_id: next ? next.id : '',
          quantity: receptionNumberFromQty(roundPresentationNumber(baseQty / toFactor)),
          unit_cost: receptionNumberFromQty(roundPresentationNumber(baseCost * toFactor)),
        },
      };
    });
  };

  const savePresentationDraft = async () => {
    const draft = presentationDraft;
    if (!draft || draft.saving) return;
    const name = String(draft.name || '').trim();
    const factor = Number(String(draft.factor || '').replace(',', '.'));
    if (!name) { toast.error('Escribe el nombre de la presentación'); return; }
    if (!(factor > 0)) { toast.error('Indica cuánto contiene'); return; }
    setPresentationDraft({ ...draft, saving: true });
    try {
      const created = await api.post('/inventory/presentations', { item_id: draft.productId, name, factor });
      const res = await api.get(`/inventory/presentations?item_ids=${encodeURIComponent(draft.productId)}`);
      const entry = res?.items?.[draft.productId] || { presentations: [created], default_presentation_id: '' };
      setReceptionPresentations((prev) => ({ ...prev, [draft.productId]: entry }));
      changeReceptionPresentation(draft.productId, created.id, entry.presentations);
      setPresentationDraft(null);
      toast.success(`Presentación «${created.name}» guardada`);
    } catch (err) {
      toast.error(err?.message || 'No se pudo guardar la presentación');
      setPresentationDraft((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  const updateReceptionField = (productId, field, value) => {
    setReceptionForm(prev => ({
      ...prev,
      [productId]: {
        ...(prev[productId] || {}),
        [field]: value,
      },
    }));
  };

  const clearReceptionWorkspace = () => {
    setLatestRequirement(null);
    setReceptionForm({});
    setReceptionExtraLines([]);
    setReceptionSelectedKeys([]);
    setReceptionNotes('');
    setReceptionDocument('');
    setReceptionNewSupplier('');
    setReceptionPayMode('full');
    setReceptionPayAmount('');
  };

  const registerReception = async () => {
    if (receptionSubmitting) return;
    if (!latestRequirement?.id) {
      toast.error('No hay requerimiento disponible', { duration: 3000 });
      return;
    }
    const seenExtra = new Set();
    for (const line of receptionExtraLines) {
      if (receptionRequirementIds.has(line.product_id)) {
        toast.error(`"${line.product_name}" ya está en el requerimiento; ajusta esa fila.`, { duration: 3000 });
        return;
      }
      if (seenExtra.has(line.product_id)) {
        toast.error('Hay productos adicionales duplicados; elimina la fila repetida.', { duration: 3000 });
        return;
      }
      seenExtra.add(line.product_id);
    }

    const payloadFromReq = (latestRequirement.items || [])
      .filter((item) => isReceptionRowSelected(receptionReqKey(item.product_id)))
      .map(item => {
        const draft = receptionForm[item.product_id] || {};
        const pres = receptionPresentationOf(item.product_id);
        return {
          product_id: item.product_id,
          warehouse_id: draft.warehouse_id || item.warehouse_id || '',
          quantity: roundPresentationNumber(receptionBaseQty(item.product_id)),
          unit_cost: receptionBaseCost(item.product_id),
          sale_price: draft.sale_price !== '' && draft.sale_price != null ? Number(draft.sale_price) : undefined,
          expires_on: draft.expires_on || '',
          lot_code: String(draft.lot_code || '').trim(),
          ...(pres ? {
            presentation_id: pres.id,
            presentation_qty: Number(draft.quantity || 0),
            presentation_cost: Number(draft.unit_cost || 0),
          } : {}),
        };
      })
      .filter(item => item.quantity > 0);

    const payloadExtra = receptionExtraLines
      .filter((line) => isReceptionRowSelected(receptionExtraKey(line.lineId)))
      .map((line) => ({
      product_id: line.product_id,
      warehouse_id: line.warehouse_id || principalWarehouse?.id || '',
      quantity: Number(line.quantity || 0),
      unit_cost: Number(line.unit_cost || 0),
      sale_price: line.lineKind === 'product' && line.sale_price ? Number(line.sale_price) : undefined,
      expires_on: line.expires_on || '',
      lot_code: String(line.lot_code || '').trim(),
    })).filter((item) => item.quantity > 0);

    const payloadItems = [...payloadFromReq, ...payloadExtra];

    if (!payloadItems.length) {
      toast.error('Selecciona al menos un producto e ingresa cantidades para recepcionar', { duration: 3000 });
      return;
    }
    const invalidCost = payloadItems.some(item => Number(item.unit_cost || 0) <= 0);
    if (invalidCost) {
      toast.error('Debes colocar el precio de compra en todos los productos recepcionados', { duration: 3000 });
      return;
    }

    if (receptionPayMode === 'partial' && !(Number(receptionPayAmount) > 0)) {
      toast.error('Indica el monto del adelanto', { duration: 3000 });
      return;
    }

    setReceptionSubmitting(true);
    try {
      const result = await api.post('/inventory/receptions/receive', {
        requirement_id: latestRequirement.id,
        notes: receptionNotes,
        purchase_date: receptionPurchaseDate,
        supplier_id: receptionSupplierId === '__new__' ? '' : receptionSupplierId,
        supplier_name: receptionSupplierId === '__new__' ? receptionNewSupplier.trim() : '',
        document_number: receptionDocument.trim(),
        pay_mode: receptionPayMode,
        pay_method: receptionPayMethod,
        pay_amount: receptionPayMode === 'partial' ? receptionPayAmount : undefined,
        delivery_key: receptionDeliveryKey,
        items: payloadItems,
      });
      toast.dismiss();
      const keepId = result?.status === 'partial' ? latestRequirement.id : '';
      clearReceptionWorkspace();
      const pending = Number(result?.pending_amount || 0);
      const parts = [result?.already_received ? 'Recepción ya registrada' : 'Recepción registrada'];
      if (!result?.already_received && result?.status === 'partial') parts.push(`faltan ${result.missing_lines} producto(s)`);
      if (!result?.already_received && pending > 0) parts.push(`por pagar ${formatCurrency(pending)}`);
      toast.success(parts.join(' · '), { duration: 3500 });
      try {
        await loadReceptionData(keepId);
      } catch {
        /* la lista se recarga al volver a la vista */
      }
      try {
        const expenses = await api.get('/inventory/expenses');
        setExpenseHistory(expenses || []);
      } catch {
        /* historial de gastos no bloquea el cierre de recepción */
      }
      await load();
    } catch (err) {
      const msg = err.message || 'No se pudo registrar recepción';
      if (/ya fue recepcionado/i.test(msg)) {
        toast.dismiss();
        clearReceptionWorkspace();
        loadReceptionData().catch(() => {});
        toast.success('Recepción ya registrada', { duration: 3000 });
        try {
          const expenses = await api.get('/inventory/expenses');
          setExpenseHistory(expenses || []);
        } catch {
          /* ignore */
        }
        await load();
      } else {
        toast.error(msg, { duration: 3000 });
      }
    } finally {
      setReceptionSubmitting(false);
    }
  };

  const openReceptionAddModal = () => {
    if (!latestRequirement?.items?.length) {
      toast.error('No hay requerimiento pendiente. Cree uno en Requerimiento.');
      return;
    }
    setReceptionAddDraft({
      pickValue: '',
      warehouse_id: String(principalWarehouse?.id || warehouses[0]?.id || ''),
      quantity: '1',
      unit_cost: '',
    });
    setShowReceptionAddModal(true);
  };

  const confirmReceptionAddLine = () => {
    const raw = receptionAddDraft.pickValue;
    if (!raw || !String(raw).includes(':')) return toast.error('Selecciona un producto o insumo');
    const [kind, ...rest] = String(raw).split(':');
    const pid = rest.join(':');
    if (!pid) return toast.error('Selección inválida');
    const lineKind = kind === 'i' ? 'insumo' : 'product';
    const qty = Number(receptionAddDraft.quantity || 0);
    const cost = Number(receptionAddDraft.unit_cost || 0);
    if (qty <= 0) return toast.error('La cantidad debe ser mayor a 0');
    if (cost <= 0) return toast.error('Indica el costo de compra unitario');
    if (receptionRequirementIds.has(pid)) {
      return toast.error('Este ítem ya está en el requerimiento');
    }
    if (receptionExtraLines.some((l) => l.product_id === pid)) {
      return toast.error('Este ítem ya está en la lista adicional');
    }
    let label = 'Producto';
    if (lineKind === 'insumo') {
      label = kardexInsumos.find((k) => k.id === pid)?.nombre || 'Insumo';
    } else {
      label = products.find((p) => p.id === pid)?.name || 'Producto';
    }
    const newLineId = `rx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setReceptionExtraLines((prev) => [
      ...prev,
      {
        lineId: newLineId,
        lineKind,
        product_id: pid,
        product_name: label,
        warehouse_id: String(receptionAddDraft.warehouse_id || principalWarehouse?.id || ''),
        quantity: String(qty),
        unit_cost: String(cost),
      },
    ]);
    setReceptionSelectedKeys((prev) => [...prev, receptionExtraKey(newLineId)]);
    setShowReceptionAddModal(false);
  };

  const updateReceptionExtraField = (lineId, field, value) => {
    setReceptionExtraLines((prev) =>
      prev.map((line) => (line.lineId === lineId ? { ...line, [field]: value } : line))
    );
  };

  const removeReceptionExtraLine = (lineId) => {
    setReceptionExtraLines((prev) => prev.filter((l) => l.lineId !== lineId));
    setReceptionSelectedKeys((prev) => prev.filter((k) => k !== receptionExtraKey(lineId)));
  };

  const receptionGrandTotal = (() => {
    const fromReq = (latestRequirement?.items || [])
      .filter((item) => isReceptionRowSelected(receptionReqKey(item.product_id)))
      .reduce((sum, item) => {
        const row = receptionForm[item.product_id] || {};
        return sum + (Number(row.quantity || 0) * Number(row.unit_cost || 0));
      }, 0);
    const fromExtra = receptionExtraLines
      .filter((line) => isReceptionRowSelected(receptionExtraKey(line.lineId)))
      .reduce((sum, line) => sum + (Number(line.quantity || 0) * Number(line.unit_cost || 0)), 0);
    return Math.round((fromReq + fromExtra) * 100) / 100;
  })();

  /**
   * Alza de costo frente a la compra anterior (≥ 5 %). En productos de venta sugiere el precio
   * que mantiene el margen que tenían (precio × costo nuevo / costo anterior, redondeado a 0,10).
   */
  const costRiseFor = (item) => {
    const before = Number(item?.prev_cost || 0);
    const now = receptionBaseCost(item.product_id);
    if (!(before > 0) || !(now > 0)) return null;
    const pct = Math.round(((now - before) / before) * 1000) / 10;
    if (pct < 5) return null;
    let suggestedPrice = 0;
    const price = Number(item.price || 0);
    if (item.item_type !== 'insumo' && price > 0) {
      const target = Math.ceil(((price * now) / before) * 10 - 1e-9) / 10;
      const typed = Number(receptionForm[item.product_id]?.sale_price || 0);
      if (target > typed + 0.001) suggestedPrice = target;
    }
    // «Antes» se muestra en la misma presentación en que se está comprando.
    return { pct, before: before * receptionFactor(item.product_id), suggestedPrice };
  };

  /** Productos del pedido que seguirán faltando después de esta entrega. */
  const receptionStillMissing = (latestRequirement?.items || []).filter((item) => {
    const missing = receptionItemMissing(item);
    if (missing <= 0) return false;
    const today = isReceptionRowSelected(receptionReqKey(item.product_id))
      ? receptionBaseQty(item.product_id)
      : 0;
    return missing - today > 0.0001;
  }).length;

  const receptionPendingToPay = (() => {
    if (receptionPayMode === 'credit') return receptionGrandTotal;
    if (receptionPayMode === 'partial') {
      return Math.max(0, Math.round((receptionGrandTotal - Number(receptionPayAmount || 0)) * 100) / 100);
    }
    return 0;
  })();

  const calcReceptionTotal = (productId) => {
    const row = receptionForm[productId] || {};
    const qty = Number(row.quantity || 0);
    const cost = Number(row.unit_cost || 0);
    return qty * cost;
  };

  if (loading) return <div className="flex justify-center py-16"><div className="animate-spin w-8 h-8 border-4 border-gold-500 border-t-transparent rounded-full" /></div>;

  if (activeView !== 'movimiento_interno') {
    return (
      <>
      <div className="space-y-4">
        {['requerimiento', 'recepcion', 'proveedores'].includes(activeView) ? (
          <WarehouseFlowSteps
            current={activeView}
            onGo={(view) => {
              setActiveView(view);
              setSearchParams({ view });
            }}
          />
        ) : null}
        {activeView === 'requerimiento' && (
          <RequirementWorkspace
            products={products}
            kardexInsumos={kardexInsumos}
            categoryOptions={requirementCategoryOptions}
            onGoToReception={() => {
              setActiveView('recepcion');
              setSearchParams({ view: 'recepcion' });
            }}
          />
        )}

        {activeView === 'proveedores' && (
          <SuppliersPanel
            onGoToReception={() => {
              setActiveView('recepcion');
              setSearchParams({ view: 'recepcion' });
            }}
          />
        )}

        {activeView === 'vencimientos' && (
          <ExpirationsPanel
            onGoToReception={() => {
              setActiveView('recepcion');
              setSearchParams({ view: 'recepcion' });
            }}
          />
        )}

        {activeView === 'recepcion' && (
          <div className="space-y-4">
            <ExpirationsAlert
              onOpen={() => {
                setActiveView('vencimientos');
                setSearchParams({ view: 'vencimientos' });
              }}
            />
            {!openRequirements.requirements.length || !latestRequirement?.items?.length ? (
              <div className="rf-wh-card bg-white">
                <div className="rf-wh-empty">
                  <MdMoveToInbox className="rf-wh-empty__icon" aria-hidden="true" />
                  <p className="font-semibold text-[var(--ui-body-text)]">No hay nada por recibir</p>
                  <p className="mt-1">Primero genera un requerimiento.</p>
                  <button
                    type="button"
                    className="rf-wh-btn rf-wh-btn--blue mt-4"
                    onClick={() => {
                      setActiveView('requerimiento');
                      setSearchParams({ view: 'requerimiento' });
                    }}
                  >
                    Ir a Requerimiento <MdArrowForward aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="rf-wh-kpis">
                  <div className="rf-wh-kpi rf-wh-kpi--blue">
                    <MdInventory2 className="rf-wh-kpi__icon" aria-hidden="true" />
                    <div>
                      <p className="rf-wh-kpi__label">Pedidos por recibir</p>
                      <p className="rf-wh-kpi__value">{openRequirements.open_count}</p>
                    </div>
                  </div>
                  <div className={`rf-wh-kpi ${openRequirements.partial_count > 0 ? 'rf-wh-kpi--amber' : 'rf-wh-kpi--green'}`}>
                    <MdMoveToInbox className="rf-wh-kpi__icon" aria-hidden="true" />
                    <div>
                      <p className="rf-wh-kpi__label">Recibidos a medias</p>
                      <p className="rf-wh-kpi__value">{openRequirements.partial_count}</p>
                    </div>
                  </div>
                  <div className="rf-wh-kpi rf-wh-kpi--violet">
                    <MdShoppingCart className="rf-wh-kpi__icon" aria-hidden="true" />
                    <div>
                      <p className="rf-wh-kpi__label">Valor por llegar</p>
                      <p className="rf-wh-kpi__value">{formatCurrency(openRequirements.remaining_value)}</p>
                    </div>
                  </div>
                </div>

                <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start">
                <section className="rf-wh-card bg-white space-y-2 lg:sticky lg:top-2" aria-label="Pedidos por recibir">
                  <p className="rf-wh-label !mb-1">Pedidos por recibir</p>
                  <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
                    {openRequirements.requirements.map((r) => {
                      const active = r.id === latestRequirement?.id;
                      const partial = r.status === 'partial';
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            if (!active) openReceptionRequirement(r.id).catch((err) => toast.error(err.message || 'No se pudo abrir el pedido'));
                          }}
                          aria-pressed={active}
                          className={`rf-wh-order ${active ? 'is-active' : ''}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-semibold">Pedido {r.id.slice(0, 6).toUpperCase()}</span>
                            <span className={`rf-wh-chip ${partial ? 'rf-wh-chip--merma' : 'rf-wh-chip--manual'}`}>
                              {partial ? 'Parcial' : 'Pendiente'}
                            </span>
                          </span>
                          <span className="block text-xs text-[var(--ui-muted)] mt-0.5">
                            {r.supplier_name || 'Sin proveedor'} · {formatShortDate(r.created_at)}
                          </span>
                          {partial ? (
                            <>
                              <span className="rf-wh-bar mt-1.5" aria-hidden="true">
                                <span className="rf-wh-bar__fill rf-wh-bar__fill--mid" style={{ width: `${Math.min(100, r.progress)}%` }} />
                              </span>
                              <span className="block text-xs text-[var(--ui-muted)] mt-1">
                                {r.progress}% recibido · falta {formatCurrency(r.remaining_value)}
                              </span>
                            </>
                          ) : (
                            <span className="block text-xs text-[var(--ui-muted)] mt-1">
                              {r.items_count} producto(s) · {formatCurrency(r.remaining_value)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <div className="space-y-4 min-w-0">

                <section className="rf-wh-card bg-white space-y-4">
                  <WarehouseCardHead
                    icon={MdLocalShipping}
                    tone="violet"
                    title="Proveedor y documento"
                    sub={`Pedido ${latestRequirement.id?.slice(0, 6).toUpperCase() || ''} · ${latestRequirement.status === 'partial'
                      ? `recibido a medias · entrega ${Number(latestRequirement.deliveries || 0) + 1}`
                      : 'pendiente de recibir'}`}
                  >
                    {latestRequirement.status === 'partial' ? (
                      <button
                        type="button"
                        className="btn-secondary text-sm inline-flex items-center gap-1"
                        disabled={receptionClosing}
                        onClick={() => void closeRequirementShort()}
                        title="El proveedor ya no traerá lo que falta"
                      >
                        <MdClose /> Cerrar sin el resto
                      </button>
                    ) : null}
                    {latestRequirement.status === 'pending' ? (
                      <button
                        type="button"
                        className="btn-secondary text-sm inline-flex items-center gap-1 text-red-600 hover:bg-red-50"
                        onClick={() => void deletePendingRequirement()}
                      >
                        <MdDeleteOutline /> Eliminar requerimiento
                      </button>
                    ) : null}
                  </WarehouseCardHead>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="rf-wh-label">Proveedor</label>
                    <select
                      value={receptionSupplierId}
                      onChange={(e) => {
                        const value = e.target.value;
                        setReceptionSupplierId(value);
                        // Como Punto Fadey: un proveedor a crédito deja la compra en «Pago pendiente».
                        const sup = suppliers.find((x) => x.id === value);
                        setReceptionPayMode(sup?.payment_term === 'CREDITO' ? 'credit' : 'full');
                      }}
                      className="input-field w-full"
                    >
                      <option value="">Sin proveedor (mercado / varios)</option>
                      {suppliers.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.name}{sup.tax_id ? ` · ${sup.tax_id}` : ''}{sup.payment_term === 'CREDITO' ? ' · crédito' : ''}
                        </option>
                      ))}
                      <option value="__new__">+ Nuevo proveedor…</option>
                    </select>
                    {receptionSupplierId === '__new__' ? (
                      <input
                        value={receptionNewSupplier}
                        onChange={(e) => setReceptionNewSupplier(e.target.value)}
                        className="input-field mt-2"
                        placeholder="Nombre del proveedor"
                      />
                    ) : null}
                  </div>
                  <div>
                    <label className="rf-wh-label">Documento</label>
                    <input
                      value={receptionDocument}
                      onChange={(e) => setReceptionDocument(e.target.value)}
                      className="input-field"
                      placeholder="Factura, boleta o guía"
                    />
                  </div>
                  <div>
                    <label className="rf-wh-label">Fecha de compra</label>
                    <input
                      type="date"
                      value={receptionPurchaseDate}
                      onChange={(e) => setReceptionPurchaseDate(e.target.value)}
                      className="input-field"
                      title="Día en que se realizó la compra (puede ser distinto al registro en sistema)."
                    />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-4">
                    <label className="rf-wh-label">Notas</label>
                    <input
                      value={receptionNotes}
                      onChange={e => setReceptionNotes(e.target.value)}
                      className="input-field"
                      placeholder="Observaciones de compra (opcional)"
                    />
                  </div>
                </div>
                </section>

                <section className="rf-wh-card rf-wh-card--flush bg-white">
                <div className="p-4">
                  <WarehouseCardHead
                    icon={MdReceiptLong}
                    tone="teal"
                    title="Productos a recibir"
                    sub={`${receptionSelectedKeys.length} de ${allReceptionRowKeys.length} seleccionado(s) · cantidad, costo y precio de venta`}
                  >
                  <button type="button" className="btn-secondary text-sm flex items-center gap-1" onClick={openReceptionAddModal}>
                    <MdAdd className="text-lg" /> Agregar producto
                  </button>
                  <button type="button" className="btn-secondary text-sm" onClick={selectAllReceptionRows}>
                    Seleccionar todo
                  </button>
                  <button type="button" className="btn-secondary text-sm" onClick={deselectAllReceptionRows}>
                    Ninguno
                  </button>
                  </WarehouseCardHead>
                </div>
                <div className="overflow-x-auto">
                  <table className="rf-wh-table min-w-[76rem]">
                    <thead>
                      <tr>
                        <th className="text-left w-12">
                          <input
                            type="checkbox"
                            checked={allReceptionRowKeys.length > 0 && receptionSelectedKeys.length === allReceptionRowKeys.length}
                            onChange={(e) => (e.target.checked ? selectAllReceptionRows() : deselectAllReceptionRows())}
                            title="Seleccionar todo"
                          />
                        </th>
                        <th className="text-left min-w-[13rem]">Producto</th>
                        <th className="text-left min-w-[6rem]">Stock</th>
                        <th className="text-left">Almacén</th>
                        <th className="text-right">Pedido</th>
                        <th className="text-right">Ya llegó</th>
                        <th className="text-left min-w-[8rem]">Compra en</th>
                        <th className="text-left min-w-[6rem]">Llega hoy</th>
                        <th className="text-right">Falta</th>
                        <th className="text-left min-w-[6.5rem]">Costo unit.</th>
                        <th className="text-left min-w-[8.5rem]" title="Opcional: activa el aviso de vencimiento">Vence</th>
                        <th className="text-left min-w-[6rem]">Lote</th>
                        <th className="text-left min-w-[6.5rem]">Precio venta</th>
                        <th className="text-right">Total</th>
                        <th className="w-28" />
                      </tr>
                    </thead>
                    <tbody>
                      {latestRequirement.items.map(item => {
                        const missing = receptionItemMissing(item);
                        const done = missing <= 0;
                        const selected = isReceptionRowSelected(receptionReqKey(item.product_id));
                        const today = selected ? receptionBaseQty(item.product_id) : 0;
                        const rowPres = receptionPresentationOf(item.product_id);
                        const rowPresList = receptionPresentations[item.product_id]?.presentations || [];
                        const rowUnit = item.unit || 'und';
                        const leftAfter = Math.max(0, Math.round((missing - today) * 1000) / 1000);
                        if (done) {
                          return (
                            <tr key={item.id} className="rf-wh-row--done">
                              <td className="p-2.5" />
                              <td className="p-2.5">
                                <span className="font-semibold">{item.product_name}</span>
                                <span className="block mt-0.5"><WarehouseTypeChip itemType={item.item_type} /></span>
                              </td>
                              <td className="p-2.5 whitespace-nowrap tabular-nums">{item.live_stock ?? item.current_stock}{item.unit ? ` ${item.unit}` : ''}</td>
                              <td className="p-2.5 text-[var(--ui-muted)]">{item.warehouse_name || '-'}</td>
                              <td className="p-2.5 text-right tabular-nums">{formatInsumoQty(item.suggested_qty)}</td>
                              <td className="p-2.5 text-right tabular-nums">{formatInsumoQty(item.received_qty)}</td>
                              <td className="p-2.5" colSpan={8}>
                                <span className="rf-wh-chip rf-wh-chip--insumo">Completo</span>
                              </td>
                            </tr>
                          );
                        }
                        return (
                        <tr key={item.id} className={!selected ? 'opacity-50' : ''}>
                          <td className="p-2.5">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleReceptionRow(receptionReqKey(item.product_id))}
                            />
                          </td>
                          <td className="p-2.5">
                            <span className="font-semibold">{item.product_name}</span>
                            <span className="block mt-0.5"><WarehouseTypeChip itemType={item.item_type} /></span>
                          </td>
                          <td className="p-2.5 whitespace-nowrap tabular-nums">
                            {item.live_stock ?? item.current_stock}{item.unit ? ` ${item.unit}` : ''}
                            <WarehouseStockBar current={item.live_stock ?? item.current_stock} incoming={receptionBaseQty(item.product_id)} />
                          </td>
                          <td className="p-2.5 text-[var(--ui-muted)]">{item.warehouse_name || '-'}</td>
                          <td className="p-2.5 text-right tabular-nums">{formatInsumoQty(item.suggested_qty)}</td>
                          <td className="p-2.5 text-right tabular-nums">{formatInsumoQty(item.received_qty || 0)}</td>
                          <td className="p-2.5">
                            <select
                              aria-label={`Presentación en que se compra ${item.product_name}`}
                              value={rowPres ? rowPres.id : ''}
                              onChange={(e) => {
                                if (e.target.value === '__new__') {
                                  setPresentationDraft({ productId: item.product_id, productName: item.product_name, unit: rowUnit, name: '', factor: '' });
                                  return;
                                }
                                changeReceptionPresentation(item.product_id, e.target.value);
                              }}
                              className="input-field py-1.5"
                            >
                              <option value="">{rowUnit}</option>
                              {rowPresList.map((p) => (
                                <option key={p.id} value={p.id}>{p.name} ×{formatInsumoQty(p.factor)} {rowUnit}</option>
                              ))}
                              <option value="__new__">+ Nueva presentación</option>
                            </select>
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              aria-label={`Cantidad de ${item.product_name} que llega hoy`}
                              value={receptionForm[item.product_id]?.quantity ?? ''}
                              onFocus={(e) => e.target.select()}
                              onChange={e => updateReceptionField(item.product_id, 'quantity', e.target.value)}
                              className="input-field py-1.5"
                            />
                            {rowPres && Number(receptionForm[item.product_id]?.quantity || 0) > 0 ? (
                              <span className="block mt-1 text-[11px] leading-tight text-[var(--ui-muted)] whitespace-nowrap" title="Entra al inventario">
                                = {formatInsumoQty(roundPresentationNumber(today || receptionBaseQty(item.product_id)))} {rowUnit}
                                {receptionBaseCost(item.product_id) > 0 ? ` · ${formatCurrency(receptionBaseCost(item.product_id))} c/${rowUnit}` : ''}
                              </span>
                            ) : null}
                          </td>
                          <td className={`p-2.5 text-right tabular-nums font-semibold ${leftAfter > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                            {formatInsumoQty(leftAfter)}
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0"
                              value={receptionForm[item.product_id]?.unit_cost ?? ''}
                              onFocus={(e) => e.target.select()}
                              onChange={e => updateReceptionField(item.product_id, 'unit_cost', e.target.value)}
                              className={`input-field py-1.5 ${costRiseFor(item) ? '!border-amber-500' : ''}`}
                            />
                            {(() => {
                              const rise = costRiseFor(item);
                              if (!rise) return null;
                              return (
                                <span className="rf-wh-cost-alert">
                                  <span className={`rf-wh-chip ${rise.pct >= 10 ? 'rf-wh-chip--low' : 'rf-wh-chip--merma'}`}>
                                    Subió {rise.pct}% · antes {formatCurrency(rise.before)}
                                  </span>
                                  {rise.suggestedPrice ? (
                                    <span className="rf-wh-cost-alert__hint">
                                      Para mantener el margen: venta {formatCurrency(rise.suggestedPrice)}
                                    </span>
                                  ) : null}
                                </span>
                              );
                            })()}
                          </td>
                          <td className="p-2.5">
                            <input
                              type="date"
                              aria-label={`Fecha de vencimiento de ${item.product_name}`}
                              value={receptionForm[item.product_id]?.expires_on ?? ''}
                              onChange={(e) => updateReceptionField(item.product_id, 'expires_on', e.target.value)}
                              className="input-field py-1.5"
                            />
                            <ReceptionExpiryHint value={receptionForm[item.product_id]?.expires_on} />
                          </td>
                          <td className="p-2.5">
                            <input
                              maxLength={40}
                              placeholder="Opcional"
                              aria-label={`Lote de ${item.product_name}`}
                              value={receptionForm[item.product_id]?.lot_code ?? ''}
                              onChange={(e) => updateReceptionField(item.product_id, 'lot_code', e.target.value)}
                              className="input-field py-1.5"
                            />
                          </td>
                          <td className="p-2.5">
                            {item.item_type === 'insumo' ? (
                              <span className="text-xs text-[var(--ui-muted)]">—</span>
                            ) : (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                aria-label={`Precio de venta de ${item.product_name}`}
                                value={receptionForm[item.product_id]?.sale_price ?? ''}
                                onFocus={(e) => e.target.select()}
                                onChange={e => updateReceptionField(item.product_id, 'sale_price', e.target.value)}
                                className="input-field py-1.5 rf-wh-sale-input"
                              />
                            )}
                          </td>
                          <td className="p-2.5 text-right font-bold tabular-nums">{formatCurrency(calcReceptionTotal(item.product_id))}</td>
                          <td className="p-2.5" />
                        </tr>
                        );
                      })}
                      {receptionExtraLines.map((line) => (
                        <tr key={line.lineId} className={!isReceptionRowSelected(receptionExtraKey(line.lineId)) ? 'opacity-50' : ''}>
                          <td className="p-2.5">
                            <input
                              type="checkbox"
                              checked={isReceptionRowSelected(receptionExtraKey(line.lineId))}
                              onChange={() => toggleReceptionRow(receptionExtraKey(line.lineId))}
                            />
                          </td>
                          <td className="p-2.5">
                            <span className="font-semibold">{line.product_name}</span>
                            <span className="mt-0.5 flex flex-wrap gap-1">
                              <WarehouseTypeChip itemType={line.lineKind === 'insumo' ? 'insumo' : 'product'} />
                              <span className="rf-wh-chip rf-wh-chip--extra">Adicional</span>
                            </span>
                          </td>
                          <td className="p-2.5 tabular-nums">
                            {line.lineKind === 'insumo'
                              ? (() => {
                                  const k = kardexInsumos.find((x) => x.id === line.product_id);
                                  if (!k) return '—';
                                  if (isUnidadUm(k.unidad_medida)) {
                                    return `${formatInsumoQty(insumoStockEnUnidades(k))} U`;
                                  }
                                  return formatInsumoWithUnit(k.stock_actual, insumoUnidadMedidaDisplay(k));
                                })()
                              : (products.find((p) => p.id === line.product_id)?.stock ?? '—')}
                          </td>
                          <td className="p-2.5 text-[var(--ui-muted)]">
                            <select
                              className="input-field py-1.5 text-sm"
                              value={line.warehouse_id}
                              onChange={(e) => updateReceptionExtraField(line.lineId, 'warehouse_id', e.target.value)}
                            >
                              {warehouses.map((w) => (
                                <option key={w.id} value={w.id}>{w.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2.5 text-right text-[var(--ui-muted)]">—</td>
                          <td className="p-2.5 text-right text-[var(--ui-muted)]">—</td>
                          <td className="p-2.5 text-xs text-[var(--ui-muted)]" title="Las presentaciones se usan en los productos del pedido">Unidad</td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={line.quantity ?? ''}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => updateReceptionExtraField(line.lineId, 'quantity', e.target.value)}
                              className="input-field py-1.5"
                            />
                          </td>
                          <td className="p-2.5 text-right text-[var(--ui-muted)]">—</td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0"
                              value={line.unit_cost ?? ''}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => updateReceptionExtraField(line.lineId, 'unit_cost', e.target.value)}
                              className="input-field py-1.5"
                            />
                          </td>
                          <td className="p-2.5">
                            <input
                              type="date"
                              aria-label={`Fecha de vencimiento de ${line.product_name}`}
                              value={line.expires_on ?? ''}
                              onChange={(e) => updateReceptionExtraField(line.lineId, 'expires_on', e.target.value)}
                              className="input-field py-1.5"
                            />
                            <ReceptionExpiryHint value={line.expires_on} />
                          </td>
                          <td className="p-2.5">
                            <input
                              maxLength={40}
                              placeholder="Opcional"
                              aria-label={`Lote de ${line.product_name}`}
                              value={line.lot_code ?? ''}
                              onChange={(e) => updateReceptionExtraField(line.lineId, 'lot_code', e.target.value)}
                              className="input-field py-1.5"
                            />
                          </td>
                          <td className="p-2.5">
                            {line.lineKind === 'insumo' ? (
                              <span className="text-xs text-[var(--ui-muted)]">—</span>
                            ) : (
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                aria-label={`Precio de venta de ${line.product_name}`}
                                value={line.sale_price ?? ''}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => updateReceptionExtraField(line.lineId, 'sale_price', e.target.value)}
                                className="input-field py-1.5 rf-wh-sale-input"
                              />
                            )}
                          </td>
                          <td className="p-2.5 text-right font-bold tabular-nums">
                            {formatCurrency((Number(line.quantity || 0)) * (Number(line.unit_cost || 0)))}
                          </td>
                          <td className="p-2.5">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 px-2 py-1 rounded-lg hover:bg-red-50"
                              onClick={() => removeReceptionExtraLine(line.lineId)}
                              title="Eliminar producto adicional"
                            >
                              <MdDeleteOutline className="text-base" />
                              Eliminar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {receptionStillMissing > 0 ? (
                  <p className="rf-wh-note rf-wh-note--amber m-4">
                    Quedan {receptionStillMissing} producto(s) por llegar. El pedido seguirá abierto como Parcial para recibir el resto otro día.
                  </p>
                ) : (
                  <p className="rf-wh-note rf-wh-note--green m-4">Con esta entrega el pedido queda completo.</p>
                )}
                </section>

                <section className="rf-wh-card bg-white space-y-3">
                  <WarehouseCardHead
                    icon={MdPayments}
                    tone="green"
                    title="Pago al proveedor"
                    sub={`Total de la compra ${formatCurrency(receptionGrandTotal)}`}
                  />
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
                  <div className="space-y-3 max-w-xl">
                  <div className="rf-wh-seg grid-cols-3">
                    {[
                      ['full', 'Pagado', 'rf-wh-seg__btn--green'],
                      ['partial', 'Adelanto', 'rf-wh-seg__btn--violet'],
                      ['credit', 'Pago pendiente', 'rf-wh-seg__btn--amber'],
                    ].map(([value, text, tone]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setReceptionPayMode(value)}
                        aria-pressed={receptionPayMode === value}
                        className={`rf-wh-seg__btn ${receptionPayMode === value ? tone : ''}`}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  {receptionPayMode !== 'credit' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        className="input-field"
                        value={receptionPayMethod}
                        onChange={(e) => setReceptionPayMethod(e.target.value)}
                      >
                        <option value="cash">Efectivo (sale de caja)</option>
                        <option value="transfer">Transferencia</option>
                        <option value="yape">Yape</option>
                        <option value="plin">Plin</option>
                        <option value="card">Tarjeta</option>
                        <option value="other">Otro</option>
                      </select>
                      {receptionPayMode === 'partial' ? (
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          placeholder="Monto"
                          className="input-field text-right tabular-nums"
                          value={receptionPayAmount}
                          onChange={(e) => setReceptionPayAmount(e.target.value)}
                        />
                      ) : (
                        <span className="rf-wh-chip rf-wh-chip--insumo justify-center rounded-lg text-sm">
                          Paga el total
                        </span>
                      )}
                    </div>
                  ) : null}
                  <p className="text-xs text-[var(--ui-muted)]">
                    {receptionPayMode === 'credit'
                      ? 'Todo el monto queda por pagar al proveedor; no sale de la caja.'
                      : receptionPayMethod === 'cash'
                        ? 'Lo pagado en efectivo sale como egreso de la caja abierta.'
                        : 'Transferencia, Yape, Plin, tarjeta u otro no mueven el efectivo de la caja.'}
                    {receptionPayMode === 'partial' && Number(receptionPayAmount) > 0
                      ? ` Queda por pagar ${formatCurrency(Math.max(0, receptionGrandTotal - Number(receptionPayAmount)))}.`
                      : ''}
                  </p>
                  </div>
                  <button
                    type="button"
                    className="rf-wh-btn rf-wh-btn--green px-6 py-3 text-base"
                    onClick={registerReception}
                    disabled={receptionSubmitting || receptionGrandTotal <= 0 || (receptionSupplierId === '__new__' && !receptionNewSupplier.trim())}
                  >
                    <MdMoveToInbox className="text-xl" aria-hidden="true" />
                    {receptionSubmitting ? 'Registrando…' : `Registrar recepción · ${formatCurrency(receptionGrandTotal)}`}
                  </button>
                  </div>
                </section>
                </div>
                </div>
              </>
            )}
          </div>
        )}

        {activeView === 'ir_modulo_gastos' && (
          <InventoryExpensesDashboard
            onNewExpense={(kind) => {
              if (kind === 'cash') {
                navigate('/admin/caja?view=egresos');
                return;
              }
              if (kind === 'payroll') {
                navigate('/admin/mi-restaurant?view=mi_empresa&tab=schedule');
                return;
              }
              setActiveView('recepcion');
              setSearchParams({ view: 'recepcion' });
            }}
          />
        )}

        {/* Implementación anterior conservada temporalmente como referencia de compatibilidad.
          <div className="space-y-4">
            {expenseGroups.length === 0 ? (
              <div className="card">
                <p className="text-[var(--ui-muted)]">No hay gastos registrados.</p>
              </div>
            ) : (
              expenseGroups.map((group) => {
                const isEditing = expenseEditGroupId === group.id;
                const rows = isEditing
                  ? (group.items || []).map((item) => {
                    const qty = Number(expenseEditDraft[item.id]?.quantity ?? item.quantity ?? 0);
                    const unitario = Number(expenseEditDraft[item.id]?.unit_cost ?? item.unit_cost ?? 0);
                    return {
                      id: item.id,
                      producto: String(item.product_name || 'Producto').trim() || 'Producto',
                      cantidad: qty,
                      unitario,
                      total: qty * unitario,
                    };
                  })
                  : mapPurchaseInformeRows(group);
                const qtyTotal = rows.reduce((s, r) => s + Number(r.cantidad || 0), 0);
                const grand = isEditing
                  ? expenseEditDraftTotal(group)
                  : (rows.reduce((s, r) => s + Number(r.total || 0), 0) || Number(group.total || 0));
                const period = formatDateKey(String(group.purchase_date || group.created_at || '').slice(0, 10))
                  || formatDate(group.purchase_date || group.created_at)
                  || '—';
                return (
                  <div key={group.id} className="card overflow-x-auto p-0">
                    <div className="flex items-center justify-end gap-2 px-3 pt-3 flex-wrap">
                      <DownloadExcelTxtButtons
                        disabled={isEditing}
                        onExcel={() => downloadGastoGroup(group, 'excel', { usuario: reportUsuario })}
                        onTxt={() => downloadGastoGroup(group, 'txt', { usuario: reportUsuario })}
                        excelTitle="Descargar informe de gastos en Excel"
                        txtTitle="Descargar informe de gastos en TXT"
                      />
                      {!isEditing ? (
                        <button
                          type="button"
                          onClick={() => startExpenseGroupEdit(group)}
                          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-surface-2)]"
                        >
                          <MdEdit className="text-sm" /> Editar
                        </button>
                      ) : (
                        <>
                          <button type="button" onClick={cancelExpenseGroupEdit} className="text-xs px-3 py-1.5 rounded-lg btn-secondary">
                            Cancelar
                          </button>
                          <button type="button" onClick={() => requestSaveExpenseGroup(group)} className="text-xs px-3 py-1.5 rounded-lg btn-primary">
                            Guardar
                          </button>
                        </>
                      )}
                    </div>
                    <div
                      className="text-white text-center font-bold py-4 text-lg uppercase tracking-wide"
                      style={{ background: INFORME_EXCEL_NAVY }}
                    >
                      Informe de gastos
                    </div>
                    <div className="grid grid-cols-[8rem_minmax(0,1fr)] text-sm border-b border-[#808080] mt-2">
                      <div className="font-bold px-3 py-1.5" style={{ background: INFORME_EXCEL_LABEL }}>Periodo</div>
                      <div className="px-3 py-1.5 text-center">
                        {isEditing ? (
                          <input
                            type="date"
                            className="input-field text-sm py-1 w-auto max-w-xs mx-auto"
                            value={expenseEditPurchaseDate}
                            onChange={(e) => setExpenseEditPurchaseDate(e.target.value)}
                          />
                        ) : period}
                      </div>
                      <div className="font-bold px-3 py-1.5" style={{ background: INFORME_EXCEL_LABEL }}>Usuario</div>
                      <div className="px-3 py-1.5 text-center">{reportUsuario}</div>
                      {isEditing || group.notes ? (
                        <>
                          <div className="font-bold px-3 py-1.5" style={{ background: INFORME_EXCEL_LABEL }}>Notas</div>
                          <div className="px-3 py-1.5 text-center">
                            {isEditing ? (
                              <input
                                className="input-field text-sm py-1"
                                value={expenseEditNotes}
                                onChange={(e) => setExpenseEditNotes(e.target.value)}
                                placeholder="Observaciones (opcional)"
                              />
                            ) : group.notes}
                          </div>
                        </>
                      ) : null}
                    </div>
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-white text-center" style={{ background: INFORME_EXCEL_NAVY }}>
                          <th className="py-2 px-2 font-semibold text-left">Producto</th>
                          <th className="py-2 px-2 font-semibold text-right">Cantidad</th>
                          <th className="py-2 px-2 font-semibold text-right">Precio unitario</th>
                          <th className="py-2 px-2 font-semibold text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.id} className="border-b border-[#808080]">
                            <td className="py-2 px-2">{row.producto}</td>
                            <td className="py-2 px-2 text-right tabular-nums">
                              {isEditing ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  className="input-field py-1 text-sm text-right"
                                  value={expenseEditDraft[row.id]?.quantity ?? ''}
                                  onChange={(e) => setExpenseEditDraft((prev) => ({
                                    ...prev,
                                    [row.id]: { ...prev[row.id], quantity: e.target.value },
                                  }))}
                                />
                              ) : row.cantidad}
                            </td>
                            <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                              {isEditing ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  className="input-field py-1 text-sm text-right"
                                  value={expenseEditDraft[row.id]?.unit_cost ?? ''}
                                  onChange={(e) => setExpenseEditDraft((prev) => ({
                                    ...prev,
                                    [row.id]: { ...prev[row.id], unit_cost: e.target.value },
                                  }))}
                                />
                              ) : formatCurrency(row.unitario)}
                            </td>
                            <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">{formatCurrency(row.total)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="font-bold border-t border-[#808080]">
                          <td className="py-2.5 px-2" style={{ background: INFORME_EXCEL_TOTAL }}>TOTAL</td>
                          <td className="py-2.5 px-2 text-right tabular-nums">{qtyTotal}</td>
                          <td />
                          <td className="py-2.5 px-2 text-right tabular-nums">{formatCurrency(grand)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                );
              })
            )}
          </div>
        )}

        <Modal
          isOpen={showExpensePasswordModal}
          onClose={() => {
            if (expenseSavePending) return;
            setShowExpensePasswordModal(false);
            setExpenseAdminPassword('');
          }}
          title="Confirmar con contraseña admin"
          size="sm"
        >
          <div className="space-y-4">
            <p className="text-sm text-[var(--ui-muted)]">
              Ingresa la contraseña de un usuario <strong>administrador</strong> para guardar los cambios en este gasto.
            </p>
            <input
              type="password"
              className="input-field"
              value={expenseAdminPassword}
              onChange={(e) => setExpenseAdminPassword(e.target.value)}
              placeholder="Contraseña de administrador"
              autoComplete="current-password"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const group = expenseGroups.find((g) => g.id === expenseEditGroupId);
                  if (group) void saveExpenseGroupEdit(group);
                }
              }}
            />
            <div className="flex gap-3">
              <button
                type="button"
                className="btn-secondary flex-1"
                disabled={expenseSavePending}
                onClick={() => {
                  setShowExpensePasswordModal(false);
                  setExpenseAdminPassword('');
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={expenseSavePending}
                onClick={() => {
                  const group = expenseGroups.find((g) => g.id === expenseEditGroupId);
                  if (group) void saveExpenseGroupEdit(group);
                }}
              >
                {expenseSavePending ? 'Guardando…' : 'Confirmar y guardar'}
              </button>
            </div>
          </div>
        </Modal>

        */}
        {activeView === 'ir_modulo_logistica' && <LogisticaKardexModule />}
        <CreateProductModal
          isOpen={showCreateModal}
          onClose={() => {
            setShowCreateModal(false);
            setCreateModalAfterReception(false);
          }}
          itemForm={itemForm}
          setItemForm={setItemForm}
          categoryOptionsForCreate={categoryOptionsForCreate}
          getCategoryIdByType={getCategoryIdByType}
          warehouses={warehouses}
          handleCreateItem={handleCreateItem}
        />
        <Modal
          isOpen={!!presentationDraft}
          onClose={() => { if (!presentationDraft?.saving) setPresentationDraft(null); }}
          title="Nueva presentación de compra"
          size="sm"
        >
          {presentationDraft ? (() => {
            const factorNum = Number(String(presentationDraft.factor || '').replace(',', '.'));
            const previewName = String(presentationDraft.name || '').trim() || 'Presentación';
            return (
              <form
                className="space-y-4"
                onSubmit={(e) => { e.preventDefault(); void savePresentationDraft(); }}
              >
                <p className="text-sm text-[var(--ui-muted)]">
                  Cómo te vende el proveedor <strong>{presentationDraft.productName}</strong>.
                  El stock y el kardex siguen en {presentationDraft.unit}.
                </p>
                <div>
                  <label className="rf-wh-label">Nombre</label>
                  <input
                    autoFocus
                    className="input-field"
                    maxLength={60}
                    placeholder="Caja, Saco, Malla, Paquete…"
                    value={presentationDraft.name}
                    onChange={(e) => setPresentationDraft((prev) => ({ ...prev, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="rf-wh-label">Contiene</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      className="input-field"
                      placeholder="12"
                      value={presentationDraft.factor}
                      onChange={(e) => setPresentationDraft((prev) => ({ ...prev, factor: e.target.value }))}
                    />
                    <span className="text-sm font-semibold whitespace-nowrap">{presentationDraft.unit}</span>
                  </div>
                </div>
                {factorNum > 0 ? (
                  <p className="rf-wh-note rf-wh-note--green">
                    1 {previewName} = {formatInsumoQty(factorNum)} {presentationDraft.unit} en el inventario
                  </p>
                ) : null}
                <div className="flex gap-3">
                  <button type="button" className="btn-secondary flex-1" disabled={presentationDraft.saving} onClick={() => setPresentationDraft(null)}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn-primary flex-1" disabled={presentationDraft.saving}>
                    {presentationDraft.saving ? 'Guardando…' : 'Guardar presentación'}
                  </button>
                </div>
              </form>
            );
          })() : null}
        </Modal>
        <Modal
          isOpen={showReceptionAddModal}
          onClose={() => setShowReceptionAddModal(false)}
          title="Producto adicional (fuera del requerimiento)"
          size="md"
        >
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Almacén de ingreso</label>
              <select
                className="input-field"
                value={receptionAddDraft.warehouse_id}
                onChange={(e) =>
                  setReceptionAddDraft((d) => ({
                    ...d,
                    warehouse_id: e.target.value,
                    pickValue: '',
                  }))
                }
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Qué agregar</label>
                <select
                  className="input-field"
                  value={receptionAddDraft.source || 'non_transformed'}
                  onChange={(e) => setReceptionAddDraft((d) => ({
                    ...d,
                    source: e.target.value,
                    category_id: '',
                    insumo_clase: '',
                    pickValue: '',
                  }))}
                >
                  <option value="non_transformed">No transformables</option>
                  <option value="insumos">Insumos</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">
                  {receptionAddDraft.source === 'insumos' ? 'Subdivisión' : 'Categoría'}
                </label>
                {receptionAddDraft.source === 'insumos' ? (
                  <select
                    className="input-field"
                    value={receptionAddDraft.insumo_clase || ''}
                    onChange={(e) => setReceptionAddDraft((d) => ({ ...d, insumo_clase: e.target.value, pickValue: '' }))}
                  >
                    <option value="">Todos los insumos</option>
                    <option value="directo">Insumos directos</option>
                    <option value="doble">Insumos dobles</option>
                  </select>
                ) : (
                  <select
                    className="input-field"
                    value={receptionAddDraft.category_id || ''}
                    onChange={(e) => setReceptionAddDraft((d) => ({ ...d, category_id: e.target.value, pickValue: '' }))}
                  >
                    <option value="">Todas las categorías</option>
                    {requirementCategoryOptions.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">
                {receptionAddDraft.source === 'insumos' ? 'Insumo' : 'Producto'}
              </label>
              <select
                className="input-field"
                value={receptionAddDraft.pickValue}
                onChange={(e) => setReceptionAddDraft((d) => ({ ...d, pickValue: e.target.value }))}
              >
                <option value="">— Seleccionar —</option>
                {receptionAddDraft.source !== 'insumos' && receptionPickProducts.map((p) => (
                  <option key={`p-${p.id}`} value={`p:${p.id}`}>{p.name}</option>
                ))}
                {receptionAddDraft.source === 'insumos' && receptionPickInsumos.map((ins) => (
                  <option key={`i-${ins.id}`} value={`i:${ins.id}`}>
                    {ins.nombre} · {String(ins.insumo_clase || 'directo') === 'doble' ? 'doble' : 'directo'}
                  </option>
                ))}
              </select>
              {receptionPickListEmpty && (
                <p className="text-xs text-amber-700 mt-1">
                  No quedan ítems disponibles (o ya están todos en el requerimiento). Use «Crear producto nuevo» para un artículo de almacén nuevo.
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Cantidad</label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  className="input-field"
                  value={receptionAddDraft.quantity ?? ''}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setReceptionAddDraft((d) => ({ ...d, quantity: e.target.value }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Costo unitario</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0"
                  className="input-field"
                  value={receptionAddDraft.unit_cost ?? ''}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setReceptionAddDraft((d) => ({ ...d, unit_cost: e.target.value }))}
                />
              </div>
            </div>
            <div>
              <button
                type="button"
                className="btn-secondary text-sm"
                onClick={() => {
                  setShowReceptionAddModal(false);
                  setItemForm((prev) => ({
                    ...prev,
                    stock_warehouse: String(
                      receptionAddDraft.warehouse_id || principalWarehouse?.id || getDefaultCreateWarehouseId()
                    ),
                  }));
                  setCreateModalAfterReception(true);
                  setShowCreateModal(true);
                }}
              >
                Crear producto nuevo…
              </button>
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" className="btn-secondary flex-1" onClick={() => setShowReceptionAddModal(false)}>
                Cancelar
              </button>
              <button type="button" className="btn-primary flex-1" onClick={confirmReceptionAddLine}>
                Añadir a la tabla
              </button>
            </div>
          </div>
        </Modal>
      </div>
      </>
    );
  }

  return (
    <div>
      <div className="flex flex-nowrap gap-2 sm:gap-3 mb-5 overflow-x-auto">
        <MovimientoInternoStatCard
          label="Total ítems"
          icon={MdViewInAr}
          value={
            selectedIsInsumosWarehouse
              ? insumosPorVista.length
              : isAllWarehousesView(selectedWarehouseView)
                ? scopedProducts.length + insumosActivos.length
                : productsForSelectedWarehouse.length
          }
        />
        <MovimientoInternoStatCard label="Valor inventario" icon={MdMonetizationOn} value={formatCurrency(totalValue)} />
        <MovimientoInternoStatCard label="Valor de insumos" icon={FaCoins} tone="green" value={formatCurrency(insumosTotalValueAll)} />
        <MovimientoInternoStatCard
          label="Inversión inventario"
          icon={MdSwapHoriz}
          value={formatCurrency(totalInventoryInvestment)}
          valueClassName="text-blue-600"
        />
        <MovimientoInternoStatCard
          label="Unidades totales"
          icon={MdInventory2}
          value={
            selectedIsInsumosWarehouse
              ? insumosTotalUnits
              : isAllWarehousesView(selectedWarehouseView)
                ? products.reduce((s, p) => s + productStockTotal(p), 0) + insumosActivos.reduce((s, i) => s + insumoStockEnUnidades(i), 0)
                : productsForSelectedWarehouse.reduce((s, p) => s + productQtyInWarehouse(p, selectedWarehouseView), 0)
          }
        />
      </div>

      <div className="mb-5 space-y-4">
        <div className="flex flex-wrap items-stretch gap-3">
          <div
            onClick={() => setSelectedWarehouseView(ALL_WAREHOUSES_VIEW)}
            onMouseDown={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSelectedWarehouseView(ALL_WAREHOUSES_VIEW);
              }
            }}
            role="button"
            tabIndex={0}
            className={`scroll-mt-[calc(var(--ui-shell-header-h)+0.75rem)] cursor-pointer rounded-2xl border p-4 flex flex-col min-h-32 min-w-[16rem] flex-1 text-left transition-all bg-blue-50/60 ${
              isAllWarehousesView(selectedWarehouseView)
                ? 'border-blue-400 ring-2 ring-blue-200'
                : 'border-blue-100 hover:border-blue-300'
            }`}
          >
            <div className="flex items-center gap-3">
              <span className="shrink-0 w-10 h-10 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
                <MdStorefront className="text-xl" />
              </span>
              <p className="font-semibold text-slate-800 flex-1 min-w-0 truncate">Todos</p>
              <MdChevronRight className="shrink-0 text-xl text-slate-400" />
            </div>
            <p className="text-sm text-slate-600 mt-3">Vista consolidada de todos los almacenes</p>
            <p className="text-sm text-slate-600 mt-3">
              Productos: <strong className="text-blue-700">{products.length}</strong>
              {' · '}
              Insumos: <strong className="text-blue-700">{insumosActivos.length}</strong>
            </p>
          </div>
          {warehouses.map((w, idx) => {
            const linkedProducts = isInsumosWarehouse(w)
              ? insumosActivos.length
              : (warehouseUsageMap[w.id] || 0);
            const canDelete = linkedProducts === 0;
            const tone = isInsumosWarehouse(w)
              ? WAREHOUSE_CARD_TONES[1]
              : WAREHOUSE_CARD_TONES[[0, 2, 3][idx % 3]];
            return (
              <div
                key={w.id}
                onClick={() => setSelectedWarehouseView(String(w.id))}
                onMouseDown={(e) => e.preventDefault()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedWarehouseView(String(w.id));
                  }
                }}
                role="button"
                tabIndex={0}
                className={`scroll-mt-[calc(var(--ui-shell-header-h)+0.75rem)] cursor-pointer rounded-2xl border p-4 flex flex-col min-h-32 min-w-[16rem] flex-1 text-left transition-all ${tone.card} ${
                  sameWarehouseId(selectedWarehouseView, w.id) ? tone.ring : 'hover:shadow-sm'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className={`shrink-0 w-10 h-10 rounded-xl flex items-center justify-center ${tone.icon}`}>
                    <MdWarehouse className="text-xl" />
                  </span>
                  <p className={`font-semibold flex-1 min-w-0 truncate ${tone.title}`}>{w.name}</p>
                  <MdChevronRight className="shrink-0 text-xl text-slate-400" />
                </div>
                {w.description && <p className="text-sm text-slate-600 mt-3">{w.description}</p>}
                <p className="text-sm text-slate-600 mt-3">
                  {isInsumosWarehouse(w) ? 'Insumos vinculados: ' : 'Productos con stock: '}
                  <strong className="text-slate-800">{linkedProducts}</strong>
                </p>
                <div className="mt-auto pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteWarehouse(w);
                    }}
                    disabled={!canDelete}
                    title={canDelete ? undefined : 'El almacén tiene productos con stock'}
                    className={`text-sm font-medium ${
                      canDelete ? tone.action : 'text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    Eliminar almacén
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {lowStock.length > 0 && (
            <button
              type="button"
              onClick={() => setShowLowStockList((v) => !v)}
              className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-left hover:bg-red-100/70 transition-colors min-w-[16rem] flex-1 sm:flex-none sm:w-96"
            >
              <MdWarning className="shrink-0 text-2xl text-red-500" />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-red-700">Productos con bajo stock</span>
                <span className="block text-xs text-red-600/80">
                  {lowStock.length} {lowStock.length === 1 ? 'producto requiere' : 'productos requieren'} reposición
                </span>
              </span>
              {showLowStockList
                ? <MdExpandMore className="shrink-0 text-xl text-red-400" />
                : <MdChevronRight className="shrink-0 text-xl text-red-400" />}
            </button>
          )}
          <div className="flex flex-wrap gap-2 ml-auto">
            <button
              type="button"
              onClick={() => {
                if (selectedIsInsumosWarehouse) {
                  setEditingInsumo(null);
                  setShowInsumoModal(true);
                  return;
                }
                setItemForm(prev => ({
                  ...prev,
                  category_id: '',
                  stock_warehouse: getDefaultCreateWarehouseId(),
                  note_required: 0,
                }));
                setShowCreateModal(true);
              }}
              className="flex items-center justify-center gap-2 text-sm font-semibold h-11 px-5 rounded-xl bg-blue-600 text-white shadow-sm hover:bg-blue-700 transition-colors"
            >
              <MdAdd className="shrink-0 text-lg" /> Nuevo producto
            </button>
            <button
              type="button"
              onClick={() => {
                setWarehouseForm({ name: '', description: '', linkedInsumos: false });
                setShowWarehouseModal(true);
              }}
              className="flex items-center justify-center gap-2 text-sm font-medium h-11 px-5 rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50 transition-colors"
            >
              <MdAdd className="shrink-0 text-lg" /> Nuevo almacén
            </button>
          </div>
        </div>

        {lowStock.length > 0 && showLowStockList && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4">
            <div className="flex flex-wrap gap-2">
              {lowStock.map(p => (
                <span key={p.id} className="px-3 py-1 bg-white rounded-full text-sm border border-red-200 text-red-700">{p.name}: <strong>{p.stock}</strong></span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
        <div className="relative mb-4">
          <MdSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-muted)]" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={selectedIsInsumosWarehouse ? 'Buscar insumo…' : 'Buscar producto…'}
            className="input-field pl-9"
          />
        </div>
        {selectedIsInsumosWarehouse && (
          <div className="flex flex-wrap gap-2 mb-4">
            <span className="text-xs ui-text-muted self-center">Ver:</span>
            {[
              { id: 'all', label: 'Todos' },
              { id: 'cocina', label: 'Solo cocina' },
              { id: 'bar', label: 'Solo bar' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setInsumosVistaArea(opt.id)}
                className={`px-3 py-1 rounded-lg text-xs font-medium border ${
                  insumosVistaArea === opt.id
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-sky-300'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {selectedIsInsumosWarehouse ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b border-[color:var(--ui-border)]">
                <th className="pb-2 font-medium text-[var(--ui-body-text)]">Insumo</th>
                <th className="pb-2 font-medium text-[var(--ui-body-text)]">U.M.</th>
                <th
                  className="pb-2 font-medium text-[var(--ui-body-text)]"
                  title="Costo según la cantidad que se usa: unidad, mililitro, litro, gramo o kilogramo"
                >
                  Costo por uso
                  <span className="block text-[9px] font-normal ui-text-muted whitespace-nowrap">C/u.ml.l.g.kg.o</span>
                </th>
                <th className="pb-2 font-medium text-right text-[var(--ui-body-text)]">Stock (kg/L)</th>
                <th className="pb-2 font-medium text-right text-[var(--ui-body-text)]">Stock (U)</th>
                <th className="pb-2 font-medium text-right text-[var(--ui-body-text)]">Valor insumos</th>
                <th className="pb-2 font-medium text-[var(--ui-body-text)]">Estado</th>
                <th className="pb-2 font-medium text-right text-[var(--ui-body-text)] w-40"></th>
              </tr>
            </thead>
            <tbody>
              {insumosTablaFiltrados.map((i) => {
                const um = insumoUnidadMedidaDisplay(i);
                const porUnidad = isUnidadUm(i.unidad_medida);
                const sAct = insumoStockEnMasa(i);
                const uAct = insumoStockEnUnidades(i);
                const valor = insumoValorInventario(i);
                const est = insumoEstadoStock(i);
                const badgeClass =
                  est === 'normal'
                    ? UI_BADGE.emerald
                    : est === 'bajo'
                      ? UI_BADGE.amber
                      : UI_BADGE.red;
                const badgeLabel = est === 'normal' ? 'Normal' : est === 'bajo' ? 'Bajo' : 'Agotado';
                return (
                  <tr key={i.id} className="border-b border-slate-600/30">
                    <td className="py-3 font-medium text-[var(--ui-body-text)]">
                      <span
                        className={`mr-2 ${
                          String(i.insumo_area || 'cocina').toLowerCase() === 'bar'
                            ? UI_BADGE.indigo
                            : UI_BADGE.sky
                        } text-[10px] uppercase tracking-wide`}
                      >
                        {String(i.insumo_area || 'cocina').toLowerCase() === 'bar' ? 'Bar' : 'Cocina'}
                      </span>
                      <span className={`mr-2 ${String(i.insumo_clase || 'directo') === 'doble' ? UI_BADGE.amber : UI_BADGE.slate} text-[10px] uppercase tracking-wide`}>
                        {String(i.insumo_clase || 'directo') === 'doble' ? 'Doble' : 'Directo'}
                      </span>
                      {i.nombre}
                    </td>
                    <td className="py-3 text-[var(--ui-body-text)]">{porUnidad ? 'Unidad' : um}</td>
                    <td className="py-3 text-[var(--ui-body-text)] tabular-nums">{formatCurrency(Number(i.costo_promedio || 0))}</td>
                    <td className="py-3 text-right text-[var(--ui-body-text)] tabular-nums">
                      {porUnidad ? '—' : formatInsumoWithUnit(sAct, um)}
                    </td>
                    <td className="py-3 text-right text-[var(--ui-body-text)] tabular-nums">
                      {porUnidad || Number(i.kg_por_unidad || 0) > 1e-12 ? `${formatInsumoQty(uAct)} U` : '—'}
                    </td>
                    <td className="py-3 text-right text-[var(--ui-body-text)] tabular-nums">{formatCurrency(valor)}</td>
                    <td className="py-3">
                      <span className={badgeClass}>{badgeLabel}</span>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingInsumo(i);
                            setShowInsumoModal(true);
                          }}
                          className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 inline-flex items-center gap-1"
                          title="Editar insumo"
                        >
                          <MdEdit className="text-sm" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteInsumo(i)}
                          className="text-xs px-2.5 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/15 inline-flex items-center gap-1"
                          title="Eliminar insumo"
                        >
                          <MdDeleteOutline className="text-base" />
                          Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {insumosTablaFiltrados.length === 0 && (
                <tr>
                  <td colSpan="8" className="py-10 text-center text-[#9CA3AF]">
                    {insumosPorVista.length === 0 ? 'No hay insumos activos en esta vista' : 'Sin resultados'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left ui-text-muted border-b">
                <th className="pb-2 font-medium">Producto</th>
                <th className="pb-2 font-medium">Tipo</th>
                <th className="pb-2 font-medium">Precio venta</th>
                <th className="pb-2 font-medium">P. compra</th>
                <th className="pb-2 font-medium">
                  {isAllWarehousesView(selectedWarehouseView) ? 'Por almacén' : 'En este almacén'}
                </th>
                <th className="pb-2 font-medium">Stock total</th>
                <th className="pb-2 font-medium">Valor</th>
                <th className="pb-2 font-medium">Estado</th>
                <th className="pb-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {productsForSelectedWarehouse.map(p => (
                <tr key={p.id} className="border-b border-slate-50 hover:bg-slate-50 [&>td]:py-2">
                  <td className="py-3 font-medium">{p.name}</td>
                  <td className="py-3 ui-text-muted">{p.category_name || '-'}</td>
                  <td className="py-3">{formatCurrency(p.price)}</td>
                  <td className="py-3 text-[var(--ui-muted)]">
                    {p.purchase_price != null && Number(p.purchase_price) > 0
                      ? formatCurrency(p.purchase_price)
                      : '—'}
                  </td>
                  <td className="py-3 font-bold">
                    {isAllWarehousesView(selectedWarehouseView)
                      ? productStockBreakdown(p)
                      : productQtyInWarehouse(p, selectedWarehouseView)}
                  </td>
                  <td className="py-3 font-bold">{productStockTotal(p)}</td>
                  <td className="py-3">{formatCurrency(p.price * productStockTotal(p))}</td>
                  <td className="py-3"><span className={
                    productStockStatus(productStockTotal(p), p.min_stock) === 'normal'
                      ? UI_BADGE.emerald
                      : productStockStatus(productStockTotal(p), p.min_stock) === 'low'
                        ? UI_BADGE.amber
                        : UI_BADGE.red
                  }>{productStockStatus(productStockTotal(p), p.min_stock) === 'normal' ? 'Normal' : productStockStatus(productStockTotal(p), p.min_stock) === 'low' ? 'Bajo' : 'Agotado'}</span></td>
                  <td className="py-2 whitespace-nowrap text-right">
                    <div className="inline-flex flex-nowrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => openMoveModal(p)}
                        className="shrink-0 text-xs px-2.5 py-1 bg-violet-50 text-violet-700 rounded-lg hover:bg-violet-100 inline-flex items-center gap-1"
                        title="Mover a almacén"
                      >
                        <MdSwapHoriz className="text-sm" />
                        Mover a almacén
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStockModal(p);
                          setStockPurchasePrice(
                            p.purchase_price != null && Number(p.purchase_price) > 0
                              ? String(p.purchase_price)
                              : ''
                          );
                          setStockWarehouse(
                            isAllWarehousesView(selectedWarehouseView)
                              ? (principalWarehouse?.id || '')
                              : (selectedWarehouseView || principalWarehouse?.id || '')
                          );
                          setShowDeleteFlow(false);
                          setDeleteReason('');
                        }}
                        className="shrink-0 text-xs px-2.5 py-1 bg-sky-50 text-sky-600 rounded-lg hover:bg-sky-100"
                      >
                        Ajustar
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/productos?edit=${encodeURIComponent(p.id)}`)}
                        className="shrink-0 text-xs px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 inline-flex items-center gap-1"
                        title="Editar producto"
                      >
                        <MdEdit className="text-sm" />
                        Editar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {productsForSelectedWarehouse.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="py-10 text-center text-[var(--ui-muted)]"
                  >
                    {isAllWarehousesView(selectedWarehouseView)
                      ? 'No hay productos registrados'
                      : 'No hay productos en este almacén'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        )}
      </div>

      <Modal isOpen={!!stockModal} onClose={closeStockModal} title={`Ajustar Stock - ${stockModal?.name}`} size="sm">
        <div className="space-y-4">
          <div className="text-sm ui-text-muted space-y-1">
            <p>Stock total: <strong>{productStockTotal(stockModal)}</strong> unidades</p>
            <p>Por almacén: <strong>{productStockBreakdown(stockModal)}</strong></p>
          </div>
          <div><label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Cantidad</label><input type="number" min="1" value={stockChange} onChange={e => setStockChange(e.target.value)} className="input-field" placeholder="0" /></div>
          <div>
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Almacén</label>
            <select value={stockWarehouse} onChange={e => setStockWarehouse(e.target.value)} className="input-field">
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div><label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Motivo</label><input value={stockReason} onChange={e => setStockReason(e.target.value)} className="input-field" placeholder="Motivo del ajuste" /></div>
          <div className="border-t border-[color:var(--ui-border)] pt-4 space-y-2">
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Precio de compra (opcional)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={stockPurchasePrice}
              onChange={(e) => setStockPurchasePrice(e.target.value)}
              className="input-field"
              placeholder="Para inversión de inventario"
            />
            <p className="text-xs text-[var(--ui-muted)]">
              Inversión actual: {formatCurrency(productInventoryInvestment(stockModal || {}))}
            </p>
            <button type="button" onClick={() => void handleSavePurchasePrice()} className="btn-secondary w-full">
              Guardar precio de compra
            </button>
          </div>
          <div className="flex gap-3">
            <button onClick={() => handleStock('remove')} className="flex-1 btn-danger flex items-center justify-center gap-1"><MdRemove /> Descontar</button>
            <button onClick={() => handleStock('add')} className="flex-1 btn-success flex items-center justify-center gap-1"><MdAdd /> Agregar</button>
          </div>
          <button
            type="button"
            onClick={() => setShowDeleteFlow(true)}
            className="w-full px-4 py-2.5 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 transition-colors"
          >
            Eliminar producto
          </button>
          {showDeleteFlow && (
            <div className="space-y-3 border border-red-200 bg-red-50 rounded-lg p-3">
              <div>
                <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Motivo de eliminación</label>
                <input
                  value={deleteReason}
                  onChange={e => setDeleteReason(e.target.value)}
                  className="input-field"
                  placeholder="Escribe el motivo"
                />
              </div>
              <button
                type="button"
                onClick={handleDeleteProductFromAdjust}
                disabled={!deleteReason.trim()}
                className={`w-full px-4 py-2.5 rounded-lg font-medium transition-colors ${
                  deleteReason.trim()
                    ? 'bg-red-700 text-white hover:bg-red-800'
                    : 'bg-slate-200 ui-text-muted cursor-not-allowed'
                }`}
              >
                Eliminar
              </button>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={!!moveTarget}
        onClose={closeMoveModal}
        title={`Mover a almacén — ${moveTarget?.name || ''}`}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--ui-muted)]">
            La cantidad pasa del origen al destino. El stock total del producto sigue igual.
          </p>
          {moveOriginOptions.length === 0 ? (
            <p className="text-sm text-amber-700">Este producto no tiene stock para mover.</p>
          ) : (
            <div>
              <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Origen</label>
              <select
                value={moveFromId}
                onChange={(e) => changeMoveFrom(e.target.value)}
                className="input-field"
              >
                {moveOriginOptions.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({Math.floor(productQtyInWarehouse(moveTarget, w.id))})
                  </option>
                ))}
              </select>
            </div>
          )}
          {moveOriginOptions.length > 0 && moveDestOptions.length === 0 && (
            <p className="text-sm text-amber-700">
              Crea otro almacén de productos para poder mover.
            </p>
          )}
          {moveDestOptions.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Destino</label>
              <select
                value={moveToId}
                onChange={(e) => setMoveToId(e.target.value)}
                className="input-field"
              >
                {moveDestOptions.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-sm font-medium text-[var(--ui-body-text)]">Cantidad</label>
              <button
                type="button"
                onClick={() => setMoveQty(moveAvailable)}
                disabled={moveAvailable <= 0 || moveQty === moveAvailable}
                className="text-xs font-semibold text-blue-700 disabled:text-slate-400"
              >
                Todo
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMoveQty((q) => Math.max(1, Number(q) - 1))}
                disabled={moveQty <= 1}
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-700 inline-flex items-center justify-center disabled:opacity-40"
                aria-label="Bajar cantidad"
              >
                <MdRemove />
              </button>
              <input
                type="number"
                min={moveAvailable > 0 ? 1 : 0}
                max={moveAvailable || 0}
                step="1"
                value={moveQty}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') {
                    setMoveQty(0);
                    return;
                  }
                  const n = Math.floor(Number(raw));
                  if (!Number.isFinite(n)) return;
                  if (moveAvailable <= 0) {
                    setMoveQty(0);
                    return;
                  }
                  setMoveQty(Math.min(moveAvailable, Math.max(1, n)));
                }}
                className="input-field text-center tabular-nums"
              />
              <button
                type="button"
                onClick={() => setMoveQty((q) => Math.min(moveAvailable, Number(q) + 1))}
                disabled={moveAvailable <= 0 || moveQty >= moveAvailable}
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 bg-white text-slate-700 inline-flex items-center justify-center disabled:opacity-40"
                aria-label="Subir cantidad"
              >
                <MdAdd />
              </button>
            </div>
            <p className="text-xs text-[var(--ui-muted)] mt-1">
              En el origen hay {moveAvailable}.
              {moveAvailable > 0 && moveQty === moveAvailable ? ' Se moverá todo.' : ''}
            </p>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={closeMoveModal} className="btn-secondary flex-1" disabled={moveSaving}>
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void handleMoveWarehouse()}
              disabled={
                moveSaving
                || moveQty < 1
                || moveQty > moveAvailable
                || !moveToId
                || sameWarehouseId(moveFromId, moveToId)
              }
              className="btn-primary flex-1 disabled:opacity-50"
            >
              {moveSaving ? 'Moviendo…' : 'Mover'}
            </button>
          </div>
        </div>
      </Modal>

      <CreateProductModal
        isOpen={showCreateModal}
        onClose={() => {
          setShowCreateModal(false);
          setCreateModalAfterReception(false);
        }}
        itemForm={itemForm}
        setItemForm={setItemForm}
        categoryOptionsForCreate={categoryOptionsForCreate}
        getCategoryIdByType={getCategoryIdByType}
        warehouses={warehouses}
        handleCreateItem={handleCreateItem}
      />

      <Modal
        isOpen={showWarehouseModal}
        onClose={() => {
          setShowWarehouseModal(false);
          setWarehouseForm({ name: '', description: '', linkedInsumos: false });
        }}
        title="Nuevo almacén"
        size="sm"
      >
        <form onSubmit={handleCreateWarehouse} className="space-y-4">
          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--ui-body-text)]">Tipo</p>
            <label className="flex items-center gap-2 text-sm text-[var(--ui-body-text)] cursor-pointer">
              <input
                type="radio"
                name="warehouseTipo"
                checked={!warehouseForm.linkedInsumos}
                onChange={() => setWarehouseForm((f) => ({ ...f, linkedInsumos: false }))}
              />
              Solo almacén
            </label>
            <label className="flex items-center gap-2 text-sm text-[var(--ui-body-text)] cursor-pointer">
              <input
                type="radio"
                name="warehouseTipo"
                checked={warehouseForm.linkedInsumos}
                onChange={() =>
                  setWarehouseForm((f) => ({
                    ...f,
                    linkedInsumos: true,
                    description: f.description.trim() || 'Almacén vinculado a Inventario y Kardex',
                  }))
                }
              />
              Vinculado a insumos (kardex)
            </label>
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Nombre del almacén</label>
            <input
              value={warehouseForm.name}
              onChange={e => setWarehouseForm({ ...warehouseForm, name: e.target.value })}
              className="input-field"
              placeholder="Ej: Almacen Barra"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[var(--ui-body-text)] mb-1">Descripción</label>
            <textarea
              value={warehouseForm.description}
              onChange={e => setWarehouseForm({ ...warehouseForm, description: e.target.value })}
              className="input-field"
              rows="2"
              placeholder={warehouseForm.linkedInsumos ? 'Almacén vinculado a Inventario y Kardex' : 'Descripción opcional'}
            />
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setShowWarehouseModal(false);
                setWarehouseForm({ name: '', description: '', linkedInsumos: false });
              }}
              className="btn-secondary flex-1"
            >
              Cancelar
            </button>
            <button type="submit" className="btn-primary flex-1">Crear almacén</button>
          </div>
        </form>
      </Modal>

      <InsumoCreateModal
        isOpen={showInsumoModal}
        insumo={editingInsumo}
        onClose={() => {
          setShowInsumoModal(false);
          setEditingInsumo(null);
        }}
        onSaved={() => load()}
      />
    </div>
  );
}
