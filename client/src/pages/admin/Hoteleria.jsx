import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MdAdd, MdBadge, MdBed, MdBuild, MdCheck, MdHotel, MdLogin, MdMoreVert, MdNightlight, MdPayments, MdPeople, MdPerson, MdPointOfSale, MdRoomService, MdShoppingCart } from 'react-icons/md';
import toast from 'react-hot-toast';
import Modal from '../../components/Modal';
import HotelRoomQrModal from '../../components/hotel/HotelRoomQrModal';
import HotelRoomAccountModal from '../../components/hotel/HotelRoomAccountModal';
import HotelBookingsPanel from '../../components/hotel/HotelBookingsPanel';
import HotelCheckoutModal from '../../components/hotel/HotelCheckoutModal';
import HotelReportSection from '../../components/admin/HotelReportSection';
import { resolveHotelSection } from '../../components/hotel/hotelNav';
import { useAuth } from '../../context/AuthContext';
import { api, formatCurrency } from '../../utils/api';
import { showStockInOrderingUI, orderingStockCellIsOut, orderingStockCellText } from '../../utils/productStockDisplay';

const EMPTY_ROOM = {
  number: '',
  name: '',
  floor: '',
  capacity: 2,
  nightly_rate: '',
  caja_station_id: '',
  notes: '',
};

const EMPTY_GUEST = {
  guest_name: '',
  guest_doc_type: 'DNI',
  guest_doc_number: '',
  guest_phone: '',
  guest_email: '',
  nights: 1,
};

const DOC_TYPES = ['DNI', 'CE', 'Pasaporte', 'RUC'];

function money(n) {
  return formatCurrency(Number(n) || 0);
}

const BUSINESS_TZ = 'America/Lima';

