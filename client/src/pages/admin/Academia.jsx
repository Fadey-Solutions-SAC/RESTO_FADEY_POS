import { useCallback, useEffect, useMemo, useState } from 'react';
import { MdAdd, MdArrowDownward, MdArrowUpward, MdDelete, MdEdit, MdPlayArrow, MdSchool, MdSearch } from 'react-icons/md';
import toast from 'react-hot-toast';
import Modal from '../../components/Modal';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../utils/api';

/** Mismas claves que `MODULE_KEYS` de `server/routes/academy.js`. */
/** Grupos del menú lateral, más Pix y equipo, y lo que ve el cliente. */
const MODULE_LABELS = {
  primeros_pasos: 'Primeros pasos',
  operacion: 'Operación',
  comercial: 'Gestión comercial',
  control: 'Control y análisis',
  administracion: 'Administración',
  equipo: 'Pix y equipo',
  cliente: 'Lo que ve el cliente',
  otros: 'Otros',
};
const MODULE_ORDER = Object.keys(MODULE_LABELS);

/** Pantalla del video (mismas claves que `SCREEN_MODULES` del API). Cada usuario ve solo las suyas. */
const SCREEN_LABELS = {
  escritorio: 'Escritorio',
  caja: 'Caja',
  mesas: 'Mesas',
  produccion: 'Producción',
  cocina: 'Cocina',
  bar: 'Bar',
  delivery: 'Delivery',
  hoteleria: 'Hotelería',
  reservas: 'Reservas',
  auto_pedido: 'Auto pedido',
  ventas: 'Ventas',
  productos: 'Productos',
  clientes: 'Clientes',
  fidelizacion: 'Fidelización',
  creditos: 'Créditos',
  ofertas: 'Promociones',
  almacen: 'Control de recursos',
  indicadores: 'Indicadores',
  informes: 'Informes',
  mi_restaurant: 'Mi empresa',
  tiempo_trabajado: 'Recursos humanos',
  configuracion: 'Configuración',
};

function screenLabel(key) {
  return key ? (SCREEN_LABELS[key] || key) : 'Todo el personal';
}

const EMPTY_FORM = { url: '', title: '', module_key: 'primeros_pasos', screen_module: '', description: '' };

/** Enlace de YouTube (watch, youtu.be, embed, shorts, live) o el ID de 11 caracteres. */
function parseYoutubeId(raw) {
  const text = String(raw || '').trim();
  const idRe = /^[A-Za-z0-9_-]{11}$/;
  if (!text) return '';
  if (idRe.test(text)) return text;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch (_) {
    return '';
  }
  const host = url.hostname.replace(/^www\.|^m\./i, '').toLowerCase();
  let candidate = '';
  if (host === 'youtu.be') candidate = url.pathname.split('/')[1] || '';
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const v = url.searchParams.get('v');
    if (v) candidate = v;
    else {
      const parts = url.pathname.split('/').filter(Boolean);
      if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) candidate = parts[1] || '';
    }
  }
  return idRe.test(candidate) ? candidate : '';
}

function thumbUrl(id) {
  return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
}

