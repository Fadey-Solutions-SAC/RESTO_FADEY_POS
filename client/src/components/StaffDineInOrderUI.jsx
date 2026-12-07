import {
  MdSearch,
  MdRestaurantMenu,
  MdShoppingCart,
  MdAdd,
  MdRemove,
  MdDelete,
  MdEditNote,
  MdLocalOffer,
} from 'react-icons/md';
import { orderingProductUnitPrice } from '../utils/productStockDisplay';
import { resolveMediaUrl } from '../utils/api';
import { getProductPromotion, useActivePromotions, useCartPromotionPricing } from '../utils/promotions';
import StaffOrderProductCatalog from './StaffOrderProductCatalog';
import useSoldOutReactivateMenu from './SoldOutReactivateMenu';
import PromotionBadge from './promotions/PromotionBadge';
import PromotionPrice from './promotions/PromotionPrice';
import PromotionSummary from './promotions/PromotionSummary';

function LinePromotionTag({ promo, formatCurrency }) {
  if (!promo || !(promo.discount > 0)) return null;
  return (
    <p
      className="flex min-w-0 items-center gap-1 truncate text-[10px] font-semibold text-orange-600"
      title={`${promo.promotion_name} · ahorro ${formatCurrency(promo.discount)}`}
    >
      <MdLocalOffer className="shrink-0" aria-hidden />
      <span className="truncate">{promo.badge ? `${promo.badge} · ` : ''}{promo.promotion_name}</span>
      <span className="shrink-0 tabular-nums">(-{formatCurrency(promo.discount)})</span>
    </p>
  );
}

function lineSubtitle(item) {
  if (item.modifier_option) return String(item.modifier_option);
  if (item.modifier_name) return String(item.modifier_name);
  return '';
}

const VIEWPORT_CART_MAX_CLASS = 'max-h-[min(calc(92vh-7.5rem),calc(100dvh-8rem))]';
/** En móvil (productos arriba + pedido abajo): no tapar el catálogo. */
const MOBILE_STACKED_CART_MAX_CLASS = 'max-h-[min(42vh,340px)]';
/** Panel «Detalle del pedido» en PC: más ancho que el catálogo relativo, nombres legibles. */
const DESKTOP_CART_PANEL_WIDTH_CLASS = 'lg:w-[min(100%,28rem)] lg:max-w-[28rem]';
export { VIEWPORT_CART_MAX_CLASS, MOBILE_STACKED_CART_MAX_CLASS, DESKTOP_CART_PANEL_WIDTH_CLASS };

/** En flex/grid anidados el hijo debe poder encogerse; si no, el padre recorta y la rueda no hace scroll. */
const PRODUCT_SCROLL_CLASS =
  'min-h-0 min-w-0 max-w-full h-full overflow-y-auto overflow-x-hidden overscroll-y-contain pr-1.5 [-webkit-overflow-scrolling:touch] touch-pan-y scrollbar-thin';
const PRODUCT_SCROLL_FLEX_CLASS =
  'h-0 min-h-0 min-w-0 max-w-full flex-1 basis-0 overflow-y-auto overflow-x-hidden overscroll-y-contain pr-1.5 [-webkit-overflow-scrolling:touch] touch-pan-y scrollbar-thin';

