import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { MdCheckCircle } from 'react-icons/md';
import { useAuth } from '../context/AuthContext';
import { setProductSoldOut } from '../hooks/useSoldOutProducts';

const CAN_REACTIVATE_ROLES = new Set(['admin', 'cajero', 'master_admin']);

/**
 * Menú de clic derecho sobre un producto «Agotado» en el menú de pedido:
 * caja y admin pueden volver a activarlo. Para otros roles (o sin sesión) no hace nada.
 */
export default function useSoldOutReactivateMenu() {
  const auth = useAuth();
  const role = String(auth?.user?.role || '').toLowerCase();
  const canReactivate = CAN_REACTIVATE_ROLES.has(role);
  const [menu, setMenu] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const onSoldOutContextMenu = useCallback((e, product) => {
    if (!canReactivate || !product?.id || !String(product.sold_out_at || '').trim()) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, product });
  }, [canReactivate]);

  const reactivate = async (e) => {
    e.stopPropagation();
    const product = menu?.product;
    if (!product || busy) return;
    setBusy(true);
    try {
      await setProductSoldOut(product.id, false);
      toast.success(`${product.name} disponible de nuevo`);
      setMenu(null);
    } catch (err) {
      toast.error(err?.message || 'No se pudo volver a activar');
    } finally {
      setBusy(false);
    }
  };

  const menuElement = menu
    ? createPortal(
      <div
        role="menu"
        className="fixed z-[9999] min-w-[11rem] rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] p-1 shadow-xl"
        style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 60) }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          role="menuitem"
          disabled={busy}
          onClick={reactivate}
          className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold text-emerald-700 hover:bg-emerald-500/10 disabled:opacity-50"
        >
          <MdCheckCircle aria-hidden />
          Volver a activar
        </button>
      </div>,
      document.body,
    )
    : null;

  return { onSoldOutContextMenu, menuElement };
}
