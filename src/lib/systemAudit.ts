import { supabase } from './supabase';
import { formatPEN, toDateObj } from './utils';
import type {
  AdelantoDoc,
  CompraDoc,
  CotizacionDoc,
  ProductoDoc,
  SystemAuditCategory,
  SystemAuditLogDoc,
  SystemAuditSeverity,
  SystemAuditSource,
  UsuarioDoc,
  VentaDoc,
} from '../types';

const PENDING_AUDIT_STORAGE_KEY = 'mega_erp_pending_system_audit_v1';
const MAX_PENDING_AUDIT_QUEUE = 40;

export interface RecordSystemAuditInput {
  categoria: SystemAuditCategory;
  accion: string;
  severidad: SystemAuditSeverity;
  actor_id?: string;
  actor_nombre: string;
  actor_email?: string;
  actor_rol?: string;
  modulo: string;
  entidad_id?: string;
  entidad_ref?: string;
  resumen: string;
  detalle?: string;
  valor_anterior?: string;
  valor_nuevo?: string;
  monto_pen?: number;
  allowOfflineQueue?: boolean;
}

export interface NormalizedSystemAuditEvent {
  id: string;
  fecha: Date;
  timestampMs: number;
  categoria: SystemAuditCategory;
  accion: string;
  severidad: SystemAuditSeverity;
  actor_id?: string;
  actor_nombre: string;
  actor_email?: string;
  actor_rol?: string;
  actor_suspendido?: boolean;
  modulo: string;
  entidad_id?: string;
  entidad_ref?: string;
  resumen: string;
  detalle?: string;
  valor_anterior?: string;
  valor_nuevo?: string;
  monto_pen?: number;
  origen: SystemAuditSource;
}

interface QueuedAuditRecord {
  fecha_iso: string;
  categoria: SystemAuditCategory;
  accion: string;
  severidad: SystemAuditSeverity;
  actor_id?: string;
  actor_nombre: string;
  actor_email?: string;
  actor_rol?: string;
  modulo: string;
  entidad_id?: string;
  entidad_ref?: string;
  resumen: string;
  detalle?: string;
  valor_anterior?: string;
  valor_nuevo?: string;
  monto_pen?: number;
}

function cleanText(val: unknown, maxLen = 280): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function loadPendingQueue(): QueuedAuditRecord[] {
  try {
    const raw = localStorage.getItem(PENDING_AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_PENDING_AUDIT_QUEUE);
  } catch {
    return [];
  }
}

