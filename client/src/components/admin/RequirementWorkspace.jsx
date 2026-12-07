import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import {
  MdAdd, MdArrowForward, MdAssignment, MdCheckCircle, MdChecklist, MdClose, MdDeleteOutline, MdDeleteSweep,
  MdEdit, MdInfoOutline, MdInventory2, MdLightbulbOutline, MdPlaylistAdd, MdSearch, MdTaskAlt, MdTrendingDown, MdTune,
} from 'react-icons/md';
import { FaFileExcel } from 'react-icons/fa';
import { api, formatDate } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isUnidadUm, insumoStockEnUnidades } from '../../utils/insumoUnidadMedida';
import { buildStyledInformeExcelHtml } from '../../utils/informeExcelHtml';
import { downloadExcelFile } from '../../utils/inventoryCuadreExport';
import { WarehouseCardHead, WarehouseReasonChips, WarehouseStockBar, WarehouseTypeChip } from './WarehouseFlowUi';

function isoDay(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fmtQty(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 100) / 100);
}

function insumoUnit(ins) {
  if (isUnidadUm(ins.unidad_medida)) return 'U';
  return String(ins.unidad_medida || 'kg').replace(/[0-9]/g, '').trim() || 'kg';
}

/**
 * Requerimiento de compra (mismo flujo que Punto Fadey):
 * 1. Opciones: qué pedir (no transformables o insumos), filtro y origen (stock bajo / mermas).
 * 2. Lista de trabajo: sugerencias + productos agregados a mano; cantidades editables.
 * 3. Generar: se guarda y aparece abajo; se puede descargar, modificar o cancelar, y luego recibir en Recepción.
 */
