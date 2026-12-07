import { useState, useEffect, useCallback, Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import NotificationCenter from './NotificationCenter';
import { useAuth } from '../context/AuthContext';
import { api } from '../utils/api';
import { isBrowserOffline, isNetworkFailure } from '../utils/offlinePos';
import { useSocket } from '../hooks/useSocket';
import { REFRESH_MS } from '../constants/refreshIntervals';
import { MdPointOfSale, MdLock, MdAdminPanelSettings, MdCheckCircle, MdClose } from 'react-icons/md';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppLocaleBootstrap } from '../hooks/useAppLocaleBootstrap';
import useStaffSessionHeartbeat from '../hooks/useStaffSessionHeartbeat';
import { getShellModuleTitle } from '../utils/shellModuleTitle';
import { useShellTitleOverride } from '../utils/shellTitleOverride';
import { getOfflinePosStatus, subscribeOfflinePos } from '../utils/offlinePos';
import OfflineCajaBanner from './OfflineCajaBanner';
import { useEfactPcRelay } from '../utils/efactPcRelay';
import { clearMasterViewAsOwner } from '../utils/masterViewMode';

export default function Layout() {
  const { t } = useTranslation('common');
  const { t: td } = useTranslation('dashboard');
  useAppLocaleBootstrap();
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 1024 : false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { user, refreshStaffProfile } = useAuth();
  useStaffSessionHeartbeat(user);
  useEfactPcRelay(user);
  const location = useLocation();
  const [cajaOpen, setCajaOpen] = useState(null);
  const [checkingCaja, setCheckingCaja] = useState(true);
  const checkCaja = useCallback(() => {
    api.get('/pos/register-status')
      .then((data) => setCajaOpen(data.is_open))
      .catch((err) => {
        if (isBrowserOffline() || isNetworkFailure(err)) {
          setCajaOpen((prev) => (prev == null ? true : prev));
          return;
        }
        setCajaOpen(false);
      })
      .finally(() => setCheckingCaja(false));
  }, []);

  useSocket('register-update', () => {
    if (user?.role === 'mozo') checkCaja();
  });

  useEffect(() => {
    if (!user || user.type === 'customer' || typeof refreshStaffProfile !== 'function') return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshStaffProfile();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [user, refreshStaffProfile]);

  useEffect(() => {
    if (user?.role === 'mozo') {
      checkCaja();
      const interval = setInterval(checkCaja, REFRESH_MS.LAYOUT_CAJA);
      return () => clearInterval(interval);
    }
    setCajaOpen(true);
    setCheckingCaja(false);
    return undefined;
  }, [user?.role, checkCaja]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!isMobile) {
      setMobileMenuOpen(false);
    }
  }, [isMobile]);

  const isMozoBlocked = user?.role === 'mozo' && cajaOpen === false && !checkingCaja;
  const shellTitleOverride = useShellTitleOverride();
  const shellTitle = shellTitleOverride || getShellModuleTitle(location.pathname, location.search, td);
  const isCajaPage = location.pathname === '/admin/caja' || location.pathname.startsWith('/admin/caja/');
  const isSettingsPage = location.pathname === '/admin/configuracion' || location.pathname.startsWith('/admin/configuracion/');
  const isAlmacenPage = location.pathname === '/admin/almacen' || location.pathname.startsWith('/admin/almacen/');
  const isHrPage = location.pathname === '/admin/tiempo-trabajado' || location.pathname.startsWith('/admin/tiempo-trabajado/');
  /** Caja/config/RRHH: scroll interno del módulo. Almacén: scroll en <main> para que la franja superior no se desplace. */
  const isShellLockedScroll = isCajaPage || isSettingsPage || isAlmacenPage || isHrPage;
  const cajaViewParam = (() => {
    try {
      return new URLSearchParams(location.search).get('view') || 'cobrar';
    } catch (_) {
      return 'cobrar';
    }
  })();
  const isCajaMapView = isCajaPage && cajaViewParam === 'cobrar';
  /**
   * Mapa Cobrar: scroll dentro de POSPanel (overflow-hidden en main).
   * Impresora / ingresos / egresos / etc.: el main debe poder subir y bajar.
   */
  const mainScrollsInternally = isAlmacenPage || (isCajaPage && !isCajaMapView);
  const [internetOnline, setInternetOnline] = useState(() => getOfflinePosStatus().online);

  useEffect(() => {
    if (!isCajaMapView) return undefined;
    const sync = () => setInternetOnline(Boolean(getOfflinePosStatus().online));
    sync();
    const unsub = subscribeOfflinePos((st) => setInternetOnline(Boolean(st?.online)));
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      unsub?.();
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, [isCajaMapView]);

  return (
    <div className="min-h-screen bg-[var(--ui-body-bg)]">
      {isMobile && mobileMenuOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-30 rf-modal-overlay" onClick={() => setMobileMenuOpen(false)} role="presentation" />
      )}
      <Sidebar
        collapsed={collapsed}
        isMobile={isMobile}
        mobileOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        onToggleMenu={() => (isMobile ? setMobileMenuOpen((prev) => !prev) : setCollapsed((prev) => !prev))}
      />
      <div className={`transition-all duration-300 ${isShellLockedScroll ? 'flex flex-col h-dvh overflow-hidden' : ''} ${isMobile ? 'ml-0' : (collapsed ? 'ml-[var(--ui-sidebar-width-collapsed)]' : 'ml-[var(--ui-sidebar-width)]')}`}>
        <header className="rf-shell-header h-[var(--ui-shell-header-h)] shrink-0 flex items-center justify-between px-3 sm:px-6 sticky top-0 z-30 border-b border-[color:var(--ui-sidebar-border)]">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {isMobile ? (
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="rf-sidebar-menu-btn hover:bg-[var(--ui-sidebar-hover)] rounded-lg transition-colors shrink-0 text-[var(--ui-body-text)]"
                aria-label={t('layout.menu', { defaultValue: 'Menú' })}
              >
                <span className="rf-sidebar-burger" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </button>
            ) : null}
            {shellTitle ? (
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <h1 className="text-lg sm:text-2xl font-bold text-[var(--ui-body-text)] truncate leading-tight rf-page-title min-w-0">
                  {shellTitle}
                </h1>
                {isCajaMapView ? (
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-full border shrink-0 ${
                      internetOnline
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                        : 'bg-red-50 border-red-200 text-red-600'
                    }`}
                    title={internetOnline ? 'Con internet' : 'Sin internet'}
                    aria-label={internetOnline ? 'Con internet' : 'Sin internet'}
                  >
                    {internetOnline
                      ? <MdCheckCircle className="text-lg" />
                      : <MdClose className="text-lg" />}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {user?.role === 'master_admin' && (
              <Link
                to="/master"
                onClick={() => clearMasterViewAsOwner()}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-accent-muted)] hover:bg-[var(--ui-sidebar-hover)]"
              >
                <MdAdminPanelSettings className="text-base" /> {t('layout.masterPanel')}
              </Link>
            )}
            {isMozoBlocked && (
              <span className="flex items-center gap-1.5 px-2 sm:px-3 py-1 bg-[var(--ui-sidebar-active-bg)] text-[var(--ui-body-text)] text-xs rounded-full font-medium border border-[color:var(--ui-border)]">
                <MdLock className="text-sm" /> <span className="hidden xs:inline">{t('layout.registerClosed')}</span>
              </span>
            )}
            <NotificationCenter />
            {!isMobile && <div className="h-8 w-px bg-[color:var(--ui-border)]" />}
            <Link
              to="/admin/perfil"
              title="Mi perfil"
              className="rf-shell-control flex h-10 sm:h-12 items-center gap-2 sm:gap-2.5 shrink-0 rounded-md border px-1.5 sm:px-2.5 transition-all hover:-translate-y-px"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 bg-gradient-to-br from-sky-400 to-blue-700 rounded-full flex items-center justify-center border border-white/60 shadow-sm">
                <span className="text-white text-xs sm:text-sm font-bold uppercase">{user?.full_name?.[0] || user?.username?.[0] || 'U'}</span>
              </div>
              <div className="hidden sm:block min-w-0 max-w-36 text-left">
                <p className="text-sm font-semibold text-[var(--ui-body-text)] leading-tight truncate">{user?.full_name || user?.username}</p>
                <p className="text-xs text-[var(--ui-muted)] capitalize leading-tight mt-0.5 truncate">{t(`roles.${user?.role}`, { defaultValue: user?.role })}</p>
              </div>
            </Link>
          </div>
        </header>
        <div className="shrink-0">
          <OfflineCajaBanner />
        </div>
        <main className={`rf-main-content bg-[var(--ui-body-bg)] ${
          isSettingsPage ? 'p-0' : 'p-3 sm:p-6'
        } ${
          isShellLockedScroll
            ? `flex-1 min-h-0 flex flex-col ${
                mainScrollsInternally
                  ? 'overflow-y-auto overscroll-y-contain'
                  : 'overflow-hidden'
              }`
            : 'min-h-[calc(100vh-var(--ui-shell-header-h))]'
        }`}>
          {isMozoBlocked ? (
            <div className="flex flex-col items-center justify-center py-32 text-center">
              <div className="w-24 h-24 bg-[var(--ui-surface)] rounded-3xl flex items-center justify-center mb-6 border border-[color:var(--ui-border)]">
                <MdPointOfSale className="text-5xl text-[var(--ui-accent-muted)]" />
              </div>
              <div className="w-16 h-16 bg-[var(--ui-body-bg)] rounded-full flex items-center justify-center mb-4 -mt-10 ml-14 border-4 border-[var(--ui-surface)]">
                <MdLock className="text-2xl text-[var(--ui-accent)]" />
              </div>
              <h2 className="text-2xl font-bold text-[var(--ui-body-text)] mb-2">{t('layout.registerNotOpenTitle')}</h2>
              <p className="text-[var(--ui-muted)] max-w-md mb-4">
                {t('layout.registerNotOpenBody')}
              </p>
              <div className="flex items-center gap-2 px-4 py-2 bg-[var(--ui-surface)] border border-[color:var(--ui-border)] rounded-xl text-sm text-[var(--ui-accent-muted)]">
                <MdPointOfSale />
                <span>{t('layout.waitingRegister')}</span>
                <div className="animate-spin w-4 h-4 border-2 border-[var(--ui-accent-muted)] border-t-transparent rounded-full ml-1" />
              </div>
            </div>
          ) : checkingCaja ? (
            <div className="flex justify-center py-16">
              <div className="rf-loader rf-loader--md" />
            </div>
          ) : (
            <Suspense fallback={<div className="min-h-[40vh] flex items-center justify-center"><div className="rf-loader rf-loader--md" /></div>}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
    </div>
  );
}
