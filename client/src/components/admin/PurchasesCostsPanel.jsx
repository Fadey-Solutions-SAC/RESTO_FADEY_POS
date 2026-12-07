import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { MdShoppingCart, MdReceiptLong, MdPayments, MdTrendingUp, MdTrendingDown, MdStorefront } from 'react-icons/md';
import { FaFileExcel } from 'react-icons/fa';
import Modal from '../Modal';
import { api, formatCurrency } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { buildStyledInformeExcelHtml } from '../../utils/informeExcelHtml';
import { downloadExcelFile } from '../../utils/inventoryCuadreExport';
import { WarehouseCardHead, WarehouseTypeChip } from './WarehouseFlowUi';

const PERIODS = [
  ['7', 'Últimos 7 días'],
  ['30', 'Últimos 30 días'],
  ['90', 'Últimos 90 días'],
  ['month', 'Este mes'],
];

function dayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function periodRange(period) {
  const now = new Date();
  const to = dayKey(now);
  if (period === 'month') return { from: dayKey(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  const days = Number(period) || 30;
  return { from: dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1))), to };
}

function showDay(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

/** Alza ≥ 10 % en rojo, 5–10 % en ámbar, bajada en verde; cambios menores en gris. */
export function costChangeChipClass(pct) {
  if (pct >= 10) return 'rf-wh-chip--low';
  if (pct >= 5) return 'rf-wh-chip--merma';
  if (pct < 0) return 'rf-wh-chip--insumo';
  return 'rf-wh-chip--neutral';
}

function pctText(pct) {
  const n = Math.abs(Number(pct) || 0);
  return `${pct > 0 ? '▲' : '▼'} ${n.toLocaleString('es-PE', { maximumFractionDigits: 1 })}%`;
}

/**
 * Almacén → Proveedores → Compras y costos (Fase 4, punto 16):
 * compras del periodo por proveedor y productos cuyo costo de compra cambió.
 */
export default function PurchasesCostsPanel() {
  const { user } = useAuth();
  const [period, setPeriod] = useState('30');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [history, setHistory] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { from, to } = periodRange(period);
      const res = await api.get(`/inventory/purchases/report?from=${from}&to=${to}`);
      setData(res);
    } catch (err) {
      toast.error(err.message || 'No se pudo cargar el informe de compras');
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => { void load(); }, [load]);

  const openHistory = async (row) => {
    setHistory({ name: row.name, item_type: row.item_type, rows: null });
    try {
      const res = await api.get(`/inventory/purchases/cost-history/${encodeURIComponent(row.product_id)}`);
      setHistory({ name: row.name, item_type: row.item_type, rows: Array.isArray(res?.rows) ? res.rows : [] });
    } catch (err) {
      toast.error(err.message || 'No se pudo leer el historial');
      setHistory(null);
    }
  };

  const periodLabel = data ? `${showDay(data.from)} al ${showDay(data.to)}` : '';
  const usuario = user?.full_name || user?.username || '—';

  const exportSuppliers = () => {
    if (!data?.suppliers?.length) return;
    const html = buildStyledInformeExcelHtml({
      title: 'Compras por proveedor',
      sheetName: 'Compras',
      periodLabel,
      usuario,
      headers: [
        { label: 'Proveedor', width: 220 },
        { label: 'Comprado', width: 110 },
        { label: 'Participación', width: 100 },
        { label: 'Compras', width: 80 },
        { label: 'Debe hoy', width: 110 },
      ],
      rows: data.suppliers.map((s) => [
        { text: s.name },
        { text: formatCurrency(s.total) },
        { text: `${s.share}%` },
        { text: String(s.purchases) },
        { text: s.debt > 0 ? formatCurrency(s.debt) : '—' },
      ]),
      totalCells: [{ text: 'Total' }, { text: formatCurrency(data.total) }, { text: '100%' }, { text: String(data.purchases) }, { text: '' }],
    });
    downloadExcelFile(`compras-por-proveedor-${data.from}-${data.to}`, html);
  };

  const exportChanges = () => {
    if (!data?.cost_changes?.length) return;
    const html = buildStyledInformeExcelHtml({
      title: 'Cambios de costo de compra',
      sheetName: 'Costos',
      periodLabel,
      usuario,
      headers: [
        { label: 'Producto', width: 220 },
        { label: 'Costo anterior', width: 110 },
        { label: 'Costo actual', width: 110 },
        { label: 'Cambio', width: 80 },
        { label: 'Proveedor', width: 180 },
        { label: 'Fecha', width: 100 },
      ],
      rows: data.cost_changes.map((c) => [
        { text: c.name },
        { text: formatCurrency(c.before) },
        { text: formatCurrency(c.now) },
        { text: `${c.change_pct > 0 ? '+' : ''}${c.change_pct}%` },
        { text: c.supplier_name },
        { text: showDay(c.day) },
      ]),
    });
    downloadExcelFile(`cambios-de-costo-${data.from}-${data.to}`, html);
  };

  const vsPrev = data?.change_vs_previous;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[var(--ui-muted)]">{periodLabel ? `Compras del ${periodLabel}` : 'Compras del periodo'}</p>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input-field h-10 w-auto" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Periodo">
            {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={exportSuppliers} disabled={!data?.suppliers?.length}>
            <FaFileExcel /> Excel
          </button>
        </div>
      </div>

      {loading && !data ? (
        <p className="rf-wh-card bg-white text-sm text-[var(--ui-muted)]">Cargando compras…</p>
      ) : data ? (
        <>
          <div className="rf-wh-kpis">
            <div className="rf-wh-kpi rf-wh-kpi--blue">
              <MdShoppingCart className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Total comprado</p>
                <p className="rf-wh-kpi__value">{formatCurrency(data.total)}</p>
                {vsPrev != null ? (
                  <p className="text-xs font-semibold">{vsPrev > 0 ? '+' : ''}{vsPrev}% vs periodo anterior</p>
                ) : null}
              </div>
            </div>
            <div className="rf-wh-kpi rf-wh-kpi--violet">
              <MdReceiptLong className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Compras</p>
                <p className="rf-wh-kpi__value">{data.purchases}</p>
                <p className="text-xs font-semibold">{data.suppliers_count} proveedor(es)</p>
              </div>
            </div>
            <div className={`rf-wh-kpi ${data.period_debt > 0 ? 'rf-wh-kpi--amber' : 'rf-wh-kpi--green'}`}>
              <MdPayments className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Deuda del periodo</p>
                <p className="rf-wh-kpi__value">{formatCurrency(data.period_debt)}</p>
              </div>
            </div>
            <div className={`rf-wh-kpi ${data.rises_count > 0 ? 'rf-wh-kpi--red' : 'rf-wh-kpi--green'}`}>
              <MdTrendingUp className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Subieron de costo</p>
                <p className="rf-wh-kpi__value">{data.rises_count}</p>
                <p className="text-xs font-semibold">5% o más</p>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-start">
            <section className="rf-wh-card bg-white space-y-3">
              <WarehouseCardHead icon={MdStorefront} tone="blue" title="Compras por proveedor" sub="Monto, peso en el total y deuda de hoy" />
              {data.suppliers.length ? (
                <ul className="space-y-3">
                  {data.suppliers.map((s) => (
                    <li key={s.supplier_id || 'none'}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-semibold truncate">{s.name}</span>
                        <span className="font-bold tabular-nums">{formatCurrency(s.total)}</span>
                      </div>
                      <span className="rf-wh-bar rf-wh-bar--thick" aria-hidden="true">
                        <span className={`rf-wh-bar__fill ${s.supplier_id ? 'rf-wh-bar__fill--blue' : 'rf-wh-bar__fill--gray'}`} style={{ width: `${Math.max(2, Math.min(100, s.share))}%` }} />
                      </span>
                      <p className="mt-1 text-xs text-[var(--ui-muted)]">
                        {s.share}% · {s.purchases} compra(s)
                        {s.supplier_id ? (s.debt > 0 ? <> · <span className="font-semibold text-red-600">debe {formatCurrency(s.debt)}</span></> : ' · al día') : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rf-wh-empty !py-6">No hay compras en este periodo.</p>
              )}
            </section>

            <section className="rf-wh-card rf-wh-card--flush bg-white">
              <div className="p-4">
                <WarehouseCardHead icon={MdTrendingUp} tone="amber" title="Cambios de costo" sub="Última compra frente al costo anterior · clic para ver el historial">
                  <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={exportChanges} disabled={!data.cost_changes.length}>
                    <FaFileExcel /> Excel
                  </button>
                </WarehouseCardHead>
              </div>
              {data.cost_changes.length ? (
                <div className="overflow-x-auto">
                  <table className="rf-wh-table min-w-[34rem]">
                    <thead>
                      <tr>
                        <th className="text-left">Producto</th>
                        <th className="text-right">Antes</th>
                        <th className="text-right">Ahora</th>
                        <th className="text-left">Cambio</th>
                        <th className="text-left">Proveedor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.cost_changes.map((c) => (
                        <tr key={c.product_id} className="cursor-pointer hover:bg-slate-50" onClick={() => void openHistory(c)}>
                          <td className="p-2.5">
                            <button type="button" className="text-left font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); void openHistory(c); }}>
                              {c.name}
                            </button>
                            <span className="block text-xs text-[var(--ui-muted)]">{showDay(c.day)}</span>
                          </td>
                          <td className="p-2.5 text-right tabular-nums text-[var(--ui-muted)]">{formatCurrency(c.before)}</td>
                          <td className="p-2.5 text-right tabular-nums font-semibold">{formatCurrency(c.now)}</td>
                          <td className="p-2.5">
                            <span className={`rf-wh-chip ${costChangeChipClass(c.change_pct)}`}>
                              {c.change_pct > 0 ? <MdTrendingUp aria-hidden="true" /> : <MdTrendingDown aria-hidden="true" />}
                              {pctText(c.change_pct)}
                            </span>
                          </td>
                          <td className="p-2.5 text-[var(--ui-muted)]">{c.supplier_name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rf-wh-empty !py-6">Ningún costo cambió en este periodo.</p>
              )}
            </section>
          </div>
        </>
      ) : null}

      <Modal isOpen={Boolean(history)} onClose={() => setHistory(null)} title={history ? `Costos de ${history.name}` : ''} size="md">
        {history ? (
          history.rows == null ? (
            <p className="text-sm text-[var(--ui-muted)]">Cargando…</p>
          ) : history.rows.length ? (
            <div className="space-y-2">
              <WarehouseTypeChip itemType={history.item_type} />
              <div className="overflow-x-auto">
                <table className="rf-wh-table min-w-[28rem]">
                  <thead>
                    <tr>
                      <th className="text-left">Fecha</th>
                      <th className="text-right">Costo unit.</th>
                      <th className="text-left">Cambio</th>
                      <th className="text-right">Cantidad</th>
                      <th className="text-left">Proveedor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.rows.map((r, i) => {
                      const older = history.rows[i + 1];
                      const pct = older && older.unit_cost > 0 ? Math.round(((r.unit_cost - older.unit_cost) / older.unit_cost) * 1000) / 10 : 0;
                      return (
                        <tr key={`${r.day}-${i}`}>
                          <td className="p-2.5 whitespace-nowrap">{showDay(r.day)}</td>
                          <td className="p-2.5 text-right tabular-nums font-semibold">{formatCurrency(r.unit_cost)}</td>
                          <td className="p-2.5">
                            {Math.abs(pct) >= 0.5 ? <span className={`rf-wh-chip ${costChangeChipClass(pct)}`}>{pctText(pct)}</span> : <span className="text-xs text-[var(--ui-muted)]">—</span>}
                          </td>
                          <td className="p-2.5 text-right tabular-nums">
                            {r.quantity}
                            {r.presentation_name ? <span className="block text-xs text-[var(--ui-muted)]">{r.presentation_qty} × {r.presentation_name}</span> : null}
                          </td>
                          <td className="p-2.5 text-[var(--ui-muted)]">
                            {r.supplier_name}{r.document_number ? ` · ${r.document_number}` : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-[var(--ui-muted)]">Se muestran hasta las últimas 60 compras.</p>
            </div>
          ) : (
            <p className="text-sm text-[var(--ui-muted)]">Este producto todavía no tiene compras con costo.</p>
          )
        ) : null}
      </Modal>
    </div>
  );
}
