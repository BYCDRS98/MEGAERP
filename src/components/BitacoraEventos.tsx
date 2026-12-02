import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  RotateCcw,
  Search,
  ShieldCheck,
  Tag,
  User,
  X,
} from 'lucide-react';
import type {
  CompanyInfo,
  CompraDoc,
  CorporateLogos,
  ProductAuditAction,
  ProductoDoc,
  ToastMessage,
  UsuarioDoc,
  VentaDoc,
} from '../types';
import { DEFAULT_COMPANY_INFO, formatDateTime, formatPEN, toDateObj } from '../lib/utils';
import {
  exportKardexMovementsToExcel,
  type KardexMovementExportItem,
} from '../lib/tableExporters';
import { exportKardexMovementsToPdf } from '../lib/exporters';

export type EventFilterCategory =
  | 'all'
  | 'entrada'
  | 'salida'
  | 'edicion_precio'
  | 'anulacion'
  | 'otros';

export interface UnifiedBitacoraEvent {
  id: string;
  fechaMs: number;
  fechaLabel: string;
  tipo: ProductAuditAction;
  categoriaFiltro: Exclude<EventFilterCategory, 'all'>;
  productoId: string;
  codProd: string;
  productoNombre: string;
  autorId: string;
  autorNombre: string;
  autorSuspendido: boolean;
  cantidad?: number;
  stockAnterior?: number;
  stockEnMomento?: number;
  precioAnterior?: number;
  precioNuevo?: number;
  costoAnterior?: number;
  costoNuevo?: number;
  referencia?: string;
  motivo?: string;
  seriales?: string[];
  detalles?: string;
}

interface BitacoraEventosProps {
  productos: ProductoDoc[];
  compras: CompraDoc[];
  ventas: VentaDoc[];
  usuarios: UsuarioDoc[];
  company?: CompanyInfo;
  logos?: CorporateLogos;
  /** When set, locks the log strictly to a single product (embedded inside Product Kardex Modal). */
  fixedProductId?: string | null;
  onSelectProduct?: (prod: ProductoDoc) => void;
  onNotify?: (toast: Omit<ToastMessage, 'id'>) => void;
}

function mapActionToCategory(accion: ProductAuditAction): Exclude<EventFilterCategory, 'all'> {
  if (accion === 'entrada' || accion === 'creacion') return 'entrada';
  if (accion === 'salida') return 'salida';
  if (accion === 'edicion_precio') return 'edicion_precio';
  if (accion === 'anulado' || accion === 'ingreso_anulado' || accion === 'venta_anulada') {
    return 'anulacion';
  }
  return 'otros';
}

function getActionMeta(accion: ProductAuditAction): {
  label: string;
  icon: React.FC<{ className?: string }>;
  badgeClass: string;
} {
  switch (accion) {
    case 'creacion':
      return {
        label: 'Alta de Producto',
        icon: ArrowDownLeft,
        badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
      };
    case 'entrada':
      return {
        label: 'Entrada',
        icon: ArrowDownLeft,
        badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
      };
    case 'salida':
      return {
        label: 'Salida (Venta)',
        icon: ArrowUpRight,
        badgeClass: 'bg-neutral-100 text-[#1c1917] border border-neutral-300',
      };
    case 'edicion_precio':
      return {
        label: 'Edición de Precio',
        icon: Tag,
        badgeClass: 'bg-amber-50 text-amber-900 border border-amber-200',
      };
    case 'anulado':
      return {
        label: 'Producto Anulado',
        icon: Ban,
        badgeClass: 'bg-red-50 text-red-800 border border-red-200',
      };
    case 'ingreso_anulado':
      return {
        label: 'Anulación de Ingreso',
        icon: Ban,
        badgeClass: 'bg-red-50 text-red-800 border border-red-200',
      };
    case 'venta_anulada':
      return {
        label: 'Anulación de Venta',
        icon: Ban,
        badgeClass: 'bg-red-50 text-red-800 border border-red-200',
      };
    case 'reactivado':
      return {
        label: 'Reactivación',
        icon: RotateCcw,
        badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
      };
    case 'edicion':
    default:
      return {
        label: 'Edición de Ficha',
        icon: Edit3,
        badgeClass: 'bg-[#f7f6f4] text-neutral-700 border border-neutral-200',
      };
  }
}

