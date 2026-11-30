import { useEffect, useMemo, useState } from 'react';
import { MdAdd, MdClose, MdReceipt, MdSearch } from 'react-icons/md';
import toast from 'react-hot-toast';
import Modal from '../Modal';
import { api, formatCurrency, PAYMENT_METHODS } from '../../utils/api';
import { openWhatsappWindowForCheckout, sendCheckoutWhatsapp, whatsappResultMessage } from '../../utils/billingDocumentActions';

/**
 * Salida de habitación con la misma estética que «COBRAR MESA» de Caja.
 * El adelanto de la reserva entra como una línea de pago más: la venta y el comprobante salen por el total.
 */
const PAY_METHODS = ['efectivo', 'yape', 'plin', 'tarjeta'];
const MULTI = '__multi__';

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function num(raw) {
  return round2(parseFloat(String(raw ?? '').replace(',', '.')) || 0);
}

/** Igual que Caja: decena siguiente y el siguiente billete. 43 → 50 y 100. */
function suggestCashAmounts(total) {
  const t = Math.max(0, Number(total) || 0);
  const first = Math.floor(t / 10) * 10 + 10;
  const bill = [20, 50, 100, 200].find((b) => b > first);
  return [first, bill ?? (Math.floor(first / 100) * 100 + 100)];
}

/** Igual que en Caja: cada tipo trae su documento (0 sin doc, 1 DNI, 6 RUC). */
const COMPROBANTE_TYPES = [
  { id: 'nota_venta', label: 'Nota de venta', customerDocType: '0' },
  { id: 'boleta', label: 'Boleta', customerDocType: '1' },
  { id: 'factura', label: 'Factura', customerDocType: '6' },
];

/** Número del huésped si coincide con el documento pedido: DNI de 8 dígitos o RUC de 11. */
function guestDocFor(room, customerDocType) {
  const num = String(room?.guest_doc_number || '').replace(/\D/g, '');
  if (customerDocType === '1') return num.length === 8 ? num : '';
  if (customerDocType === '6') return num.length === 11 ? num : '';
  return '';
}

/** Conserva el número escrito solo si tiene el largo del documento elegido. */
function docFits(raw, customerDocType) {
  const num = String(raw || '').replace(/\D/g, '');
  if (customerDocType === '1') return num.length === 8 ? num : '';
  if (customerDocType === '6') return num.length === 11 ? num : '';
  return '';
}

function billingFromGuest(room) {
  const docType = String(room?.guest_doc_type || '').toUpperCase();
  const docNumber = String(room?.guest_doc_number || '').replace(/\s/g, '');
  const isRuc = docType === 'RUC' || /^\d{11}$/.test(docNumber);
  const isDni = docType === 'DNI' && /^\d{8}$/.test(docNumber);
  return {
    enabled: false,
    doc_type: isRuc ? 'factura' : 'boleta',
    customer_doc_type: isRuc ? '6' : isDni ? '1' : '0',
    customer_doc_number: isRuc || isDni ? docNumber : '',
    customer_name: String(room?.guest_name || ''),
    customer_address: '',
    customer_phone: String(room?.guest_phone || ''),
    invoice_lines_mode: 'detallado',
  };
}

const chipClass = (active) => `flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors ${
  active
    ? 'border-[color:var(--ui-accent)] bg-[color-mix(in_srgb,var(--ui-accent)_14%,var(--ui-surface))] text-[var(--ui-body-text)]'
    : 'border-[color:color-mix(in_srgb,var(--ui-accent)_45%,transparent)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-surface-2)]'
}`;

const footerBtn = 'px-4 py-2.5 rounded-lg bg-[#1E3A8A] hover:bg-[#1D4ED8] text-white text-sm font-semibold border border-[color:var(--ui-border)] shadow-md shadow-black/20';

