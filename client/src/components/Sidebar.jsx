import { useState, useCallback, useMemo, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { api } from '../utils/api';
import { ADMIN_MODULE_PATHS, PRIMARY_MODULE_BY_ROLE, canAccessProductionArea, canAccessStaffModule, hasModulePermission } from '../utils/staffModuleAccess';
import { HOTEL_SECTIONS } from './hotel/hotelNav';
import { groupNavLinks, sortProductionAreasForNav } from '../utils/navMenuGroups';
import { useShowDeliveryUi } from '../hooks/useDeliveryEnabled';
import { useShowHotelUi } from '../hooks/useHotelEnabled';
import { usePrintingModule } from '../hooks/usePrintingModule';
import EndShiftModal from './EndShiftModal';
import AdminAttendanceReviewModal from './AdminAttendanceReviewModal';
import {
  MdDashboard, MdAttachMoney, MdPointOfSale, MdEventSeat,
  MdCreditCard, MdPeopleAlt, MdRestaurantMenu, MdLocalOffer,
  MdWarehouse, MdDeliveryDining, MdAssessment,
  MdInsights, MdStorefront, MdSettings, MdLogout, MdTableBar, MdGroups, MdKitchen, MdLocalBar, MdTouchApp, MdStars, MdHotel, MdSchool,
  MdSpaceDashboard, MdBed, MdEventAvailable, MdPeople, MdMeetingRoom, MdPayments, MdCleaningServices, MdTune,
} from 'react-icons/md';
import { getProductionAreaIcon } from '../utils/productionAreaUi';
import { useUiTheme } from '../theme/useUiTheme';
import { getSidebarBrandMark } from '../theme/sidebarBrand';

/** Icono por módulo; etiqueta vía i18n `dashboard:nav.*`. */
const SIDEBAR_LINK_META = {
  escritorio: { icon: MdDashboard, labelKey: 'nav.escritorio', end: true },
  caja: { icon: MdPointOfSale, labelKey: 'nav.caja' },
  mesas: { icon: MdTableBar, labelKey: 'nav.mesas' },
  produccion: { icon: MdKitchen, labelKey: 'nav.produccion' },
  cocina: { icon: MdKitchen, labelKey: 'nav.cocina' },
  bar: { icon: MdLocalBar, labelKey: 'nav.bar' },
  delivery: { icon: MdDeliveryDining, labelKey: 'nav.delivery' },
  hoteleria: { icon: MdHotel, labelKey: 'nav.hoteleria' },
  reservas: { icon: MdEventSeat, labelKey: 'nav.reservas' },
  auto_pedido: { icon: MdTouchApp, labelKey: 'nav.auto_pedido' },
  clientes: { icon: MdPeopleAlt, labelKey: 'nav.clientes' },
  creditos: { icon: MdCreditCard, labelKey: 'nav.creditos' },
  ofertas: { icon: MdLocalOffer, labelKey: 'nav.ofertas' },
  almacen: { icon: MdWarehouse, labelKey: 'nav.almacen' },
  productos: { icon: MdRestaurantMenu, labelKey: 'nav.productos' },
  informes: { icon: MdAssessment, labelKey: 'nav.informes' },
  ventas: { icon: MdAttachMoney, labelKey: 'nav.ventas' },
  indicadores: { icon: MdInsights, labelKey: 'nav.indicadores' },
  fidelizacion: { icon: MdStars, labelKey: 'nav.fidelizacion' },
  mi_restaurant: { icon: MdStorefront, labelKey: 'nav.mi_restaurant' },
  academia: { icon: MdSchool, labelKey: 'nav.academia', isNew: true },
  tiempo_trabajado: { icon: MdGroups, labelKey: 'nav.tiempo_trabajado' },
  configuracion: { icon: MdSettings, labelKey: 'nav.configuracion' },
};

if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
  ADMIN_MODULE_PATHS.forEach((row) => {
    if (!SIDEBAR_LINK_META[row.moduleId]) {
      console.warn(
        `[Sidebar] Falta SIDEBAR_LINK_META para moduleId="${row.moduleId}" (añada icono y etiqueta en Sidebar.jsx).`
      );
    }
  });
}

