import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { MdEventBusy, MdWarning, MdSchedule, MdPayments, MdEvent } from 'react-icons/md';
import { FaFileExcel } from 'react-icons/fa';
import Modal from '../Modal';
import { api, formatCurrency, formatInsumoQty } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { buildStyledInformeExcelHtml } from '../../utils/informeExcelHtml';
import { downloadExcelFile } from '../../utils/inventoryCuadreExport';
import { WarehouseCardHead, WarehouseTypeChip } from './WarehouseFlowUi';

const FILTERS = [
  ['all', 'Todos'],
  ['expired', 'Vencidos'],
  ['d15', '15 días'],
  ['d30', '30 días'],
];

const KINDS = [
  ['all', 'Productos e insumos'],
  ['product', 'Solo productos'],
  ['insumo', 'Solo insumos'],
];

function showDay(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

/** Texto y color del estado de un lote. */
export function expirationStatusChip(lot) {
  const d = Number(lot.days_left);
  switch (lot.status) {
    case 'expired':
      return { cls: 'rf-wh-chip--low', text: `Vencido hace ${Math.abs(d)} d` };
    case 'd15':
      return { cls: 'rf-wh-chip--low', text: d === 0 ? 'Vence hoy' : `En ${d} día${d === 1 ? '' : 's'}` };
    case 'd30':
      return { cls: 'rf-wh-chip--merma', text: `En ${d} días` };
    case 'ok':
      return { cls: 'rf-wh-chip--insumo', text: `En ${d} días` };
    case 'disposed':
      return { cls: 'rf-wh-chip--neutral', text: 'Dado de baja' };
    default:
      return { cls: 'rf-wh-chip--neutral', text: 'Ya consumido' };
  }
}

/**
 * Control de Recursos → Vencimientos (Fase 4, punto 15): lotes con fecha de vencimiento,
 * avisos a 30 y 15 días y baja de lo vencido como merma.
 */
export default function ExpirationsPanel({ onGoToReception }) {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [kind, setKind] = useState('all');
  const [confirmLot, setConfirmLot] = useState(null);
  const [disposing, setDisposing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.get('/inventory/expirations'));
    } catch (err) {
      toast.error(err.message || 'No se pudieron cargar los vencimientos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const lots = useMemo(() => (data?.lots || []).filter((lot) => {
    if (kind !== 'all' && lot.item_kind !== kind) return false;
    if (filter === 'expired') return lot.status === 'expired';
    if (filter === 'd15') return lot.status === 'd15';
    if (filter === 'd30') return lot.status === 'd30' || lot.status === 'd15';
    return true;
  }), [data, filter, kind]);

  const dispose = async () => {
    if (!confirmLot || disposing) return;
    setDisposing(true);
    try {
      await api.post(`/inventory/expirations/${encodeURIComponent(confirmLot.id)}/dispose`, {});
      toast.success(`${confirmLot.name}: ${formatInsumoQty(confirmLot.remaining)} ${confirmLot.unit} dados de baja`);
      setConfirmLot(null);
      await load();
    } catch (err) {
      toast.error(err.message || 'No se pudo dar de baja el lote');
    } finally {
      setDisposing(false);
    }
  };

  const exportExcel = () => {
    if (!lots.length) return;
    const html = buildStyledInformeExcelHtml({
      title: 'Vencimientos',
      sheetName: 'Vencimientos',
      periodLabel: `Al ${showDay(data?.today)}`,
      usuario: user?.full_name || user?.username || '—',
      headers: [
        { label: 'Producto', width: 220 },
        { label: 'Lote', width: 100 },
        { label: 'Vence', width: 100 },
        { label: 'Estado', width: 130 },
        { label: 'Quedan', width: 100 },
        { label: 'Valor', width: 100 },
      ],
      rows: lots.map((lot) => [
        { text: lot.name },
        { text: lot.lot_code || '—' },
        { text: showDay(lot.expires_on) },
        { text: expirationStatusChip(lot).text },
        { text: `${formatInsumoQty(lot.remaining)} ${lot.unit}` },
        { text: lot.value > 0 ? formatCurrency(lot.value) : '—' },
      ]),
    });
    downloadExcelFile(`vencimientos-${data?.today || ''}`, html);
  };

  const s = data?.summary;

  return (
    <div className="space-y-4">
      {loading && !data ? (
        <p className="rf-wh-card bg-white text-sm text-[var(--ui-muted)]">Cargando vencimientos…</p>
      ) : data ? (
        <>
          <div className="rf-wh-kpis">
            <div className={`rf-wh-kpi ${s.expired > 0 ? 'rf-wh-kpi--red' : 'rf-wh-kpi--green'}`}>
              <MdEventBusy className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Vencidos</p>
                <p className="rf-wh-kpi__value">{s.expired}</p>
              </div>
            </div>
            <div className={`rf-wh-kpi ${s.within15 > 0 ? 'rf-wh-kpi--red' : 'rf-wh-kpi--green'}`}>
              <MdWarning className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Vencen en 15 días</p>
                <p className="rf-wh-kpi__value">{s.within15}</p>
              </div>
            </div>
            <div className={`rf-wh-kpi ${s.within30 > 0 ? 'rf-wh-kpi--amber' : 'rf-wh-kpi--green'}`}>
              <MdSchedule className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Vencen en 30 días</p>
                <p className="rf-wh-kpi__value">{s.within30}</p>
                <p className="text-xs font-semibold">entre 16 y 30 días</p>
              </div>
            </div>
            <div className="rf-wh-kpi rf-wh-kpi--violet">
              <MdPayments className="rf-wh-kpi__icon" aria-hidden="true" />
              <div>
                <p className="rf-wh-kpi__label">Valor en riesgo</p>
                <p className="rf-wh-kpi__value">{formatCurrency(s.value_at_risk)}</p>
              </div>
            </div>
          </div>

          <section className="rf-wh-card rf-wh-card--flush bg-white">
            <div className="p-4">
              <WarehouseCardHead
                icon={MdEvent}
                tone="amber"
                title="Lotes por fecha de vencimiento"
                sub="Lo que queda se estima suponiendo que se usa primero lo más antiguo"
              >
                <select className="input-field h-10 w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tipo">
                  {KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={exportExcel} disabled={!lots.length}>
                  <FaFileExcel /> Excel
                </button>
              </WarehouseCardHead>
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
                {FILTERS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={filter === value ? 'btn-primary text-sm !py-1.5' : 'btn-secondary text-sm !py-1.5'}
                    onClick={() => setFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {lots.length ? (
              <div className="overflow-x-auto">
                <table className="rf-wh-table min-w-[48rem]">
                  <thead>
                    <tr>
                      <th className="text-left">Producto</th>
                      <th className="text-left">Lote</th>
                      <th className="text-left">Vence</th>
                      <th className="text-left">Estado</th>
                      <th className="text-right">Quedan</th>
                      <th className="text-right">Valor</th>
                      <th className="w-32" />
                    </tr>
                  </thead>
                  <tbody>
                    {lots.map((lot) => {
                      const chip = expirationStatusChip(lot);
                      const faded = lot.status === 'consumed' || lot.status === 'disposed';
                      return (
                        <tr key={lot.id} className={faded ? 'opacity-60' : ''}>
                          <td className="p-2.5">
                            <span className="font-semibold">{lot.name}</span>
                            <span className="block mt-0.5"><WarehouseTypeChip itemType={lot.item_kind === 'insumo' ? 'insumo' : 'product'} /></span>
                          </td>
                          <td className="p-2.5 text-[var(--ui-muted)]">{lot.lot_code || '—'}</td>
                          <td className="p-2.5 tabular-nums whitespace-nowrap">{showDay(lot.expires_on)}</td>
                          <td className="p-2.5"><span className={`rf-wh-chip ${chip.cls}`}>{chip.text}</span></td>
                          <td className="p-2.5 text-right tabular-nums whitespace-nowrap">
                            {lot.remaining > 0 ? `${formatInsumoQty(lot.remaining)} ${lot.unit}` : '0'}
                            <span className="block text-xs text-[var(--ui-muted)]">de {formatInsumoQty(lot.received_qty)}</span>
                          </td>
                          <td className="p-2.5 text-right tabular-nums">{lot.value > 0 ? formatCurrency(lot.value) : '—'}</td>
                          <td className="p-2.5 text-right">
                            {lot.status === 'expired' && lot.remaining > 0 ? (
                              <button type="button" className="btn-secondary text-sm !py-1.5 text-red-700 whitespace-nowrap" onClick={() => setConfirmLot(lot)}>
                                Dar de baja
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rf-wh-empty !py-8 space-y-3">
                <p>{data.lots.length ? 'Ningún lote en este filtro.' : 'Todavía no hay compras con fecha de vencimiento.'}</p>
                {!data.lots.length && onGoToReception ? (
                  <button type="button" className="btn-secondary text-sm" onClick={onGoToReception}>
                    Anotar vencimientos en Recepción
                  </button>
                ) : null}
              </div>
            )}
          </section>
        </>
      ) : null}

      <Modal
        isOpen={!!confirmLot}
        onClose={() => { if (!disposing) setConfirmLot(null); }}
        title="Dar de baja lote vencido"
        size="sm"
      >
        {confirmLot ? (
          <div className="space-y-4">
            <p className="text-sm">
              Sale del stock <strong>{formatInsumoQty(confirmLot.remaining)} {confirmLot.unit}</strong> de <strong>{confirmLot.name}</strong>
              {confirmLot.lot_code ? ` (lote ${confirmLot.lot_code})` : ''}, vencido el {showDay(confirmLot.expires_on)}.
              Queda registrado como merma por vencimiento.
            </p>
            <p className="text-sm text-[var(--ui-muted)]">Valor: {formatCurrency(confirmLot.value)}</p>
            <div className="flex gap-3">
              <button type="button" className="btn-secondary flex-1" disabled={disposing} onClick={() => setConfirmLot(null)}>
                Cancelar
              </button>
              <button type="button" className="btn-primary flex-1 !bg-red-600 hover:!bg-red-700" disabled={disposing} onClick={() => void dispose()}>
                {disposing ? 'Dando de baja…' : 'Dar de baja'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

/**
 * Aviso corto de vencimientos (Escritorio y Recepción). No muestra nada si no hay vencidos
 * ni lotes que venzan en 15 días, o si el usuario no tiene el submódulo.
 */
export function ExpirationsAlert({ onOpen, className = '' }) {
  const { user } = useAuth();
  const [summary, setSummary] = useState(null);
  const allowed = user?.role === 'admin' && user?.sub_permissions?.almacen?.vencimientos !== false;

  useEffect(() => {
    if (!allowed) return undefined;
    let alive = true;
    api.get('/inventory/expirations?summary=1')
      .then((res) => { if (alive) setSummary(res?.summary || null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [allowed]);

  if (!allowed || !summary) return null;
  const { expired = 0, within15 = 0 } = summary;
  if (expired + within15 <= 0) return null;
  const parts = [];
  if (expired > 0) parts.push(`${expired} vencido${expired === 1 ? '' : 's'}`);
  if (within15 > 0) parts.push(`${within15} vence${within15 === 1 ? '' : 'n'} en 15 días`);
  return (
    <div className={`rf-wh-note rf-wh-note--amber flex flex-wrap items-center gap-2 ${className}`} role="status">
      <MdWarning className="text-lg shrink-0" aria-hidden="true" />
      <span className="font-semibold">{parts.join(' y ')}</span>
      {onOpen ? (
        <button type="button" className="ml-auto text-sm font-semibold underline" onClick={onOpen}>
          Ver vencimientos
        </button>
      ) : null}
    </div>
  );
}
