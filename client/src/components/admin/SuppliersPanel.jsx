import { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { MdAdd, MdEdit, MdSearch, MdReceiptLong, MdPayments, MdToggleOn, MdToggleOff } from 'react-icons/md';
import { FaFileExcel, FaWhatsapp } from 'react-icons/fa';
import Modal from '../Modal';
import PurchasesCostsPanel from './PurchasesCostsPanel';
import { api, formatCurrency, formatDate } from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { buildStyledInformeExcelHtml } from '../../utils/informeExcelHtml';
import { downloadExcelFile } from '../../utils/inventoryCuadreExport';

const EMPTY_FORM = {
  name: '',
  legal_name: '',
  tax_id: '',
  contact_name: '',
  phone: '',
  email: '',
  address: '',
  payment_term: 'CONTADO',
  credit_days: '',
  notes: '',
};

const PAY_METHODS = [
  ['cash', 'Efectivo (sale de caja)'],
  ['transfer', 'Transferencia'],
  ['yape', 'Yape'],
  ['plin', 'Plin'],
  ['card', 'Tarjeta'],
  ['other', 'Otro'],
];

function termLabel(row) {
  if (row.payment_term === 'CREDITO') return `Crédito${row.credit_days ? ` · ${row.credit_days} días` : ''}`;
  return 'Contado';
}

function whatsappUrl(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 9) return '';
  return `https://wa.me/${digits.length === 9 ? `51${digits}` : digits}`;
}

function dueText(row) {
  if (row.due_in == null) return `${row.days} d`;
  if (row.due_in < 0) return `Vencida hace ${Math.abs(row.due_in)} d`;
  if (row.due_in === 0) return 'Vence hoy';
  return `Vence en ${row.due_in} d`;
}

/**
 * Proveedores (mismo funcionamiento que Punto Fadey, adaptado a Resto):
 * alta con RUC y padrón, condición de pago (contado o crédito con días), lista con compras y deuda,
 * historial de compras por proveedor y «Pago pendiente» para pagar saldos (el efectivo sale de la caja).
 */