const CAJA_SUB_IDS = [
  'cobrar', 'apertura_cierre', 'cierres_caja', 'ingresos', 'egresos',
  'impresora',
];
const MI_RESTAURANT_SUB_IDS = [
  'mi_empresa', 'facturacion_electronica', 'pagos_sistema', 'contrato', 'pago_uso_sistema', 'informacion',
];
const ALMACEN_SUB_IDS = [
  'movimiento_interno', 'ir_modulo_logistica', 'requerimiento', 'recepcion', 'proveedores', 'vencimientos', 'ir_modulo_gastos',
];
const INFORMES_SUB_IDS = [
  'ventas', 'descuentos', 'productos', 'caja', 'compras', 'finanzas', 'facturacion', 'inventario',
];

/** Ícono de cada módulo del grupo HOTELERÍA. */
const HOTEL_SECTION_ICONS = {
  dashboard: MdSpaceDashboard,
  habitaciones: MdBed,
  reservas: MdEventAvailable,
  huespedes: MdPeople,
  estadias: MdMeetingRoom,
  cuentas: MdPayments,
  limpieza: MdCleaningServices,
  informes: MdAssessment,
  configuracion: MdTune,
};

export default function Sidebar({ collapsed, isMobile = false, mobileOpen = false, onClose = () => {}, onToggleMenu = () => {} }) {
  const { t } = useTranslation('dashboard');
  const { t: tc } = useTranslation('common');
  const { user, refreshStaffProfile } = useAuth();
  const location = useLocation();
  const uiTheme = useUiTheme();
  const brandMark = getSidebarBrandMark(uiTheme);
  const showDeliveryUi = useShowDeliveryUi();
  const showHotelUi = useShowHotelUi();
  const [productionAreas, setProductionAreas] = useState([]);

  const loadProductionAreas = useCallback(() => {
    api
      .get('/production-areas/active')
      .then((list) => {
        const areas = sortProductionAreasForNav(list);
        // Siempre reemplazar: si se eliminó Cocina/Bar, deben desaparecer del menú.
        setProductionAreas(areas);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadProductionAreas();
    const onAreas = () => {
      loadProductionAreas();
      // Si vinculan el usuario a un área nueva, refrescar production_area_id sin re-login.
      if (typeof refreshStaffProfile === 'function') {
        void refreshStaffProfile();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadProductionAreas();
    };
    window.addEventListener('production-areas-updated', onAreas);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('production-areas-updated', onAreas);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadProductionAreas, location.pathname, refreshStaffProfile]);

  const canSeeProduction =
    canAccessStaffModule(user, { moduleId: 'produccion', roles: ['admin', 'produccion', 'cocina', 'bar'] })
    || hasModulePermission(user, 'cocina')
    || hasModulePermission(user, 'bar');

  const allLinks = useMemo(
    () => {
      const links = [];
      let productionInserted = false;
      for (const row of ADMIN_MODULE_PATHS) {
        if (row.moduleId === 'cocina' || row.moduleId === 'bar' || row.moduleId === 'produccion') {
          if (productionInserted || !canSeeProduction) continue;
          productionInserted = true;
          const role = String(user?.role || '').toLowerCase();
          const ownArea = String(user?.production_area_id || '').trim();
          let areasForNav = [];
          if (role === 'produccion') {
            // Una área vinculada (incluye áreas creadas además de cocina/bar).
            if (ownArea) {
              const match = productionAreas.find((a) => a.id === ownArea);
              areasForNav = match
                ? [match]
                : [{ id: ownArea, name: ownArea }];
            } else {
              areasForNav = [];
            }
          } else if (role === 'cocina') {
            areasForNav = productionAreas.filter((a) => a.id === 'cocina');
            if (!areasForNav.length && (!ownArea || ownArea === 'cocina')) {
              areasForNav = [{ id: 'cocina', name: 'Cocina' }];
            } else if (ownArea && ownArea !== 'cocina') {
              const match = productionAreas.find((a) => a.id === ownArea);
              areasForNav = match ? [match] : [{ id: ownArea, name: ownArea }];
            }
          } else if (role === 'bar') {
            areasForNav = productionAreas.filter((a) => a.id === 'bar');
            if (!areasForNav.length && (!ownArea || ownArea === 'bar')) {
              areasForNav = [{ id: 'bar', name: 'Bar' }];
            } else if (ownArea && ownArea !== 'bar') {
              const match = productionAreas.find((a) => a.id === ownArea);
              areasForNav = match ? [match] : [{ id: ownArea, name: ownArea }];
            }
          } else {
            // Admin u otros con permiso: todas las áreas activas.
            areasForNav = productionAreas;
          }
          for (const area of areasForNav) {
            const idLc = String(area.id || '').toLowerCase();
            const icon = getProductionAreaIcon(area);
            links.push({
              to: `/admin/produccion/${area.id}`,
              icon,
              label: area.name || area.id,
              end: false,
              roles: ['admin', 'produccion', 'cocina', 'bar'],
              moduleId: idLc === 'cocina' ? 'cocina' : idLc === 'bar' ? 'bar' : 'produccion',
              isProductionArea: true,
              productionAreaId: String(area.id || '').trim(),
            });
          }
          continue;
        }
        const meta = SIDEBAR_LINK_META[row.moduleId];
        if (!meta) continue;
        links.push({
          to: row.path,
          icon: meta.icon,
          label: t(meta.labelKey),
          end: Boolean(meta.end),
          roles: row.roles,
          moduleId: row.moduleId,
          moduleIds: row.moduleIds,
          isNew: Boolean(meta.isNew),
        });
      }
      // Asistencia QR: admin bajo RR. HH.; otros roles bajo su módulo operativo (ver submenús abajo).
      return links;
    },
    [t, productionAreas, canSeeProduction, user?.role, user?.production_area_id],
  );
  const [endShiftOpen, setEndShiftOpen] = useState(false);
  const [attendanceReviewOpen, setAttendanceReviewOpen] = useState(false);
  const onAttendanceReviewComplete = useCallback(() => {
    setAttendanceReviewOpen(false);
    setEndShiftOpen(true);
  }, []);

  const handleFinalizarJornadaClick = async () => {
    if (user?.role !== 'admin') {
      setEndShiftOpen(true);
      return;
    }
    try {
      const data = await api.get('/users/attendance-review/today');
      if (Array.isArray(data?.pending) && data.pending.length > 0) {
        setAttendanceReviewOpen(true);
        return;
      }
    } catch (_) {
      /* si falla la comprobación, permitimos abrir cierre para no bloquear */
    }
    setEndShiftOpen(true);
  };
  const roleLc = String(user?.role || '').toLowerCase();
  const [asistenciaQrActiva, setAsistenciaQrActiva] = useState(() => {
    try {
      const v = localStorage.getItem('resto-asistencia-qr-activa');
      if (v === '0' || v === 'false') return false;
      if (v === '1' || v === 'true') return true;
    } catch { /* ignore */ }
    return user?.asistencia_qr_activa == null ? true : Boolean(user.asistencia_qr_activa);
  });

  useEffect(() => {
    api.get('/hr/asistencia-qr-mode')
      .then((mode) => {
        const on = mode?.active !== false;
        setAsistenciaQrActiva(on);
        try { localStorage.setItem('resto-asistencia-qr-activa', on ? '1' : '0'); } catch { /* ignore */ }
      })
      .catch(() => {});
  }, [location.pathname]);

  const onAsistenciaPath = location.pathname.startsWith('/admin/asistencia');
  const [isCajaExpanded, setIsCajaExpanded] = useState(
    location.pathname.startsWith('/admin/caja') || (roleLc === 'cajero' && onAsistenciaPath),
  );
  const [isMiRestaurantExpanded, setIsMiRestaurantExpanded] = useState(location.pathname.startsWith('/admin/mi-restaurant'));
  const [isAlmacenExpanded, setIsAlmacenExpanded] = useState(location.pathname.startsWith('/admin/almacen'));
  const [isInformesExpanded, setIsInformesExpanded] = useState(location.pathname.startsWith('/admin/informes'));
  const [isHotelExpanded, setIsHotelExpanded] = useState(location.pathname.startsWith('/admin/hoteleria'));
  const [isHrExpanded, setIsHrExpanded] = useState(
    location.pathname.startsWith('/admin/tiempo-trabajado')
    || (roleLc === 'admin' && onAsistenciaPath),
  );
  const [isMesasExpanded, setIsMesasExpanded] = useState(
    location.pathname.startsWith('/admin/mesas') || (roleLc === 'mozo' && onAsistenciaPath),
  );
  const [isProdExpanded, setIsProdExpanded] = useState(
    location.pathname.startsWith('/admin/produccion')
    || location.pathname.startsWith('/admin/cocina')
    || location.pathname.startsWith('/admin/bar')
    || (['produccion', 'cocina', 'bar'].includes(roleLc) && onAsistenciaPath),
  );

  useEffect(() => {
    if (location.pathname.startsWith('/admin/tiempo-trabajado') || (roleLc === 'admin' && onAsistenciaPath)) {
      setIsHrExpanded(true);
    }
    if (location.pathname.startsWith('/admin/mesas') || (roleLc === 'mozo' && onAsistenciaPath)) {
      setIsMesasExpanded(true);
    }
    if (location.pathname.startsWith('/admin/caja') || (roleLc === 'cajero' && onAsistenciaPath)) {
      setIsCajaExpanded(true);
    }
    if (location.pathname.startsWith('/admin/hoteleria')) setIsHotelExpanded(true);
    if (
      location.pathname.startsWith('/admin/produccion')
      || location.pathname.startsWith('/admin/cocina')
      || location.pathname.startsWith('/admin/bar')
      || (['produccion', 'cocina', 'bar'].includes(roleLc) && onAsistenciaPath)
    ) {
      setIsProdExpanded(true);
    }
  }, [location.pathname, roleLc, onAsistenciaPath]);

  const hasLinkPermission = (link) => {
    if (link?.isProductionArea) {
      return canAccessProductionArea(user, link.productionAreaId);
    }
    const ids = link.moduleIds?.length ? link.moduleIds : [link.moduleId];
    return ids.some((moduleId) => canAccessStaffModule(user, { moduleId, roles: link.roles }));
  };

  /** Asistencia QR cuelga del módulo del rol (admin → RR. HH.; producción → su área vinculada). */
  const linkHostsAttendanceQr = (link) => {
    if (!asistenciaQrActiva) return false;
    if (roleLc === 'admin' || roleLc === 'master_admin') return link.moduleId === 'tiempo_trabajado';
    if (roleLc === 'mozo') return link.moduleId === 'mesas';
    if (roleLc === 'cajero') return link.moduleId === 'caja';
    if (roleLc === 'produccion' || roleLc === 'cocina' || roleLc === 'bar') {
      if (!link.isProductionArea) return false;
      const own = String(user?.production_area_id || '').trim();
      const linkArea = String(link.productionAreaId || '').trim();
      // Solo bajo el área vinculada al usuario (funciona con 1..N áreas en el sistema).
      if (own) return linkArea === own;
      // Legado cocina/bar sin production_area_id explícito
      if (roleLc === 'cocina') return linkArea === 'cocina';
      if (roleLc === 'bar') return linkArea === 'bar';
      return false;
    }
    return false;
  };

  const attendanceExpandedFor = (link) => {
    if (roleLc === 'admin' || roleLc === 'master_admin') return isHrExpanded;
    if (roleLc === 'mozo') return isMesasExpanded;
    if (roleLc === 'cajero') return isCajaExpanded;
    if (roleLc === 'produccion' || roleLc === 'cocina' || roleLc === 'bar') return isProdExpanded;
    return false;
  };
  const filtered = allLinks
    .filter(hasLinkPermission)
    .filter((link) => link.moduleId !== 'delivery' || showDeliveryUi)
    .filter((link) => link.moduleId !== 'hoteleria' || showHotelUi);
  const subAlmacen = user?.sub_permissions?.almacen || {};
  const almacenSubOptions = ALMACEN_SUB_IDS.filter((id) => {
    if (subAlmacen[id] === false) return false;
    return true;
  }).map((id) => ({ id, label: t(`almacenSub.${id}`) }));
  const informesSubOptions = INFORMES_SUB_IDS
    .filter((id) => id !== 'hoteleria' || showHotelUi)
    .map((id) => ({ id, label: t(`informesSub.${id}`) }));
  const subMi = user?.sub_permissions?.mi_restaurant || {};
  const miRestaurantSubOptionsByPlan = MI_RESTAURANT_SUB_IDS.filter((id) => {
    if (id === 'facturacion_electronica' && subMi[id] !== true && user?.role !== 'master_admin') return false;
    if (subMi[id] === false) return false;
    return true;
  }).map((id) => ({ id, label: t(`miRestaurantSub.${id}`) }));
  /** Respaldo/restauración: solo administrador maestro (API también exige rol). */
  const miRestaurantSubOptions =
    user?.role === 'master_admin'
      ? miRestaurantSubOptionsByPlan
      : miRestaurantSubOptionsByPlan.filter((o) => o.id !== 'informacion');
  const subCaja = user?.sub_permissions?.caja || {};
  const { moduleEnabled: cajaPrinterEnabled } = usePrintingModule('caja');
  const cajaSubOptions = CAJA_SUB_IDS.filter((id) => {
    /** «Operar caja» (vista principal) lo ve siempre quien tiene acceso a Caja. */
    if (id === 'cobrar') return true;
    if (id === 'impresora' && !cajaPrinterEnabled) return false;
    if (subCaja[id] === false) return false;
    if (String(user?.role || '').toLowerCase() === 'cajero' && (id === 'apertura_cierre' || id === 'cierres_caja')) {
      return false;
    }
    return true;
  }).map((id) => ({ id, label: t(`cajaSub.${id}`) }));
  /** 0 = módulo propio del rol (área vinculada en producción), 1 = otras áreas de producción, 2 = resto. */
  const linkPriority = (link) => {
    if (roleLc === 'produccion' || roleLc === 'cocina' || roleLc === 'bar') {
      if (!link.isProductionArea) return 2;
      const own = String(user?.production_area_id || '').trim() || (roleLc === 'produccion' ? '' : roleLc);
      return own && String(link.productionAreaId || '').trim() === own ? 0 : 1;
    }
    const primaryId = PRIMARY_MODULE_BY_ROLE[roleLc];
    return primaryId && link.moduleId === primaryId ? 0 : 2;
  };
  const visibleLinks = roleLc === 'admin' || roleLc === 'master_admin'
    ? filtered
    : filtered
      .map((link, idx) => ({ link, idx, p: linkPriority(link) }))
      .sort((a, b) => a.p - b.p || a.idx - b.idx)
      .map((row) => row.link);
  /** Hotel ya no despliega submódulos: cada sección es un módulo del grupo HOTELERÍA, con su ícono. */
  const navLinks = visibleLinks.flatMap((link) => (link.moduleId !== 'hoteleria'
    ? [link]
    : HOTEL_SECTIONS.map((section) => ({
      ...link,
      to: `/admin/hoteleria?seccion=${section.id}`,
      label: section.label,
      icon: HOTEL_SECTION_ICONS[section.id] || MdHotel,
      hotelSection: section.id,
      isNew: false,
    }))));
  const navGroups = groupNavLinks(navLinks);
  const currentHotelSection = location.pathname.startsWith('/admin/hoteleria')
    ? (new URLSearchParams(location.search).get('seccion') || 'dashboard')
    : '';

  const linkClass = ({ isActive }) =>
    `rf-nav-link ${isActive ? 'rf-nav-link--active' : ''}`;

  const parentLinkClass = (link) => ({ isActive }) => {
    const hostsAtt = linkHostsAttendanceQr(link);
    const active = isActive || (hostsAtt && onAsistenciaPath);
    return `rf-nav-link ${active ? 'rf-nav-link--active' : ''}`;
  };

  const isCollapsed = isMobile ? false : collapsed;

  const renderAsistenciaQrSub = () => (
    <NavLink
      to="/admin/asistencia"
      className={({ isActive }) => `rf-nav-sublink ${isActive ? 'rf-nav-sublink--active' : ''}`}
      onClick={() => { if (isMobile) onClose(); }}
    >
      {t('nav.asistencia', { defaultValue: 'Asistencia QR' })}
    </NavLink>
  );

  return (
    <aside className={`rf-sidebar fixed left-0 top-0 h-full z-40 transition-all duration-300 flex flex-col border-r border-[color:var(--ui-sidebar-border)] ${
      isMobile
        ? `w-72 max-w-[85vw] transform ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`
        : (isCollapsed ? 'w-[var(--ui-sidebar-width-collapsed)]' : 'w-[var(--ui-sidebar-width)]')
    }`}>
      <div
        className={`rf-sidebar-logo-bar flex items-center shrink-0 h-[var(--ui-shell-header-h)] border-b border-[color:var(--ui-sidebar-border)] ${
          isCollapsed ? 'justify-center px-0' : 'gap-1.5 px-2'
        }`}
      >
        {isCollapsed ? (
          <button
            type="button"
            onClick={onToggleMenu}
            className="h-full w-full flex flex-row items-center justify-center gap-1 transition-colors"
            aria-label={tc('layout.menu', { defaultValue: 'Menú' })}
          >
            <img
              src={brandMark.src}
              alt=""
              className="rf-sidebar-brand rf-sidebar-brand--img w-7 h-7 object-contain flex-shrink-0"
              draggable={false}
            />
            <span className="rf-sidebar-burger" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </button>
        ) : (
          <>
            <img
              src={brandMark.src}
              alt=""
              className="rf-sidebar-brand rf-sidebar-brand--img w-9 h-9 object-contain flex-shrink-0"
              draggable={false}
            />
            <span className="rf-sidebar-logo-name rf-font-display" aria-label={tc('layout.brandName')}>
              <span className="rf-sidebar-logo-name__resto">Resto </span>
              <span className="rf-sidebar-logo-name__fadey" style={{ color: brandMark.fadey }}>Fadey</span>
            </span>
            <button
              type="button"
              onClick={onToggleMenu}
              className="rf-sidebar-menu-btn transition-colors"
              aria-label={tc('layout.menu', { defaultValue: 'Menú' })}
            >
              <span className="rf-sidebar-burger" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </button>
          </>
        )}
      </div>

      <nav className="rf-sidebar__nav flex-1 px-1.5 py-2 space-y-0.5 overflow-y-auto scrollbar-thin">
        {navGroups.map((group, groupIndex) => (
          <div key={group.id} className="rf-nav-group-block">
            {!isCollapsed && group.title ? (
              <div className="rf-nav-group" aria-label={`${group.title}. ${group.subtitle}`}>
                <p className="rf-nav-group__title">{t(`navGroups.${group.id}.title`, { defaultValue: group.title })}</p>
                <p className="rf-nav-group__subtitle">{t(`navGroups.${group.id}.subtitle`, { defaultValue: group.subtitle })}</p>
              </div>
            ) : null}
            {isCollapsed && groupIndex > 0 ? <div className="rf-nav-group-divider" aria-hidden="true" /> : null}
            {group.items.map((link) => (
          <div key={link.to}>
            <NavLink
              to={
                link.moduleId === 'caja'
                  ? '/admin/caja?view=cobrar'
                  : link.moduleId === 'informes'
                    ? '/admin/informes?view=ventas'
                    : link.to
              }
              end={link.end}
              className={link.hotelSection
                ? () => `rf-nav-link ${currentHotelSection === link.hotelSection ? 'rf-nav-link--active' : ''}`
                : (linkHostsAttendanceQr(link) ? parentLinkClass(link) : linkClass)}
              title={link.label}
              onClick={(e) => {
                // Menú colapsado: no hay sublista visible → navegar al destino por defecto.
                if (isCollapsed) {
                  if (isMobile) onClose();
                  return;
                }
                // Caja: si ya estás ahí, el clic pliega o despliega los submódulos.
                // Desde otro módulo, el clic entra a Caja.
                if (link.moduleId === 'caja' || link.to === '/admin/caja') {
                  const onCaja = location.pathname.startsWith('/admin/caja');
                  if (onCaja) {
                    e.preventDefault();
                    setIsCajaExpanded((prev) => !prev);
                    return;
                  }
                  setIsCajaExpanded(true);
                  if (isMobile) onClose();
                  return;
                }
                // Módulos con submódulos útiles: solo expandir; navegar al elegir el hijo.
                if (link.to === '/admin/mi-restaurant') {
                  e.preventDefault();
                  setIsMiRestaurantExpanded((prev) => !prev);
                  return;
                }
                if (link.to === '/admin/almacen') {
                  e.preventDefault();
                  setIsAlmacenExpanded((prev) => !prev);
                  return;
                }
                if (link.to === '/admin/informes' || link.moduleId === 'informes') {
                  e.preventDefault();
                  setIsInformesExpanded((prev) => !prev);
                  return;
                }
                if (link.moduleId === 'tiempo_trabajado') {
                  e.preventDefault();
                  setIsHrExpanded((prev) => !prev);
                  return;
                }
                if (link.moduleId === 'mesas') {
                  const isInMesas = location.pathname.startsWith('/admin/mesas');
                  if (isInMesas && asistenciaQrActiva) {
                    e.preventDefault();
                    setIsMesasExpanded((prev) => !prev);
                    return;
                  }
                  setIsMesasExpanded(true);
                }
                if (link.isProductionArea) {
                  const isInProd = location.pathname.startsWith(link.to);
                  if (isInProd && asistenciaQrActiva) {
                    e.preventDefault();
                    setIsProdExpanded((prev) => !prev);
                    return;
                  }
                  setIsProdExpanded(true);
                }
                if (isMobile) onClose();
              }}
            >
              <link.icon className="text-lg flex-shrink-0" />
              {!isCollapsed && <span className={`${link.hotelSection ? 'whitespace-normal' : 'whitespace-nowrap'} leading-snug`}>{link.label}</span>}
              {!isCollapsed && link.isNew && <span className="ml-auto px-1.5 py-0.5 rounded text-[10px] font-bold bg-cyan-500 text-white">NUEVO</span>}
            </NavLink>

            {!isCollapsed && link.moduleId === 'tiempo_trabajado' && isHrExpanded && (
              <div className="mt-1 ml-8 space-y-0.5">
                <NavLink
                  to="/admin/tiempo-trabajado"
                  end
                  className={({ isActive }) => `rf-nav-sublink ${isActive ? 'rf-nav-sublink--active' : ''}`}
                  onClick={() => { if (isMobile) onClose(); }}
                >
                  {t('hrSub.panel', { defaultValue: 'Panel RR. HH.' })}
                </NavLink>
                {asistenciaQrActiva ? renderAsistenciaQrSub() : null}
              </div>
            )}

            {!isCollapsed && linkHostsAttendanceQr(link) && link.moduleId !== 'tiempo_trabajado' && link.moduleId !== 'caja' && attendanceExpandedFor(link) && (
              <div className="mt-1 ml-8 space-y-0.5">
                {renderAsistenciaQrSub()}
              </div>
            )}

            {!isCollapsed && link.to === '/admin/caja' && isCajaExpanded && (
              <div className="mt-1 ml-8 space-y-0.5">
                {cajaSubOptions.map(option => (
                  <NavLink
                    key={option.id}
                    to={`/admin/caja?view=${option.id}`}
                    className={({ isActive }) => {
                      const currentView = new URLSearchParams(location.search).get('view') || 'cobrar';
                      const selected = isActive && currentView === option.id;
                      return `rf-nav-sublink ${selected ? 'rf-nav-sublink--active' : ''}`;
                    }}
                    onClick={() => { if (isMobile) onClose(); }}
                  >
                    {option.label}
                  </NavLink>
                ))}
                {roleLc === 'cajero' && asistenciaQrActiva ? renderAsistenciaQrSub() : null}
              </div>
            )}

            {!isCollapsed && link.to === '/admin/mi-restaurant' && isMiRestaurantExpanded && (
              <div className="mt-1 ml-8 space-y-0.5">
                {miRestaurantSubOptions.map(option => (
                  <NavLink
                    key={option.id}
                    to={`/admin/mi-restaurant?view=${option.id}`}
                    className={({ isActive }) => {
                      const selected = isActive && new URLSearchParams(location.search).get('view') === option.id;
                      return `rf-nav-sublink ${selected ? 'rf-nav-sublink--active' : ''}`;
                    }}
                    onClick={() => { if (isMobile) onClose(); }}
                  >
                    {option.label}
                  </NavLink>
                ))}
              </div>
            )}

            {!isCollapsed && link.to === '/admin/almacen' && isAlmacenExpanded && (
              <div className="mt-1 ml-8 space-y-0.5">
                {almacenSubOptions.map(option => (
                  <NavLink
                    key={option.id}
                    to={`/admin/almacen?view=${option.id}`}
                    className={({ isActive }) => {
                      const selected = isActive && new URLSearchParams(location.search).get('view') === option.id;
                      return `rf-nav-sublink ${selected ? 'rf-nav-sublink--active' : ''}`;
                    }}
                    onClick={() => { if (isMobile) onClose(); }}
                  >
                    <span>{option.label}</span>
                    {option.isNew && <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-cyan-500 text-white">NUEVO</span>}
                  </NavLink>
                ))}
              </div>
            )}

            {!isCollapsed && link.to === '/admin/informes' && isInformesExpanded && (
              <div className="mt-1 ml-8 space-y-0.5">
                {informesSubOptions.map((option) => (
                  <NavLink
                    key={option.id}
                    to={`/admin/informes?view=${option.id}`}
                    className={({ isActive }) => {
                      const raw = new URLSearchParams(location.search).get('view')
                        || new URLSearchParams(location.search).get('seccion')
                        || 'ventas';
                      const current = raw === 'cortesias' ? 'descuentos' : raw;
                      const selected = isActive && current === option.id;
                      return `rf-nav-sublink !whitespace-normal leading-snug ${selected ? 'rf-nav-sublink--active' : ''}`;
                    }}
                    onClick={() => { if (isMobile) onClose(); }}
                  >
                    {option.label}
                  </NavLink>
                ))}
              </div>
            )}

          </div>
            ))}
          </div>
        ))}
      </nav>

      <div className="rf-sidebar__footer p-2 border-t border-[color:var(--ui-sidebar-border)]">
        <button type="button" onClick={() => void handleFinalizarJornadaClick()} className="rf-sidebar__footer-btn flex items-center gap-3 px-3 py-2 w-full transition-colors text-sm" title={tc('layout.endShift')}>
          <MdLogout className="text-lg flex-shrink-0" />
          {!isCollapsed && <span>{tc('layout.endShift')}</span>}
        </button>
      </div>
      <AdminAttendanceReviewModal
        isOpen={attendanceReviewOpen}
        onClose={() => setAttendanceReviewOpen(false)}
        onComplete={onAttendanceReviewComplete}
      />
      <EndShiftModal isOpen={endShiftOpen} onClose={() => setEndShiftOpen(false)} />
    </aside>
  );
}