export function buildUnifiedKardexEvents(params: {
  productos: ProductoDoc[];
  compras: CompraDoc[];
  ventas: VentaDoc[];
  usuarios: UsuarioDoc[];
  fixedProductId?: string | null;
}): UnifiedBitacoraEvent[] {
  const { productos, compras, ventas, usuarios, fixedProductId = null } = params;

  const userById = new Map<string, UsuarioDoc>();
  const userByName = new Map<string, UsuarioDoc>();
  for (const u of usuarios) {
    userById.set(u.uid, u);
    if (u.nombre) userByName.set(u.nombre.trim().toLowerCase(), u);
  }

  const productById = new Map<string, ProductoDoc>();
  const productByCode = new Map<string, ProductoDoc>();
  for (const p of productos) {
    productById.set(p.id, p);
    if (p.cod_prod) productByCode.set(p.cod_prod.toUpperCase(), p);
  }

  const resolveAuthor = (autorId?: string, autorNombre?: string) => {
    const byId = autorId ? userById.get(autorId) : undefined;
    const byName = !byId && autorNombre ? userByName.get(autorNombre.trim().toLowerCase()) : undefined;
    const matched = byId || byName;
    return {
      autorId: matched?.uid || autorId || '',
      autorNombre: matched?.nombre || autorNombre || 'Usuario del Sistema',
      autorSuspendido: matched ? matched.activo === false : false,
    };
  };

  const list: UnifiedBitacoraEvent[] = [];
  const recordedCompraSignatures = new Set<string>();
  const recordedVentaSignatures = new Set<string>();
  const recordedVentaVoidSignatures = new Set<string>();

  const targetProducts = fixedProductId
    ? productos.filter((p) => p.id === fixedProductId)
    : productos;

  for (const prod of targetProducts) {
    const history = prod.historial_estados || [];
    for (const h of history) {
      const dt = new Date(h.fecha);
      const ms = Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
      const author = resolveAuthor(h.autor_id, h.autor_nombre);
      const refUpper = (h.referencia || '').trim().toUpperCase();
      if (h.accion === 'entrada' && refUpper) {
        recordedCompraSignatures.add(`${prod.cod_prod.toUpperCase()}|${refUpper}`);
      }
      if (h.accion === 'salida' && refUpper) {
        recordedVentaSignatures.add(`${prod.cod_prod.toUpperCase()}|${refUpper}`);
      }
      if (h.accion === 'venta_anulada' && refUpper) {
        recordedVentaVoidSignatures.add(`${prod.cod_prod.toUpperCase()}|${refUpper}`);
      }
      list.push({
        id: `aud-${prod.id}-${h.id}`,
        fechaMs: ms,
        fechaLabel: formatDateTime(dt),
        tipo: h.accion,
        categoriaFiltro: mapActionToCategory(h.accion),
        productoId: prod.id,
        codProd: prod.cod_prod,
        productoNombre: prod.producto,
        autorId: author.autorId,
        autorNombre: author.autorNombre,
        autorSuspendido: author.autorSuspendido,
        cantidad: h.cantidad,
        stockAnterior: h.stock_anterior,
        stockEnMomento: h.stock_en_momento,
        precioAnterior: h.precio_anterior,
        precioNuevo: h.precio_nuevo,
        costoAnterior: h.costo_anterior,
        costoNuevo: h.costo_nuevo,
        referencia: h.referencia,
        motivo: h.motivo,
        seriales: h.seriales,
        detalles: h.detalles,
      });
    }

    if (prod.estado === 'anulado' && history.every((h) => h.accion !== 'anulado')) {
      const dt = prod.anulado_fecha ? new Date(prod.anulado_fecha) : new Date(0);
      const author = resolveAuthor(undefined, prod.anulado_por);
      list.push({
        id: `legacy-void-prod-${prod.id}`,
        fechaMs: dt.getTime(),
        fechaLabel: prod.anulado_fecha ? formatDateTime(dt) : 'Registro histórico',
        tipo: 'anulado',
        categoriaFiltro: 'anulacion',
        productoId: prod.id,
        codProd: prod.cod_prod,
        productoNombre: prod.producto,
        autorId: author.autorId,
        autorNombre: author.autorNombre,
        autorSuspendido: author.autorSuspendido,
        stockEnMomento: Number(prod.stock_actual) || 0,
        motivo: prod.motivo_anulacion || 'Producto anulado',
        detalles: 'Registro conservado en historial sin eliminación física.',
      });
    }
  }

  const fixedProd = fixedProductId ? productById.get(fixedProductId) : null;
  const fixedCodeUpper = fixedProd ? fixedProd.cod_prod.toUpperCase() : null;

  for (const c of compras) {
    const dt = toDateObj(c.fecha);
    const ms = dt.getTime();
    const voucherRef = [c.tipo_comprobante, c.serie_comprobante].filter(Boolean).join(' ').trim();
    const compraRefText = [c.proveedor || 'Proveedor', voucherRef].filter(Boolean).join(' · ');
    const author = resolveAuthor(c.usuario_id);

    for (const it of c.items || []) {
      const codeUpper = (it.cod_prod || '').toUpperCase();
      if (fixedCodeUpper && codeUpper !== fixedCodeUpper) continue;
      const matchedProd =
        (it.producto_id ? productById.get(it.producto_id) : undefined) ||
        productByCode.get(codeUpper);

      const sigKey = `${codeUpper}|${compraRefText.toUpperCase()}`;
      const hasNearAuditEntry =
        recordedCompraSignatures.has(sigKey) ||
        (matchedProd?.historial_estados || []).some(
          (h) =>
            (h.accion === 'entrada' || h.accion === 'creacion') &&
            Math.abs(new Date(h.fecha).getTime() - ms) < 15000 &&
            Number(h.cantidad) === Number(it.cantidad)
        );

      if (!hasNearAuditEntry) {
        list.push({
          id: `compra-${c.id}-${codeUpper}`,
          fechaMs: ms,
          fechaLabel: formatDateTime(dt),
          tipo: 'entrada',
          categoriaFiltro: 'entrada',
          productoId: matchedProd?.id || it.producto_id || codeUpper,
          codProd: it.cod_prod,
          productoNombre: it.producto,
          autorId: author.autorId,
          autorNombre: author.autorNombre,
          autorSuspendido: author.autorSuspendido,
          cantidad: Number(it.cantidad) || 0,
          costoNuevo: Number(it.costo_unitario) || 0,
          referencia: compraRefText,
          seriales: it.seriales_ingresados,
          detalles: `Ingreso de mercadería (+${it.cantidad} u.) · Costo u. ${formatPEN(
            Number(it.costo_unitario) || 0
          )}`,
        });
      }

      if (c.estado === 'anulada') {
        const voidMs = c.anulado_fecha ? new Date(c.anulado_fecha).getTime() : ms + 1;
        const alreadyLoggedVoid = (matchedProd?.historial_estados || []).some(
          (h) =>
            h.accion === 'ingreso_anulado' &&
            Math.abs(new Date(h.fecha).getTime() - voidMs) < 15000
        );
        if (!alreadyLoggedVoid) {
          const voidAuthor = resolveAuthor(undefined, c.anulado_por);
          list.push({
            id: `compra-void-${c.id}-${codeUpper}`,
            fechaMs: voidMs,
            fechaLabel: c.anulado_fecha ? formatDateTime(new Date(c.anulado_fecha)) : formatDateTime(dt),
            tipo: 'ingreso_anulado',
            categoriaFiltro: 'anulacion',
            productoId: matchedProd?.id || it.producto_id || codeUpper,
            codProd: it.cod_prod,
            productoNombre: it.producto,
            autorId: voidAuthor.autorId,
            autorNombre: voidAuthor.autorNombre,
            autorSuspendido: voidAuthor.autorSuspendido,
            cantidad: Number(it.cantidad) || 0,
            referencia: compraRefText,
            motivo: c.motivo_anulacion || 'Ingreso de proveedor anulado',
            detalles: `Stock revertido (-${it.cantidad} u.) sin eliminar el comprobante.`,
          });
        }
      }
    }
  }

  for (const v of ventas) {
    const dt = toDateObj(v.fecha);
    const ms = dt.getTime();
    const docCode =
      v.comprobante_completo ||
      [v.serie_comprobante, v.numero_comprobante].filter(Boolean).join('-') ||
      v.id.slice(0, 8).toUpperCase();
    const saleRefText = `${docCode} · ${v.cliente_nombre || 'Cliente'}`;
    const author = resolveAuthor(v.usuario_id);

    for (const it of v.items || []) {
      const codeUpper = (it.cod_prod || '').toUpperCase();
      if (fixedCodeUpper && codeUpper !== fixedCodeUpper) continue;
      const matchedProd =
        (it.producto_id ? productById.get(it.producto_id) : undefined) ||
        productByCode.get(codeUpper);

      const sigKey = `${codeUpper}|${saleRefText.toUpperCase()}`;
      const hasNearExitEntry =
        recordedVentaSignatures.has(sigKey) ||
        (matchedProd?.historial_estados || []).some(
          (h) =>
            h.accion === 'salida' &&
            Math.abs(new Date(h.fecha).getTime() - ms) < 15000 &&
            Number(h.cantidad) === Number(it.cantidad)
        );

      if (!hasNearExitEntry) {
        list.push({
          id: `venta-${v.id}-${codeUpper}`,
          fechaMs: ms,
          fechaLabel: formatDateTime(dt),
          tipo: 'salida',
          categoriaFiltro: 'salida',
          productoId: matchedProd?.id || it.producto_id || codeUpper,
          codProd: it.cod_prod,
          productoNombre: it.producto,
          autorId: author.autorId,
          autorNombre: author.autorNombre,
          autorSuspendido: author.autorSuspendido,
          cantidad: Number(it.cantidad) || 0,
          precioNuevo: Number(it.precio_unitario) || 0,
          referencia: saleRefText,
          seriales: it.seriales_vendidos,
          detalles: `Venta registrada (-${it.cantidad} u.) · Precio u. ${formatPEN(
            Number(it.precio_unitario) || 0
          )}`,
        });
      }

      if (v.estado === 'anulada') {
        const voidSigKey = `${codeUpper}|${docCode.toUpperCase()}`;
        const alreadyLoggedSaleVoid =
          recordedVentaVoidSignatures.has(voidSigKey) ||
          (matchedProd?.historial_estados || []).some(
            (h) =>
              h.accion === 'venta_anulada' &&
              (h.referencia || '').toUpperCase().includes(docCode.toUpperCase())
          );
        if (!alreadyLoggedSaleVoid) {
          list.push({
            id: `venta-void-${v.id}-${codeUpper}`,
            fechaMs: ms + 1,
            fechaLabel: formatDateTime(dt),
            tipo: 'venta_anulada',
            categoriaFiltro: 'anulacion',
            productoId: matchedProd?.id || it.producto_id || codeUpper,
            codProd: it.cod_prod,
            productoNombre: it.producto,
            autorId: author.autorId,
            autorNombre: author.autorNombre,
            autorSuspendido: author.autorSuspendido,
            cantidad: Number(it.cantidad) || 0,
            referencia: saleRefText,
            motivo: 'Venta anulada — stock retornado a inventario',
            seriales: it.seriales_vendidos,
            detalles: `Retorno de +${it.cantidad} u. por anulación de comprobante.`,
          });
        }
      }
    }
  }

  return list.sort((a, b) => b.fechaMs - a.fechaMs);
}

