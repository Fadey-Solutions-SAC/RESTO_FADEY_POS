import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { api, resolveMediaUrl, formatDateTime } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { getSocket } from '../hooks/useSocket';
import StaffTeamChat from './StaffTeamChat';
import { lazyWithRetry } from '../utils/lazyWithRetry';

/* El chat de IA trae los gráficos (recharts): se baja aparte para no pesar en todas las pantallas. */
const FadeyAiChatPanel = lazyWithRetry(() => import('./FadeyAiChatPanel'));
import DevicePermissionsBanner from './DevicePermissionsBanner';
import SwipeToDismiss from './SwipeToDismiss';
import toast from 'react-hot-toast';
import { MdClose, MdChat, MdNotifications, MdDelete, MdUpload, MdRestaurant } from 'react-icons/md';
import { FADEY_AI_TAGLINE, FADEY_AI_CREATOR_MODE, getFadeyAiAvatarSrc, OPEN_FADEY_AI_EVENT, isFadeyAiCreatorMode } from '../constants/fadeyAiBranding';
import {
  PAGO_USO_SUBIR_COMPROBANTE_AVISO_TITLE,
  PAGO_PLAN_MODULE_PATH,
  isPagoPlanAvisoTitle,
} from '../constants/masterNotifications';
import {
  archiveReservationCajaAviso,
  getSessionReservationCajaAvisos,
  removeSessionReservationCajaAviso,
  RESERVA_CAJA_AVISOS_EVENT,
} from '../utils/reservationCajaAvisosSession';
import {
  playNotificationSound,
  preloadNotificationSound,
  unlockNotificationAudio,
} from '../utils/playNotificationSound';
import { SOUND_PREFS_EVENT, areWindowsNotificationsEnabled } from '../utils/soundPrefs';
import { DEVICE_PERMISSIONS_EVENT } from '../utils/devicePermissions';
import { syncPushSubscription } from '../utils/webPush';

const DISMISSED_AVISOS_STORAGE_KEY = 'admin_avisos_descartados_v1';
const STAFF_CHAT_ROLES = new Set(['admin', 'cajero', 'mozo', 'cocina', 'bar', 'delivery', 'produccion']);
const MESSAGE_TOAST_MS = 5000;