function savePendingQueue(queue: QueuedAuditRecord[]): void {
  try {
    if (queue.length === 0) {
      localStorage.removeItem(PENDING_AUDIT_STORAGE_KEY);
    } else {
      localStorage.setItem(
        PENDING_AUDIT_STORAGE_KEY,
        JSON.stringify(queue.slice(-MAX_PENDING_AUDIT_QUEUE))
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Persists a sanitized system audit event to Supabase `bitacora_sistema`.
 * Never accepts or stores passwords, tokens, or secrets.
 */
export async function recordSystemAuditEvent(input: RecordSystemAuditInput): Promise<void> {
  const nowIso = new Date().toISOString();
  const basePayload: QueuedAuditRecord = {
    fecha_iso: nowIso,
    categoria: input.categoria,
    accion: cleanText(input.accion, 64) || 'evento',
    severidad: input.severidad,
    ...(input.actor_id ? { actor_id: cleanText(input.actor_id, 128) } : {}),
    actor_nombre: cleanText(input.actor_nombre, 120) || 'Sistema',
    ...(input.actor_email ? { actor_email: cleanText(input.actor_email.toLowerCase(), 160) } : {}),
    ...(input.actor_rol ? { actor_rol: cleanText(input.actor_rol, 32) } : {}),
    modulo: cleanText(input.modulo, 64) || 'Sistema',
    ...(input.entidad_id ? { entidad_id: cleanText(input.entidad_id, 128) } : {}),
    ...(input.entidad_ref ? { entidad_ref: cleanText(input.entidad_ref, 120) } : {}),
    resumen: cleanText(input.resumen, 220),
    ...(input.detalle ? { detalle: cleanText(input.detalle, 400) } : {}),
    ...(input.valor_anterior ? { valor_anterior: cleanText(input.valor_anterior, 120) } : {}),
    ...(input.valor_nuevo ? { valor_nuevo: cleanText(input.valor_nuevo, 120) } : {}),
    ...(typeof input.monto_pen === 'number' && Number.isFinite(input.monto_pen)
      ? { monto_pen: Math.round(input.monto_pen * 100) / 100 }
      : {}),
  };

  try {
    const { error } = await supabase.from('bitacora_sistema').insert({
      ...basePayload,
      fecha: nowIso,
      origen: 'bitacora_sistema' satisfies SystemAuditSource,
    });
    if (error) throw error;
  } catch {
    if (input.allowOfflineQueue) {
      const queue = loadPendingQueue();
      queue.push(basePayload);
      savePendingQueue(queue);
    }
  }
}

/**
 * Flushes any queued unauthenticated access-attempt audit events to Supabase
 * as soon as an authenticated user session is active.
 */
export async function flushPendingSystemAuditEvents(): Promise<void> {
  const queue = loadPendingQueue();
  if (queue.length === 0) return;

  const remaining: QueuedAuditRecord[] = [];
  for (const item of queue) {
    try {
      const { error } = await supabase.from('bitacora_sistema').insert({
        ...item,
        fecha: item.fecha_iso || new Date().toISOString(),
        origen: 'bitacora_sistema' satisfies SystemAuditSource,
      });
      if (error) throw error;
    } catch {
      remaining.push(item);
    }
  }
  savePendingQueue(remaining);
}

function parseAuditDate(raw: unknown, fallbackIso?: string): Date {
  if (fallbackIso) {
    const parsedIso = new Date(fallbackIso);
    if (!Number.isNaN(parsedIso.getTime())) {
      if (!raw) return parsedIso;
    }
  }
  if (typeof raw === 'string') {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (raw) {
    const d = toDateObj(raw as Parameters<typeof toDateObj>[0]);
    if (!Number.isNaN(d.getTime()) && d.getTime() > 0) return d;
  }
  if (fallbackIso) {
    const d = new Date(fallbackIso);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(0);
}

export interface BuildCentralizedAuditParams {
  systemLogs: SystemAuditLogDoc[];
  productos: ProductoDoc[];
  ventas: VentaDoc[];
  compras: CompraDoc[];
  adelantos: AdelantoDoc[];
  cotizaciones: CotizacionDoc[];
  usuarios: UsuarioDoc[];
}

/**
 * Aggregates critical system activity from all persisted Supabase PostgreSQL tables:
 * - `bitacora_sistema`: login attempts (success/failed/blocked), password resets, user & config actions, explicit audit records
 * - `productos` (`historial_estados`): price/cost changes, product annulments & reactivations
 * - `ventas` (`estado === 'anulada'`): annulled sales (enriched with actor from product audit trail if legacy)
 * - `compras`, `adelantos`, `cotizaciones` (`estado === 'anulada'`/`'anulado'`): operational annulments
 * - `usuarios` (`activo === false`): suspended accounts
 */
export function buildCentralizedSystemAuditEvents({
  systemLogs,
  productos,
  ventas,
  compras,
  adelantos,
  cotizaciones,
  usuarios,
}: BuildCentralizedAuditParams): NormalizedSystemAuditEvent[] {
  const userById = new Map<string, UsuarioDoc>();
  const userByEmail = new Map<string, UsuarioDoc>();
  const userByName = new Map<string, UsuarioDoc>();

  for (const u of usuarios) {
    userById.set(u.uid, u);
    if (u.email) userByEmail.set(u.email.trim().toLowerCase(), u);
    if (u.nombre) userByName.set(u.nombre.trim().toLowerCase(), u);
  }

  const resolveActor = (actorId?: string, actorName?: string, actorEmail?: string) => {
    const matched =
      (actorId ? userById.get(actorId) : undefined) ||
      (actorEmail ? userByEmail.get(actorEmail.trim().toLowerCase()) : undefined) ||
      (actorName ? userByName.get(actorName.trim().toLowerCase()) : undefined);

    return {
      actor_id: actorId || matched?.uid,
      actor_nombre: actorName || matched?.nombre || actorEmail || 'Sistema',
      actor_email: actorEmail || matched?.email,
      actor_rol: matched?.rol,
      actor_suspendido: matched ? matched.activo === false : false,
    };
  };

  const events: NormalizedSystemAuditEvent[] = [];

  // Deduplication sets for records already explicitly persisted in `bitacora_sistema`
  const loggedSaleAnnulmentIds = new Set<string>();
  const loggedSuspendedUserIds = new Set<string>();

  // 1. Direct Supabase `bitacora_sistema` rows
  for (const log of systemLogs) {
    const dt = parseAuditDate(log.fecha, log.fecha_iso);
    const actor = resolveActor(log.actor_id, log.actor_nombre, log.actor_email);

    if (log.categoria === 'anulacion_venta' && log.entidad_id) {
      loggedSaleAnnulmentIds.add(log.entidad_id);
    }
    if (log.accion === 'usuario_suspendido' && log.entidad_id) {
      loggedSuspendedUserIds.add(log.entidad_id);
    }

    events.push({
      id: `sys-${log.id}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: log.categoria || 'configuracion',
      accion: log.accion || 'evento',
      severidad: log.severidad || 'info',
      actor_id: actor.actor_id,
      actor_nombre: actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: log.actor_rol || actor.actor_rol,
      actor_suspendido: actor.actor_suspendido,
      modulo: log.modulo || 'Sistema',
      entidad_id: log.entidad_id,
      entidad_ref: log.entidad_ref,
      resumen: log.resumen || 'Evento de sistema',
      detalle: log.detalle,
      valor_anterior: log.valor_anterior,
      valor_nuevo: log.valor_nuevo,
      monto_pen: log.monto_pen,
      origen: log.origen || 'bitacora_sistema',
    });
  }

  // Helper index: sale ref -> product audit entry for legacy annulled sales without `anulado_por`
  const saleAnnulmentActorByRef = new Map<
    string,
    { autor_id?: string; autor_nombre?: string; fecha?: string }
  >();

  // 2. Persisted `productos` (`historial_estados` — price changes, product annulments & reactivations)
  for (const prod of productos) {
    const history = Array.isArray(prod.historial_estados) ? prod.historial_estados : [];
    let hasAnuladoEntry = false;

    for (let idx = 0; idx < history.length; idx += 1) {
      const entry = history[idx];
      if (!entry) continue;

      if (entry.accion === 'venta_anulada' && entry.referencia) {
        const refKey = entry.referencia.split('·')[0].trim();
        if (refKey && !saleAnnulmentActorByRef.has(refKey)) {
          saleAnnulmentActorByRef.set(refKey, {
            autor_id: entry.autor_id,
            autor_nombre: entry.autor_nombre,
            fecha: entry.fecha,
          });
        }
        continue;
      }

      if (entry.accion === 'edicion_precio') {
        const dt = parseAuditDate(entry.fecha);
        const actor = resolveActor(entry.autor_id, entry.autor_nombre);
        const hasPv =
          typeof entry.precio_anterior === 'number' && typeof entry.precio_nuevo === 'number';
        const hasCost =
          typeof entry.costo_anterior === 'number' && typeof entry.costo_nuevo === 'number';

        const prevParts: string[] = [];
        const nextParts: string[] = [];
        if (hasPv) {
          prevParts.push(`PV ${formatPEN(entry.precio_anterior!)}`);
          nextParts.push(`PV ${formatPEN(entry.precio_nuevo!)}`);
        }
        if (hasCost) {
          prevParts.push(`Costo ${formatPEN(entry.costo_anterior!)}`);
          nextParts.push(`Costo ${formatPEN(entry.costo_nuevo!)}`);
        }

        // Flag large price drops (>= 25%) as advertencia/critico
        let severidad: SystemAuditSeverity = 'advertencia';
        if (hasPv && entry.precio_anterior! > 0) {
          const dropPct = (entry.precio_anterior! - entry.precio_nuevo!) / entry.precio_anterior!;
          if (dropPct >= 0.25) severidad = 'critico';
        }

        events.push({
          id: `prod-price-${prod.id}-${entry.id || idx}`,
          fecha: dt,
          timestampMs: dt.getTime(),
          categoria: 'cambio_precio',
          accion: 'cambio_precio',
          severidad,
          actor_id: actor.actor_id,
          actor_nombre: actor.actor_nombre,
          actor_email: actor.actor_email,
          actor_rol: actor.actor_rol,
          actor_suspendido: actor.actor_suspendido,
          modulo: 'Kardex / Catálogo',
          entidad_id: prod.id,
          entidad_ref: prod.cod_prod,
          resumen: `Cambio de precio en ${prod.producto}`,
          detalle:
            entry.detalles ||
            entry.motivo ||
            (prevParts.length ? `${prevParts.join(' · ')} → ${nextParts.join(' · ')}` : undefined),
          valor_anterior: prevParts.join(' · ') || undefined,
          valor_nuevo: nextParts.join(' · ') || undefined,
          monto_pen: typeof entry.precio_nuevo === 'number' ? entry.precio_nuevo : undefined,
          origen: 'productos',
        });
      } else if (entry.accion === 'anulado' || entry.accion === 'reactivado') {
        if (entry.accion === 'anulado') hasAnuladoEntry = true;
        const dt = parseAuditDate(entry.fecha);
        const actor = resolveActor(entry.autor_id, entry.autor_nombre);
        const isAnul = entry.accion === 'anulado';

        events.push({
          id: `prod-state-${prod.id}-${entry.id || idx}`,
          fecha: dt,
          timestampMs: dt.getTime(),
          categoria: 'anulacion_operativa',
          accion: isAnul ? 'producto_anulado' : 'producto_reactivado',
          severidad: isAnul ? 'advertencia' : 'info',
          actor_id: actor.actor_id,
          actor_nombre: actor.actor_nombre,
          actor_email: actor.actor_email,
          actor_rol: actor.actor_rol,
          actor_suspendido: actor.actor_suspendido,
          modulo: 'Kardex / Catálogo',
          entidad_id: prod.id,
          entidad_ref: prod.cod_prod,
          resumen: isAnul
            ? `Ítem anulado en catálogo: ${prod.producto}`
            : `Ítem reactivado en catálogo: ${prod.producto}`,
          detalle: entry.motivo || entry.detalles,
          valor_anterior: isAnul ? 'Activo' : 'Anulado',
          valor_nuevo: isAnul ? 'Anulado' : 'Activo',
          origen: 'productos',
        });
      }
    }

    // Legacy product annulment without historial_estados entry
    if (prod.estado === 'anulado' && !hasAnuladoEntry) {
      const dt = parseAuditDate(prod.anulado_fecha || prod.fecha_compra);
      const actor = resolveActor(undefined, prod.anulado_por);
      events.push({
        id: `prod-legacy-anul-${prod.id}`,
        fecha: dt,
        timestampMs: dt.getTime(),
        categoria: 'anulacion_operativa',
        accion: 'producto_anulado',
        severidad: 'advertencia',
        actor_id: actor.actor_id,
        actor_nombre: actor.actor_nombre,
        actor_email: actor.actor_email,
        actor_rol: actor.actor_rol,
        actor_suspendido: actor.actor_suspendido,
        modulo: 'Kardex / Catálogo',
        entidad_id: prod.id,
        entidad_ref: prod.cod_prod,
        resumen: `Ítem anulado en catálogo: ${prod.producto}`,
        detalle: prod.motivo_anulacion || 'Registro marcado como anulado en Supabase.',
        valor_anterior: 'Activo',
        valor_nuevo: 'Anulado',
        origen: 'productos',
      });
    }
  }

  // 3. Persisted `venta` (`estado === 'anulada'`)
  for (const v of ventas) {
    if (v.estado !== 'anulada') continue;
    if (loggedSaleAnnulmentIds.has(v.id)) continue;

    const compRef = v.comprobante_completo || v.id.slice(0, 8).toUpperCase();
    const linkedProdAudit =
      saleAnnulmentActorByRef.get(compRef) || saleAnnulmentActorByRef.get(v.id);

    const dt = parseAuditDate(
      v.anulado_fecha || linkedProdAudit?.fecha || v.fecha
    );
    const actor = resolveActor(
      v.anulado_por_id || linkedProdAudit?.autor_id || v.usuario_id,
      v.anulado_por || linkedProdAudit?.autor_nombre
    );
    const itemCount = (v.items || []).reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);

    events.push({
      id: `venta-anul-${v.id}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: 'anulacion_venta',
      accion: 'anulacion_venta',
      severidad: 'critico',
      actor_id: actor.actor_id,
      actor_nombre: actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: actor.actor_rol,
      actor_suspendido: actor.actor_suspendido,
      modulo: 'POS / Ventas',
      entidad_id: v.id,
      entidad_ref: compRef,
      resumen: `Anulación de venta ${compRef} (${v.cliente_nombre || 'Cliente Varios'})`,
      detalle: `Cliente ${v.cliente_tipo_doc || 'DOC'}: ${v.cliente_dni || '-'} · ${itemCount} ítem(s) devueltos a stock · Método: ${v.metodo_pago || 'Efectivo'}`,
      valor_anterior: `Completada (${formatPEN(Number(v.total) || 0)})`,
      valor_nuevo: 'Anulada',
      monto_pen: Number(v.total) || 0,
      origen: 'venta',
    });
  }

  // 4. Persisted `compras` (`estado === 'anulada'`)
  for (const c of compras) {
    if (c.estado !== 'anulada') continue;
    const dt = parseAuditDate(c.anulado_fecha || c.fecha);
    const actor = resolveActor(c.usuario_id, c.anulado_por);
    const ref = c.serie_comprobante || c.id.slice(0, 8).toUpperCase();
    events.push({
      id: `compra-anul-${c.id}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: 'anulacion_operativa',
      accion: 'anulacion_compra',
      severidad: 'advertencia',
      actor_id: actor.actor_id,
      actor_nombre: actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: actor.actor_rol,
      actor_suspendido: actor.actor_suspendido,
      modulo: 'Kardex / Compras',
      entidad_id: c.id,
      entidad_ref: ref,
      resumen: `Anulación de ingreso de proveedor (${c.proveedor || 'Sin proveedor'})`,
      detalle: c.motivo_anulacion || `Comprobante ${ref} · Total ${formatPEN(Number(c.total) || 0)}`,
      valor_anterior: `Completada (${formatPEN(Number(c.total) || 0)})`,
      valor_nuevo: 'Anulada',
      monto_pen: Number(c.total) || 0,
      origen: 'compras',
    });
  }

  // 5. Persisted `adelantos` (`estado === 'anulado'`)
  for (const a of adelantos) {
    if (a.estado !== 'anulado') continue;
    const dt = parseAuditDate(a.anulado_fecha || a.fecha);
    const actor = resolveActor(a.usuario_id, a.anulado_por || a.usuario_nombre);
    events.push({
      id: `adelanto-anul-${a.id}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: 'anulacion_operativa',
      accion: 'anulacion_adelanto',
      severidad: 'advertencia',
      actor_id: actor.actor_id,
      actor_nombre: actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: actor.actor_rol,
      actor_suspendido: actor.actor_suspendido,
      modulo: 'POS / Adelantos',
      entidad_id: a.id,
      entidad_ref: a.numero_recibo || a.id.slice(0, 8).toUpperCase(),
      resumen: `Anulación de recibo de adelanto ${a.numero_recibo || ''}`.trim(),
      detalle: `${a.cliente_nombre || 'Cliente'} · ${a.motivo_anulacion || a.concepto || 'Adelanto anulado'}`,
      valor_anterior: `Pendiente (${formatPEN(Number(a.monto_adelanto) || 0)})`,
      valor_nuevo: 'Anulado',
      monto_pen: Number(a.monto_adelanto) || 0,
      origen: 'adelantos',
    });
  }

  // 6. Persisted `cotizaciones` (`estado === 'anulada'`)
  for (const cot of cotizaciones) {
    if (cot.estado !== 'anulada') continue;
    const dt = parseAuditDate(cot.fecha);
    const actor = resolveActor(cot.usuario_id);
    events.push({
      id: `cot-anul-${cot.id}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: 'anulacion_operativa',
      accion: 'anulacion_cotizacion',
      severidad: 'info',
      actor_id: actor.actor_id,
      actor_nombre: actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: actor.actor_rol,
      actor_suspendido: actor.actor_suspendido,
      modulo: 'Cotizaciones',
      entidad_id: cot.id,
      entidad_ref: cot.numero_cotizacion || cot.id.slice(0, 8).toUpperCase(),
      resumen: `Cotización anulada ${cot.numero_cotizacion || ''} (${cot.cliente_nombre || 'Cliente'})`,
      detalle: `Documento: ${cot.cliente_doc || '-'} · Total: ${formatPEN(Number(cot.total) || 0)}`,
      valor_anterior: 'Pendiente',
      valor_nuevo: 'Anulada',
      monto_pen: Number(cot.total) || 0,
      origen: 'cotizaciones',
    });
  }

  // 7. Persisted `usuario` (`activo === false` — suspended accounts)
  for (const u of usuarios) {
    if (u.activo !== false) continue;
    if (loggedSuspendedUserIds.has(u.uid)) continue;
    const dt = parseAuditDate(u.suspendido_fecha);
    const actor = resolveActor(undefined, u.suspendido_por);
    events.push({
      id: `usr-susp-${u.uid}`,
      fecha: dt,
      timestampMs: dt.getTime(),
      categoria: 'usuarios_seguridad',
      accion: 'usuario_suspendido',
      severidad: 'critico',
      actor_id: actor.actor_id,
      actor_nombre: u.suspendido_por || actor.actor_nombre,
      actor_email: actor.actor_email,
      actor_rol: actor.actor_rol || 'admin',
      actor_suspendido: actor.actor_suspendido,
      modulo: 'Usuarios y Seguridad',
      entidad_id: u.uid,
      entidad_ref: u.email,
      resumen: `Cuenta suspendida: ${u.nombre} (${u.email})`,
      detalle: u.motivo_suspension || 'Acceso revocado por administrador conservando trazabilidad.',
      valor_anterior: `Activo (${u.rol})`,
      valor_nuevo: 'Suspendido',
      origen: 'usuario',
    });
  }

  return events.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    return b.id.localeCompare(a.id);
  });
}