export function mapBitacoraEventsToExportItems(
  events: UnifiedBitacoraEvent[]
): KardexMovementExportItem[] {
  return events.map((ev) => ({
    fechaLabel: ev.fechaLabel,
    tipo: ev.tipo,
    tipoLabel: getActionMeta(ev.tipo).label,
    categoriaFiltro: ev.categoriaFiltro,
    codProd: ev.codProd,
    productoNombre: ev.productoNombre,
    autorNombre: ev.autorNombre,
    autorSuspendido: ev.autorSuspendido,
    cantidad: ev.cantidad,
    stockAnterior: ev.stockAnterior,
    stockEnMomento: ev.stockEnMomento,
    precioAnterior: ev.precioAnterior,
    precioNuevo: ev.precioNuevo,
    costoAnterior: ev.costoAnterior,
    costoNuevo: ev.costoNuevo,
    referencia: ev.referencia,
    motivo: ev.motivo,
    seriales: ev.seriales,
    detalles: ev.detalles,
  }));
}

export const BitacoraEventos: React.FC<BitacoraEventosProps> = ({
  productos,
  compras,
  ventas,
  usuarios,
  company,
  logos,
  fixedProductId = null,
  onSelectProduct,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<EventFilterCategory>('all');
  const [productFilterId, setProductFilterId] = useState<string>('ALL');
  const [userFilter, setUserFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const isEmbedded = Boolean(fixedProductId);
  const companySafe: CompanyInfo = company || DEFAULT_COMPANY_INFO;
  const logosSafe: CorporateLogos = logos || {
    horizontalLight: '',
    horizontalDark: '',
    isotipo: '',
  };

  const productById = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) map.set(p.id, p);
    return map;
  }, [productos]);

  const allEvents = useMemo<UnifiedBitacoraEvent[]>(
    () =>
      buildUnifiedKardexEvents({
        productos,
        compras,
        ventas,
        usuarios,
        fixedProductId,
      }),
    [productos, compras, ventas, usuarios, fixedProductId]
  );

  const counts = useMemo(() => {
    let entrada = 0;
    let salida = 0;
    let edicion_precio = 0;
    let anulacion = 0;
    let otros = 0;
    for (const ev of allEvents) {
      if (ev.categoriaFiltro === 'entrada') entrada += 1;
      else if (ev.categoriaFiltro === 'salida') salida += 1;
      else if (ev.categoriaFiltro === 'edicion_precio') edicion_precio += 1;
      else if (ev.categoriaFiltro === 'anulacion') anulacion += 1;
      else otros += 1;
    }
    return { total: allEvents.length, entrada, salida, edicion_precio, anulacion, otros };
  }, [allEvents]);

  const distinctAuthors = useMemo(() => {
    const map = new Map<string, { nombre: string; suspendido: boolean }>();
    for (const u of usuarios) {
      map.set(u.nombre, { nombre: u.nombre, suspendido: u.activo === false });
    }
    for (const ev of allEvents) {
      if (ev.autorNombre && !map.has(ev.autorNombre)) {
        map.set(ev.autorNombre, { nombre: ev.autorNombre, suspendido: ev.autorSuspendido });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.nombre.localeCompare(b.nombre));
  }, [usuarios, allEvents]);

  const filteredEvents = useMemo(() => {
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    const q = search.trim().toLowerCase();

    return allEvents.filter((ev) => {
      if (typeFilter !== 'all' && ev.categoriaFiltro !== typeFilter) return false;
      if (!fixedProductId && productFilterId !== 'ALL' && ev.productoId !== productFilterId) {
        return false;
      }
      if (userFilter !== 'ALL' && ev.autorNombre !== userFilter) return false;
      if (fromMs !== null && ev.fechaMs < fromMs) return false;
      if (toMs !== null && ev.fechaMs > toMs) return false;
      if (!q) return true;
      return (
        (ev.codProd || '').toLowerCase().includes(q) ||
        (ev.productoNombre || '').toLowerCase().includes(q) ||
        (ev.autorNombre || '').toLowerCase().includes(q) ||
        (ev.referencia || '').toLowerCase().includes(q) ||
        (ev.motivo || '').toLowerCase().includes(q) ||
        (ev.detalles || '').toLowerCase().includes(q) ||
        (ev.seriales || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [allEvents, typeFilter, productFilterId, fixedProductId, userFilter, dateFrom, dateTo, search]);

  const clearFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setProductFilterId('ALL');
    setUserFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    typeFilter !== 'all' ||
    (!fixedProductId && productFilterId !== 'ALL') ||
    userFilter !== 'ALL' ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const fixedProduct = fixedProductId ? productById.get(fixedProductId) : null;

  const buildFilterSummary = () => {
    const parts: string[] = [];
    if (typeFilter !== 'all') parts.push(`Tipo: ${typeFilter}`);
    if (!fixedProductId && productFilterId !== 'ALL') {
      const p = productById.get(productFilterId);
      if (p) parts.push(`Producto: ${p.cod_prod}`);
    }
    if (userFilter !== 'ALL') parts.push(`Usuario: ${userFilter}`);
    if (dateFrom) parts.push(`Desde: ${dateFrom}`);
    if (dateTo) parts.push(`Hasta: ${dateTo}`);
    if (search.trim()) parts.push(`Búsqueda: "${search.trim()}"`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
  };

  const handleExportMovements = (format: 'xlsx' | 'pdf') => {
    if (filteredEvents.length === 0) {
      onNotify?.({
        type: 'warning',
        title: 'Sin movimientos para exportar',
        message: 'No hay eventos visibles con los filtros actuales.',
      });
      return;
    }
    try {
      const exportItems = mapBitacoraEventsToExportItems(filteredEvents);
      const scopeLabel = fixedProduct
        ? `${fixedProduct.cod_prod} - ${fixedProduct.producto}`
        : 'Kardex General (Todos los productos)';

      if (format === 'xlsx') {
        const res = exportKardexMovementsToExcel(exportItems, fixedProduct?.cod_prod);
        onNotify?.({
          type: 'success',
          title: 'Excel de Kardex descargado',
          message: `${res.count} movimiento(s) exportados en ${res.filename}`,
        });
      } else {
        const res = exportKardexMovementsToPdf(exportItems, companySafe, logosSafe, {
          scopeLabel,
          filterSummary: buildFilterSummary(),
        });
        onNotify?.({
          type: 'success',
          title: 'PDF detallado de Kardex descargado',
          message: `${res.count} movimiento(s) exportados en ${res.filename}`,
        });
      }
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Error al exportar movimientos',
        message: err instanceof Error ? err.message : 'Intenta nuevamente.',
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Immutable Audit Policy Notice + Export Actions */}
      {!isEmbedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#faf9f7] border border-neutral-200/80 px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#2c2825] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#1c1917]">
                Bitácora de Eventos Inmutable · Trazabilidad Cronológica Completa
              </p>
              <p className="text-xs text-neutral-500 mt-0.5">
                {filteredEvents.length} de {counts.total} evento(s) · Cada entrada, salida, edición de precio y anulación queda registrada permanentemente.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={filteredEvents.length === 0}
              onClick={() => handleExportMovements('xlsx')}
              title="Descargar movimientos del Kardex en Excel (.xlsx)"
              className="h-9 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Exportar Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={filteredEvents.length === 0}
              onClick={() => handleExportMovements('pdf')}
              title="Descargar reporte detallado de movimientos del Kardex en PDF"
              className="h-9 px-3.5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Exportar PDF Detallado</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-[#1c1917] shrink-0" />
            <h4 className="font-display text-sm sm:text-base font-extrabold text-[#1c1917] truncate">
              Bitácora Cronológica de Eventos
            </h4>
            <span className="font-mono-num text-xs font-semibold text-neutral-500 whitespace-nowrap">
              · {filteredEvents.length} de {counts.total}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={filteredEvents.length === 0}
              onClick={() => handleExportMovements('xlsx')}
              title="Descargar movimientos de este producto en Excel (.xlsx)"
              className="h-8 px-3 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={filteredEvents.length === 0}
              onClick={() => handleExportMovements('pdf')}
              title="Descargar movimientos de este producto en PDF detallado"
              className="h-8 px-3 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF Detallado</span>
            </button>
          </div>
        </div>
      )}

      {/* Event Type Segmented Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1 p-1.5 bg-neutral-100 rounded-2xl">
          {(
            [
              { id: 'all', label: `Todos (${counts.total})` },
              { id: 'entrada', label: `Entradas (${counts.entrada})` },
              { id: 'salida', label: `Salidas (${counts.salida})` },
              { id: 'edicion_precio', label: `Precios (${counts.edicion_precio})` },
              { id: 'anulacion', label: `Anulaciones (${counts.anulacion})` },
              ...(counts.otros > 0 ? [{ id: 'otros' as const, label: `Otros (${counts.otros})` }] : []),
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`h-9 px-3.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                typeFilter === tab.id
                  ? 'bg-white text-[#1c1917] shadow-xs'
                  : 'text-neutral-600 hover:text-[#1c1917]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="h-9 px-3.5 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-xs font-bold text-neutral-700 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Limpiar filtros
          </button>
        )}
      </div>

      {/* Search & Filters (Both Full Kardex Tab and Embedded Product Modal) */}
      {!isEmbedded ? (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar producto, SKU, comprobante, motivo, S/N o usuario..."
              className="h-10 w-full pl-10 pr-4 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs sm:text-[13px] text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] focus:bg-white"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={productFilterId}
              onChange={(e) => setProductFilterId(e.target.value)}
              className="h-10 w-full px-3 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
            >
              <option value="ALL">Todos los productos ({productos.length})</option>
              {productos
                .slice()
                .sort((a, b) => (a.cod_prod || '').localeCompare(b.cod_prod || ''))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.cod_prod} — {p.producto}
                    {p.estado === 'anulado' ? ' [Anulado]' : ''}
                  </option>
                ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="h-10 w-full px-3 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
            >
              <option value="ALL">Todos los usuarios</option>
              {distinctAuthors.map((u) => (
                <option key={u.nombre} value={u.nombre}>
                  {u.nombre}
                  {u.suspendido ? ' (Suspendido)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 grid grid-cols-2 gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Desde fecha"
              className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Hasta fecha"
              className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar comprobante, cliente, proveedor, S/N o usuario..."
              className="h-10 w-full pl-10 pr-4 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs sm:text-[13px] text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] focus:bg-white"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="h-10 w-full px-3 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
            >
              <option value="ALL">Todos los usuarios</option>
              {distinctAuthors.map((u) => (
                <option key={u.nombre} value={u.nombre}>
                  {u.nombre}
                  {u.suspendido ? ' (Suspendido)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-4 grid grid-cols-2 gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              title="Desde fecha"
              className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="Hasta fecha"
              className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
            />
          </div>
        </div>
      )}

      {/* Chronological Timeline List */}
      {filteredEvents.length === 0 ? (
        <div className="rounded-2xl bg-[#faf9f7] border border-dashed border-neutral-200 py-12 px-5 text-center space-y-2">
          <History className="w-6 h-6 text-neutral-400 mx-auto" />
          <p className="text-sm font-bold text-neutral-700">
            No hay eventos registrados con los filtros seleccionados
          </p>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Las entradas, salidas, ediciones de precio y anulaciones se registran automáticamente aquí en orden cronológico.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEvents.map((ev) => {
            const meta = getActionMeta(ev.tipo);
            const Icon = meta.icon;
            const matchedProduct = productById.get(ev.productoId);
            const isPriceEdit = ev.tipo === 'edicion_precio';
            const isAnulacion = ev.categoriaFiltro === 'anulacion';
            const isEntrada = ev.categoriaFiltro === 'entrada';
            const isSalida = ev.categoriaFiltro === 'salida';

            const surfaceClass = isAnulacion
              ? 'bg-red-50/40 border-red-200'
              : isPriceEdit
              ? 'bg-amber-50/40 border-amber-200'
              : 'bg-white border-neutral-200 hover:border-neutral-300';

            return (
              <div
                key={ev.id}
                className={`rounded-2xl border px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${surfaceClass}`}
              >
                <div className="min-w-0 space-y-2">
                  {/* Top row: Action Badge + Product (when global) + Timestamp */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold ${meta.badgeClass}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{meta.label}</span>
                    </span>

                    {!isEmbedded &&
                      (matchedProduct && onSelectProduct ? (
                        <button
                          type="button"
                          onClick={() => onSelectProduct(matchedProduct)}
                          title="Abrir ficha Kardex ampliada de este producto"
                          className="text-sm font-bold text-[#1c1917] hover:underline truncate max-w-[420px] cursor-pointer text-left"
                        >
                          <span className="font-mono-num text-emerald-700 mr-1.5">
                            {ev.codProd}
                          </span>
                          {ev.productoNombre}
                        </button>
                      ) : (
                        <span className="text-sm font-bold text-[#1c1917] truncate max-w-[420px]">
                          <span className="font-mono-num text-neutral-500 mr-1.5">
                            {ev.codProd}
                          </span>
                          {ev.productoNombre}
                        </span>
                      ))}

                    <span className="font-mono-num text-xs font-semibold text-neutral-600 bg-[#f7f6f4] border border-neutral-200/80 px-2.5 py-0.5 rounded-lg tabular-nums">
                      {ev.fechaLabel}
                    </span>
                  </div>

                  {/* Middle details: Reference, Motivo, Details, Serials */}
                  <div className="text-xs sm:text-[13px] text-neutral-700 space-y-1 leading-relaxed">
                    {ev.referencia && (
                      <p className="text-sm font-bold text-[#1c1917]">{ev.referencia}</p>
                    )}
                    {ev.motivo && (
                      <p className={isAnulacion ? 'text-red-800 font-bold' : 'text-neutral-800 font-medium'}>
                        Motivo: {ev.motivo}
                      </p>
                    )}
                    {ev.detalles && (
                      <p className="text-xs sm:text-[13px] text-neutral-600">{ev.detalles}</p>
                    )}
                    {ev.seriales && ev.seriales.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-bold text-neutral-500 uppercase tracking-wide">
                          S/N:
                        </span>
                        {ev.seriales.map((sn) => (
                          <span
                            key={sn}
                            className="px-2 py-0.5 rounded-md bg-[#f7f6f4] border border-neutral-200 font-mono-num text-[11px] font-semibold text-[#1c1917]"
                          >
                            {sn}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Responsible User attribution & Stock progression */}
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-neutral-600">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#1c1917]">
                      <User className="w-3.5 h-3.5 text-neutral-400" />
                      <span>{ev.autorNombre}</span>
                      {ev.autorSuspendido && (
                        <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                          Usuario suspendido
                        </span>
                      )}
                    </span>
                    {ev.stockAnterior !== undefined && ev.stockEnMomento !== undefined && (
                      <span className="font-mono-num tabular-nums text-neutral-600 bg-[#f7f6f4] border border-neutral-200/80 px-2.5 py-0.5 rounded-lg">
                        Stock: {ev.stockAnterior} → <strong className="text-[#1c1917]">{ev.stockEnMomento} u.</strong>
                      </span>
                    )}
                    {ev.stockAnterior === undefined && ev.stockEnMomento !== undefined && (
                      <span className="font-mono-num tabular-nums text-neutral-600 bg-[#f7f6f4] border border-neutral-200/80 px-2.5 py-0.5 rounded-lg">
                        Stock en momento: <strong className="text-[#1c1917]">{ev.stockEnMomento} u.</strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* Right-side numeric summary (Quantity or Price Change) */}
                <div className="text-left sm:text-right font-mono-num tabular-nums shrink-0 sm:pl-4 sm:border-l sm:border-neutral-200/70 space-y-1 min-w-[130px]">
                  {isPriceEdit &&
                    ev.precioAnterior !== undefined &&
                    ev.precioNuevo !== undefined && (
                      <div>
                        <p className="text-[11px] font-semibold text-neutral-500">Precio Venta</p>
                        <p className="text-sm font-extrabold text-amber-900">
                          {formatPEN(ev.precioAnterior)} → {formatPEN(ev.precioNuevo)}
                        </p>
                      </div>
                    )}
                  {isPriceEdit &&
                    ev.costoAnterior !== undefined &&
                    ev.costoNuevo !== undefined &&
                    ev.costoAnterior !== ev.costoNuevo && (
                      <p className="text-xs font-semibold text-neutral-600">
                        Costo: {formatPEN(ev.costoAnterior)} → {formatPEN(ev.costoNuevo)}
                      </p>
                    )}
                  {!isPriceEdit && ev.cantidad !== undefined && ev.cantidad > 0 && (
                    <p
                      className={`text-base sm:text-lg font-extrabold ${
                        ev.tipo === 'ingreso_anulado'
                          ? 'text-red-700'
                          : isEntrada || ev.tipo === 'venta_anulada'
                          ? 'text-emerald-700'
                          : isSalida
                          ? 'text-[#1c1917]'
                          : 'text-neutral-700'
                      }`}
                    >
                      {ev.tipo === 'ingreso_anulado'
                        ? `-${ev.cantidad} u.`
                        : isEntrada || ev.tipo === 'venta_anulada'
                        ? `+${ev.cantidad} u.`
                        : isSalida
                        ? `-${ev.cantidad} u.`
                        : `${ev.cantidad} u.`}
                    </p>
                  )}
                  {!isPriceEdit && ev.precioNuevo !== undefined && ev.precioNuevo > 0 && (
                    <p className="text-xs font-semibold text-neutral-600">
                      PV {formatPEN(ev.precioNuevo)}
                    </p>
                  )}
                  {!isPriceEdit && ev.costoNuevo !== undefined && ev.costoNuevo > 0 && (
                    <p className="text-xs font-semibold text-neutral-500">
                      Costo {formatPEN(ev.costoNuevo)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