function loadDismissedAvisoIds() {
  try {
    const raw = localStorage.getItem(DISMISSED_AVISOS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function saveDismissedAvisoIds(ids) {
  try {
    localStorage.setItem(DISMISSED_AVISOS_STORAGE_KEY, JSON.stringify([...new Set(ids.map(String))]));
  } catch {
    /* quota / private mode */
  }
}

function clearDismissedAvisoIdsStorage() {
  try {
    localStorage.removeItem(DISMISSED_AVISOS_STORAGE_KEY);
  } catch {
    /* noop */
  }
}

function showIncomingMessageToast(msg) {
  const name = String(msg.sender_name || (msg.recipient_id ? 'Mensaje privado' : 'Equipo')).trim() || 'Mensaje';
  const body = String(msg.body || '').trim() || '(sin texto)';
  toast.custom(
    () => (
      <div
        className="max-w-sm w-[min(100vw-2rem,22rem)] rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] shadow-lg px-4 py-3 text-[var(--ui-body-text)]"
        role="status"
      >
        <p className="text-sm font-semibold flex items-center gap-1.5">
          <MdChat className="text-[var(--ui-accent)] shrink-0" />
          {name}
        </p>
        <p className="text-xs mt-1.5 text-[var(--ui-body-text)] whitespace-pre-wrap break-words line-clamp-4">
          {body}
        </p>
      </div>
    ),
    { duration: MESSAGE_TOAST_MS, id: `staff-chat-${msg.id || Date.now()}` },
  );
}

const ORDER_READY_TOAST_MS = 15000;

function showOrderReadyToast(evt) {
  const id = `order-ready-${evt.order_id}-${evt.station || 'all'}`;
  const title = evt.all_ready ? `Pedido ${evt.place} está listo` : `${evt.place} — ${evt.station_name || 'Área'} listo`;
  const detail = evt.all_ready
    ? 'Puedes recogerlo y llevarlo.'
    : `Aún falta: ${(evt.pending_areas || []).join(', ') || 'otra área'}.`;
  toast.custom(
    (tt) => (
      <div
        className="max-w-sm w-[min(100vw-2rem,22rem)] rounded-xl border-2 border-emerald-500 bg-[var(--ui-surface)] shadow-xl px-4 py-3 text-[var(--ui-body-text)]"
        role="alert"
      >
        <div className="flex items-start gap-3">
          <MdRestaurant className="text-2xl text-emerald-500 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">{title}</p>
            <p className="text-xs mt-1 text-[var(--ui-muted)]">
              {evt.order_number ? `#${evt.order_number} · ` : ''}{detail}
            </p>
          </div>
          <button
            type="button"
            onClick={() => toast.dismiss(tt.id)}
            className="p-1 rounded-lg hover:bg-[var(--ui-sidebar-hover)] text-[var(--ui-muted)]"
            aria-label="Cerrar"
          >
            <MdClose />
          </button>
        </div>
      </div>
    ),
    { duration: ORDER_READY_TOAST_MS, id, position: 'top-center' },
  );
}

const SOLD_OUT_TOAST_MS = 10000;

/** Aviso a todo el personal: un producto se agotó o volvió a estar disponible. */
function showSoldOutToast(evt, title, message) {
  toast.custom(
    (tt) => (
      <div
        className={`max-w-sm w-[min(100vw-2rem,22rem)] rounded-xl border-2 ${evt.sold_out ? 'border-red-500' : 'border-emerald-500'} bg-[var(--ui-surface)] shadow-xl px-4 py-3 text-[var(--ui-body-text)]`}
        role="alert"
      >
        <div className="flex items-start gap-3">
          <MdRestaurant className={`text-2xl shrink-0 mt-0.5 ${evt.sold_out ? 'text-red-500' : 'text-emerald-500'}`} />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold">{title}</p>
            <p className="text-xs mt-1 text-[var(--ui-muted)]">{message}</p>
          </div>
          <button
            type="button"
            onClick={() => toast.dismiss(tt.id)}
            className="p-1 rounded-lg hover:bg-[var(--ui-sidebar-hover)] text-[var(--ui-muted)]"
            aria-label="Cerrar"
          >
            <MdClose />
          </button>
        </div>
      </div>
    ),
    { duration: SOLD_OUT_TOAST_MS, id: `sold-out-${evt.product_id}`, position: 'top-center' },
  );
}

function showOrderReadySystemNotification(evt) {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (!areWindowsNotificationsEnabled()) return;
    if (Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
    const n = new Notification(evt.message || `Pedido ${evt.place} está listo`, { tag: `order-ready-${evt.order_id}` });
    n.onclick = () => {
      try {
        window.focus();
      } catch (_) {
        /* noop */
      }
      n.close();
    };
  } catch (_) {
    /* noop */
  }
}

/**
 * Tres botones: IA Fadey (PIX), Notificaciones (megáfono) y Mensajes (chat del equipo).
 */
export default function NotificationCenter({ className = '' }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const showAvisosBtn = Boolean(user) && user?.type !== 'customer';
  const roleLc = String(user?.role || '').toLowerCase();
  const isRestaurantStaff = Boolean(user?.id)
    && user?.type !== 'customer'
    && (roleLc === 'master_admin' || STAFF_CHAT_ROLES.has(roleLc) || !roleLc);
  const canUseStaffChat = isRestaurantStaff;
  const canUseFadeyAi = isRestaurantStaff && (roleLc === 'master_admin' || Boolean(user?.fadey_ai_enabled));
  const creatorMode = isFadeyAiCreatorMode(user);

  const seesPagoUsoAviso = user?.role === 'admin' || user?.role === 'master_admin';

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(showAvisosBtn ? 'avisos' : (canUseFadeyAi ? 'ia' : 'chat'));
  const [unreadChat, setUnreadChat] = useState(0);
  const [adminNotifications, setAdminNotifications] = useState([]);
  const [sessionReservaAvisos, setSessionReservaAvisos] = useState(() => getSessionReservationCajaAvisos());
  const [avisoToDismiss, setAvisoToDismiss] = useState(null);
  const [pendingAiPrompt, setPendingAiPrompt] = useState('');
  const [dismissBusy, setDismissBusy] = useState(false);

  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const chatActiveRef = useRef(false);
  const fadeyAiChatRef = useRef(null);
  const knownAdminNotifIdsRef = useRef(null);
  const knownReservaAvisoIdsRef = useRef(null);
  const migratedDismissalsRef = useRef(false);

  const visibleAdminNotifications = useMemo(() => {
    let list = [
      ...sessionReservaAvisos,
      ...adminNotifications,
    ];
    if (!seesPagoUsoAviso) {
      list = list.filter((n) => n.title !== PAGO_USO_SUBIR_COMPROBANTE_AVISO_TITLE);
    }
    return list;
  }, [adminNotifications, seesPagoUsoAviso, sessionReservaAvisos]);

  const isChatActive = open && tab === 'chat';
  chatActiveRef.current = isChatActive;

  useEffect(() => {
    if (!showAvisosBtn && tab === 'avisos') {
      setTab(canUseFadeyAi ? 'ia' : 'chat');
    }
  }, [showAvisosBtn, tab, canUseFadeyAi]);

  useEffect(() => {
    if (!canUseFadeyAi && tab === 'ia') {
      setTab(showAvisosBtn ? 'avisos' : 'chat');
    }
  }, [canUseFadeyAi, tab, showAvisosBtn]);

  useEffect(() => {
    const openIa = (event) => {
      if (!canUseFadeyAi) return;
      const prompt = String(event?.detail?.prompt || '').trim();
      if (prompt) setPendingAiPrompt(prompt);
      setTab('ia');
      setOpen(true);
    };
    window.addEventListener(OPEN_FADEY_AI_EVENT, openIa);
    return () => window.removeEventListener(OPEN_FADEY_AI_EVENT, openIa);
  }, [canUseFadeyAi]);

  useEffect(() => {
    if (!open || tab !== 'ia' || !pendingAiPrompt) return undefined;
    const prompt = pendingAiPrompt;
    let t;
    let tries = 0;
    const deliver = () => {
      /* El panel puede seguir bajando su chunk: reintentar hasta ~10 s. */
      if (!fadeyAiChatRef.current?.sendPrompt && tries < 40) {
        tries += 1;
        t = setTimeout(deliver, 250);
        return;
      }
      fadeyAiChatRef.current?.sendPrompt?.(prompt);
      setPendingAiPrompt('');
      fadeyAiChatRef.current?.focusInput?.();
    };
    t = setTimeout(deliver, 350);
    return () => clearTimeout(t);
  }, [open, tab, pendingAiPrompt]);
  useEffect(() => {
    preloadNotificationSound('message');
    preloadNotificationSound('system');
  }, []);

  useEffect(() => {
    if (!isRestaurantStaff || roleLc === 'master_admin') return undefined;
    const sync = () => void syncPushSubscription();
    sync();
    window.addEventListener(SOUND_PREFS_EVENT, sync);
    window.addEventListener(DEVICE_PERMISSIONS_EVENT, sync);
    return () => {
      window.removeEventListener(SOUND_PREFS_EVENT, sync);
      window.removeEventListener(DEVICE_PERMISSIONS_EVENT, sync);
    };
  }, [isRestaurantStaff, roleLc, user?.id]);

  useEffect(() => {
    if (!showAvisosBtn) return undefined;
    let cancelled = false;

    const load = () => {
      api.get('/master-admin/admin-notifications')
        .then((data) => {
          if (cancelled) return;
          const list = Array.isArray(data) ? data : [];
          const ids = new Set(list.map((n) => String(n?.id || '')).filter(Boolean));
          const known = knownAdminNotifIdsRef.current;
          if (known) {
            const fresh = list.find((n) => n?.id != null && !known.has(String(n.id)));
            if (fresh) {
              playNotificationSound('system', `admin-${fresh.id}`);
            }
          }
          knownAdminNotifIdsRef.current = ids;
          setAdminNotifications(list);
        })
        .catch(() => {
          if (!cancelled) setAdminNotifications([]);
        });
    };

    const migrateLocalDismissals = async () => {
      if (migratedDismissalsRef.current) return;
      migratedDismissalsRef.current = true;
      const localIds = loadDismissedAvisoIds().filter((id) => id && !String(id).startsWith('reserva_caja_'));
      if (!localIds.length) return;
      try {
        await api.post('/master-admin/admin-notifications/dismiss-bulk', { ids: localIds });
        clearDismissedAvisoIdsStorage();
        load();
      } catch (_) {
        /* si falla, se reintenta en la próxima sesión */
        migratedDismissalsRef.current = false;
      }
    };

    load();
    void migrateLocalDismissals();
    const interval = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [showAvisosBtn]);

  useEffect(() => {
    const refresh = () => {
      const list = getSessionReservationCajaAvisos();
      const ids = new Set(list.map((n) => String(n?.id || '')).filter(Boolean));
      const known = knownReservaAvisoIdsRef.current;
      if (known) {
        const fresh = list.find((n) => n?.id != null && !known.has(String(n.id)));
        if (fresh) {
          playNotificationSound('system', `reserva-${fresh.id}`);
        }
      }
      knownReservaAvisoIdsRef.current = ids;
      setSessionReservaAvisos(list);
    };
    refresh();
    window.addEventListener(RESERVA_CAJA_AVISOS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(RESERVA_CAJA_AVISOS_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const onUnreadDelta = useCallback((n) => {
    setUnreadChat((u) => u + n);
  }, []);

  useEffect(() => {
    if (!canUseStaffChat) return undefined;
    const s = getSocket();
    const join = () => {
      try {
        const token = localStorage.getItem('token');
        if (token) s.emit('join-staff', { token });
      } catch (_) {
        /* noop */
      }
    };
    join();
    s.on('connect', join);

    const onMsg = (msg) => {
      if (!msg?.id) return;
      const me = String(user.id);
      const sender = String(msg.sender_id || '');
      if (!sender || sender === me) return;
      if (msg.recipient_id != null && String(msg.recipient_id) !== '' && String(msg.recipient_id) !== me) {
        return;
      }
      playNotificationSound('message', `chat-${msg.id}`);
      if (chatActiveRef.current) return;
      setUnreadChat((u) => u + 1);
      showIncomingMessageToast(msg);
    };

    const onOrderReady = (evt) => {
      if (!evt?.order_id) return;
      playNotificationSound('ready', `waiter-ready-${evt.order_id}-${evt.station || ''}`);
      showOrderReadyToast(evt);
      showOrderReadySystemNotification(evt);
    };

    const onSoldOut = (evt) => {
      if (!evt?.product_id || String(evt.by_user_id || '') === String(user.id)) return;
      const title = evt.sold_out ? `${evt.product_name} se agotó` : `${evt.product_name} disponible de nuevo`;
      const message = evt.sold_out
        ? `Marcado por ${evt.by || 'el personal'}. Ya no se puede agregar a una cuenta.`
        : `Habilitado por ${evt.by || 'el personal'}.`;
      playNotificationSound('message', `sold-out-${evt.product_id}-${evt.at}`);
      showSoldOutToast(evt, title, message);
      archiveReservationCajaAviso({ id: `agotado-${evt.product_id}-${evt.at}`, title, message, created_at: evt.at });
    };

    s.on('staff-chat-message', onMsg);
    s.on('waiter-order-ready', onOrderReady);
    s.on('product-sold-out', onSoldOut);
    return () => {
      s.off('connect', join);
      s.off('staff-chat-message', onMsg);
      s.off('waiter-order-ready', onOrderReady);
      s.off('product-sold-out', onSoldOut);
    };
  }, [canUseStaffChat, user?.id]);

  useEffect(() => {
    if (isChatActive) setUnreadChat(0);
  }, [isChatActive]);

  useEffect(() => {
    if (!open) return undefined;

    const onPointerDown = (event) => {
      if (avisoToDismiss) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      if (avisoToDismiss) setAvisoToDismiss(null);
      else setOpen(false);
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, avisoToDismiss]);

  const dismissAvisoNow = async (aviso) => {
    if (!aviso?.id || dismissBusy) return;
    const id = String(aviso.id);
    if (aviso.source === 'reservation_caja' || String(id).startsWith('reserva_caja_')) {
      removeSessionReservationCajaAviso(id);
      setAvisoToDismiss(null);
      return;
    }
    setDismissBusy(true);
    try {
      await api.post(`/master-admin/admin-notifications/${encodeURIComponent(id)}/dismiss`);
      setAdminNotifications((prev) => prev.filter((n) => String(n.id) !== id));
      const local = loadDismissedAvisoIds().filter((x) => String(x) !== id);
      saveDismissedAvisoIds(local);
      setAvisoToDismiss(null);
    } catch (err) {
      toast.error(err?.message || 'No se pudo quitar el aviso');
    } finally {
      setDismissBusy(false);
    }
  };

  const confirmDismissAviso = async () => {
    if (!avisoToDismiss) return;
    await dismissAvisoNow(avisoToDismiss);
  };

  const openWithTab = (nextTab) => {
    void unlockNotificationAudio();
    setOpen((prev) => {
      if (prev && tab === nextTab) return false;
      return true;
    });
    setTab(nextTab);
  };

  const panelTitle = tab === 'avisos' ? 'Notificaciones' : tab === 'ia' ? 'IA Fadey' : 'Mensajes';

  const panel =
    open && typeof document !== 'undefined'
      ? createPortal(
          <>
            <div
              className="fixed inset-0 z-[90] bg-black/20"
              onClick={() => {
                if (avisoToDismiss) setAvisoToDismiss(null);
                else setOpen(false);
              }}
              aria-hidden
            />
            <div
              ref={panelRef}
              className={`fixed z-[100] top-[calc(var(--ui-shell-header-h,3.5rem)+0.35rem)] bottom-3 left-2 right-2 sm:left-auto sm:right-6 w-auto sm:w-[min(100vw-1.5rem,420px)] h-auto max-h-none flex flex-col rounded-2xl border shadow-2xl overflow-hidden ${
                tab === 'ia'
                  ? 'rf-fadey-ai-shell'
                  : 'border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)]'
              }`}
              role="dialog"
              aria-label={panelTitle}
            >
              <div
                className={`flex items-center justify-between shrink-0 ${
                  tab === 'ia'
                    ? 'rf-fadey-ai-header'
                    : 'px-3.5 py-3 border-b border-[color:var(--ui-border)] bg-[var(--ui-surface-2)]'
                }`}
              >
                {tab === 'ia' ? (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="rf-fadey-ai-header-avatar rf-fadey-ai-header-avatar--photo" aria-hidden>
                      <img src={getFadeyAiAvatarSrc('saludo')} alt="" className="rf-fadey-ai-pix rf-fadey-ai-pix--header" draggable={false} />
                    </div>
                    <div className="rf-fadey-ai-header-text">
                      <span className="rf-fadey-ai-header-name">IA Fadey</span>
                      <span className="rf-fadey-ai-header-sub">
                        {creatorMode ? FADEY_AI_CREATOR_MODE.tagline : FADEY_AI_TAGLINE}
                      </span>
                    </div>
                  </div>
                ) : tab === 'avisos' ? (
                  <p className="text-sm font-semibold text-[var(--ui-body-text)] flex items-center gap-2 min-w-0">
                    <img
                      src={getFadeyAiAvatarSrc('saludo')}
                      alt=""
                      className="w-8 h-8 rounded-full object-cover border border-[color:var(--ui-border)] shrink-0"
                      draggable={false}
                    />
                    <span className="truncate">{panelTitle}</span>
                  </p>
                ) : (
                  <p className="text-sm font-semibold text-[var(--ui-body-text)] flex items-center gap-2">
                    <MdChat className="text-lg text-[var(--ui-accent)]" />
                    {panelTitle}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className={`p-1.5 rounded-lg ${
                    tab === 'ia'
                      ? 'rf-fadey-ai-header-close hover:bg-black/5'
                      : 'hover:bg-[var(--ui-sidebar-hover)] text-[var(--ui-muted)]'
                  }`}
                  aria-label="Cerrar"
                >
                  <MdClose className="text-lg" />
                </button>
              </div>

              <div className="relative flex-1 min-h-0 flex flex-col">
                <div className={`flex-1 min-h-0 overflow-hidden flex flex-col ${tab === 'ia' ? 'p-0' : 'p-3'}`}>
                {tab === 'avisos' && showAvisosBtn && (
                  <div className="h-full overflow-y-auto space-y-2">
                    {visibleAdminNotifications.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 text-center">
                        <img
                          src={getFadeyAiAvatarSrc('saludo')}
                          alt=""
                          className="w-14 h-14 rounded-full object-cover border border-[color:var(--ui-border)]"
                          draggable={false}
                        />
                        <p className="text-sm text-[var(--ui-muted)]">Sin avisos del sistema.</p>
                      </div>
                    ) : (
                      visibleAdminNotifications.slice(0, 15).map((n) => (
                        <SwipeToDismiss
                          key={n.id}
                          disabled={dismissBusy}
                          onDismiss={() => void dismissAvisoNow(n)}
                          className="rounded-xl"
                        >
                          <div className="rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] p-3">
                            <div className="flex items-start gap-2.5">
                              <img
                                src={getFadeyAiAvatarSrc('notif')}
                                alt=""
                                className="w-9 h-9 rounded-full object-cover border border-[color:var(--ui-border)] shrink-0 mt-0.5"
                                draggable={false}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-sm font-semibold text-[var(--ui-body-text)] pr-2 flex-1 min-w-0 select-none cursor-default">
                                    {n.title}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setAvisoToDismiss(n)}
                                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium bg-red-950/60 hover:bg-red-900/70 text-red-200 border border-red-800/50"
                                    aria-label="Quitar aviso de la lista"
                                  >
                                    <MdDelete className="text-sm" />
                                    Quitar
                                  </button>
                                </div>
                                <p className="text-[10px] text-[var(--ui-muted)] mt-1">
                                  Desliza para quitar · {formatDateTime(n.created_at)}
                                </p>
                                {n.image_url ? (
                                  <div className="mt-2 -mx-0.5 rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-body-bg)] overflow-hidden">
                                    <img
                                      src={resolveMediaUrl(n.image_url)}
                                      alt=""
                                      className="w-full h-auto max-h-[min(42vh,320px)] object-contain object-center block"
                                    />
                                  </div>
                                ) : null}
                                <p className="text-xs text-[var(--ui-body-text)] mt-2 whitespace-pre-wrap select-text">{n.message}</p>
                                {seesPagoUsoAviso && isPagoPlanAvisoTitle(n.title) ? (
                                  <button
                                    type="button"
                                    className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--ui-accent)] px-3 py-2.5 text-sm font-semibold text-[#fff] hover:opacity-95"
                                    onClick={() => {
                                      setOpen(false);
                                      navigate(PAGO_PLAN_MODULE_PATH);
                                    }}
                                  >
                                    <MdUpload className="text-lg" />
                                    Cargar Comprobante
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </SwipeToDismiss>
                      ))
                    )}
                  </div>
                )}
                {canUseFadeyAi ? (
                  <div className={tab === 'ia' ? 'h-full min-h-0 flex flex-col' : 'hidden'}>
                    <Suspense fallback={<div className="flex-1 flex items-center justify-center"><div className="rf-loader rf-loader--md" /></div>}>
                    <FadeyAiChatPanel
                      ref={fadeyAiChatRef}
                      isActive={open && tab === 'ia'}
                      suggested={
                        creatorMode
                          ? FADEY_AI_CREATOR_MODE.suggested
                          : [
                            '¿Quién está en jornada ahora?',
                            '¿Cómo va la productividad del equipo?',
                            '¿Hay demoras en cocina?',
                            '¿Cuánto vendí esta semana?',
                            '¿Cómo marcar asistencia con QR?',
                          ]
                      }
                    />
                    </Suspense>
                  </div>
                ) : null}
                {canUseStaffChat ? (
                  <div className={tab === 'chat' ? 'h-full min-h-0 flex flex-col' : 'hidden'}>
                    <StaffTeamChat
                      isActive={isChatActive}
                      onUnreadDelta={onUnreadDelta}
                      suppressExternalNotify
                    />
                  </div>
                ) : tab === 'chat' ? (
                  <p className="text-sm text-[var(--ui-muted)] text-center py-8">
                    El chat interno es solo para personal del restaurante.
                  </p>
                ) : null}
                </div>

                {avisoToDismiss ? (
                  <div
                    className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-black/35"
                    role="dialog"
                    aria-modal="true"
                    aria-label="Confirmar borrar aviso"
                  >
                    <div
                      className="w-full max-w-[260px] rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] shadow-lg p-4"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <p className="text-sm text-center text-[var(--ui-body-text)] leading-snug">
                        Al borrar se perderá para siempre, ¿seguro?
                      </p>
                      <div className="mt-4 flex gap-2">
                        <button
                          type="button"
                          className="btn-secondary flex-1 text-sm py-2"
                          onClick={() => setAvisoToDismiss(null)}
                          disabled={dismissBusy}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="flex-1 text-sm py-2 rounded-lg bg-red-600 text-white font-medium hover:bg-red-700 disabled:opacity-60"
                          onClick={() => void confirmDismissAviso()}
                          disabled={dismissBusy}
                        >
                          {dismissBusy ? 'Borrando…' : 'Borrar'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </>,
          document.body,
        )
      : null;

  const btnClass = (active) =>
    `rf-shell-control relative grid h-9 w-9 sm:h-10 sm:w-10 shrink-0 place-items-center rounded-md border transition-all ${
      active
        ? 'rf-shell-control--active text-[var(--ui-accent)] ring-1 ring-[color:var(--ui-accent)]/15'
        : 'text-[var(--ui-body-text)] hover:-translate-y-px'
    }`;

  if (!user || user?.type === 'customer') return null;

  return (
    <div ref={rootRef} className={`relative flex items-center gap-1.5 sm:gap-2 shrink-0 ${className}`}>
      {canUseFadeyAi ? (
        <button
          type="button"
          onClick={() => openWithTab('ia')}
          className={btnClass(open && tab === 'ia')}
          title="IA"
          aria-expanded={open && tab === 'ia'}
          aria-label="IA Fadey"
        >
          <img
            src={getFadeyAiAvatarSrc('saludo')}
            alt="PIX"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover"
            draggable={false}
          />
        </button>
      ) : null}

      {showAvisosBtn ? (
        <button
          type="button"
          onClick={() => openWithTab('avisos')}
          className={btnClass(open && tab === 'avisos')}
          title="Notificaciones"
          aria-expanded={open && tab === 'avisos'}
          aria-label="Notificaciones"
        >
          <MdNotifications className="text-[1.3rem] sm:text-[1.35rem]" />
          {visibleAdminNotifications.length > 0 ? (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-[10px] font-bold leading-none bg-red-500 text-white rounded-full ring-2 ring-[color:var(--ui-surface)] shadow-sm">
              {visibleAdminNotifications.length > 99 ? '99+' : visibleAdminNotifications.length}
            </span>
          ) : null}
        </button>
      ) : null}

      <button
        type="button"
        onClick={() => openWithTab('chat')}
        className={btnClass(open && tab === 'chat')}
        title="Mensajes"
        aria-expanded={open && tab === 'chat'}
        aria-label="Mensajes"
      >
        <MdChat className="text-[1.3rem] sm:text-[1.35rem]" />
        {unreadChat > 0 ? (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-[10px] font-bold leading-none bg-red-500 text-white rounded-full ring-2 ring-[color:var(--ui-surface)] shadow-sm">
            {unreadChat > 99 ? '99+' : unreadChat}
          </span>
        ) : null}
      </button>

      {panel}
      <DevicePermissionsBanner role={roleLc} />
    </div>
  );
}
