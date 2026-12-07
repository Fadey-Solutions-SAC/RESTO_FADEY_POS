import { useEffect, useState, useCallback } from 'react';
import { api } from '../utils/api';
import { getSocket } from './useSocket';

/**
 * Productos marcados «Agotado» (compartido por pantalla). Se recarga con el aviso `product-sold-out`.
 */
let cache = new Map();
let loaded = false;
let inflight = null;
const listeners = new Set();
let socketBound = false;

function notify() {
  listeners.forEach((fn) => fn(cache));
}

async function reload() {
  if (inflight) return inflight;
  inflight = api.get('/products/sold-out')
    .then((rows) => {
      cache = new Map((Array.isArray(rows) ? rows : []).map((r) => [String(r.id), r]));
      loaded = true;
      notify();
    })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

function bindSocket() {
  if (socketBound) return;
  socketBound = true;
  const s = getSocket();
  s.on('product-sold-out', () => { void reload(); });
  s.on('connect', () => { if (loaded) void reload(); });
}

export async function setProductSoldOut(productId, soldOut) {
  const res = await api.post(`/products/${encodeURIComponent(productId)}/sold-out`, { sold_out: soldOut });
  const next = new Map(cache);
  if (soldOut) next.set(String(productId), res);
  else next.delete(String(productId));
  cache = next;
  notify();
  return res;
}

export default function useSoldOutProducts() {
  const [map, setMap] = useState(cache);
  useEffect(() => {
    listeners.add(setMap);
    bindSocket();
    if (!loaded) void reload();
    return () => { listeners.delete(setMap); };
  }, []);
  const isSoldOut = useCallback((productId) => map.has(String(productId || '')), [map]);
  return { soldOut: map, isSoldOut };
}