export default function SuppliersPanel({ onGoToReception }) {
  const { user } = useAuth();
  const [tab, setTab] = useState('lista');
  const [rows, setRows] = useState([]);
  const [payables, setPayables] = useState(null);
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [padronLoading, setPadronLoading] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailRows, setDetailRows] = useState([]);
  const [payTarget, setPayTarget] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('transfer');
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    const [list, pay] = await Promise.all([
      api.get(`/inventory/suppliers${showInactive ? '?all=1' : ''}`),
      api.get('/inventory/payables'),
    ]);
    setRows(Array.isArray(list) ? list : []);
    setPayables(pay || null);
  }, [showInactive]);

  useEffect(() => {
    load().catch((err) => toast.error(err.message || 'No se pudo cargar proveedores'));
  }, [load]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((r) => `${r.name} ${r.legal_name || ''} ${r.tax_id || ''} ${r.contact_name || ''}`.toLowerCase().includes(term));
  }, [rows, query]);

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const openNew = () => {
    setEditingId('');
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      name: row.name || '',
      legal_name: row.legal_name || '',
      tax_id: row.tax_id || '',
      contact_name: row.contact_name || '',
      phone: row.phone || '',
      email: row.email || '',
      address: row.address || '',
      payment_term: row.payment_term === 'CREDITO' ? 'CREDITO' : 'CONTADO',
      credit_days: row.credit_days ? String(row.credit_days) : '',
      notes: row.notes || '',
    });
    setFormOpen(true);
  };

  const lookupPadron = async () => {
    const num = String(form.tax_id || '').replace(/\D/g, '');
    if (num.length !== 11 && num.length !== 8) {
      toast.error('Escribe un RUC de 11 dígitos (o DNI de 8)');
      return;
    }
    setPadronLoading(true);
    try {
      const docType = num.length === 11 ? '6' : '1';
      const data = await api.get(`/admin-modules/consulta-padron?doc_type=${docType}&numero=${num}`);
      const nombre = String(data?.nombre || '').trim();
      if (!nombre) {
        toast.error('No se recibió el nombre del padrón');
        return;
      }
      setForm((prev) => ({
        ...prev,
        tax_id: num,
        legal_name: nombre,
        name: prev.name || nombre,
        address: String(data?.direccion || '').trim() || prev.address,
      }));
      toast.success('Datos obtenidos del padrón');
    } catch (err) {
      toast.error(err.message || 'No se pudo consultar el padrón');
    } finally {
      setPadronLoading(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) await api.put(`/inventory/suppliers/${editingId}`, form);
      else await api.post('/inventory/suppliers', form);
      toast.success(`Proveedor ${form.name} guardado`);
      setFormOpen(false);
      await load();
    } catch (err) {
      toast.error(err.message || 'No se pudo guardar');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (row) => {
    const active = Number(row.is_active ?? 1) === 1;
    if (active && row.debt > 0 && !window.confirm(`${row.name} tiene saldo por pagar (${formatCurrency(row.debt)}). ¿Desactivarlo igual?`)) return;
    try {
      await api.put(`/inventory/suppliers/${row.id}`, { is_active: !active });
      toast.success(active ? 'Proveedor desactivado' : 'Proveedor activado');
      await load();
    } catch (err) {
      toast.error(err.message || 'No se pudo cambiar el estado');
    }
  };

  const openDetail = async (row) => {
    setDetail(row);
    setDetailRows([]);
    try {
      const list = await api.get(`/inventory/suppliers/${row.id}/purchases`);
      setDetailRows(Array.isArray(list) ? list : []);
    } catch (err) {
      toast.error(err.message || 'No se pudo cargar las compras');
    }
  };

  const openPay = (purchase, supplierName) => {
    setPayTarget({ ...purchase, supplier_name: purchase.supplier_name || supplierName });
    setPayAmount(String(purchase.debt));
    setPayMethod('transfer');
  };

  const confirmPay = async () => {
    if (!payTarget) return;
    setPaying(true);
    try {
      const result = await api.post(`/inventory/payables/${payTarget.id}/pay`, { amount: payAmount, method: payMethod });
      toast.success(result.debt > 0 ? `Pago registrado · queda ${formatCurrency(result.debt)}` : 'Compra pagada');
      if (result.no_open_register) toast('No hay caja abierta: el pago en efectivo no se registró como egreso de caja.', { icon: '⚠️' });
      setPayTarget(null);
      await load();
      if (detail) await openDetail(detail);
    } catch (err) {
      toast.error(err.message || 'No se pudo registrar el pago');
    } finally {
      setPaying(false);
    }
  };

  const downloadExcel = () => {
    const html = buildStyledInformeExcelHtml({
      title: 'Proveedores',
      sheetName: 'Proveedores',
      periodLabel: formatDate(new Date().toISOString()),
      usuario: user?.full_name || user?.username || '—',
      headers: [
        { label: 'Nombre comercial', width: 200 },
        { label: 'Razón social', width: 220 },
        { label: 'RUC', width: 110 },
        { label: 'Pago', width: 120 },
        { label: 'Contacto', width: 140 },
        { label: 'Teléfono', width: 100 },
        { label: 'Correo', width: 160 },
        { label: 'Comprado', width: 100 },
        { label: 'Por pagar', width: 100 },
        { label: 'Estado', width: 80 },
      ],
      rows: filtered.map((r) => [
        { text: r.name },
        { text: r.legal_name || '' },
        { text: r.tax_id || '' },
        { text: termLabel(r) },
        { text: r.contact_name || '' },
        { text: r.phone || '' },
        { text: r.email || '' },
        { text: formatCurrency(r.total_purchased), align: 'right' },
        { text: formatCurrency(r.debt), align: 'right' },
        { text: Number(r.is_active ?? 1) === 1 ? 'Activo' : 'Inactivo' },
      ]),
    });
    downloadExcelFile(`proveedores-${new Date().toISOString().slice(0, 10)}`, html);
  };

  const totalDebt = Number(payables?.total_debt || 0);
  const maxDebt = Math.max(1, ...(payables?.suppliers || []).map((s) => s.debt));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab('lista')}
            className={`h-9 rounded-md px-4 text-xs font-semibold ${tab === 'lista' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
          >
            Proveedores ({rows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('pendiente')}
            className={`h-9 rounded-md px-4 text-xs font-semibold ${tab === 'pendiente' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
          >
            Pago pendiente{totalDebt > 0 ? ` · ${formatCurrency(totalDebt)}` : ''}
          </button>
          <button
            type="button"
            onClick={() => setTab('compras')}
            className={`h-9 rounded-md px-4 text-xs font-semibold ${tab === 'compras' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}
          >
            Compras y costos
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary text-sm" onClick={onGoToReception}>Registrar compra</button>
          <button type="button" className="btn-primary text-sm inline-flex items-center gap-1" onClick={openNew}>
            <MdAdd className="text-lg" /> Nuevo proveedor
          </button>
        </div>
      </div>

      {tab === 'lista' ? (
        <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-2 w-64 max-w-full">
                <MdSearch className="text-lg text-slate-400" />
                <input
                  className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none"
                  placeholder="Buscar proveedor o RUC…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-[var(--ui-muted)]">
                <input type="checkbox" className="h-4 w-4" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                Ver inactivos
              </label>
            </div>
            <button type="button" className="btn-secondary text-sm inline-flex items-center gap-1.5 text-emerald-700" onClick={downloadExcel} disabled={!filtered.length}>
              <FaFileExcel /> Excel
            </button>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left p-2.5 font-medium">Proveedor</th>
                  <th className="text-left p-2.5 font-medium">RUC</th>
                  <th className="text-left p-2.5 font-medium">Pago</th>
                  <th className="text-left p-2.5 font-medium">Contacto</th>
                  <th className="text-right p-2.5 font-medium">Comprado</th>
                  <th className="text-right p-2.5 font-medium">Por pagar</th>
                  <th className="text-right p-2.5 font-medium w-40">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-sm text-[var(--ui-muted)]">
                      {rows.length ? 'Sin resultados.' : 'Todavía no hay proveedores. Usa «Nuevo proveedor».'}
                    </td>
                  </tr>
                ) : filtered.map((r) => {
                  const active = Number(r.is_active ?? 1) === 1;
                  const wa = whatsappUrl(r.phone);
                  return (
                    <tr key={r.id} className={`border-b border-slate-100 ${active ? '' : 'opacity-50'}`}>
                      <td className="p-2.5">
                        <p className="font-semibold text-slate-800">{r.name}</p>
                        {r.legal_name && r.legal_name !== r.name ? <p className="text-xs text-[var(--ui-muted)]">{r.legal_name}</p> : null}
                        {!active ? <span className="text-[10px] font-semibold uppercase text-slate-500">Inactivo</span> : null}
                      </td>
                      <td className="p-2.5 tabular-nums">{r.tax_id || '—'}</td>
                      <td className="p-2.5">
                        <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${r.payment_term === 'CREDITO' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>
                          {termLabel(r)}
                        </span>
                      </td>
                      <td className="p-2.5">
                        <p>{r.contact_name || '—'}</p>
                        {r.phone ? (
                          <p className="text-xs text-[var(--ui-muted)] flex items-center gap-1">
                            {r.phone}
                            {wa ? (
                              <a href={wa} target="_blank" rel="noreferrer" className="text-emerald-600" aria-label={`WhatsApp de ${r.name}`}>
                                <FaWhatsapp />
                              </a>
                            ) : null}
                          </p>
                        ) : null}
                      </td>
                      <td className="p-2.5 text-right tabular-nums">
                        {formatCurrency(r.total_purchased)}
                        <span className="block text-xs text-[var(--ui-muted)]">{r.purchases_count} compra(s)</span>
                      </td>
                      <td className={`p-2.5 text-right tabular-nums font-semibold ${r.debt > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                        {formatCurrency(r.debt)}
                      </td>
                      <td className="p-2.5">
                        <div className="flex justify-end gap-1">
                          <button type="button" title="Compras y pagos" aria-label={`Compras de ${r.name}`} onClick={() => void openDetail(r)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
                            <MdReceiptLong className="text-lg" />
                          </button>
                          <button type="button" title="Editar" aria-label={`Editar ${r.name}`} onClick={() => openEdit(r)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
                            <MdEdit className="text-lg" />
                          </button>
                          <button
                            type="button"
                            title={active ? 'Desactivar' : 'Activar'}
                            aria-label={`${active ? 'Desactivar' : 'Activar'} ${r.name}`}
                            onClick={() => void toggleActive(r)}
                            className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 ${active ? 'text-emerald-600' : 'text-slate-400'}`}
                          >
                            {active ? <MdToggleOn className="text-2xl" /> : <MdToggleOff className="text-2xl" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : tab === 'compras' ? (
        <PurchasesCostsPanel />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-gradient-to-br from-red-500 to-rose-600 p-4 text-white shadow-sm">
              <p className="text-sm text-white/80">Total por pagar</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(totalDebt)}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
              <p className="text-sm text-amber-800">Vencido (según días de crédito)</p>
              <p className="text-2xl font-bold text-amber-700 tabular-nums">{formatCurrency(payables?.overdue || 0)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-sm text-[var(--ui-muted)]">Compras con saldo</p>
              <p className="text-2xl font-bold text-slate-800">{payables?.payables?.length || 0}</p>
            </div>
          </div>

          {payables?.suppliers?.length ? (
            <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
              <h3 className="font-bold rf-section-title">Deuda por proveedor</h3>
              <div className="mt-3 space-y-2.5">
                {payables.suppliers.map((s) => (
                  <div key={s.supplier_id || s.name} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2 text-sm">
                    <span className="truncate font-medium text-slate-700">{s.name}</span>
                    <span className="h-3 overflow-hidden rounded-full bg-slate-100">
                      <span className="block h-3 rounded-full bg-red-500" style={{ width: `${Math.max(4, (s.debt / maxDebt) * 100)}%` }} />
                    </span>
                    <span className="whitespace-nowrap text-right">
                      <b className="tabular-nums text-red-600">{formatCurrency(s.debt)}</b>
                      <span className="ml-1 text-xs text-[var(--ui-muted)]">
                        {s.count} compra{s.count === 1 ? '' : 's'}{s.overdue > 0 ? ` · vencido ${formatCurrency(s.overdue)}` : ''}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm space-y-3">
            <h3 className="font-bold rf-section-title">Compras con pago pendiente</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-left p-2.5 font-medium">Fecha</th>
                    <th className="text-left p-2.5 font-medium">Proveedor</th>
                    <th className="text-left p-2.5 font-medium">Documento</th>
                    <th className="text-right p-2.5 font-medium">Total</th>
                    <th className="text-right p-2.5 font-medium">Pagado</th>
                    <th className="text-right p-2.5 font-medium">Saldo</th>
                    <th className="p-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {!payables?.payables?.length ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-sm text-[var(--ui-muted)]">✓ No debes nada a proveedores.</td>
                    </tr>
                  ) : payables.payables.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100">
                      <td className="p-2.5 whitespace-nowrap">
                        {formatDate(p.received_at)}
                        <span className={`block text-xs ${p.due_in != null && p.due_in < 0 ? 'font-semibold text-red-600' : 'text-[var(--ui-muted)]'}`}>{dueText(p)}</span>
                      </td>
                      <td className="p-2.5 font-medium text-slate-800">{p.supplier_name}</td>
                      <td className="p-2.5">{p.document_number || '—'}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatCurrency(p.total_amount)}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatCurrency(p.paid_amount)}</td>
                      <td className="p-2.5 text-right tabular-nums font-semibold text-red-600">{formatCurrency(p.debt)}</td>
                      <td className="p-2.5 text-right">
                        <button type="button" className="btn-primary text-xs inline-flex items-center gap-1" onClick={() => openPay(p)}>
                          <MdPayments /> Pagar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Alta y edición */}
      <Modal isOpen={formOpen} onClose={() => setFormOpen(false)} title={editingId ? 'Editar proveedor' : 'Nuevo proveedor'} size="lg">
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            RUC
            <span className="mt-1 flex gap-2">
              <input inputMode="numeric" className="input-field" value={form.tax_id} onChange={set('tax_id')} placeholder="Ej. 20100055237" />
              <button type="button" className="btn-secondary text-sm whitespace-nowrap" disabled={padronLoading} onClick={() => void lookupPadron()}>
                {padronLoading ? '…' : 'Padrón'}
              </button>
            </span>
            <span className="mt-0.5 block text-xs font-normal text-[var(--ui-muted)]">Pulsa Padrón para traer razón social y dirección.</span>
          </label>
          <label className="block text-sm font-medium">
            Nombre comercial *
            <input required className="input-field mt-1" value={form.name} onChange={set('name')} placeholder="Ej. Distribuidora Lima Norte" />
          </label>
          <label className="block text-sm font-medium sm:col-span-2">
            Razón social
            <input className="input-field mt-1" value={form.legal_name} onChange={set('legal_name')} />
          </label>
          <label className="block text-sm font-medium">
            Condición de pago
            <select className="input-field mt-1" value={form.payment_term} onChange={set('payment_term')}>
              <option value="CONTADO">Contado</option>
              <option value="CREDITO">Crédito</option>
            </select>
            <span className="mt-0.5 block text-xs font-normal text-[var(--ui-muted)]">
              Crédito: en Recepción la compra queda en «Pago pendiente» por defecto.
            </span>
          </label>
          {form.payment_term === 'CREDITO' ? (
            <label className="block text-sm font-medium">
              Días de crédito
              <input inputMode="numeric" className="input-field mt-1" value={form.credit_days} onChange={set('credit_days')} placeholder="Ej. 30" />
            </label>
          ) : <div className="hidden sm:block" />}
          <label className="block text-sm font-medium">
            Contacto
            <input className="input-field mt-1" value={form.contact_name} onChange={set('contact_name')} placeholder="Ej. Juan Pérez (vendedor)" />
          </label>
          <label className="block text-sm font-medium">
            Teléfono
            <input inputMode="tel" className="input-field mt-1" value={form.phone} onChange={set('phone')} placeholder="Ej. 987 654 321" />
          </label>
          <label className="block text-sm font-medium">
            Correo
            <input type="email" className="input-field mt-1" value={form.email} onChange={set('email')} />
          </label>
          <label className="block text-sm font-medium">
            Dirección
            <input className="input-field mt-1" value={form.address} onChange={set('address')} />
          </label>
          <label className="block text-sm font-medium sm:col-span-2">
            Notas
            <input className="input-field mt-1" value={form.notes} onChange={set('notes')} placeholder="Días de reparto, cuenta bancaria, etc." />
          </label>
          <div className="flex gap-3 sm:col-span-2 pt-1">
            <button type="button" className="btn-secondary flex-1" onClick={() => setFormOpen(false)}>Cancelar</button>
            <button type="submit" className="btn-primary flex-1" disabled={saving}>{saving ? 'Guardando…' : 'Guardar proveedor'}</button>
          </div>
        </form>
      </Modal>

      {/* Compras del proveedor */}
      <Modal isOpen={Boolean(detail)} onClose={() => setDetail(null)} title={detail ? `Compras · ${detail.name}` : ''} size="xl">
        {detail ? (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-3 text-sm">
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[var(--ui-muted)]">Comprado</p>
                <p className="text-lg font-bold tabular-nums">{formatCurrency(detail.total_purchased)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[var(--ui-muted)]">Por pagar</p>
                <p className={`text-lg font-bold tabular-nums ${detail.debt > 0 ? 'text-red-600' : ''}`}>{formatCurrency(detail.debt)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-[var(--ui-muted)]">Condición</p>
                <p className="text-lg font-bold">{termLabel(detail)}</p>
              </div>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[55vh] overflow-y-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="sticky top-0">
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-left p-2.5 font-medium">Fecha</th>
                    <th className="text-left p-2.5 font-medium">Documento</th>
                    <th className="text-right p-2.5 font-medium">Total</th>
                    <th className="text-left p-2.5 font-medium">Pagos</th>
                    <th className="text-right p-2.5 font-medium">Saldo</th>
                    <th className="p-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {detailRows.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center text-[var(--ui-muted)]">Sin compras registradas con este proveedor.</td></tr>
                  ) : detailRows.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100 align-top">
                      <td className="p-2.5 whitespace-nowrap">
                        {formatDate(p.received_at)}
                        <span className="block text-xs text-[var(--ui-muted)]">{p.items} producto(s)</span>
                      </td>
                      <td className="p-2.5">{p.document_number || '—'}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatCurrency(p.total_amount)}</td>
                      <td className="p-2.5 text-xs">
                        {p.payments.length ? p.payments.map((pay, i) => (
                          <p key={i}>{formatDate(pay.created_at)} · {pay.method_label} · <b>{formatCurrency(pay.amount)}</b></p>
                        )) : <span className="text-[var(--ui-muted)]">Sin pagos</span>}
                      </td>
                      <td className={`p-2.5 text-right tabular-nums font-semibold ${p.debt > 0 ? 'text-red-600' : 'text-slate-400'}`}>{formatCurrency(p.debt)}</td>
                      <td className="p-2.5 text-right">
                        {p.debt > 0 ? (
                          <button type="button" className="btn-primary text-xs" onClick={() => openPay(p, detail.name)}>Pagar</button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Pagar saldo */}
      <Modal isOpen={Boolean(payTarget)} onClose={() => setPayTarget(null)} title="Pagar a proveedor" size="sm">
        {payTarget ? (
          <div className="space-y-3">
            <p className="text-sm">
              <b>{payTarget.supplier_name || 'Proveedor'}</b>
              {payTarget.document_number ? ` · ${payTarget.document_number}` : ''}
              <span className="block text-[var(--ui-muted)]">Saldo: <b className="text-red-600">{formatCurrency(payTarget.debt)}</b></span>
            </p>
            <label className="block text-sm font-medium">
              Monto
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                className="input-field mt-1 text-right tabular-nums"
                value={payAmount}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </label>
            <label className="block text-sm font-medium">
              Medio de pago
              <select className="input-field mt-1" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                {PAY_METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <p className="text-xs text-[var(--ui-muted)]">
              {payMethod === 'cash' ? 'Sale como egreso de la caja abierta.' : 'No mueve el efectivo de la caja.'}
            </p>
            <div className="flex gap-3">
              <button type="button" className="btn-secondary flex-1" onClick={() => setPayTarget(null)}>Cancelar</button>
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={paying || !(Number(payAmount) > 0) || Number(payAmount) - payTarget.debt > 0.004}
                onClick={() => void confirmPay()}
              >
                {paying ? 'Registrando…' : 'Registrar pago'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