export default function HotelCheckoutModal({ room, onClose, onDone }) {
  const [itemsOpen, setItemsOpen] = useState(true);
  const [method, setMethod] = useState('efectivo');
  const [multiAmounts, setMultiAmounts] = useState({});
  const [received, setReceived] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discount, setDiscount] = useState({ type: 'amount', value: '', reason: '' });
  const [billing, setBilling] = useState(() => billingFromGuest(room));
  const [busy, setBusy] = useState(false);
  const [padronLoading, setPadronLoading] = useState(false);

  /** Misma consulta de padrón que el cobro de Caja (DNI 8 dígitos, RUC 11). El límite mensual lo controla el servidor. */
  const consultaPadron = async () => {
    const docType = billing.doc_type === 'factura' ? '6' : billing.customer_doc_type;
    if (docType !== '1' && docType !== '6') {
      toast.error('Seleccione DNI o RUC');
      return;
    }
    const num = String(billing.customer_doc_number || '').replace(/\D/g, '');
    if (docType === '6' ? num.length !== 11 : num.length !== 8) {
      toast.error(docType === '6' ? 'Ingrese RUC de 11 dígitos' : 'Ingrese DNI de 8 dígitos');
      return;
    }
    setPadronLoading(true);
    try {
      const data = await api.get(`/admin-modules/consulta-padron?doc_type=${encodeURIComponent(docType)}&numero=${encodeURIComponent(num)}`);
      const nombre = String(data?.nombre || '').trim();
      if (!nombre) {
        toast.error('No se recibió el nombre del padrón');
        return;
      }
      setBilling((p) => ({
        ...p,
        customer_name: nombre,
        customer_address: data?.direccion != null && String(data.direccion).trim() ? String(data.direccion).trim() : p.customer_address,
      }));
      toast.success(docType === '6' ? 'Razón social obtenida del padrón' : 'Nombre obtenido del padrón');
    } catch (err) {
      toast.error(err?.message || 'No se pudo consultar el padrón');
    } finally {
      setPadronLoading(false);
    }
  };

  useEffect(() => {
    if (!room) return;
    setItemsOpen(typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches);
    setMethod('efectivo');
    setMultiAmounts({});
    setReceived('');
    setNoteOpen(false);
    setNote('');
    setDiscountOpen(false);
    setDiscount({ type: 'amount', value: '', reason: '' });
    setBilling(billingFromGuest(room));
  }, [room]);

  const items = room?.account?.items || [];
  const accountTotal = round2(room?.account_total || 0);
  const advance = Math.min(round2(room?.advance_paid || 0), accountTotal);
  const advanceMethod = PAY_METHODS.includes(room?.advance_method) ? room.advance_method : 'efectivo';
  const discountAmount = useMemo(() => {
    const v = num(discount.value);
    if (!discountOpen || v <= 0) return 0;
    const raw = discount.type === 'percent' ? (accountTotal * Math.min(v, 100)) / 100 : v;
    return Math.min(round2(raw), round2(accountTotal - advance));
  }, [discountOpen, discount, accountTotal, advance]);
  const saleTotal = round2(accountTotal - discountAmount);
  const payable = Math.max(0, round2(saleTotal - advance));
  const receivedAmount = num(received);
  const multi = method === MULTI;
  const multiSum = round2(PAY_METHODS.reduce((acc, id) => acc + num(multiAmounts[id]), 0));
  const multiCashChange = Math.max(0, round2(multiSum - payable));
  const multiValid = multiSum >= payable - 0.05
    && (multiCashChange <= 0.05 || num(multiAmounts.efectivo) >= multiCashChange);

  if (!room) return null;

  /** Une el adelanto con el pago del saldo en el formato que espera checkout-table. */
  const buildPayment = () => {
    const parts = {};
    const add = (id, amount) => {
      const a = round2(amount);
      if (a > 0) parts[id] = round2((parts[id] || 0) + a);
    };
    add(advanceMethod, advance);
    if (payable > 0) {
      if (multi) PAY_METHODS.forEach((id) => add(id, num(multiAmounts[id])));
      else if (method === 'efectivo') add('efectivo', Math.max(payable, receivedAmount));
      else add(method, payable);
    }
    const keys = Object.keys(parts);
    if (keys.length >= 2) return { payment_method: keys[0], payment_breakdown: parts };
    return { payment_method: keys[0] || (multi ? 'efectivo' : method) };
  };

  const cobrar = async () => {
    if (!room.current_order_id) return;
    if (discountAmount > 0 && discount.reason.trim().length < 3) {
      toast.error('Escriba el motivo del descuento');
      return;
    }
    if (payable > 0 && multi && !multiValid) {
      toast.error('Los montos no cuadran con el total a pagar');
      return;
    }
    if (payable > 0 && !multi && method === 'efectivo' && received !== '' && receivedAmount < payable) {
      toast.error(`Falta ${formatCurrency(payable - receivedAmount)}`);
      return;
    }
    if (billing.enabled && billing.doc_type === 'factura' && !/^\d{11}$/.test(billing.customer_doc_number)) {
      toast.error('La factura necesita un RUC de 11 dígitos');
      return;
    }
    // Con boleta/factura y celular: la ventana de WhatsApp se abre en este clic (luego el navegador la bloquea).
    let waPopup = openWhatsappWindowForCheckout({
      enabled: billing.enabled,
      docType: billing.doc_type,
      phone: billing.customer_phone,
    });
    setBusy(true);
    try {
      const body = {
        order_ids: [room.current_order_id],
        hotel_checkout: true,
        ...buildPayment(),
      };
      if (discountAmount > 0) {
        body.discounts_by_order = { [room.current_order_id]: discountAmount };
        body.discount_reason = discount.reason.trim();
      }
      if (noteOpen && note.trim()) body.payment_note = note.trim();
      const res = await api.post('/pos/checkout-table', body);
      const paidOrderId = (Array.isArray(res?.orders) && res.orders[0]?.id) || room.current_order_id;
      let issuedDoc = null;
      if (billing.enabled) {
        try {
          const doc = await api.post('/billing/issue', {
            order_id: paidOrderId,
            doc_type: billing.doc_type,
            invoice_lines_mode: billing.doc_type === 'nota_venta' ? 'detallado' : billing.invoice_lines_mode,
            customer: {
              doc_type: billing.doc_type === 'factura' ? '6' : billing.doc_type === 'nota_venta' ? '0' : billing.customer_doc_type,
              doc_number: billing.customer_doc_number,
              name: billing.customer_name,
              address: billing.customer_address.trim(),
              phone: billing.customer_phone,
            },
          });
          issuedDoc = doc;
          if (String(doc?.provider_status || '').toLowerCase() === 'error') {
            toast.error(doc.sunat_description || doc.provider_message || 'Error al enviar a SUNAT. Puede reintentar en Informes.');
          } else if (doc?.full_number) {
            toast.success(`Comprobante ${doc.full_number}`);
          }
        } catch (billErr) {
          toast.error(billErr.message || 'Cobrado, pero no se pudo emitir el comprobante');
        }
      }
      if (waPopup) {
        const popupForSend = waPopup;
        waPopup = null;
        void sendCheckoutWhatsapp(issuedDoc, billing.customer_phone, popupForSend)
          .then((result) => { if (result) toast.success(whatsappResultMessage(result), { duration: 7000 }); })
          .catch((waErr) => toast.error(waErr?.message || 'No se pudo abrir WhatsApp'));
      }
      toast.success('Habitación cobrada. Queda en mantenimiento.');
      onDone?.();
    } catch (err) {
      waPopup?.close();
      toast.error(err.message || 'No se pudo cobrar. Abra la caja correspondiente.');
    } finally {
      setBusy(false);
    }
  };

  const summaryRow = (label, value, cls = '') => (
    <div className={`flex items-center justify-between gap-2 text-sm ${cls}`}>
      <span className="min-w-0 truncate">{label}</span>
      <span className="tabular-nums font-semibold shrink-0">{value}</span>
    </div>
  );

  return (
    <Modal
      isOpen={!!room}
      onClose={onClose}
      title="COBRAR HABITACIÓN"
      size="xl"
      dialogClassName="!max-w-5xl"
      maxHeightClass="max-h-[min(90vh,860px)]"
      bodyClassName="!overflow-hidden !flex !flex-col !min-h-0 !pb-4"
      headerClassName="bg-[var(--ui-surface-2)] border-b border-[color:var(--ui-border)]"
      titleClassName="text-[var(--ui-body-text)] font-extrabold tracking-wide uppercase"
      closeButtonClassName="hover:bg-[var(--ui-sidebar-hover)]"
      closeIconClassName="text-[var(--ui-muted)]"
    >
      <div className="flex flex-col flex-1 min-h-0 h-full overflow-hidden">
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4 overflow-y-auto lg:overflow-hidden">
          {/* Izquierda: cuenta de la habitación o datos del comprobante */}
          <div className="flex flex-col min-h-0 min-w-0 lg:overflow-y-auto overscroll-contain scrollbar-thin pr-1">
            <div className="rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)]/70 backdrop-blur-md shadow-lg shadow-black/20 p-3 sm:p-4 flex flex-col gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[var(--ui-body-text)] truncate">Habitación {room.number} · {room.guest_name || 'Sin huésped'}</p>
                <p className="text-xs text-[var(--ui-muted)] truncate">
                  {[room.guest_doc_type && room.guest_doc_number ? `${room.guest_doc_type} ${room.guest_doc_number}` : '', `${room.nights || 0} noche(s)`, room.caja_name || 'Recepción'].filter(Boolean).join(' · ')}
                </p>
              </div>
              {!billing.enabled ? (
                <>
                  <button
                    type="button"
                    onClick={() => setItemsOpen((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] px-3 py-2 text-sm font-bold text-[var(--ui-body-text)]"
                    aria-expanded={itemsOpen}
                  >
                    <span>Productos</span>
                    <span className="text-xs font-semibold text-[var(--ui-accent)]">{itemsOpen ? 'Ocultar' : 'Ver'}</span>
                  </button>
                  {itemsOpen ? (
                    <div className="space-y-0.5">
                      <div className="grid grid-cols-[minmax(0,1fr)_3rem_4.5rem] gap-1.5 text-[10px] sm:text-xs font-semibold text-[var(--ui-muted)] border-b border-[color:var(--ui-border)] pb-2">
                        <span>Producto</span>
                        <span className="text-center">Cant.</span>
                        <span className="text-right">Total</span>
                      </div>
                      {items.length === 0 ? (
                        <p className="text-sm text-[var(--ui-muted)] text-center py-6">Sin ítems</p>
                      ) : items.map((it) => (
                        <div key={it.id} className="grid grid-cols-[minmax(0,1fr)_3rem_4.5rem] gap-1.5 items-center px-1 py-1.5 text-sm text-[var(--ui-body-text)]">
                          <span className="min-w-0 break-words font-medium leading-snug">{it.product_name}</span>
                          <span className="text-center tabular-nums">{it.quantity}</span>
                          <span className="text-right tabular-nums">{formatCurrency(it.subtotal)}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[var(--ui-body-text)]">Datos del comprobante (tomados del huésped)</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {/* Tipo en tres botones; cada uno pone su documento y, si el huésped lo tiene, su número. */}
                    <div className="sm:col-span-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Tipo de comprobante">
                      {COMPROBANTE_TYPES.map((opt) => {
                        const active = billing.doc_type === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setBilling((p) => ({
                              ...p,
                              doc_type: opt.id,
                              customer_doc_type: opt.customerDocType,
                              customer_doc_number: guestDocFor(room, opt.customerDocType) || docFits(p.customer_doc_number, opt.customerDocType),
                            }))}
                            className={`rounded-lg border px-1 py-2 text-xs font-bold transition-colors ${
                              active
                                ? 'border-[color:var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                                : 'border-[color:color-mix(in_srgb,var(--ui-accent)_45%,transparent)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-surface-2)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <select
                      className="input-field text-sm"
                      value={billing.doc_type === 'factura' ? '6' : billing.customer_doc_type}
                      onChange={(e) => setBilling((p) => ({ ...p, customer_doc_type: e.target.value }))}
                      disabled={billing.doc_type === 'factura' || billing.doc_type === 'nota_venta'}
                    >
                      <option value="1">DNI</option>
                      <option value="6">RUC</option>
                      <option value="0">Sin documento</option>
                    </select>
                    <div className="sm:col-span-2 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)]/60 p-2 space-y-1.5">
                      <p className="text-xs font-medium text-[var(--ui-body-text)]">Detalle en el comprobante</p>
                      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:gap-4 text-xs text-[var(--ui-body-text)]">
                        {[['detallado', 'Detallado (cada producto)'], ['consumo', 'Por consumo (una línea)']].map(([id, label]) => (
                          <label key={id} className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="invoice_lines_hotel"
                              checked={billing.invoice_lines_mode === id}
                              onChange={() => setBilling((p) => ({ ...p, invoice_lines_mode: id }))}
                              disabled={billing.doc_type === 'nota_venta'}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="sm:col-span-2 flex gap-2 items-stretch">
                      <input className="input-field text-sm flex-1 min-w-0" placeholder="N° documento" value={billing.customer_doc_number} onChange={(e) => setBilling((p) => ({ ...p, customer_doc_number: e.target.value.replace(/\D/g, '').slice(0, 11) }))} />
                      {billing.doc_type !== 'nota_venta' && (billing.doc_type === 'factura' || billing.customer_doc_type === '1' || billing.customer_doc_type === '6') ? (
                        <button
                          type="button"
                          title="Consultar nombre o razón social en padrón"
                          onClick={() => void consultaPadron()}
                          disabled={padronLoading}
                          className="shrink-0 px-2.5 py-2 rounded-lg border border-[color:var(--ui-accent)] text-[var(--ui-accent-muted)] text-xs font-medium hover:bg-[#2563EB]/20 flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <MdSearch className="text-lg shrink-0" />
                          <span className="hidden sm:inline">Padrón</span>
                        </button>
                      ) : null}
                    </div>
                    <input className="input-field text-sm sm:col-span-2" placeholder={billing.doc_type === 'factura' ? 'Razón social' : 'Nombre cliente'} value={billing.customer_name} onChange={(e) => setBilling((p) => ({ ...p, customer_name: e.target.value }))} />
                    <input className="input-field text-sm sm:col-span-2" placeholder="Dirección del cliente (opcional)" value={billing.customer_address} onChange={(e) => setBilling((p) => ({ ...p, customer_address: e.target.value }))} />
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-[var(--ui-body-text)] mb-1">Celular del cliente</label>
                      <input className="input-field text-sm w-full" value={billing.customer_phone} onChange={(e) => setBilling((p) => ({ ...p, customer_phone: e.target.value }))} />
                    </div>
                  </div>
                </div>
              )}
              {discountOpen ? (
                <div className="p-2.5 rounded-lg border-2 border-[color:var(--ui-warning)] bg-[var(--ui-surface)] space-y-2 shrink-0 shadow-sm">
                  <p className="text-xs font-extrabold text-[var(--ui-body-text)]">Definir descuento</p>
                  <select className="input-field text-sm" value={discount.type} onChange={(e) => setDiscount((p) => ({ ...p, type: e.target.value }))}>
                    <option value="amount">Monto fijo (S/)</option>
                    <option value="percent">Porcentaje (%)</option>
                  </select>
                  <input type="number" min="0" step="0.01" className="input-field text-sm" placeholder={discount.type === 'percent' ? 'Ej. 10' : 'Ej. 5.00'} value={discount.value} onChange={(e) => setDiscount((p) => ({ ...p, value: e.target.value }))} />
                  <input className="input-field text-sm" placeholder="Motivo (obligatorio)" value={discount.reason} onChange={(e) => setDiscount((p) => ({ ...p, reason: e.target.value }))} />
                </div>
              ) : null}
            </div>
          </div>

          {/* Derecha: comprobante primero, luego total y pago */}
          <div className="flex flex-col min-h-0 min-w-0 lg:overflow-y-auto overscroll-contain scrollbar-thin pr-1">
              <div className="mb-3 shrink-0">
                {!billing.enabled ? (
                  <button
                    type="button"
                    onClick={() => setBilling((p) => ({ ...p, enabled: true }))}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-[color:var(--ui-accent)] px-3 py-2.5 text-sm font-semibold text-[var(--ui-accent)]"
                  >
                    <MdAdd className="text-lg" /> Emitir comprobante
                  </button>
                ) : (
                  <div className="w-full flex items-center justify-between gap-2 rounded-lg border border-[color:var(--ui-accent)] bg-[var(--ui-accent)]/10 px-3 py-2 text-sm font-semibold text-[var(--ui-accent)]">
                    <span className="flex items-center gap-1.5 min-w-0 truncate">
                      <MdReceipt className="text-lg shrink-0" />
                      {{ boleta: 'Boleta', factura: 'Factura', nota_venta: 'Nota de venta' }[billing.doc_type] || 'Comprobante'}
                    </span>
                    <button type="button" onClick={() => setBilling((p) => ({ ...p, enabled: false }))} className="p-1 rounded-md hover:bg-[var(--ui-accent)]/15" aria-label="Quitar comprobante">
                      <MdClose className="text-lg" />
                    </button>
                  </div>
                )}
              </div>
            <div className="rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)]/70 backdrop-blur-md shadow-lg shadow-black/20 p-3 sm:p-4 flex flex-col gap-3">
              <div className="space-y-1 text-[var(--ui-body-text)]">
                {summaryRow('Cuenta (hospedaje y consumos)', formatCurrency(accountTotal))}
                {discountAmount > 0 ? summaryRow('Descuento', `− ${formatCurrency(discountAmount)}`, 'text-[color:var(--ui-warning-hover)]') : null}
                {advance > 0 ? summaryRow(
                  `Adelanto${room.booking_code ? ` reserva ${room.booking_code}` : ''} · ${PAYMENT_METHODS[advanceMethod] || advanceMethod}`,
                  `− ${formatCurrency(advance)}`,
                  'text-[color:var(--ui-success)]',
                ) : null}
              </div>
              <div className="text-right border-b border-[color:var(--ui-border)] pb-3">
                <p className="text-2xl sm:text-3xl font-bold text-[var(--ui-accent-muted)] tabular-nums">{formatCurrency(payable)}</p>
                <p className="text-xs text-[var(--ui-muted)] mt-0.5">Total a pagar{advance > 0 ? ` · venta ${formatCurrency(saleTotal)}` : ''}</p>
              </div>
              <div className={payable <= 0 ? 'opacity-50 pointer-events-none' : ''}>
                <label htmlFor="hotel-checkout-method" className="block text-xs font-medium text-[var(--ui-body-text)] mb-1">Método de pago</label>
                <select id="hotel-checkout-method" className="input-field w-full" value={method} onChange={(e) => setMethod(e.target.value)}>
                  {PAY_METHODS.map((id) => <option key={id} value={id}>{PAYMENT_METHODS[id] || id}</option>)}
                  <option value={MULTI}>Multimétodo</option>
                </select>
                {multi ? (
                  <div className="mt-2 space-y-2 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)]/40 p-2">
                    {PAY_METHODS.map((id) => (
                      <div key={id} className="flex items-center gap-2">
                        <span className="text-xs text-[var(--ui-body-text)] w-[88px] shrink-0">{PAYMENT_METHODS[id] || id}</span>
                        <input type="number" min="0" step="0.01" className="input-field flex-1 text-sm" placeholder="0.00" value={multiAmounts[id] ?? ''} onChange={(e) => setMultiAmounts((p) => ({ ...p, [id]: e.target.value }))} />
                      </div>
                    ))}
                    <p className={`text-xs font-extrabold ${multiValid ? 'text-[color:var(--ui-success)]' : multiSum <= 0 ? 'text-[color:var(--ui-warning)]' : 'text-[color:var(--ui-danger)]'}`}>
                      Suma: {formatCurrency(multiSum)} · Total {formatCurrency(payable)}
                    </p>
                  </div>
                ) : null}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={() => { setNoteOpen((v) => !v); if (noteOpen) setNote(''); }} aria-pressed={noteOpen} className={chipClass(noteOpen)}>
                  <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${noteOpen ? 'border-[color:var(--ui-accent)] bg-[var(--ui-accent)] text-white' : 'border-[color:var(--ui-border)]'}`}>
                    {noteOpen ? <span className="text-[10px] leading-none">✓</span> : null}
                  </span>
                  <span className="truncate">Nota</span>
                </button>
              </div>
              {noteOpen ? (
                <div className="rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)]/40 p-2">
                  <label htmlFor="hotel-checkout-note" className="block text-xs font-medium text-[var(--ui-body-text)] mb-1">Nota del pago</label>
                  <textarea id="hotel-checkout-note" rows={2} maxLength={300} className="input-field w-full text-sm resize-y" placeholder="Ej.: Yape a nombre de Juan, operación 123456" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
              ) : null}
              {!multi && method === 'efectivo' && payable > 0 ? (
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--ui-body-text)] mb-1">Paga con</label>
                    <div className="grid grid-cols-4 gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label="Paga con (monto a mano)"
                        className="input-field w-full min-w-0 !px-2 !py-2 text-xs text-center font-bold tabular-nums !border-[color:color-mix(in_srgb,var(--ui-accent)_45%,transparent)]"
                        value={received}
                        onChange={(e) => setReceived(e.target.value)}
                        placeholder="Otro"
                      />
                      {[
                        ...suggestCashAmounts(payable).map((n) => ({ key: `s${n}`, label: `S/ ${n}`, value: String(n) })),
                        { key: 'exact', label: 'Completo', value: payable.toFixed(2) },
                      ].map((q) => (
                        <button
                          key={q.key}
                          type="button"
                          onClick={() => setReceived(q.value)}
                          className={`rounded-lg border px-1 py-2 text-xs font-bold tabular-nums ${
                            String(received) === q.value
                              ? 'border-[color:var(--ui-accent)] bg-[var(--ui-accent)] text-white'
                              : 'border-[color:color-mix(in_srgb,var(--ui-accent)_45%,transparent)] bg-[var(--ui-surface)] text-[var(--ui-body-text)]'
                          }`}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-col justify-center py-0.5">
                    <p className="text-xs text-[var(--ui-muted)]">Vuelto</p>
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-lg font-extrabold text-[color:var(--ui-success)] tabular-nums">{formatCurrency(Math.max(0, receivedAmount - payable))}</p>
                      {received !== '' && receivedAmount < payable ? (
                        <p className="text-sm font-extrabold text-[color:var(--ui-danger)]">Falta: {formatCurrency(payable - receivedAmount)}</p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Fijos fuera del scroll: descuento (izq) + cobrar (der) */}
        <div className="shrink-0 grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4 pt-2 mt-1 border-t border-[color:var(--ui-border)]">
          <div className="flex flex-wrap items-center gap-2 px-0.5">
            <button
              type="button"
              onClick={() => {
                if (discountOpen) setDiscount({ type: 'amount', value: '', reason: '' });
                setDiscountOpen((v) => !v);
              }}
              className={footerBtn}
            >
              {discountOpen ? 'Anular descuento' : 'Agregar descuento'}
            </button>
          </div>
          <div className="lg:pl-4 px-0.5">
            <button type="button" onClick={cobrar} disabled={busy} className="btn-cobrar w-full py-3 text-lg sm:text-xl disabled:opacity-80 disabled:cursor-wait">
              {busy ? 'COBRANDO...' : 'COBRAR HABITACIÓN'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
