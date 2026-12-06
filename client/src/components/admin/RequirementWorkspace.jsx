import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { MdAdd, MdDeleteOutline, MdSearch } from 'react-icons/md';
import { FaFileExcel } from 'react-icons/fa';
import { api, formatDate } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isUnidadUm, insumoStockEnUnidades } from '../../utils/insumoUnidadMedida';
import { buildStyledInformeExcelHtml } from '../../utils/informeExcelHtml';
import { downloadExcelFile } from '../../utils/inventoryCuadreExport';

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
    if (current?.id && !window.confirm('Ya hay un requerimiento generado. ¿Reemplazarlo por esta lista?')) return;
    setBusy(true);
    setMessage('');
    try {
      await api.post('/inventory/requirements', { items: lines });
      setDraft([]);
      await loadCurrent();
      setMessage('Requerimiento generado. Puedes descargarlo, modificarlo o cancelarlo abajo, y luego recibirlo en Recepción.');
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

  return (
    <div className="space-y-4">
      <p className="text-sm text-[var(--ui-muted)]">
        Arma lo que vas a pedir. Luego recíbelo en{' '}
        <button type="button" className="font-semibold text-[var(--ui-accent,#185FA5)] hover:underline" onClick={onGoToReception}>
          Recepción
        </button>.
      </p>
      {message ? <p className="rounded-lg bg-sky-50 border border-sky-100 px-3 py-2 text-sm text-sky-800">{message}</p> : null}

      {/* 1. Opciones */}
      <section className="grid gap-4 rounded-xl border border-slate-100 bg-white p-4 shadow-sm lg:grid-cols-3">
        <div className="space-y-2">
          <p className="text-sm font-semibold rf-section-title">¿Qué pedir?</p>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            {[
              ['non_transformed', 'No transformables'],
              ['insumos', 'Insumos'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setSource(value)}
                className={`h-9 rounded-md text-xs font-semibold ${source === value ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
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
          <p className="text-sm font-semibold rf-section-title">Sugerir por</p>
          <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={origins.includes('stock')} onChange={() => toggleOrigin('stock')} />
            <span>
              <b>Stock bajo</b>
              <span className="block text-xs text-[var(--ui-muted)]">En o bajo su mínimo, hasta su máximo.</span>
            </span>
          </label>
          {source === 'insumos' ? (
            <label className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={origins.includes('mermas')} onChange={() => toggleOrigin('mermas')} />
              <span>
                <b>Mermas</b>
                <span className="block text-xs text-[var(--ui-muted)]">Lo que salió por merma en el kardex.</span>
              </span>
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
          <button type="button" className="btn-primary w-full sm:w-auto" disabled={busy} onClick={() => void suggest()}>
            {busy ? 'Buscando…' : 'Ver sugerencias'}
          </button>
        </div>

        <div className="relative space-y-2">
          <p className="text-sm font-semibold rf-section-title">Agregar a mano</p>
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
                    <span className="min-w-0 flex-1 truncate">
                      {item.name} <span className="text-xs text-slate-400">· {item.category_name}</span>
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">{fmtQty(item.current_stock)} {item.unit}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : search.trim() ? (
            <p className="text-xs text-[var(--ui-muted)]">Sin resultados (o ya está en la lista).</p>
          ) : null}
        </div>
      </section>

      {/* 2. Lista para pedir */}
      <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold rf-section-title">Lista para pedir ({draft.length})</h3>
          <div className="flex flex-wrap gap-2">
            {draft.length ? (
              <button type="button" className="btn-secondary text-sm" onClick={() => setDraft([])}>Vaciar lista</button>
            ) : null}
            <button type="button" className="btn-primary text-sm" disabled={busy || !draft.length} onClick={() => void generate()}>
              Generar requerimiento
            </button>
          </div>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[50vh] overflow-y-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead className="sticky top-0">
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left p-2.5 font-medium">Producto</th>
                <th className="text-left p-2.5 font-medium">Tipo</th>
                <th className="text-left p-2.5 font-medium">Motivo</th>
                <th className="text-right p-2.5 font-medium">Stock</th>
                <th className="text-right p-2.5 font-medium">Pedir</th>
                <th className="p-2.5 w-12" />
              </tr>
            </thead>
            <tbody>
              {draft.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-sm text-[var(--ui-muted)]">
                    Usa «Ver sugerencias» o el buscador para agregar productos.
                  </td>
                </tr>
              ) : draft.map((row) => (
                <tr key={row.product_id} className="border-b border-slate-100">
                  <td className="p-2.5 font-medium text-slate-700">{row.name}</td>
                  <td className="p-2.5 text-[var(--ui-muted)]">{row.category_name}</td>
                  <td className="p-2.5 text-[var(--ui-muted)]">{row.reason || '—'}</td>
                  <td className="p-2.5 text-right tabular-nums">{fmtQty(row.current_stock)} {row.unit}</td>
                  <td className="p-2.5 text-right">
                    <span className="inline-flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        aria-label={`Cantidad de ${row.name}`}
                        className="input-field w-20 py-1.5 text-right font-semibold"
                        value={row.quantity}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => updateQty(row.product_id, e.target.value)}
                      />
                      <span className="text-xs text-[var(--ui-muted)] w-8 text-left">{row.unit}</span>
                    </span>
                  </td>
                  <td className="p-2.5">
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
      <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold rf-section-title">Requerimiento generado</h3>
            {current ? (
              <p className="text-xs text-[var(--ui-muted)]">
                {formatDate(current.created_at)} · {current.items.length} ítem(s) · pendiente de recibir
              </p>
            ) : null}
          </div>
          {current ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={downloadExcel}>
                <FaFileExcel /> Excel
              </button>
              <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={modify}>Modificar</button>
              <button
                type="button"
                className="btn-secondary text-sm text-red-600 hover:bg-red-50"
                disabled={busy}
                onClick={() => void cancel()}
              >
                Cancelar
              </button>
              <button type="button" className="btn-primary text-sm" onClick={onGoToReception}>Ir a Recepción</button>
            </div>
          ) : null}
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[50vh] overflow-y-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="sticky top-0">
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left p-2.5 font-medium">Producto</th>
                <th className="text-left p-2.5 font-medium">Tipo</th>
                <th className="text-right p-2.5 font-medium">Stock actual</th>
                <th className="text-right p-2.5 font-medium">Cantidad a pedir</th>
              </tr>
            </thead>
            <tbody>
              {!current?.items?.length ? (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-sm text-[var(--ui-muted)]">Todavía no hay un requerimiento generado.</td>
                </tr>
              ) : current.items.map((it) => (
                <tr key={it.id} className="border-b border-slate-100">
                  <td className="p-2.5 font-medium text-slate-700">{it.product_name}</td>
                  <td className="p-2.5 text-[var(--ui-muted)]">{it.category_name || '—'}</td>
                  <td className="p-2.5 text-right tabular-nums">{fmtQty(it.live_stock ?? it.current_stock)} {it.unit || ''}</td>
                  <td className="p-2.5 text-right font-semibold tabular-nums">{fmtQty(it.suggested_qty)} {it.unit || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