function QtyStepper({ quantity, onDecrease, onIncrease, decreaseDisabled, compact = false }) {
  const btnClass = compact
    ? 'flex h-7 w-6 items-center justify-center border-[color:var(--ui-border)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)] disabled:cursor-not-allowed disabled:opacity-40'
    : 'flex h-8 w-8 items-center justify-center border-[color:var(--ui-border)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)] disabled:cursor-not-allowed disabled:opacity-40';
  const qtyClass = compact
    ? 'flex min-w-[1.1rem] items-center justify-center px-0.5 text-xs font-semibold tabular-nums text-[var(--ui-body-text)]'
    : 'flex min-w-[2rem] items-center justify-center px-1 font-semibold tabular-nums text-[var(--ui-body-text)]';
  const shellClass = compact
    ? 'inline-flex items-stretch overflow-hidden rounded-md border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-xs'
    : 'inline-flex items-stretch overflow-hidden rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-sm';

  return (
    <div className={shellClass}>
      <button
        type="button"
        onClick={onDecrease}
        disabled={decreaseDisabled}
        className={`${btnClass} border-r`}
        aria-label="Disminuir cantidad"
      >
        <MdRemove className={compact ? 'text-sm' : 'text-base'} />
      </button>
      <span className={qtyClass}>{quantity}</span>
      <button
        type="button"
        onClick={onIncrease}
        className={`${btnClass} border-l`}
        aria-label="Aumentar cantidad"
      >
        <MdAdd className={compact ? 'text-sm' : 'text-base'} />
      </button>
    </div>
  );
}