function embedUrl(id, autoplay) {
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1${autoplay ? '&autoplay=1' : ''}`;
}

function moduleLabel(key) {
  return MODULE_LABELS[key] || MODULE_LABELS.otros;
}

export default function Academia() {
  const { user } = useAuth();
  const role = String(user?.role || '').toLowerCase();
  const canManage = role === 'admin' || role === 'master_admin';

  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('todos');
  const [selectedId, setSelectedId] = useState('');
  const [autoplay, setAutoplay] = useState(false);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.get('/academy/videos');
      setVideos(Array.isArray(data?.videos) ? data.videos : []);
    } catch (err) {
      toast.error(err?.message || 'No se pudieron cargar los videos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => {
    const out = {};
    videos.forEach((v) => { out[v.module_key] = (out[v.module_key] || 0) + 1; });
    return out;
  }, [videos]);

  const chips = useMemo(
    () => MODULE_ORDER.filter((key) => counts[key]).map((key) => ({ key, label: moduleLabel(key), count: counts[key] })),
    [counts],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (moduleFilter !== 'todos' && v.module_key !== moduleFilter) return false;
      if (!q) return true;
      return `${v.title} ${v.description} ${moduleLabel(v.module_key)}`.toLowerCase().includes(q);
    });
  }, [videos, moduleFilter, search]);

  useEffect(() => {
    if (moduleFilter !== 'todos' && !counts[moduleFilter]) setModuleFilter('todos');
  }, [counts, moduleFilter]);

  const current = filtered.find((v) => v.id === selectedId) || filtered[0] || null;

  const playVideo = (id) => {
    setSelectedId(id);
    setAutoplay(true);
  };

  const openNew = () => {
    setFormError('');
    setForm({ ...EMPTY_FORM, module_key: moduleFilter !== 'todos' ? moduleFilter : 'primeros_pasos' });
  };

  const openEdit = (video) => {
    setFormError('');
    setForm({
      id: video.id,
      url: `https://youtu.be/${video.youtube_id}`,
      title: video.title,
      module_key: video.module_key,
      screen_module: video.screen_module || '',
      description: video.description || '',
    });
  };

  const formVideoId = form ? parseYoutubeId(form.url) : '';

  const saveForm = async () => {
    if (!formVideoId) {
      setFormError('Pegue un enlace de YouTube válido');
      return;
    }
    if (!String(form.title || '').trim()) {
      setFormError('Escriba el título del video');
      return;
    }
    setBusy(true);
    try {
      const body = {
        url: form.url,
        title: form.title,
        module_key: form.module_key,
        screen_module: form.screen_module || '',
        description: form.description,
      };
      const saved = form.id ? await api.put(`/academy/videos/${form.id}`, body) : await api.post('/academy/videos', body);
      toast.success(form.id ? 'Video actualizado' : 'Video agregado');
      setForm(null);
      await load();
      if (saved?.id) {
        setModuleFilter('todos');
        setSearch('');
        setSelectedId(saved.id);
        setAutoplay(false);
      }
    } catch (err) {
      setFormError(err?.message || 'No se pudo guardar el video');
    } finally {
      setBusy(false);
    }
  };

  const moveVideo = async (video, direction) => {
    try {
      const data = await api.post(`/academy/videos/${video.id}/move`, { direction });
      if (Array.isArray(data?.videos)) setVideos(data.videos);
    } catch (err) {
      toast.error(err?.message || 'No se pudo cambiar el orden');
    }
  };

  const removeVideo = async (video) => {
    if (!window.confirm(`¿Quitar «${video.title}» de la Academia?`)) return;
    try {
      await api.delete(`/academy/videos/${video.id}`);
      toast.success('Video quitado');
      if (selectedId === video.id) setSelectedId('');
      await load();
    } catch (err) {
      toast.error(err?.message || 'No se pudo quitar el video');
    }
  };

  const chipClass = (active) => `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors ${
    active
      ? 'border-[#185FA5] bg-[#185FA5] text-white'
      : 'border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)]'
  }`;

  const iconBtn = 'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[color:var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-body-text)] hover:bg-[var(--ui-sidebar-hover)] disabled:opacity-40';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-[var(--ui-body-text)] flex items-center gap-2">
            <MdSchool className="text-[#185FA5]" /> Academia
          </h1>
          <p className="text-sm text-[var(--ui-muted)]">
            {canManage
              ? 'Videos para aprender a usar el sistema. Cada usuario ve solo los de sus módulos.'
              : 'Videos de los módulos que usted tiene habilitados'}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <label className="relative flex-1 sm:w-64 sm:flex-none">
            <span className="sr-only">Buscar video</span>
            <MdSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-[var(--ui-muted)]" />
            <input
              className="input-field !pl-9 h-10"
              placeholder="Buscar video"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {canManage ? (
            <button
              type="button"
              className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#185FA5] px-4 text-sm font-semibold text-white hover:bg-[#0C447C]"
              onClick={openNew}
            >
              <MdAdd className="text-lg" /> Agregar video
            </button>
          ) : null}
        </div>
      </div>

      {videos.length > 0 ? (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <button type="button" className={chipClass(moduleFilter === 'todos')} onClick={() => setModuleFilter('todos')}>
            Todos <span className="tabular-nums opacity-80">({videos.length})</span>
          </button>
          {chips.map((chip) => (
            <button key={chip.key} type="button" className={chipClass(moduleFilter === chip.key)} onClick={() => setModuleFilter(chip.key)}>
              {chip.label} <span className="tabular-nums opacity-80">({chip.count})</span>
            </button>
          ))}
        </div>
      ) : null}

      {loading ? (
        <p className="card text-sm text-[var(--ui-muted)]">Cargando videos…</p>
      ) : videos.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 py-10 text-center">
          <MdSchool className="text-5xl text-[#185FA5]" />
          <p className="text-lg font-semibold text-[var(--ui-body-text)]">
            {canManage ? 'Agregue el primer video de la Academia' : 'Todavía no hay videos en la Academia'}
          </p>
          <p className="max-w-md text-sm text-[var(--ui-muted)]">
            {canManage
              ? 'Pegue un enlace de YouTube y el video se verá aquí, dentro del sistema.'
              : 'Cuando el administrador agregue videos, se verán aquí.'}
          </p>
          {canManage ? (
            <button
              type="button"
              className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-[#185FA5] px-4 text-sm font-semibold text-white hover:bg-[#0C447C]"
              onClick={openNew}
            >
              <MdAdd className="text-lg" /> Agregar video
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <section className="min-w-0">
            {current ? (
              <>
                <div className="relative w-full overflow-hidden rounded-xl bg-black aspect-video shadow-sm">
                  <iframe
                    key={current.id}
                    className="absolute inset-0 h-full w-full"
                    src={embedUrl(current.youtube_id, autoplay)}
                    title={current.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                  />
                </div>
                <div className="mt-3">
                  <h2 className="text-lg font-bold text-[var(--ui-body-text)]">{current.title}</h2>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#185FA5]">{moduleLabel(current.module_key)}</p>
                  {current.description ? (
                    <p className="mt-1.5 whitespace-pre-line text-sm text-[var(--ui-muted)]">{current.description}</p>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="card text-sm text-[var(--ui-muted)]">Ningún video coincide con la búsqueda.</p>
            )}
          </section>

          <section className="min-w-0 space-y-2 lg:max-h-[calc(100vh-13rem)] lg:overflow-y-auto lg:pr-1">
            <p className="text-xs font-semibold text-[var(--ui-muted)]">
              {filtered.length} {filtered.length === 1 ? 'video' : 'videos'}
            </p>
            {filtered.map((video) => {
              const active = current?.id === video.id;
              const index = videos.findIndex((v) => v.id === video.id);
              return (
                <div
                  key={video.id}
                  className={`rounded-xl border bg-[var(--ui-surface)] p-2 ${active ? 'border-2 border-[#185FA5]' : 'border-[color:var(--ui-border)]'}`}
                >
                  <button type="button" className="flex w-full items-start gap-3 text-left" onClick={() => playVideo(video.id)}>
                    <span className="relative block w-28 shrink-0 overflow-hidden rounded-lg bg-black aspect-video sm:w-32">
                      <img src={thumbUrl(video.youtube_id)} alt="" loading="lazy" className="h-full w-full object-cover" />
                      <span className="absolute inset-0 flex items-center justify-center">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white">
                          <MdPlayArrow className="text-xl" />
                        </span>
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 block text-sm font-semibold text-[var(--ui-body-text)]">{video.title}</span>
                      <span className="mt-0.5 block text-xs text-[var(--ui-muted)]">
                        {moduleLabel(video.module_key)}
                        {canManage ? ` · ${screenLabel(video.screen_module)}` : ''}
                        {active ? ' · Reproduciendo' : ''}
                      </span>
                    </span>
                  </button>
                  {canManage ? (
                    <div className="mt-2 flex justify-end gap-1.5">
                      <button type="button" className={iconBtn} aria-label="Subir" title="Subir" disabled={index <= 0} onClick={() => moveVideo(video, 'up')}>
                        <MdArrowUpward />
                      </button>
                      <button type="button" className={iconBtn} aria-label="Bajar" title="Bajar" disabled={index >= videos.length - 1} onClick={() => moveVideo(video, 'down')}>
                        <MdArrowDownward />
                      </button>
                      <button type="button" className={iconBtn} aria-label="Editar" title="Editar" onClick={() => openEdit(video)}>
                        <MdEdit />
                      </button>
                      <button type="button" className={`${iconBtn} text-red-600`} aria-label="Quitar" title="Quitar" onClick={() => removeVideo(video)}>
                        <MdDelete />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </section>
        </div>
      )}

      <Modal isOpen={!!form} onClose={() => setForm(null)} title={form?.id ? 'Editar video' : 'Agregar video'} size="md">
        {form ? (
          <div className="space-y-3">
            <label className="block text-sm">Enlace de YouTube
              <input
                className="input-field mt-1"
                placeholder="https://www.youtube.com/watch?v=…"
                value={form.url}
                onChange={(e) => { setForm({ ...form, url: e.target.value }); setFormError(''); }}
              />
            </label>
            {formVideoId ? (
              <img src={thumbUrl(formVideoId)} alt="" className="w-40 rounded-lg aspect-video object-cover" />
            ) : null}
            <label className="block text-sm">Título
              <input
                className="input-field mt-1"
                maxLength={160}
                value={form.title}
                onChange={(e) => { setForm({ ...form, title: e.target.value }); setFormError(''); }}
              />
            </label>
            <label className="block text-sm">Módulo
              <select className="input-field mt-1" value={form.module_key} onChange={(e) => setForm({ ...form, module_key: e.target.value })}>
                {MODULE_ORDER.map((key) => <option key={key} value={key}>{MODULE_LABELS[key]}</option>)}
              </select>
            </label>
            <label className="block text-sm">Quién lo ve
              <select className="input-field mt-1" value={form.screen_module} onChange={(e) => setForm({ ...form, screen_module: e.target.value })}>
                <option value="">Todo el personal</option>
                {Object.keys(SCREEN_LABELS).map((key) => (
                  <option key={key} value={key}>Solo quien tiene {SCREEN_LABELS[key]}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm">Descripción (opcional)
              <textarea
                className="input-field mt-1 min-h-[80px]"
                maxLength={600}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </label>
            {formError ? <p className="text-sm font-semibold text-red-600">{formError}</p> : null}
            <div className="flex gap-2">
              <button type="button" className="btn-secondary flex-1" onClick={() => setForm(null)}>Cancelar</button>
              <button
                type="button"
                className="flex-1 inline-flex h-10 items-center justify-center rounded-[10px] bg-[#185FA5] px-4 text-sm font-semibold text-white hover:bg-[#0C447C] disabled:opacity-60"
                disabled={busy}
                onClick={saveForm}
              >
                Guardar
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