/** Fecha de negocio (Lima) en AAAA-MM-DD, no la del reloj del equipo. */
function todayKey() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function todayLabel() {
  return new Intl.DateTimeFormat('es-PE', { timeZone: BUSINESS_TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
}

/** 2026-12-02 → 02/12 */
function shortDate(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(key || ''));
  return m ? `${m[3]}/${m[2]}` : '—';
}

function pct(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** Tarjeta de habitación (estilo premium): cabecera azul marino; el estado lo marca la etiqueta. */
const ROOM_TONES = {
  available: { card: 'border-emerald-300', badge: 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-300' },
  occupied: { card: 'border-amber-300', badge: 'bg-amber-100 text-amber-900 ring-1 ring-amber-300' },
  maintenance: { card: 'border-slate-300', badge: 'bg-slate-200 text-slate-800 ring-1 ring-slate-300' },
};

/** Botón de tarjeta: 40 px en todos los equipos. Sin clases bg-blue-/bg-sky- (el tema dorado las pasa a gris). */
const ROOM_BTN = 'inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold shadow-sm transition-colors';

/** Colores del Dashboard: misma paleta pastel que los indicadores de Ventas. */
const DASH_TONES = {
  emerald: { card: 'bg-emerald-50 border-emerald-200 border-t-emerald-600', text: 'text-emerald-800', sub: 'text-emerald-700/80', head: 'bg-emerald-50 text-emerald-800 border-emerald-200', pill: 'bg-emerald-100 text-emerald-800' },
  amber: { card: 'bg-amber-50 border-amber-200 border-t-amber-600', text: 'text-amber-900', sub: 'text-amber-800/80', head: 'bg-amber-50 text-amber-900 border-amber-200', pill: 'bg-amber-100 text-amber-900' },
  sky: { card: 'bg-[#E6F1FB] border-[#B5D4F4] border-t-[#185FA5]', text: 'text-[#0C447C]', sub: 'text-[#185FA5]', head: 'bg-[#E6F1FB] text-[#0C447C] border-[#B5D4F4]', pill: 'bg-[#B5D4F4] text-[#0C447C]' },
  slate: { card: 'bg-slate-100 border-slate-300 border-t-slate-600', text: 'text-slate-800', sub: 'text-slate-600', head: 'bg-slate-100 text-slate-800 border-slate-300', pill: 'bg-slate-200 text-slate-800' },
  violet: { card: 'bg-violet-50 border-violet-200 border-t-violet-600', text: 'text-violet-900', sub: 'text-violet-800/80', head: 'bg-violet-50 text-violet-900 border-violet-200', pill: 'bg-violet-100 text-violet-900' },
  teal: { card: 'bg-teal-50 border-teal-200 border-t-teal-600', text: 'text-teal-900', sub: 'text-teal-800/80', head: 'bg-teal-50 text-teal-900 border-teal-200', pill: 'bg-teal-100 text-teal-900' },
};

/** Indicador del Dashboard: fondo suave, franja superior y texto en el color de su estado. */
function KpiCell({ label, tone, value, sub }) {
  const t = DASH_TONES[tone] || DASH_TONES.slate;
  return (
    <div className={`min-w-0 rounded-xl border border-t-4 px-4 py-3 shadow-sm ${t.card}`}>
      <p className={`text-[11px] font-bold uppercase tracking-[0.06em] truncate ${t.text}`}>{label}</p>
      <p className={`mt-1.5 text-2xl font-bold tabular-nums truncate ${t.text}`} title={String(value)}>{value}</p>
      <p className={`text-xs truncate ${t.sub}`}>{sub}</p>
    </div>
  );
}

function DashPanel({ title, badge, tone, children }) {
  const t = DASH_TONES[tone] || DASH_TONES.slate;
  return (
    <section className="rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] overflow-hidden shadow-sm">
      <div className={`flex items-center justify-between gap-2 border-b px-3.5 py-2.5 ${t.head}`}>
        <h2 className="text-[11px] font-bold uppercase tracking-[0.06em]">{title}</h2>
        <span className="rounded-md bg-white/70 px-2 py-0.5 text-xs font-bold tabular-nums">{badge}</span>
      </div>
      {children}
    </section>
  );
}

function DashRow({ number, name, right, tone, strong = false, onClick }) {
  const t = DASH_TONES[tone] || DASH_TONES.slate;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 border-b border-[color:var(--ui-border)] px-3.5 py-2.5 text-left text-sm last:border-b-0 hover:bg-[var(--ui-sidebar-hover)]"
    >
      <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold tabular-nums ${t.pill}`}>{number}</span>
      <span className="min-w-0 flex-1 truncate text-[var(--ui-body-text)]">{name}</span>
      <span className={`shrink-0 tabular-nums ${strong ? `font-bold ${t.text}` : 'text-[var(--ui-muted)]'}`}>{right}</span>
    </button>
  );
}

export default function Hoteleria() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const section = resolveHotelSection(searchParams);
  const isAdmin = user?.role === 'admin' || user?.role === 'master_admin';
  const canHotelDesk = isAdmin || String(user?.role || '').toLowerCase() === 'recepcionista';
  const [rooms, setRooms] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [dayIncome, setDayIncome] = useState(null);
  const [dayCheckouts, setDayCheckouts] = useState(0);
  const [roomQuery, setRoomQuery] = useState('');
  const [stations, setStations] = useState([]);
  const [roomTypes, setRoomTypes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roomForm, setRoomForm] = useState(null);
  const [guestForm, setGuestForm] = useState(null);
  const [accountRoom, setAccountRoom] = useState(null);
  const [products, setProducts] = useState([]);
  const [productSearch, setProductSearch] = useState('');
  const [payRoom, setPayRoom] = useState(null);
  const [qrRoom, setQrRoom] = useState(null);
  const [pedidoRoomId, setPedidoRoomId] = useState(null);
  const [menuRoomId, setMenuRoomId] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get('/hotel/rooms')
      .then((rows) => setRooms(Array.isArray(rows) ? rows : []))
      .catch((err) => toast.error(err.message || 'No se pudieron cargar las habitaciones'))
      .finally(() => setLoading(false));
    api.get('/hotel/bookings')
      .then((rows) => setBookings(Array.isArray(rows) ? rows : []))
      .catch(() => setBookings([]));
  }, []);

  useEffect(() => {
    load();
    api.get('/pos/caja-stations')
      .then((data) => setStations(Array.isArray(data?.stations) ? data.stations : []))
      .catch(() => setStations([]));
    api.get('/hotel/room-types')
      .then((rows) => setRoomTypes(Array.isArray(rows) ? rows : []))
      .catch(() => setRoomTypes([]));
  }, [load]);

  const openAccount = async (room) => {
    setProductSearch('');
    setAccountRoom(room);
    try {
      const caja = String(room?.caja_station_id || '').trim();
      const stockQs = caja ? `&caja_station_id=${encodeURIComponent(caja)}` : '';
      const list = await api.get(`/products?active_only=true&available_now=true${stockQs}`);
      setProducts(Array.isArray(list) ? list : []);
    } catch (err) {
      toast.error(err.message || 'No se pudieron cargar los productos');
    }
  };

  const refreshAccount = async (id) => {
    const fresh = await api.get(`/hotel/rooms/${id}`);
    setAccountRoom(fresh);
    setRooms((prev) => prev.map((r) => (r.id === id ? fresh : r)));
    return fresh;
  };

  const saveRoom = async () => {
    if (!roomForm) return;
    setBusy(true);
    try {
      const payload = {
        ...roomForm,
        nightly_rate: Number(roomForm.nightly_rate),
        capacity: Number(roomForm.capacity) || 2,
      };
      if (roomForm.id) await api.put(`/hotel/rooms/${roomForm.id}`, payload);
      else await api.post('/hotel/rooms', payload);
      toast.success(roomForm.id ? 'Habitación actualizada' : 'Habitación creada');
      setRoomForm(null);
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  };

  const checkIn = async () => {
    if (!guestForm?.room) return;
    setBusy(true);
    try {
      await api.post(`/hotel/rooms/${guestForm.room.id}/check-in`, {
        guest_name: guestForm.guest_name,
        guest_doc_type: guestForm.guest_doc_type,
        guest_doc_number: guestForm.guest_doc_number,
        guest_phone: guestForm.guest_phone,
        guest_email: guestForm.guest_email,
        nights: Number(guestForm.nights) || 1,
      });
      toast.success('Ingreso registrado');
      setGuestForm(null);
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo registrar el ingreso');
    } finally {
      setBusy(false);
    }
  };

  const saveStay = async () => {
    if (!accountRoom) return;
    setBusy(true);
    try {
      await api.post(`/hotel/rooms/${accountRoom.id}/stay`, {
        guest_name: accountRoom.guest_name,
        guest_doc_type: accountRoom.guest_doc_type,
        guest_doc_number: accountRoom.guest_doc_number,
        guest_phone: accountRoom.guest_phone,
        guest_email: accountRoom.guest_email,
        nights: Number(accountRoom.nights) || 1,
      });
      await refreshAccount(accountRoom.id);
      toast.success('Cuenta actualizada');
    } catch (err) {
      toast.error(err.message || 'No se pudo actualizar la estadía');
    } finally {
      setBusy(false);
    }
  };

  const addProduct = async (product) => {
    if (!accountRoom) return;
    setBusy(true);
    try {
      await api.post(`/hotel/rooms/${accountRoom.id}/items`, {
        items: [{ product_id: product.id, quantity: 1 }],
      });
      await refreshAccount(accountRoom.id);
      toast.success(`${product.name} cargado a la cuenta`);
    } catch (err) {
      toast.error(err.message || 'No se pudo cargar el producto');
    } finally {
      setBusy(false);
    }
  };

  const removeRoom = async (room) => {
    if (!window.confirm(`¿Eliminar la habitación ${room.number}?`)) return;
    try {
      await api.delete(`/hotel/rooms/${room.id}`);
      toast.success('Habitación eliminada');
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo eliminar');
    }
  };

  const toggleMaintenance = async (room) => {
    try {
      await api.post(`/hotel/rooms/${room.id}/maintenance`, { enabled: room.status !== 'maintenance' });
      load();
    } catch (err) {
      toast.error(err.message || 'No se pudo cambiar el estado');
    }
  };

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => !q || String(p.name || '').toLowerCase().includes(q)).slice(0, 30);
  }, [products, productSearch]);

  const today = todayKey();
  const activeBookings = useMemo(
    () => bookings.filter((row) => !row.expired && !['cancelada', 'check_out'].includes(row.status)),
    [bookings],
  );
  const counts = useMemo(() => ({
    available: rooms.filter((r) => r.status === 'available').length,
    occupied: rooms.filter((r) => r.status === 'occupied').length,
    maintenance: rooms.filter((r) => r.status === 'maintenance').length,
    reserved: activeBookings.filter((row) => row.status === 'confirmada' || row.status === 'pendiente_pago').length,
    due: rooms.reduce((sum, room) => sum + Number(room.account_total || 0), 0),
  }), [rooms, activeBookings]);

  const guests = useMemo(() => {
    const map = new Map();
    const add = (row) => {
      const name = String(row.name || '').trim();
      if (!name) return;
      const doc = String(row.doc || '').trim();
      const key = doc ? `doc:${doc.toLowerCase()}` : `name:${name.toLowerCase()}`;
      const current = map.get(key) || { name, doc, phone: row.phone || '', stays: 0, where: '' };
      current.stays += 1;
      if (row.phone) current.phone = row.phone;
      if (row.where) current.where = row.where;
      map.set(key, current);
    };
    rooms.filter((room) => room.status === 'occupied').forEach((room) => add({
      name: room.guest_name,
      doc: room.guest_doc_number,
      phone: room.guest_phone,
      where: `En casa · Hab. ${room.number}`,
    }));
    activeBookings.forEach((row) => add({
      name: row.guest_name,
      doc: row.guest_doc_number,
      phone: row.guest_phone,
      where: row.status === 'check_in' ? 'En casa' : `Reserva ${row.check_in}`,
    }));
    return [...map.values()].sort((a, b) => b.stays - a.stays || a.name.localeCompare(b.name));
  }, [rooms, activeBookings]);

  const shownRooms = useMemo(() => {
    const q = roomQuery.trim().toLowerCase();
    return rooms.filter((room) => {
      if (section === 'estadias' || section === 'cuentas') {
        if (room.status !== 'occupied') return false;
      } else if (section === 'limpieza') {
        if (room.status !== 'maintenance') return false;
      } else if (section !== 'habitaciones') {
        return false;
      }
      if (!q) return true;
      return `${room.number} ${room.name} ${room.guest_name || ''}`.toLowerCase().includes(q);
    });
  }, [rooms, section, roomQuery]);

  const roomSections = section === 'habitaciones' || section === 'estadias' || section === 'cuentas' || section === 'limpieza';
  const upcomingIn = activeBookings
    .filter((row) => row.status !== 'check_in' && String(row.check_in || '') >= today)
    .sort((a, b) => String(a.check_in).localeCompare(String(b.check_in)))
    .slice(0, 5);
  const upcomingOut = rooms
    .filter((room) => room.status === 'occupied' && room.check_out)
    .sort((a, b) => String(a.check_out).localeCompare(String(b.check_out)))
    .slice(0, 5);
  const dueAll = rooms.filter((room) => room.status === 'occupied' && Number(room.account_total || 0) > 0);
  const dueRooms = dueAll.slice(0, 5);

  useEffect(() => {
    if (section !== 'dashboard') return undefined;
    const day = todayKey();
    api.get(`/reports/hoteleria?from=${day}&to=${day}`)
      .then((data) => {
        const paid = (data?.rows || []).filter((row) => row.status_key === 'paid' && String(row.paid_at || '').slice(0, 10) === day);
        setDayIncome(paid.reduce((sum, row) => sum + Number(row.total || 0), 0));
        setDayCheckouts(paid.length);
      })
      .catch(() => { setDayIncome(null); setDayCheckouts(0); });
    return undefined;
  }, [section, rooms]);

  const openSection = (id) => setSearchParams({ seccion: id });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--ui-body-text)] flex items-center gap-2">
            <MdHotel className="text-[var(--ui-accent)]" /> Hotelería
          </h1>
          <p className="text-sm text-[var(--ui-muted)]">
            {section === 'dashboard' ? `Resumen del día · ${todayLabel()}` : 'La cuenta y la caja siguen siendo las de siempre.'}
          </p>
        </div>
        {section === 'dashboard' ? (
          <p className="text-xs font-semibold text-[var(--ui-muted)]">{rooms.length} habitaciones</p>
        ) : null}
        {isAdmin && section === 'habitaciones' ? (
          <button type="button" className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#185FA5] px-4 text-sm font-semibold text-white hover:bg-[#0C447C]" onClick={() => setRoomForm({ ...EMPTY_ROOM, caja_station_id: 'recepcion' })}>
            <MdAdd /> Nueva habitación
          </button>
        ) : null}
      </div>

      {section === 'dashboard' ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <KpiCell label="Disponibles" tone="emerald" value={counts.available} sub={`${pct(counts.available, rooms.length)}% del total`} />
            <KpiCell label="Ocupadas" tone="amber" value={counts.occupied} sub={`Ocupación ${pct(counts.occupied, rooms.length)}%`} />
            <KpiCell label="Reservadas" tone="sky" value={counts.reserved} sub={upcomingIn[0] ? `Próx. ${shortDate(upcomingIn[0].check_in)}` : 'Sin llegadas'} />
            <KpiCell label="Mantenimiento" tone="slate" value={counts.maintenance} sub={counts.maintenance ? 'Por habilitar' : 'Todo habilitado'} />
            <KpiCell label="Por cobrar" tone="violet" value={money(counts.due)} sub={`${dueAll.length} cuenta(s)`} />
            <KpiCell label="Cobrado hoy" tone="teal" value={dayIncome == null ? '—' : money(dayIncome)} sub={`${dayCheckouts} salida(s)`} />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <DashPanel title="Próximos ingresos" tone="sky" badge={upcomingIn.length}>
              {upcomingIn.length === 0 ? <p className="px-3.5 py-3 text-sm text-[var(--ui-muted)]">No hay reservas por llegar.</p> : upcomingIn.map((row) => (
                <DashRow
                  key={row.id}
                  number={(row.rooms || []).map((r) => r.room_number).filter(Boolean).join(', ') || '—'}
                  name={row.guest_name}
                  right={shortDate(row.check_in)}
                  tone="sky"
                  onClick={() => openSection('reservas')}
                />
              ))}
            </DashPanel>
            <DashPanel title="Próximas salidas" tone="amber" badge={upcomingOut.length}>
              {upcomingOut.length === 0 ? <p className="px-3.5 py-3 text-sm text-[var(--ui-muted)]">Nadie tiene fecha de salida cargada.</p> : upcomingOut.map((room) => (
                <DashRow key={room.id} number={room.number} name={room.guest_name} right={shortDate(room.check_out)} tone="amber" onClick={() => openSection('estadias')} />
              ))}
            </DashPanel>
            <DashPanel title="Cuentas pendientes" tone="violet" badge={money(counts.due)}>
              {dueRooms.length === 0 ? <p className="px-3.5 py-3 text-sm text-[var(--ui-muted)]">No hay saldo en habitaciones ocupadas.</p> : dueRooms.map((room) => (
                <DashRow key={room.id} number={room.number} name={room.guest_name} right={money(room.account_total)} tone="violet" strong onClick={() => openSection('cuentas')} />
              ))}
              {counts.maintenance > 0 ? (
                <button type="button" className="w-full border-t border-[color:var(--ui-border)] px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--ui-muted)] hover:bg-[var(--ui-sidebar-hover)]" onClick={() => openSection('limpieza')}>
                  {counts.maintenance} habitación(es) en mantenimiento →
                </button>
              ) : null}
            </DashPanel>
          </div>
        </>
      ) : null}

      {section === 'reservas' && canHotelDesk ? <HotelBookingsPanel isAdmin={isAdmin} onChanged={load} /> : null}
      {section === 'reservas' && !canHotelDesk ? <p className="card text-sm text-[var(--ui-muted)]">Las reservas las registra recepción o el administrador.</p> : null}

      {section === 'huespedes' ? (
        <section className="card overflow-x-auto">
          <h2 className="font-semibold mb-2">Huéspedes de reservas y estadías abiertas</h2>
          <p className="text-xs text-[var(--ui-muted)] mb-3">Si el documento coincide, se muestra una sola vez. El historial cobrado está en Informes.</p>
          {guests.length === 0 ? <p className="text-sm text-[var(--ui-muted)]">Todavía no hay huéspedes cargados.</p> : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[color:var(--ui-border)] text-left text-[var(--ui-muted)]">
                  <th className="py-2 pr-3">Nombre</th>
                  <th className="py-2 pr-3">Documento</th>
                  <th className="py-2 pr-3">Teléfono</th>
                  <th className="py-2 pr-3">Dónde</th>
                  <th className="py-2">Veces</th>
                </tr>
              </thead>
              <tbody>
                {guests.map((guest) => (
                  <tr key={`${guest.doc}-${guest.name}`} className="border-b border-[color:var(--ui-border)]">
                    <td className="py-2 pr-3 font-medium">{guest.name}</td>
                    <td className="py-2 pr-3">{guest.doc || '—'}</td>
                    <td className="py-2 pr-3">{guest.phone || '—'}</td>
                    <td className="py-2 pr-3">{guest.where || '—'}</td>
                    <td className="py-2">{guest.stays > 1 ? 'Recurrente' : '1'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      {section === 'informes' ? <HotelReportSection /> : null}

      {section === 'configuracion' ? (
        <section className="card space-y-3">
          <h2 className="font-semibold">Tipos y tarifas</h2>
          <p className="text-sm text-[var(--ui-muted)]">Cada habitación guarda su tarifa por noche, piso y capacidad. El tipo publica esa tarifa en la web y, si tiene precio de fin de semana, la reserva lo usa al cotizar.</p>
          {roomTypes.length === 0 ? <p className="text-sm text-[var(--ui-muted)]">Aún no hay tipos.</p> : (
            <ul className="space-y-2">
              {roomTypes.map((type) => (
                <li key={type.id} className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-sm">
                  <strong>{type.name}</strong> · {money(type.nightly_rate)} por noche
                  {Number(type.weekend_rate) > 0 ? ` · fin de semana ${money(type.weekend_rate)}` : ''}
                </li>
              ))}
            </ul>
          )}
          {isAdmin ? <HotelBookingsPanel isAdmin onlyTypes onChanged={() => api.get('/hotel/room-types').then((rows) => setRoomTypes(Array.isArray(rows) ? rows : [])).catch(() => {})} /> : (
            <p className="text-sm text-[var(--ui-muted)]">Solo el administrador crea tipos y habitaciones.</p>
          )}
        </section>
      ) : null}

      {roomSections && (section === 'habitaciones' || section === 'estadias' || section === 'cuentas') ? (
        <input className="input-field" placeholder="Buscar habitación o huésped" value={roomQuery} onChange={(e) => setRoomQuery(e.target.value)} />
      ) : null}
      {section === 'limpieza' ? (
        <p className="text-sm text-[var(--ui-muted)]">Al cobrar, la habitación pasa a mantenimiento y no se puede reservar ni ocupar hasta que recepción la active.</p>
      ) : null}

      {roomSections && loading ? (
        <div className="min-h-[30vh] flex items-center justify-center"><div className="rf-loader rf-loader--md" /></div>
      ) : null}
      {roomSections && !loading && shownRooms.length === 0 ? (
        <div className="card text-sm text-[var(--ui-muted)]">
          {section === 'limpieza' ? 'No hay habitaciones en mantenimiento.' : section === 'habitaciones' && rooms.length === 0 ? 'Todavía no hay habitaciones. Cree la primera y elija Recepción o una caja.' : 'No hay habitaciones en esta vista.'}
        </div>
      ) : null}
      {roomSections && !loading && shownRooms.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {shownRooms.map((room) => {
            const occupied = room.status === 'occupied';
            const maintenance = room.status === 'maintenance';
            const tone = ROOM_TONES[occupied ? 'occupied' : maintenance ? 'maintenance' : 'available'];
            return (
              <article
                key={room.id}
                className={`flex flex-col overflow-hidden rounded-2xl border bg-[var(--ui-surface)] text-[var(--ui-body-text)] shadow-md ${tone.card}`}
              >
                <div className="relative flex items-center justify-between gap-2 overflow-hidden bg-gradient-to-r from-[#0B1F3A] via-[#13305C] to-[#1E3F73] px-3.5 py-3 text-white">
                  <MdRoomService className="pointer-events-none absolute -right-2 -bottom-3 text-6xl text-white/10" aria-hidden />
                  <div className="relative flex min-w-0 items-center gap-2.5">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 ring-1 ring-white/25"><MdBed className="text-xl" /></span>
                    <div className="min-w-0">
                      <h2 className="text-xl font-extrabold leading-tight tabular-nums !text-white">{room.number}</h2>
                      <p className="truncate text-xs font-medium text-white/80">{room.name}{room.floor ? ` · Piso ${room.floor}` : ''}</p>
                    </div>
                  </div>
                  <span className={`relative shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${tone.badge}`}>
                    {occupied ? 'Ocupada' : maintenance ? 'Mantenimiento' : 'Disponible'}
                  </span>
                </div>
                <div className="flex-1 px-3.5 py-3 text-sm">
                  {occupied ? (
                    <>
                      <p className="flex items-center gap-1.5 font-semibold truncate"><MdPerson className="shrink-0 text-base text-[#13305C]" /> {room.guest_name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--ui-muted)] truncate">
                        <MdBadge className="shrink-0 text-sm text-[#13305C]/70" />
                        {[room.guest_doc_type && room.guest_doc_number ? `${room.guest_doc_type} ${room.guest_doc_number}` : '', `${room.nights || 0} noche(s)`, room.check_out ? `sale ${shortDate(room.check_out)}` : ''].filter(Boolean).join(' · ')}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between border-t border-[color:var(--ui-border)] pt-2.5">
                        <span className="text-xs font-semibold text-[var(--ui-muted)]">Cuenta</span>
                        <strong className="text-xl font-extrabold tabular-nums text-[#0B3D91]">{money(room.account_total)}</strong>
                      </div>
                    </>
                  ) : (
                    <dl className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2"><dt className="flex items-center gap-1.5 text-[var(--ui-muted)]"><MdNightlight className="text-[#13305C]/70" /> Noche</dt><dd className="text-base font-extrabold tabular-nums text-[#0B3D91]">{money(room.nightly_rate)}</dd></div>
                      <div className="flex items-center justify-between gap-2"><dt className="flex items-center gap-1.5 text-[var(--ui-muted)]"><MdPeople className="text-[#13305C]/70" /> Capacidad</dt><dd className="font-medium">{room.capacity || 1} pax</dd></div>
                      <div className="flex items-center justify-between gap-2"><dt className="flex items-center gap-1.5 text-[var(--ui-muted)]"><MdPointOfSale className="text-[#13305C]/70" /> Caja</dt><dd className="truncate font-medium">{room.caja_name || 'Sin caja'}</dd></div>
                    </dl>
                  )}
                </div>
                <div className="flex items-center gap-2 px-3.5 pb-3.5">
                  {!occupied && !maintenance ? (
                    <button type="button" className={`${ROOM_BTN} bg-emerald-700 text-white hover:bg-emerald-800`} onClick={() => setGuestForm({ room, ...EMPTY_GUEST })}><MdLogin className="text-base" /> Ingreso</button>
                  ) : null}
                  {occupied ? (
                    <>
                      <button type="button" className={`${ROOM_BTN} border border-[#9CC3F0] bg-[#DCEBFB] text-[#0B3D91] hover:bg-[#C6DDF8]`} onClick={() => setPedidoRoomId(room.id)}><MdRoomService className="text-base" /> Pedido</button>
                      <button type="button" className={`${ROOM_BTN} bg-[#0B4DB8] text-white hover:bg-[#093C8F]`} onClick={() => setPayRoom(room)}><MdPayments className="text-base" /> Salida</button>
                    </>
                  ) : null}
                  {canHotelDesk && maintenance ? (
                    <button type="button" className={`${ROOM_BTN} bg-emerald-700 text-white hover:bg-emerald-800`} onClick={() => toggleMaintenance(room)}><MdCheck className="text-base" /> Activar</button>
                  ) : null}
                  {canHotelDesk && !occupied && !maintenance ? (
                    <button type="button" className={`${ROOM_BTN} border border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100`} onClick={() => toggleMaintenance(room)}><MdBuild className="text-sm shrink-0" /> <span className="truncate" title="Mantenimiento">Mantenim.</span></button>
                  ) : null}
                  <div className="relative ml-auto shrink-0">
                    <button
                      type="button"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] shadow-sm hover:bg-[var(--ui-sidebar-hover)]"
                      aria-label="Más opciones"
                      aria-expanded={menuRoomId === room.id}
                      onClick={() => setMenuRoomId((id) => (id === room.id ? null : room.id))}
                    >
                      <MdMoreVert className="text-lg" />
                    </button>
                    {menuRoomId === room.id ? (
                      <>
                        <button type="button" className="fixed inset-0 z-10 cursor-default" aria-label="Cerrar menú" onClick={() => setMenuRoomId(null)} />
                        <div className="absolute right-0 top-full z-20 mt-1 min-w-[9.5rem] rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] py-1 shadow-lg">
                          {occupied ? (
                            <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-[var(--ui-sidebar-hover)]" onClick={() => { setMenuRoomId(null); openAccount(room); }}>Cuenta</button>
                          ) : null}
                          <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-[var(--ui-sidebar-hover)]" onClick={() => { setMenuRoomId(null); setQrRoom(room); }}>Ver QR</button>
                          {isAdmin && !occupied ? (
                            <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-[var(--ui-sidebar-hover)]" onClick={() => { setMenuRoomId(null); setRoomForm({ ...room }); }}>Editar</button>
                          ) : null}
                          {isAdmin && !occupied ? (
                            <button type="button" className="block w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-[var(--ui-sidebar-hover)]" onClick={() => { setMenuRoomId(null); removeRoom(room); }}>Eliminar</button>
                          ) : null}
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}

      <Modal isOpen={!!roomForm} onClose={() => setRoomForm(null)} title={roomForm?.id ? 'Editar habitación' : 'Nueva habitación'} size="md">
        {roomForm ? (
          <div className="space-y-3">
            <label className="block text-sm">Número
              <input className="input-field mt-1" value={roomForm.number} onChange={(e) => setRoomForm({ ...roomForm, number: e.target.value })} />
            </label>
            <label className="block text-sm">Nombre
              <input className="input-field mt-1" value={roomForm.name} onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">Piso
                <input className="input-field mt-1" value={roomForm.floor || ''} onChange={(e) => setRoomForm({ ...roomForm, floor: e.target.value })} />
              </label>
              <label className="block text-sm">Capacidad
                <input type="number" min="1" className="input-field mt-1" value={roomForm.capacity} onChange={(e) => setRoomForm({ ...roomForm, capacity: e.target.value })} />
              </label>
            </div>
            <label className="block text-sm">Costo por noche
              <input type="number" min="0" step="0.5" className="input-field mt-1" value={roomForm.nightly_rate} onChange={(e) => setRoomForm({ ...roomForm, nightly_rate: e.target.value })} />
            </label>
            {roomTypes.length ? (
              <label className="block text-sm">Tipo para la web
                <select className="input-field mt-1" value={roomForm.room_type_id || ''} onChange={(e) => setRoomForm({ ...roomForm, room_type_id: e.target.value })}>
                  <option value="">Sin tipo</option>
                  {roomTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </label>
            ) : null}
            <label className="block text-sm">Caja
              <select className="input-field mt-1" value={roomForm.caja_station_id || 'recepcion'} onChange={(e) => setRoomForm({ ...roomForm, caja_station_id: e.target.value })}>
                <option value="recepcion">Recepción</option>
                {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <p className="text-xs text-[var(--ui-muted)]">Recepción no se vincula a una caja y la habitación solo aparece en Hotel.</p>
            <label className="block text-sm">Notas
              <input className="input-field mt-1" value={roomForm.notes || ''} onChange={(e) => setRoomForm({ ...roomForm, notes: e.target.value })} />
            </label>
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={saveRoom}>Guardar</button>
          </div>
        ) : null}
      </Modal>

      <Modal isOpen={!!guestForm} onClose={() => setGuestForm(null)} title={`Ingreso · Habitación ${guestForm?.room?.number || ''}`} size="md">
        {guestForm ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--ui-muted)]">{money(guestForm.room.nightly_rate)} por noche · {guestForm.room.caja_name || 'Caja asignada'}</p>
            <label className="block text-sm">Huésped
              <input className="input-field mt-1" value={guestForm.guest_name} onChange={(e) => setGuestForm({ ...guestForm, guest_name: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">Documento
                <select className="input-field mt-1" value={guestForm.guest_doc_type} onChange={(e) => setGuestForm({ ...guestForm, guest_doc_type: e.target.value })}>
                  {DOC_TYPES.map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
              <label className="block text-sm">Número
                <input className="input-field mt-1" value={guestForm.guest_doc_number} onChange={(e) => setGuestForm({ ...guestForm, guest_doc_number: e.target.value })} />
              </label>
            </div>
            <label className="block text-sm">Teléfono
              <input className="input-field mt-1" value={guestForm.guest_phone} onChange={(e) => setGuestForm({ ...guestForm, guest_phone: e.target.value })} />
            </label>
            <label className="block text-sm">Correo
              <input className="input-field mt-1" value={guestForm.guest_email} onChange={(e) => setGuestForm({ ...guestForm, guest_email: e.target.value })} />
            </label>
            <label className="block text-sm">Noches
              <input type="number" min="1" className="input-field mt-1" value={guestForm.nights} onChange={(e) => setGuestForm({ ...guestForm, nights: e.target.value })} />
            </label>
            <p className="text-sm font-semibold">Hospedaje: {money(Number(guestForm.room.nightly_rate) * (Number(guestForm.nights) || 0))}</p>
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={checkIn}>Registrar ingreso</button>
          </div>
        ) : null}
      </Modal>

      <Modal isOpen={!!accountRoom} onClose={() => setAccountRoom(null)} title={`Cuenta · Habitación ${accountRoom?.number || ''}`} size="lg">
        {accountRoom ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2 text-sm">
              <p className="font-semibold">{accountRoom.guest_name}</p>
              <label className="block">Noches
                <input type="number" min="1" className="input-field mt-1" value={accountRoom.nights || 1} onChange={(e) => setAccountRoom({ ...accountRoom, nights: e.target.value })} />
              </label>
              <button type="button" className="btn-secondary text-xs" disabled={busy} onClick={saveStay}>Actualizar noches</button>
              <ul className="mt-3 space-y-1">
                {(accountRoom.account?.items || []).map((it) => (
                  <li key={it.id} className="flex justify-between gap-2 border-b border-[color:var(--ui-border)] py-1">
                    <span>{it.quantity} × {it.product_name}</span>
                    <span>{money(it.subtotal)}</span>
                  </li>
                ))}
              </ul>
              <p className="font-bold text-[var(--ui-accent)]">Total {money(accountRoom.account_total)}</p>
            </div>
            <div>
              <p className="text-sm font-semibold mb-2 flex items-center gap-1"><MdShoppingCart /> Cargar producto</p>
              <input className="input-field mb-2" placeholder="Buscar" value={productSearch} onChange={(e) => setProductSearch(e.target.value)} />
              <div className="max-h-72 overflow-auto space-y-1">
                {filteredProducts.map((p) => (
                  <button key={p.id} type="button" disabled={busy} className="w-full text-left rounded-lg border border-[color:var(--ui-border)] px-3 py-2 text-sm hover:bg-[var(--ui-sidebar-hover)]" onClick={() => addProduct(p)}>
                    <span className="font-medium">{p.name}</span>
                    {showStockInOrderingUI(p) ? (
                      <span className={`ml-2 text-xs ${orderingStockCellIsOut(p) ? 'text-red-600' : 'text-[var(--ui-muted)]'}`}>
                        Stock {orderingStockCellText(p)}
                      </span>
                    ) : null}
                    <span className="float-right text-[var(--ui-accent)]">{money(p.price)}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      <HotelRoomAccountModal roomId={pedidoRoomId} onClose={() => { setPedidoRoomId(null); load(); }} />

      <HotelRoomQrModal room={qrRoom} onClose={() => setQrRoom(null)} />

      <HotelCheckoutModal
        room={payRoom}
        onClose={() => setPayRoom(null)}
        onDone={() => { setPayRoom(null); setAccountRoom(null); load(); }}
      />
    </div>
  );
}