function CartLineItems({
  cart,
  cartLayout,
  formatCurrency,
  noteEditorLineKey,
  setNoteEditorLineKey,
  updateQty,
  removeFromCart,
  updateItemNote,
  /** Texto «Eliminar» junto al icono (p. ej. al modificar pedido en caja). */
  showLineDeleteLabel = false,
  /** Si false, oculta eliminar y no permite bajar cantidad por debajo de 1. */
  canDeleteLine = true,
}) {
  const pricing = useCartPromotionPricing(cart);
  if (cart.length === 0) {
    return <p className="py-6 text-center text-sm text-[var(--ui-muted)]">Selecciona productos arriba</p>;
  }
  if (cartLayout === 'lines') {
    const lineHeaderClass =
      'mb-1.5 flex shrink-0 items-center gap-1 border-b border-[color:var(--ui-border)] pb-1.5 text-[10px] font-medium uppercase tracking-wide text-[var(--ui-muted)]';
    const lineRowClass = 'flex min-w-0 items-center gap-1 py-1.5';
    const priceColClass = 'w-[2.85rem] shrink-0 truncate text-right text-[11px] tabular-nums text-[var(--ui-body-text)]';
    const qtyColClass = 'flex w-[3.75rem] shrink-0 justify-center';

    return (
      <div className="min-w-0">
        <div className={lineHeaderClass}>
          <span className="min-w-0 flex-1 truncate">Producto</span>
          <span className={`${qtyColClass} text-center`}>Cant.</span>
          <span className={`${priceColClass} font-medium`}>Prec.</span>
          <span className={`${priceColClass} font-medium`}>Total</span>
          <span className="w-6 shrink-0" aria-hidden />
        </div>
        <div className="divide-y divide-[color:var(--ui-border)]">
          {cart.map((item) => {
            const lineTotal = Number(item.price || 0) * Number(item.quantity || 0);
            const promo = pricing.lines[String(item.line_key)];
            const lineFinal = promo ? promo.final_total : lineTotal;
            const subtitle = lineSubtitle(item);
            const showNoteEditor = noteEditorLineKey === item.line_key || item.notes?.trim();
            return (
              <div key={item.line_key} className="py-1">
                <div className={lineRowClass}>
                  <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
                    <p
                      className="min-w-0 truncate text-xs font-semibold text-[var(--ui-body-text)]"
                      title={item.name}
                    >
                      {item.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => setNoteEditorLineKey((prev) => (prev === item.line_key ? '' : item.line_key))}
                      className={`shrink-0 rounded p-0.5 ${
                        item.notes?.trim()
                          ? 'text-amber-600'
                          : 'text-[var(--ui-muted)] hover:text-[var(--ui-body-text)]'
                      }`}
                      title="Nota para cocina"
                    >
                      <MdEditNote className="text-sm" />
                    </button>
                  </div>
                  <div className={qtyColClass}>
                    <QtyStepper
                      compact
                      quantity={item.quantity}
                      onDecrease={() => updateQty(item.line_key, -1)}
                      onIncrease={() => updateQty(item.line_key, 1)}
                      decreaseDisabled={!canDeleteLine && Number(item.quantity || 0) <= 1}
                    />
                  </div>
                  <p className={`${priceColClass} font-medium`} title={formatCurrency(item.price)}>
                    {formatCurrency(item.price)}
                  </p>
                  <p
                    className={`${priceColClass} font-semibold`}
                    title={formatCurrency(lineFinal)}
                  >
                    <PromotionPrice original={lineTotal} final={lineFinal} formatCurrency={formatCurrency} />
                  </p>
                  {canDeleteLine ? (
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.line_key)}
                      className={
                        showLineDeleteLabel
                          ? 'inline-flex shrink-0 items-center gap-1 rounded-md border border-red-500/45 bg-red-950/40 px-1.5 py-0.5 text-[10px] font-semibold text-red-200 hover:bg-red-900/55'
                          : 'flex h-6 w-6 shrink-0 items-center justify-center text-red-500 hover:text-red-600'
                      }
                      aria-label={showLineDeleteLabel ? 'Eliminar producto' : 'Quitar'}
                    >
                      <MdDelete className={showLineDeleteLabel ? 'text-xs' : 'text-base'} />
                      {showLineDeleteLabel ? <span>Eliminar</span> : null}
                    </button>
                  ) : (
                    <span className="w-6 shrink-0" aria-hidden />
                  )}
                </div>
                {subtitle ? (
                  <p className="truncate pl-0 text-[10px] text-[var(--ui-muted)]" title={subtitle}>
                    {subtitle}
                  </p>
                ) : null}
                <LinePromotionTag promo={promo} formatCurrency={formatCurrency} />
                {Number(item.note_required || 0) === 1 ? (
                  <p className="text-[10px] font-semibold text-red-400">Nota obligatoria</p>
                ) : null}
                {showNoteEditor ? (
                  <div className="mt-1.5">
                    <textarea
                      value={item.notes || ''}
                      onChange={(e) => updateItemNote(item.line_key, e.target.value)}
                      placeholder="Escribe una nota para cocina..."
                      className="w-full resize-y rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] px-2 py-1.5 text-xs text-[var(--ui-body-text)] placeholder:text-[var(--ui-muted)] focus:border-[color:var(--ui-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ui-focus-ring)]"
                      rows={2}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  return cart.map((item) => {
    const promo = pricing.lines[String(item.line_key)];
    return (
    <div key={item.line_key} className="rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] p-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-medium leading-snug text-[var(--ui-body-text)]">{item.name}</p>
          {Number(item.note_required || 0) === 1 && (
            <p className="text-[11px] font-semibold text-[#FCA5A5]">Nota obligatoria</p>
          )}
          {item.modifier_name && item.modifier_option && (
            <p className="break-words text-[11px] leading-snug text-[var(--ui-accent)]">
              {item.modifier_name}: {item.modifier_option}
            </p>
          )}
          <p className="text-xs text-[var(--ui-accent)]">
            {promo && promo.discount > 0 ? (
              <PromotionPrice
                original={promo.original_total}
                final={promo.final_total}
                formatCurrency={formatCurrency}
                stacked={false}
                align="left"
              />
            ) : (
              formatCurrency(item.price)
            )}
          </p>
          <LinePromotionTag promo={promo} formatCurrency={formatCurrency} />
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setNoteEditorLineKey((prev) => (prev === item.line_key ? '' : item.line_key))}
            className={`flex h-7 w-7 items-center justify-center rounded border ${
              item.notes?.trim()
                ? 'border-amber-300 bg-amber-100 text-amber-700'
                : 'border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]'
            }`}
            title="Agregar nota"
          >
            <MdEditNote className="text-sm" />
          </button>
          <button
            type="button"
            onClick={() => updateQty(item.line_key, -1)}
            disabled={!canDeleteLine && Number(item.quantity || 0) <= 1}
            className="flex h-6 w-6 items-center justify-center rounded border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <MdRemove className="text-xs" />
          </button>
          <span className="w-6 text-center text-sm font-bold text-[var(--ui-body-text)]">{item.quantity}</span>
          <button
            type="button"
            onClick={() => updateQty(item.line_key, 1)}
            className="flex h-6 w-6 items-center justify-center rounded border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]"
          >
            <MdAdd className="text-xs" />
          </button>
        </div>
        {canDeleteLine ? (
          <button
            type="button"
            onClick={() => removeFromCart(item.line_key)}
            className={
              showLineDeleteLabel
                ? 'inline-flex shrink-0 items-center gap-1 rounded-md border border-red-500/45 bg-red-950/40 px-2 py-1 text-xs font-semibold text-red-200 hover:bg-red-900/55'
                : 'shrink-0 text-[var(--ui-accent)] hover:text-[var(--ui-body-text)]'
            }
            aria-label={showLineDeleteLabel ? 'Eliminar producto' : 'Quitar'}
          >
            <MdDelete className="text-sm" />
            {showLineDeleteLabel ? <span>Eliminar</span> : null}
          </button>
        ) : null}
      </div>
      {(noteEditorLineKey === item.line_key || item.notes?.trim()) && (
        <div className="mt-2">
          <textarea
            value={item.notes || ''}
            onChange={(e) => updateItemNote(item.line_key, e.target.value)}
            placeholder="Escribe una nota para cocina..."
            className="w-full rounded border border-[color:var(--ui-accent)] bg-[var(--ui-surface-2)] px-2 py-1.5 text-xs text-[var(--ui-body-text)] placeholder:text-[var(--ui-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ui-focus-ring)]"
            rows={2}
          />
        </div>
      )}
    </div>
    );
  });
}

/**
 * Panel lateral «Detalle del pedido» (usable fuera del grid de productos).
 */
export function StaffDineInOrderCartPanel({
  fillParentHeight = false,
  /** Alineado al tope del modal (columna derecha completa). */
  elevatedAside = false,
  cartTitle = 'Detalle del pedido',
  orderBadge = '',
  cart = [],
  sidebarTop = null,
  sidebarPreCart = null,
  cartLayout = 'lines',
  formatCurrency,
  noteEditorLineKey,
  setNoteEditorLineKey,
  updateQty,
  removeFromCart,
  updateItemNote,
  showLineDeleteLabel = false,
  canDeleteLine = true,
  showOrderObservation = true,
  orderObservation = '',
  onOrderObservationChange = null,
  orderObservationPlaceholder = 'Observaciones del pedido...',
  footer = null,
  className = '',
  /** Catálogo arriba y pedido abajo en pantallas pequeñas. */
  stackedMobile = false,
}) {
  const cartPricing = useCartPromotionPricing(cart);
  const observationRows = fillParentHeight || elevatedAside || stackedMobile ? 2 : 3;
  const pinFooter = true;
  const shellMaxClass = elevatedAside
    ? VIEWPORT_CART_MAX_CLASS
    : stackedMobile
      ? MOBILE_STACKED_CART_MAX_CLASS
      : fillParentHeight
        ? VIEWPORT_CART_MAX_CLASS
        : '';

  return (
    <div
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-[color:var(--ui-border)] bg-[var(--ui-surface)] lg:border lg:shadow-[0_4px_24px_rgba(15,23,42,0.08)] ${
        elevatedAside
          ? `h-full min-h-0 w-full self-start p-3 ${DESKTOP_CART_PANEL_WIDTH_CLASS} ${shellMaxClass}`
          : stackedMobile
            ? `w-full min-h-0 shrink-0 p-3 ${shellMaxClass}`
            : fillParentHeight
              ? `w-full min-h-0 self-start p-3 ${DESKTOP_CART_PANEL_WIDTH_CLASS} ${shellMaxClass}`
              : `p-4 lg:min-h-0 lg:h-full ${DESKTOP_CART_PANEL_WIDTH_CLASS}`
      } ${className}`.trim()}
    >
      <div className="grid h-full max-h-full min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden">
        <div className="min-h-0 shrink-0">
          <div className={`flex items-center justify-between gap-2 ${fillParentHeight ? 'mb-2' : 'mb-3'}`}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className={`font-bold text-[var(--ui-body-text)] ${fillParentHeight ? 'text-sm' : 'text-base'}`}>
                {cartTitle}
              </h3>
              {orderBadge ? (
                <span className="rounded-full bg-[color-mix(in_srgb,var(--ui-accent)_18%,transparent)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ui-accent)]">
                  {orderBadge}
                </span>
              ) : cart.length > 0 ? (
                <span className="rounded-full bg-[color-mix(in_srgb,var(--ui-accent)_18%,transparent)] px-2 py-0.5 text-xs font-semibold text-[var(--ui-accent)]">
                  {cart.length}
                </span>
              ) : null}
            </div>
          </div>
          {sidebarTop ? <div className="mb-2 space-y-2">{sidebarTop}</div> : null}
        </div>
        <div
          className="h-full min-h-0 overflow-y-auto overscroll-y-contain pr-1 scrollbar-thin [-webkit-overflow-scrolling:touch] touch-pan-y"
          style={{ touchAction: 'pan-y' }}
          onWheel={(e) => e.stopPropagation()}
        >
          {sidebarPreCart}
          {sidebarPreCart ? <div className="mt-1 border-t border-[color:var(--ui-border)] pt-3" /> : null}
          {sidebarPreCart ? (
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--ui-muted)]">Agregar al pedido</p>
          ) : null}
          <CartLineItems
            cart={cart}
            cartLayout={cartLayout}
            formatCurrency={formatCurrency}
            noteEditorLineKey={noteEditorLineKey}
            setNoteEditorLineKey={setNoteEditorLineKey}
            updateQty={updateQty}
            removeFromCart={removeFromCart}
            updateItemNote={updateItemNote}
            showLineDeleteLabel={showLineDeleteLabel}
            canDeleteLine={canDeleteLine}
          />
        </div>
        <div
          className={`shrink-0 space-y-2 border-t border-[color:var(--ui-border)] bg-[var(--ui-surface)] ${
            pinFooter ? 'pt-2 shadow-[0_-6px_16px_rgba(15,23,42,0.12)]' : 'mt-3 pt-3 lg:shadow-[0_-8px_24px_rgba(15,23,42,0.12)]'
          }`}
        >
          {showOrderObservation && onOrderObservationChange ? (
            <div className="relative">
              <MdEditNote className="pointer-events-none absolute left-2.5 top-2.5 text-sm text-[var(--ui-muted)]" />
              <textarea
                value={orderObservation}
                onChange={(e) => onOrderObservationChange(e.target.value)}
                placeholder={orderObservationPlaceholder}
                rows={observationRows}
                className={`w-full resize-none rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] py-2 pl-8 pr-2 text-sm text-[var(--ui-body-text)] placeholder:text-[var(--ui-muted)] focus:border-[color:var(--ui-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ui-focus-ring)] ${
                  pinFooter ? 'h-[3.25rem] max-h-[3.25rem]' : 'max-h-[5.5rem]'
                }`}
              />
            </div>
          ) : null}
          <PromotionSummary pricing={cartPricing} formatCurrency={formatCurrency} compact />
          {footer ? <div className="space-y-2">{footer}</div> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * UI unificada “Tomar pedido” (Mesas / Caja / Reservas / Delivery / auto-pedido): buscador, categorías, grilla y carrito.
 * `stackedSelfOrder`: menú público QR — buscador, pastillas, grilla de 2 columnas. El carrito de líneas solo aparece si ya hay productos.
 */
export default function StaffDineInOrderUI({
  search,
  onSearchChange,
  selectedCat,
  onSelectedCatChange,
  categories = [],
  filteredProducts = [],
  onProductPick,
  cart = [],
  noteEditorLineKey,
  setNoteEditorLineKey,
  updateQty,
  removeFromCart,
  updateItemNote,
  cartTotal,
  formatCurrency,
  sidebarTop = null,
  sidebarPreCart = null,
  footer = null,
  minHeightClass = 'min-h-[50vh]',
  embedded = false,
  cartLayout = 'lines',
  className = '',
  stackedSelfOrder = false,
  productActionLabel = '',
  /** Vista pública QR: una columna, miniatura y sin stock */
  singleColumnProductList = false,
  showProductThumbnail = false,
  hideProductStock = false,
  showLineDeleteLabel = false,
  canDeleteLine = true,
  /** Panel con altura del contenedor padre (modal Mesas / Caja). */
  fillParentHeight = false,
  cartTitle = 'Detalle del pedido',
  orderBadge = '',
  orderObservation = '',
  onOrderObservationChange = null,
  orderObservationPlaceholder = 'Observaciones del pedido...',
  showOrderObservation = true,
  /** En lg+: el carrito se renderiza fuera (columna derecha del modal). */
  externalCartAside = false,
}) {
  const panelLayout = fillParentHeight || (!embedded && !stackedSelfOrder);

  const rootClass = embedded
    ? 'h-[min(58vh,560px)] max-h-[min(78vh,720px)] w-full min-h-0'
    : stackedSelfOrder
      ? 'min-h-0 flex-1 h-full'
      : panelLayout
        ? 'min-h-0 flex-1'
        : `${minHeightClass} h-full min-h-0`;

  const catBtnBase = stackedSelfOrder
    ? 'shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium'
    : 'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium';
  const catOnClass = stackedSelfOrder
    ? 'bg-[#f6c7a8] text-[#1c1917]'
    : 'border border-[color:var(--ui-accent)] bg-[var(--ui-accent)] text-white';
  const catOffClass = stackedSelfOrder
    ? 'bg-white text-[#6b7280]'
    : 'border border-[color:var(--ui-border)] bg-[var(--ui-surface-2)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]';

  const searchBlock = (
    <div className="relative shrink-0">
      <MdSearch className={`absolute left-3.5 top-1/2 -translate-y-1/2 ${stackedSelfOrder ? 'text-[#9ca3af]' : 'text-[var(--ui-accent)]'}`} />
      <input
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Buscar producto..."
        className={
          stackedSelfOrder
            ? 'w-full rounded-full border border-[#ececec] bg-white py-3 pl-11 pr-4 text-sm text-[#111827] shadow-sm placeholder:text-[#9ca3af] focus:border-[#f97316] focus:outline-none focus:ring-2 focus:ring-[#f97316]/20'
            : `input-field pl-10 pr-3 placeholder:text-[var(--ui-muted)] ${fillParentHeight ? 'py-2' : 'py-2.5'}`
        }
      />
    </div>
  );

  const scrollAreaProps = {
    className: PRODUCT_SCROLL_CLASS,
    style: { touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' },
    onWheel: (e) => e.stopPropagation(),
  };
  const scrollAreaFlexProps = {
    className: PRODUCT_SCROLL_FLEX_CLASS,
    style: { touchAction: 'pan-y', WebkitOverflowScrolling: 'touch' },
    onWheel: (e) => e.stopPropagation(),
  };

  const categoriesBlock = (
    <div
      className={`min-w-0 max-w-full shrink-0 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-1 [-webkit-overflow-scrolling:touch] ${fillParentHeight ? 'mb-2' : 'mb-3'}`}
      style={{ touchAction: 'pan-x' }}
      onWheel={(e) => {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        if (e.deltaY === 0) return;
        e.currentTarget.scrollLeft += e.deltaY;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="flex w-max min-w-full flex-nowrap gap-2 pr-2">
        <button
          type="button"
          onClick={() => onSelectedCatChange('all')}
          className={`${catBtnBase} ${selectedCat === 'all' ? catOnClass : catOffClass}`}
        >
          Todos
        </button>
        {categories.map((c) => (
          <button
            type="button"
            key={c.id}
            onClick={() => onSelectedCatChange(c.id)}
            className={`${catBtnBase} ${selectedCat === c.id ? catOnClass : catOffClass}`}
          >
            {c.name}
          </button>
        ))}
      </div>
    </div>
  );

  const gridGapClass = stackedSelfOrder ? 'gap-3' : 'gap-2';
  const gridColsClass = stackedSelfOrder
    ? (singleColumnProductList ? 'grid-cols-1' : 'grid-cols-2')
    : 'grid-cols-1';

  const fmtMoney = formatCurrency || ((amount) => `S/ ${Number(amount || 0).toFixed(2)}`);
  const { promotions: activePromotions, clock: promotionClock } = useActivePromotions();
  const { onSoldOutContextMenu, menuElement: soldOutMenuElement } = useSoldOutReactivateMenu();
  const stackedCartPricing = useCartPromotionPricing(stackedSelfOrder ? cart : []);

  const productGrid = (
    <>
      {filteredProducts.length === 0 ? (
        <div className="py-10 text-center text-[var(--ui-accent)]">
          <MdRestaurantMenu className="mx-auto mb-3 text-5xl opacity-40" />
          <p>No hay productos para este filtro</p>
        </div>
      ) : (
        <div
          className={`w-full min-w-0 ${showProductThumbnail ? `grid ${gridGapClass} ${gridColsClass}` : ''}`}
        >
          {!showProductThumbnail ? (
            <StaffOrderProductCatalog
              products={filteredProducts}
              onProductPick={onProductPick}
              formatCurrency={formatCurrency}
              hideProductStock={hideProductStock}
            />
          ) : (
            filteredProducts.map((p) => {
              const imgUrl = String(resolveMediaUrl(p.image || '') || '').trim();
              const promo = getProductPromotion(p, activePromotions, promotionClock);
              const unitAmount = orderingProductUnitPrice(p);
              const soldOut = Boolean(String(p.sold_out_at || '').trim());
              const unitPrice = promo?.strike ? (
                <PromotionPrice original={unitAmount} final={promo.final_price} formatCurrency={fmtMoney} />
              ) : (
                fmtMoney(unitAmount)
              );
              return (
                <article
                  key={p.id}
                  onContextMenu={(e) => onSoldOutContextMenu(e, p)}
                  className="flex flex-col overflow-hidden rounded-2xl bg-white p-2 text-left shadow-[0_8px_24px_rgba(15,23,42,0.06)]"
                >
                  <div className="relative aspect-square w-full shrink-0 overflow-hidden rounded-xl bg-[#f4f4f5]">
                    {promo ? <PromotionBadge label={promo.badge} type={promo.promotion.type} seed={promo.promotion.id} /> : null}
                    {soldOut ? (
                      <span className="absolute right-1.5 top-1.5 z-10 rounded-md bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        Agotado
                      </span>
                    ) : null}
                    {imgUrl ? (
                      <img src={imgUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-[#9ca3af]">
                        <MdRestaurantMenu className="text-4xl opacity-40" aria-hidden />
                        <span className="text-xs">Sin imagen</span>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col gap-1 px-1 pb-1 pt-2">
                    <p className={`line-clamp-2 min-h-[2.5rem] text-[13px] font-bold leading-snug ${soldOut ? 'text-[#9ca3af] line-through' : 'text-[#111827]'}`}>{p.name}</p>
                    <p className="text-sm font-semibold tabular-nums text-[#111827]">{unitPrice}</p>
                    <button
                      type="button"
                      aria-disabled={soldOut || undefined}
                      onClick={() => { if (!soldOut) onProductPick(p); }}
                      className={`mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[11px] font-bold uppercase tracking-wide text-white ${
                        soldOut ? 'cursor-not-allowed bg-[#9ca3af]' : 'bg-[#f97316] active:bg-[#ea580c]'
                      }`}
                    >
                      <MdShoppingCart className="text-base" aria-hidden />
                      {soldOut ? 'Agotado' : (productActionLabel || 'Agregar')}
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}
      {soldOutMenuElement}
    </>
  );

  const cartPanelProps = {
    fillParentHeight,
    cartTitle,
    orderBadge,
    cart,
    sidebarTop,
    sidebarPreCart,
    cartLayout,
    formatCurrency,
    noteEditorLineKey,
    setNoteEditorLineKey,
    updateQty,
    removeFromCart,
    updateItemNote,
    showLineDeleteLabel,
    canDeleteLine,
    showOrderObservation,
    orderObservation,
    onOrderObservationChange,
    orderObservationPlaceholder,
    footer,
  };

  if (stackedSelfOrder) {
    return (
      <div className={`flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden ${rootClass} ${className}`}>
        <div className="shrink-0">{searchBlock}</div>
        <div className="shrink-0">{categoriesBlock}</div>
        <div {...scrollAreaFlexProps}>
          {productGrid}
        </div>
        {cart.length > 0 || noteEditorLineKey ? (
          <div className="shrink-0 rounded-2xl bg-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
            <h3 className="mb-2 flex items-center gap-2 text-sm font-bold text-[#111827]">
              <MdShoppingCart className="text-[#f97316]" /> Tu pedido
              <span className="rounded-full bg-[#f97316] px-2 py-0.5 text-xs text-white">{cart.length}</span>
            </h3>
            <div className="max-h-[min(26vh,200px)] overflow-y-auto overscroll-y-contain scrollbar-thin [-webkit-overflow-scrolling:touch] touch-pan-y pr-0.5" style={{ touchAction: 'pan-y' }} onWheel={(e) => e.stopPropagation()}>
              <CartLineItems
                cart={cart}
                cartLayout={cartLayout}
                formatCurrency={formatCurrency}
                noteEditorLineKey={noteEditorLineKey}
                setNoteEditorLineKey={setNoteEditorLineKey}
                updateQty={updateQty}
                removeFromCart={removeFromCart}
                updateItemNote={updateItemNote}
                showLineDeleteLabel={showLineDeleteLabel}
                canDeleteLine={canDeleteLine}
              />
            </div>
            <PromotionSummary pricing={stackedCartPricing} formatCurrency={formatCurrency} compact className="mt-2" />
            {footer ? <div className="mt-3 space-y-2 border-t border-[#ececec] pt-3">{footer}</div> : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={`flex min-h-0 flex-col overflow-hidden ${embedded || fillParentHeight ? '' : 'h-full'} ${fillParentHeight ? 'h-full gap-2' : embedded ? 'gap-3' : 'gap-4'} ${externalCartAside ? 'flex-1' : ''} ${externalCartAside ? '' : 'lg:flex-row'} ${externalCartAside ? '' : 'lg:items-stretch'} ${rootClass} ${className}`}
    >
      <div className="grid h-full min-h-0 min-w-0 flex-1 grid-rows-[auto_auto_minmax(0,1fr)] gap-2 overflow-hidden">
        <div className="min-h-0 min-w-0 shrink-0">{searchBlock}</div>
        <div className="min-h-0 min-w-0 max-w-full shrink-0 overflow-visible">{categoriesBlock}</div>
        <div {...scrollAreaProps}>{productGrid}</div>
      </div>

      {externalCartAside ? (
        <div className={`flex min-h-0 shrink-0 flex-col overflow-hidden lg:hidden ${MOBILE_STACKED_CART_MAX_CLASS}`}>
          <StaffDineInOrderCartPanel
            {...cartPanelProps}
            stackedMobile
            className="h-full min-h-0 max-h-full"
          />
        </div>
      ) : (
        <StaffDineInOrderCartPanel
          {...cartPanelProps}
          className={embedded ? 'min-h-0 max-h-full lg:h-full lg:max-h-full lg:overflow-hidden' : ''}
        />
      )}
    </div>
  );
}
