import { useEffect, useMemo, useState } from 'react';
import {
  MdBed, MdCalendarMonth, MdCleaningServices, MdDiscount, MdDoorFront, MdEventAvailable, MdLocalOffer,
  MdLogin, MdLogout, MdMeetingRoom, MdNightlight, MdPayments, MdPeople, MdRestaurant, MdShowChart, MdWarning,
} from 'react-icons/md';
import { api, formatCurrency, PAYMENT_METHODS } from '../../utils/api';

/**
 * Dashboard de Hotelería con la misma estructura que el Escritorio del restaurante:
 * monitoreo en vivo, alertas, periodo, ingresos por día, montos, top habitaciones y métodos de pago.
 * Los colores van en hexadecimal: el tema dorado pasa a gris los botones bg-blue-/bg-sky-.
 */

const AREA_TONES = {
  blue: { card: 'bg-[#E6F1FB] border-[#B5D4F4] text-[#0C447C]', go: 'bg-[#185FA5] hover:bg-[#0C447C]' },
  amber: { card: 'bg-[#FAEEDA] border-[#FAC775] text-[#633806]', go: 'bg-[#BA7517] hover:bg-[#854F0B]' },
  violet: { card: 'bg-[#EEEDFE] border-[#CECBF6] text-[#3C3489]', go: 'bg-[#534AB7] hover:bg-[#3C3489]' },
  teal: { card: 'bg-[#E1F5EE] border-[#9FE1CB] text-[#085041]', go: 'bg-[#0F6E56] hover:bg-[#085041]' },
  red: { card: 'bg-[#FCEBEB] border-[#F7C1C1] text-[#791F1F]', go: 'bg-[#A32D2D] hover:bg-[#791F1F]' },
};

const KPI_ICON_TONES = {
  blue: 'bg-[#E6F1FB] text-[#185FA5]',
  amber: 'bg-[#FAEEDA] text-[#BA7517]',
  violet: 'bg-[#EEEDFE] text-[#534AB7]',
  teal: 'bg-[#E1F5EE] text-[#0F6E56]',
  red: 'bg-[#FCEBEB] text-[#A32D2D]',
};

const METHOD_COLORS = { efectivo: '#1D9E75', yape: '#7F77DD', plin: '#378ADD', tarjeta: '#BA7517', online: '#D85A30' };