export default function RequirementWorkspace({ products = [], kardexInsumos = [], categoryOptions = [], onGoToReception }) {
  const { user } = useAuth();
  const now = new Date();
  const [source, setSource] = useState('non_transformed');
  const [categoryId, setCategoryId] = useState('');
  const [insumoClase, setInsumoClase] = useState('');
  const [origins, setOrigins] = useState(['stock']);
  const [desde, setDesde] = useState(isoDay(new Date(now.getFullYear(), now.getMonth() - 1, now.getDate())));
  const [hasta, setHasta] = useState(isoDay(now));
  const [draft, setDraft] = useState([]);
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState(null);
  /** Pedido cargado con «Modificar»: al generar, la lista nueva lo reemplaza (si todavía no llegó nada). */
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const loadCurrent = useCallback(async () => {
    const data = await api.get('/inventory/requirements/latest?status=pending');
    setCurrent(data && Array.isArray(data.items) ? data : null);
  }, []);

  useEffect(() => {
    loadCurrent().catch((err) => toast.error(err.message || 'No se pudo cargar el requerimiento'));
  }, [loadCurrent]);

  const toggleOrigin = (value) => {
    setOrigins((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]));
  };

  const catalog = useMemo(() => {
    const list = [];
    products
      .filter((p) => p.process === 'non_transformed' && Number(p.is_active ?? 1) !== 0)
      .forEach((p) => list.push({
        product_id: p.id,
        item_type: 'product',
        name: p.name,
        category_name: p.category_name || 'Sin categoría',
        unit: 'und',
        current_stock: Number(p.stock || 0),
      }));
    kardexInsumos
      .filter((i) => Number(i.activo) !== 0 && i.id)
      .forEach((i) => list.push({
        product_id: i.id,
        item_type: 'insumo',
        name: i.nombre,
        category_name: String(i.insumo_clase || '').toLowerCase() === 'doble' ? 'Insumos dobles' : 'Insumos directos',
        unit: insumoUnit(i),
        current_stock: isUnidadUm(i.unidad_medida) ? insumoStockEnUnidades(i) : Number(i.stock_actual || 0),
      }));
    return list;
  }, [products, kardexInsumos]);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return [];
    const inDraft = new Set(draft.map((d) => d.product_id));
    return catalog
      .filter((item) => !inDraft.has(item.product_id))
      .filter((item) => `${item.name} ${item.category_name}`.toLowerCase().includes(term))
      .slice(0, 8);
  }, [search, catalog, draft]);

  const suggest = async () => {
    const wanted = source === 'insumos' ? origins : origins.filter((o) => o === 'stock');
    if (!wanted.length) {
      toast.error(source === 'insumos' ? 'Elige qué pedir: stock bajo o mermas' : 'Marca «Stock bajo» para ver sugerencias');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const params = new URLSearchParams({ source, origen: wanted.join(',') });
      if (source === 'non_transformed' && categoryId) params.set('category_id', categoryId);
      if (source === 'insumos' && insumoClase) params.set('insumo_clase', insumoClase);
      if (wanted.includes('mermas')) {
        params.set('desde', desde);
        params.set('hasta', hasta);
      }
      const { items = [] } = await api.get(`/inventory/requirements/suggestions?${params.toString()}`);
      setDraft((prev) => {
        const map = new Map(prev.map((d) => [d.product_id, d]));
        items.forEach((it) => {
          if (!map.has(it.product_id)) {
            map.set(it.product_id, { ...it, quantity: fmtQty(it.suggested_qty) });
          }
        });
        return [...map.values()];
      });
      setMessage(items.length
        ? `${items.length} ítem(s) sugeridos. Revisa las cantidades.`
        : 'No hay nada que pedir con estas opciones.');
    } catch (err) {
      toast.error(err.message || 'No se pudieron calcular las sugerencias');
    } finally {
      setBusy(false);
    }
  };

  const addManual = (item) => {
    setDraft((prev) => [...prev, { ...item, quantity: '1', reason: 'Agregado a mano' }]);
    setSearch('');
  };

  const updateQty = (productId, value) => {
    setDraft((prev) => prev.map((d) => (d.product_id === productId ? { ...d, quantity: value } : d)));
  };

  const removeRow = (productId) => {
    setDraft((prev) => prev.filter((d) => d.product_id !== productId));
  };

  const generate = async () => {
    const lines = draft
      .map((d) => ({ product_id: d.product_id, quantity: String(d.quantity || '').replace(',', '.'), reason: d.reason || '' }))
      .filter((d) => Number(d.quantity) > 0);
    if (!lines.length) {
      toast.error('Indica la cantidad de al menos un producto');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await api.post('/inventory/requirements', { items: lines, replace_id: editingId || undefined });
      setDraft([]);
      setEditingId('');
      await loadCurrent();
      setMessage(editingId
        ? 'Requerimiento actualizado. Puedes descargarlo, modificarlo o cancelarlo abajo, y luego recibirlo en Recepción.'
        : 'Requerimiento generado. Se suma a los pedidos por recibir; puedes descargarlo, modificarlo o cancelarlo abajo.');
      toast.success('Requerimiento generado');
    } catch (err) {
      toast.error(err.message || 'No se pudo generar el requerimiento');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!current?.id) return;
    if (!window.confirm('¿Cancelar el requerimiento generado? No se puede deshacer.')) return;
    setBusy(true);
    try {
      await api.delete(`/inventory/requirements/${current.id}`);
      setCurrent(null);
      setMessage('Requerimiento cancelado.');
    } catch (err) {
      toast.error(err.message || 'No se pudo cancelar');
    } finally {
      setBusy(false);
    }
  };

  const modify = () => {
    if (!current?.items?.length) return;
    setEditingId(current.id);
    setDraft(current.items.map((it) => ({
      product_id: it.product_id,
      item_type: it.item_type || 'product',
      name: it.product_name,
      category_name: it.category_name || '',
      unit: it.unit || (it.item_type === 'insumo' ? '' : 'und'),
      current_stock: Number(it.live_stock ?? it.current_stock ?? 0),
      quantity: fmtQty(it.suggested_qty),
      reason: it.reason || 'Del requerimiento',
    })));
    setMessage('El requerimiento pasó a la lista de trabajo. Cambia cantidades y vuelve a generarlo.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const downloadExcel = () => {
    if (!current?.items?.length) return;
    const html = buildStyledInformeExcelHtml({
      title: 'Requerimiento de compra',
      sheetName: 'Requerimiento',
      periodLabel: formatDate(current.created_at),
      usuario: user?.full_name || user?.username || '—',
      headers: [
        { label: 'Producto', width: 220 },
        { label: 'Tipo', width: 130 },
        { label: 'Stock actual', width: 100 },
        { label: 'Cantidad a pedir', width: 120 },
        { label: 'Unidad', width: 70 },
      ],
      rows: current.items.map((it) => [
        { text: it.product_name },
        { text: it.category_name || '' },
        { text: fmtQty(it.live_stock ?? it.current_stock), align: 'right' },
        { text: fmtQty(it.suggested_qty), align: 'right' },
        { text: it.unit || '' },
      ]),
    });
    downloadExcelFile(`requerimiento-${isoDay(new Date())}`, html);
  };

  const draftInsumos = draft.filter((d) => d.item_type === 'insumo').length;
  const draftSummary = draft.length
    ? `${draft.length} ítem(s) · ${draft.length - draftInsumos} producto(s) · ${draftInsumos} insumo(s)`
    : 'Agrega con «Ver sugerencias» o el buscador';

  return (
    <div className="space-y-4">
      {message ? (
        <p className="rf-wh-note"><MdInfoOutline className="mt-0.5 shrink-0 text-lg" aria-hidden="true" />{message}</p>
      ) : null}

      {/* 1. Opciones */}
      <section className="rf-wh-card bg-white space-y-4">
        <WarehouseCardHead
          icon={MdTune}
          tone="blue"
          title="¿Qué vas a pedir?"
          sub="Elige el tipo y cómo sugerir; luego revisa la lista."
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-2">
            <span className="rf-wh-label">Tipo</span>
            <div className="rf-wh-seg grid-cols-2">
              {[
                ['non_transformed', 'No transformables'],
                ['insumos', 'Insumos'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSource(value)}
                  className={`rf-wh-seg__btn ${source === value ? (value === 'insumos' ? 'rf-wh-seg__btn--green' : 'rf-wh-seg__btn--violet') : ''}`}
                  aria-pressed={source === value}
                >
                  {label}
                </button>
              ))}
            </div>
            {source === 'insumos' ? (
              <select value={insumoClase} onChange={(e) => setInsumoClase(e.target.value)} className="input-field w-full">
                <option value="">Todos los insumos</option>
                <option value="directo">Insumos directos</option>
                <option value="doble">Insumos dobles</option>
              </select>
            ) : (
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="input-field w-full">
                <option value="">Todas las categorías</option>
                {categoryOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            <span className="rf-wh-label">Sugerir por</span>
            <label className={`rf-wh-option rf-wh-option--low ${origins.includes('stock') ? 'is-on' : ''}`}>
              <input type="checkbox" className="sr-only" checked={origins.includes('stock')} onChange={() => toggleOrigin('stock')} />
              <MdTrendingDown className="rf-wh-option__icon" aria-hidden="true" />
              <span>
                <b>Stock bajo</b>
                <span className="rf-wh-option__hint">En o bajo su mínimo, hasta su máximo.</span>
              </span>
              {origins.includes('stock') ? <MdCheckCircle className="ml-auto text-lg" aria-hidden="true" /> : null}
            </label>
            {source === 'insumos' ? (
              <label className={`rf-wh-option rf-wh-option--merma ${origins.includes('mermas') ? 'is-on' : ''}`}>
                <input type="checkbox" className="sr-only" checked={origins.includes('mermas')} onChange={() => toggleOrigin('mermas')} />
                <MdDeleteSweep className="rf-wh-option__icon" aria-hidden="true" />
                <span>
                  <b>Mermas</b>
                  <span className="rf-wh-option__hint">Lo que salió por merma en el kardex.</span>
                </span>
                {origins.includes('mermas') ? <MdCheckCircle className="ml-auto text-lg" aria-hidden="true" /> : null}
              </label>
            ) : null}
            {source === 'insumos' && origins.includes('mermas') ? (
              <div className="flex flex-wrap gap-2">
                <label className="text-xs font-semibold text-[var(--ui-muted)]">
                  Desde
                  <input type="date" className="input-field mt-1 py-1.5" value={desde} onChange={(e) => setDesde(e.target.value)} />
                </label>
                <label className="text-xs font-semibold text-[var(--ui-muted)]">
                  Hasta
                  <input type="date" className="input-field mt-1 py-1.5" value={hasta} onChange={(e) => setHasta(e.target.value)} />
                </label>
              </div>
            ) : null}
            <button type="button" className="rf-wh-btn rf-wh-btn--blue w-full sm:w-auto" disabled={busy} onClick={() => void suggest()}>
              <MdLightbulbOutline className="text-lg" aria-hidden="true" />
              {busy ? 'Buscando…' : 'Ver sugerencias'}
            </button>
          </div>

          <div className="relative space-y-2">
            <span className="rf-wh-label">Agregar a mano</span>
            <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-2">
              <MdSearch className="text-lg text-slate-400" />
              <input
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none"
                placeholder="Buscar producto o insumo…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {matches.length ? (
              <ul className="absolute left-0 right-0 z-20 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
                {matches.map((item) => (
                  <li key={item.product_id}>
                    <button type="button" onClick={() => addManual(item)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                      <MdAdd className="text-emerald-600" />
                      <span className="min-w-0 flex-1 truncate">{item.name}</span>
                      <WarehouseTypeChip itemType={item.item_type} />
                      <span className="text-xs text-slate-500 tabular-nums">{fmtQty(item.current_stock)} {item.unit}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : search.trim() ? (
              <p className="text-xs text-[var(--ui-muted)]">Sin resultados (o ya está en la lista).</p>
            ) : (
              <p className="text-xs text-[var(--ui-muted)]">Para lo que no salió en las sugerencias.</p>
            )}
          </div>
        </div>
      </section>

      {/* 2. Lista para pedir */}
      <section className="rf-wh-card rf-wh-card--flush bg-white">
        <div className="p-4">
          <WarehouseCardHead icon={MdChecklist} tone="amber" title={`Lista para pedir (${draft.length})`} sub={draftSummary}>
            {draft.length ? (
              <button type="button" className="btn-secondary text-sm" onClick={() => { setDraft([]); setEditingId(''); }}>Vaciar lista</button>
            ) : null}
            <button type="button" className="rf-wh-btn rf-wh-btn--green" disabled={busy || !draft.length} onClick={() => void generate()}>
              <MdTaskAlt className="text-lg" aria-hidden="true" /> Generar requerimiento
            </button>
          </WarehouseCardHead>
        </div>
        <div className="overflow-x-auto max-h-[50vh] overflow-y-auto">
          <table className="rf-wh-table min-w-[40rem]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="text-left">Producto</th>
                <th className="text-left">Tipo</th>
                <th className="text-left">Motivo</th>
                <th className="text-right">Stock</th>
                <th className="text-right">Pedir</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {draft.length === 0 ? (
                <tr>
                  <td colSpan={6} className="rf-wh-empty">
                    <MdPlaylistAdd className="rf-wh-empty__icon" aria-hidden="true" />
                    Usa «Ver sugerencias» o el buscador para agregar productos.
                  </td>
                </tr>
              ) : draft.map((row) => (
                <tr key={row.product_id}>
                  <td>
                    <span className="font-semibold">{row.name}</span>
                    {row.category_name ? <span className="block text-xs text-[var(--ui-muted)]">{row.category_name}</span> : null}
                  </td>
                  <td><WarehouseTypeChip itemType={row.item_type} /></td>
                  <td><WarehouseReasonChips reason={row.reason} /></td>
                  <td className="text-right tabular-nums">
                    {fmtQty(row.current_stock)} {row.unit}
                    <WarehouseStockBar current={row.current_stock} incoming={String(row.quantity || '').replace(',', '.')} />
                  </td>
                  <td className="text-right">
                    <span className="inline-flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        aria-label={`Cantidad de ${row.name}`}
                        className="input-field w-20 py-1.5 text-right font-bold"
                        value={row.quantity}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => updateQty(row.product_id, e.target.value)}
                      />
                      <span className="text-xs text-[var(--ui-muted)] w-8 text-left">{row.unit}</span>
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Quitar ${row.name}`}
                      onClick={() => removeRow(row.product_id)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <MdDeleteOutline className="text-lg" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Requerimiento generado */}
      <section className="rf-wh-card rf-wh-card--flush bg-white">
        <div className="p-4">
          <WarehouseCardHead
            icon={MdAssignment}
            tone={current ? 'green' : 'violet'}
            title="Requerimiento generado"
            sub={current
              ? `${formatDate(current.created_at)} · ${current.items.length} ítem(s) · pendiente de recibir`
              : 'Aparece aquí al generarlo; luego se recibe en Recepción.'}
          >
            {current ? (
              <>
                <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={downloadExcel}>
                  <FaFileExcel /> Excel
                </button>
                <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5" disabled={busy} onClick={modify}>
                  <MdEdit /> Modificar
                </button>
                <button
                  type="button"
                  className="btn-secondary text-sm inline-flex items-center gap-1.5 text-red-600 hover:bg-red-50"
                  disabled={busy}
                  onClick={() => void cancel()}
                >
                  <MdClose /> Cancelar
                </button>
                <button type="button" className="rf-wh-btn rf-wh-btn--blue" onClick={onGoToReception}>
                  Ir a Recepción <MdArrowForward aria-hidden="true" />
                </button>
              </>
            ) : null}
          </WarehouseCardHead>
        </div>
        <div className="overflow-x-auto max-h-[50vh] overflow-y-auto">
          <table className="rf-wh-table min-w-[30rem]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="text-left">Producto</th>
                <th className="text-left">Tipo</th>
                <th className="text-right">Stock actual</th>
                <th className="text-right">Cantidad a pedir</th>
              </tr>
            </thead>
            <tbody>
              {!current?.items?.length ? (
                <tr>
                  <td colSpan={4} className="rf-wh-empty">
                    <MdInventory2 className="rf-wh-empty__icon" aria-hidden="true" />
                    Todavía no hay un requerimiento generado.
                  </td>
                </tr>
              ) : current.items.map((it) => (
                <tr key={it.id}>
                  <td className="font-semibold">{it.product_name}</td>
                  <td><WarehouseTypeChip itemType={it.item_type} label={it.category_name || undefined} /></td>
                  <td className="text-right tabular-nums">{fmtQty(it.live_stock ?? it.current_stock)} {it.unit || ''}</td>
                  <td className="text-right">
                    <span className="rf-wh-chip rf-wh-chip--manual tabular-nums text-sm">{fmtQty(it.suggested_qty)} {it.unit || ''}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