function money(n) {
  return formatCurrency(Number(n) || 0);
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function shiftKey(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function shortDate(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(key || ''));
  return m ? `${m[3]}/${m[2]}` : '—';
}

/** Periodo actual y el anterior del mismo largo (para «vs. periodo anterior»). */
function periodRange(period, today) {
  if (period === 'semana') {
    const from = shiftKey(today, -6);
    return { from, to: today, prevFrom: shiftKey(from, -7), prevTo: shiftKey(from, -1) };
  }
  if (period === 'todos') return { from: '2000-01-01', to: today, prevFrom: '', prevTo: '' };
  const from = `${today.slice(0, 8)}01`;
  const [y, m] = today.split('-').map(Number);
  const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const prevEnd = shiftKey(from, -1);
  return { from, to: today, prevFrom: `${prevMonth}-01`, prevTo: prevEnd };
}

function paidRows(rows, from, to) {
  return (rows || []).filter((row) => {
    if (row.status_key !== 'paid' && row.status_key !== 'courtesy') return false;
    const day = String(row.paid_at || '').slice(0, 10);
    return day >= from && day <= to;
  });
}

function totalsOf(rows) {
  return rows.reduce((acc, row) => {
    acc.total += Number(row.total || 0);
    acc.lodging += Number(row.lodging_total || 0);
    acc.products += Number(row.products_total || 0);
    acc.discount += Number(row.discount || 0);
    acc.nights += Number(row.nights || 0);
    acc.advance += Number(row.advance_paid || 0);
    if (Number(row.advance_paid || 0) > 0) acc.advanceCount += 1;
    if (Number(row.discount || 0) > 0) acc.discountCount += 1;
    acc.stays += 1;
    return acc;
  }, { total: 0, lodging: 0, products: 0, discount: 0, nights: 0, advance: 0, advanceCount: 0, discountCount: 0, stays: 0 });
}

function breakdownOf(row) {
  try {
    const raw = row.payment_breakdown ? JSON.parse(row.payment_breakdown) : null;
    if (raw && typeof raw === 'object' && Object.keys(raw).length) return raw;
  } catch (_) {
    /* sin desglose */
  }
  const method = String(row.payment_method || 'efectivo').toLowerCase();
  return { [method]: Number(row.total || 0) };
}

function trend(current, previous) {
  // Sin ventas en el periodo anterior no hay comparación honesta: no se muestra porcentaje.
  if (previous == null || !previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function AreaCard({ tone, icon: Icon, title, badge, badgeWarn = false, value, sub, goLabel, onGo }) {
  const t = AREA_TONES[tone];
  return (
    <div className={`flex min-w-0 flex-col rounded-xl border px-2.5 py-2 ${t.card}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-bold truncate">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-white/70"><Icon className="text-sm" /></span>
          <span className="truncate">{title}</span>
        </p>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeWarn ? 'bg-[#FAEEDA] text-[#633806]' : 'bg-[#EAF3DE] text-[#27500A]'}`}>{badge}</span>
      </div>
      <p className="mt-1 text-xl font-extrabold leading-tight tabular-nums">{value}</p>
      <p className="text-[11px] opacity-80 truncate">{sub}</p>
      <button type="button" onClick={onGo} className={`mt-1.5 rounded-md px-3 py-1 text-[11px] font-bold text-white transition-colors ${t.go}`}>{goLabel} →</button>
    </div>
  );
}

function KpiCard({ tone, icon: Icon, label, value, sub, delta }) {
  return (
    <div className="min-w-0 rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] p-3.5 shadow-sm">
      <p className="flex items-center gap-2 text-sm font-semibold text-[var(--ui-body-text)] truncate">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${KPI_ICON_TONES[tone]}`}><Icon className="text-lg" /></span>
        <span className="truncate">{label}</span>
      </p>
      <p className="mt-2 text-2xl font-extrabold tabular-nums text-[var(--ui-body-text)] truncate">{value}</p>
      <p className="mt-0.5 text-xs text-[var(--ui-muted)] truncate">
        {delta != null ? (
          <span className={`font-bold ${delta >= 0 ? 'text-[#0F6E56]' : 'text-[#A32D2D]'}`}>{delta >= 0 ? '↗' : '↘'} {Math.abs(delta)}% </span>
        ) : null}
        {sub}
      </p>
    </div>
  );
}

function Section({ title, icon: Icon, right, children, className = '' }) {
  return (
    <section className={`rounded-2xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] p-3.5 sm:p-4 shadow-sm ${className}`}>
      {title ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-[var(--ui-body-text)]">
            {Icon ? <span className="grid h-7 w-7 place-items-center rounded-lg bg-[#E1F5EE] text-[#0F6E56]"><Icon /></span> : null}
            {title}
          </h2>
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export default function HotelDashboard({ rooms, activeBookings, today, openSection, children }) {
  const [period, setPeriod] = useState('mes');
  const [rows, setRows] = useState(null);
  const [prevRows, setPrevRows] = useState(null);
  const [todayRows, setTodayRows] = useState([]);
  const [updatedAt, setUpdatedAt] = useState('');
  const range = useMemo(() => periodRange(period, today), [period, today]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const cur = await api.get(`/reports/hoteleria?from=${range.from}&to=${range.to}`);
        const prev = range.prevFrom ? await api.get(`/reports/hoteleria?from=${range.prevFrom}&to=${range.prevTo}`) : null;
        if (!alive) return;
        setRows(paidRows(cur?.rows, range.from, range.to));
        setPrevRows(prev ? paidRows(prev.rows, range.prevFrom, range.prevTo) : null);
        setTodayRows(paidRows(cur?.rows, today, today));
        setUpdatedAt(new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()));
      } catch (_) {
        if (alive) { setRows([]); setPrevRows(null); }
      }
    };
    load();
    return () => { alive = false; };
  }, [range, today, rooms]);

  const occupied = rooms.filter((r) => r.status === 'occupied');
  const maintenance = rooms.filter((r) => r.status === 'maintenance');
  const available = rooms.filter((r) => r.status === 'available');
  const occupancy = rooms.length ? Math.round((occupied.length / rooms.length) * 100) : 0;
  const arrivalsToday = activeBookings.filter((b) => b.status !== 'check_in' && String(b.check_in) === today);
  const upcomingBookings = activeBookings.filter((b) => b.status !== 'check_in' && String(b.check_in) >= today);
  const departuresToday = occupied.filter((r) => String(r.check_out || '') === today);
  const overdue = occupied.filter((r) => r.check_out && String(r.check_out) < today);
  const pendingHolds = activeBookings.filter((b) => b.status === 'pendiente_pago');
  const dueTotal = occupied.reduce((sum, r) => sum + Number(r.account_total || 0), 0);
  const todayTotal = todayRows.reduce((sum, r) => sum + Number(r.total || 0), 0);

  const cur = totalsOf(rows || []);
  const prev = prevRows ? totalsOf(prevRows) : null;
  const adr = cur.nights ? round2(cur.lodging / cur.nights) : 0;
  const prevAdr = prev && prev.nights ? round2(prev.lodging / prev.nights) : (prev ? 0 : null);

  const byDay = useMemo(() => {
    const map = new Map();
    (rows || []).forEach((row) => {
      const key = period === 'todos' ? String(row.paid_at).slice(0, 7) : String(row.paid_at).slice(0, 10);
      map.set(key, (map.get(key) || 0) + Number(row.total || 0));
    });
    if (period === 'todos') return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([k, v]) => ({ key: k, label: `${k.slice(5, 7)}/${k.slice(2, 4)}`, value: v }));
    const days = [];
    for (let k = range.from; k <= range.to; k = shiftKey(k, 1)) days.push({ key: k, label: shortDate(k), value: map.get(k) || 0 });
    return days;
  }, [rows, period, range]);
  const maxDay = Math.max(1, ...byDay.map((d) => d.value));

  const topRooms = useMemo(() => {
    const map = new Map();
    (rows || []).forEach((row) => map.set(row.room_number, (map.get(row.room_number) || 0) + Number(row.total || 0)));
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [rows]);
  const maxRoom = Math.max(1, ...topRooms.map(([, v]) => v));

  const methods = useMemo(() => {
    const map = new Map();
    (rows || []).forEach((row) => {
      Object.entries(breakdownOf(row)).forEach(([id, amount]) => map.set(id, (map.get(id) || 0) + Number(amount || 0)));
    });
    return [...map.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const methodsTotal = methods.reduce((s, [, v]) => s + v, 0) || 1;

  const alerts = [
    ...overdue.map((r) => ({ key: `o-${r.id}`, title: 'Salida vencida', text: `Hab. ${r.number} debía salir el ${shortDate(r.check_out)} y sigue ocupada.`, go: 'Ir a Estadías', section: 'estadias' })),
    ...arrivalsToday.map((b) => ({ key: `a-${b.id}`, title: 'Llega hoy', text: `Reserva ${b.code} (Hab. ${(b.rooms || []).map((x) => x.room_number).join(', ') || '—'}) · ${b.guest_name} sin ingreso.`, go: 'Ir a Reservas', section: 'reservas' })),
    ...pendingHolds.map((b) => ({ key: `p-${b.id}`, title: 'Reserva web sin confirmar', text: `${b.code} · ${b.guest_name} · entrada ${shortDate(b.check_in)}.`, go: 'Ir a Reservas', section: 'reservas' })),
  ];

  const periodLabel = period === 'semana' ? 'Últimos 7 días' : period === 'todos' ? 'Todo el historial' : 'Mes';

  return (
    <div className="space-y-4">
      <Section title="Monitoreo en vivo" icon={MdShowChart} right={<span className="text-xs text-[var(--ui-muted)]">Actualizado {updatedAt || '—'}</span>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-2.5">
          <AreaCard tone="blue" icon={MdPayments} title="Recepción" badge="Hoy" value={money(todayTotal)} sub={`${todayRows.length} salida(s) cobrada(s) hoy`} goLabel="Ir a Cuentas" onGo={() => openSection('cuentas')} />
          <AreaCard tone="amber" icon={MdBed} title="Ocupación" badge={occupancy >= 90 ? 'Lleno' : 'Normal'} badgeWarn={occupancy >= 90} value={`${occupied.length} / ${rooms.length}`} sub={`${occupancy}% · ${occupied.length} huésped(es) en casa`} goLabel="Ir a Habitaciones" onGo={() => openSection('habitaciones')} />
          <AreaCard tone="violet" icon={MdLogin} title="Llegadas" badge={arrivalsToday.length ? 'Hoy' : 'Normal'} badgeWarn={arrivalsToday.length > 0} value={arrivalsToday.length} sub={`Hoy · ${upcomingBookings.length} reserva(s) próximas`} goLabel="Ir a Reservas" onGo={() => openSection('reservas')} />
          <AreaCard tone="teal" icon={MdLogout} title="Salidas" badge={overdue.length ? 'Vencidas' : 'Normal'} badgeWarn={overdue.length > 0} value={departuresToday.length} sub={`Hoy · ${money(dueTotal)} por cobrar`} goLabel="Ir a Estadías" onGo={() => openSection('estadias')} />
          <AreaCard tone="red" icon={MdCleaningServices} title="Limpieza" badge={maintenance.length ? 'Atención' : 'Normal'} badgeWarn={maintenance.length > 0} value={maintenance.length} sub="En mantenimiento" goLabel="Ir a Limpieza" onGo={() => openSection('limpieza')} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {[[MdPeople, `En casa: ${occupied.length}`], [MdEventAvailable, `Reservas: ${upcomingBookings.length}`], [MdDoorFront, `Libres: ${available.length}`]].map(([Icon, text]) => (
            <span key={text} className="inline-flex items-center gap-1.5 rounded-full border border-[color:var(--ui-border)] bg-[var(--ui-surface)] px-3 py-1 font-semibold text-[var(--ui-body-text)]"><Icon className="text-sm" /> {text}</span>
          ))}
        </div>
      </Section>

      {alerts.length ? (
        <section className="rounded-2xl border border-[#F7C1C1] bg-[#FCEBEB] p-3.5 sm:p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-[#791F1F]"><MdWarning /> Alertas del hotel</h2>
            <span className="grid h-6 min-w-[1.5rem] place-items-center rounded-full bg-[#A32D2D] px-1.5 text-xs font-bold text-white">{alerts.length}</span>
          </div>
          <div className="space-y-2">
            {alerts.slice(0, 6).map((a) => (
              <div key={a.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--ui-surface)] px-3 py-2.5">
                <div className="min-w-0 text-sm">
                  <p className="font-bold text-[#791F1F]">{a.title}</p>
                  <p className="text-xs text-[var(--ui-muted)]">{a.text}</p>
                </div>
                <button type="button" onClick={() => openSection(a.section)} className="shrink-0 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] px-3 py-1.5 text-xs font-bold text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]">{a.go} →</button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <Section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--ui-body-text)]">
            <MdCalendarMonth className="text-lg text-[var(--ui-muted)]" /> {periodLabel}
            <span className="font-normal text-[var(--ui-muted)]">{period === 'todos' ? '' : `· ${shortDate(range.from)} – ${shortDate(range.to)}`}</span>
          </p>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Periodo">
            {[['semana', 'Semana'], ['mes', 'Mes'], ['todos', 'Todos']].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)} className={`rounded-lg border px-4 py-2 text-xs font-bold ${period === id ? 'border-[#444441] bg-[#444441] text-white' : 'border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]'}`}>{label}</button>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Ingresos por día" right={<span className="text-xs text-[var(--ui-muted)]">{money(cur.total)} · {cur.stays} salida(s)</span>}>
        {rows == null ? <div className="h-40 grid place-items-center"><div className="rf-loader rf-loader--md" /></div> : (
          <div className="flex h-44 items-end gap-1 overflow-x-auto border-b border-[color:var(--ui-border)] pb-1">
            {byDay.map((d) => (
              <div key={d.key} className="flex min-w-[1.4rem] flex-1 flex-col items-center justify-end gap-1 h-full" title={`${d.label}: ${money(d.value)}`}>
                {d.value > 0 ? <span className="text-[9px] font-bold tabular-nums text-[#0C447C]">{Math.round(d.value)}</span> : null}
                <span className={`w-full rounded-t ${d.value > 0 ? 'bg-[#185FA5]' : 'bg-[#E6F1FB]'}`} style={{ height: `${Math.max(3, (d.value / maxDay) * 100)}%` }} />
                <span className="text-[9px] text-[var(--ui-muted)] tabular-nums">{d.label}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        <KpiCard tone="blue" icon={MdBed} label="Hospedaje" value={money(cur.lodging)} sub="vs. periodo anterior" delta={prev ? trend(cur.lodging, prev.lodging) : null} />
        <KpiCard tone="amber" icon={MdRestaurant} label="Consumos" value={money(cur.products)} sub="vs. periodo anterior" delta={prev ? trend(cur.products, prev.products) : null} />
        <KpiCard tone="violet" icon={MdNightlight} label="Noches vendidas" value={cur.nights} sub={`${cur.stays} estadía(s)`} delta={prev ? trend(cur.nights, prev.nights) : null} />
        <KpiCard tone="teal" icon={MdLocalOffer} label="Tarifa promedio" value={money(adr)} sub="por noche vendida" delta={prevAdr != null ? trend(adr, prevAdr) : null} />
        <KpiCard tone="red" icon={MdDiscount} label="Descuentos" value={money(cur.discount)} sub={`${cur.discountCount} salida(s)`} />
        <KpiCard tone="blue" icon={MdPayments} label="Adelantos cobrados" value={money(cur.advance)} sub={`${cur.advanceCount} reserva(s)`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Section title="Top habitaciones" icon={MdMeetingRoom}>
          {topRooms.length === 0 ? <p className="text-sm text-[var(--ui-muted)]">Sin salidas cobradas en este periodo.</p> : (
            <div className="space-y-2.5">
              {topRooms.map(([number, value]) => (
                <div key={number} className="text-sm">
                  <div className="flex justify-between gap-2"><span className="font-bold text-[var(--ui-body-text)]">Hab. {number}</span><span className="tabular-nums font-semibold">{money(value)}</span></div>
                  <div className="mt-1 h-2 rounded-full bg-[#FAEEDA]"><div className="h-2 rounded-full bg-[#BA7517]" style={{ width: `${(value / maxRoom) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title="Métodos de pago" icon={MdPayments}>
          {methods.length === 0 ? <p className="text-sm text-[var(--ui-muted)]">Sin cobros en este periodo.</p> : (
            <>
              <div className="flex h-3 overflow-hidden rounded-full">
                {methods.map(([id, value]) => <span key={id} style={{ width: `${(value / methodsTotal) * 100}%`, background: METHOD_COLORS[id] || '#888780' }} />)}
              </div>
              <div className="mt-3 space-y-1.5">
                {methods.map(([id, value]) => (
                  <div key={id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: METHOD_COLORS[id] || '#888780' }} />{PAYMENT_METHODS[id] || id}</span>
                    <span className="tabular-nums font-semibold">{money(value)} <span className="text-xs font-normal text-[var(--ui-muted)]">{Math.round((value / methodsTotal) * 100)}%</span></span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>
      </div>

      {children}
    </div>
  );
}
