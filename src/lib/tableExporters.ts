import * as XLSX from 'xlsx';
import type { CompanyInfo, ProductoDoc, VentaDoc } from '../types';
import type { NormalizedSystemAuditEvent } from './systemAudit';
import {
  formatPagoDualSummary,
  getPagoDualOperationCodes,
  getSaleDocumentMeta,
  isServiceProduct,
  toDateObj,
} from './utils';

export type TableExportFormat = 'xlsx' | 'csv';

function round2(val: number): number {
  const safe = Number.isFinite(val) ? val : 0;
  return Math.round(safe * 100) / 100;
}

function formatDateIsoLocal(date: Date): string {
  if (!date || Number.isNaN(date.getTime()) || date.getTime() <= 0) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function getFileDateStamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function exportRowsToCsv(rows: Array<Record<string, unknown>>, filename: string): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
  ];
  // Include UTF-8 BOM so Microsoft Excel preserves Spanish accents and symbols
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);
}

function computeColumnWidths(rows: Array<Record<string, unknown>>): Array<{ wch: number }> {
  if (rows.length === 0) return [];
  const headers = Object.keys(rows[0]);
  return headers.map((key) => {
    let maxLen = key.length;
    for (const row of rows) {
      const val = row[key];
      const len = val === null || val === undefined ? 0 : String(val).length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(Math.max(maxLen + 3, 10), 42) };
  });
}

function appendSheetWithAutoWidth(
  wb: XLSX.WorkBook,
  rows: Array<Record<string, unknown>>,
  sheetName: string
): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = computeColumnWidths(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
}

/**
 * Exports the Sales History table (Historial de Ventas) to .xlsx or .csv
 * structured for external accounting (includes Op. Gravada, IGV 18%, Total PEN/USD,
 * document series/number, client DNI/RUC, payment method, and a second sheet with item breakdown in XLSX).
 */
export function exportSalesHistoryTable(
  ventas: VentaDoc[],
  company: CompanyInfo,
  fallbackTc: number,
  format: TableExportFormat
): { filename: string; count: number } {
  const safeFallbackTc = fallbackTc > 0 ? fallbackTc : 3.75;

  const summaryRows = ventas.map((v) => {
    const docMeta = getSaleDocumentMeta(v, company);
    const tc = Number(v.tipo_cambio) > 0 ? Number(v.tipo_cambio) : safeFallbackTc;
    const total = round2(Number(v.total) || 0);
    const opGravada = round2(total / 1.18);
    const igv = round2(total - opGravada);
    const totalUsd = round2(total / tc);
    const clientDoc = (v.cliente_dni || '').trim();
    const clientDocType =
      v.cliente_tipo_doc || (clientDoc.replace(/\D/g, '').length === 11 ? 'RUC' : 'DNI');

    const dualDetail =
      v.metodo_pago === 'Pago Dual' && v.pago_dual
        ? formatPagoDualSummary(v.pago_dual)
        : '';

    return {
      'Fecha y Hora': formatDateIsoLocal(toDateObj(v.fecha)),
      'Tipo Comprobante': docMeta.docType,
      Serie: v.serie_comprobante || '',
      Número: v.numero_comprobante || '',
      Comprobante: docMeta.docCode,
      'Tipo Doc. Cliente': clientDocType,
      'DNI / RUC Cliente': clientDoc,
      'Cliente / Razón Social': v.cliente_nombre || 'Cliente Varios',
      'Celular Cliente': v.cliente_celular || '',
      'Dirección Fiscal': v.cliente_direccion || '',
      'Método de Pago': v.metodo_pago || 'Efectivo',
      'Detalle Pago Dual': dualDetail,
      'N° Operación': v.codigo_transaccion || getPagoDualOperationCodes(v.pago_dual) || '',
      'Adelanto Aplicado (S/)': v.monto_adelanto ? round2(v.monto_adelanto) : 0,
      'Ref. Recibo Provisional': v.adelanto_origen_num || '',
      'Tipo de Cambio': round2(tc),
      'Op. Gravada (S/)': opGravada,
      'IGV 18% (S/)': igv,
      'Total (S/)': total,
      'Equivalente (USD)': totalUsd,
      'Ítems': (v.items || []).reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0),
      Estado: v.estado === 'anulada' ? 'Anulada' : 'Completada',
      'Empresa Emisora': docMeta.issuerName,
      'RUC Emisor': docMeta.issuerRuc,
      Comentarios: v.comentarios || '',
    };
  });

  const stamp = getFileDateStamp();

  if (format === 'csv') {
    const filename = `historial_ventas_${stamp}.csv`;
    exportRowsToCsv(summaryRows, filename);
    return { filename, count: summaryRows.length };
  }

  const detailRows: Array<Record<string, unknown>> = [];
  for (const v of ventas) {
    const docMeta = getSaleDocumentMeta(v, company);
    const fechaStr = formatDateIsoLocal(toDateObj(v.fecha));
    for (const it of v.items || []) {
      const qty = Number(it.cantidad) || 0;
      const unitPrice = round2(Number(it.precio_unitario) || 0);
      const unitCost = round2(Number(it.costo_unitario) || 0);
      const subtotal = round2(qty * unitPrice);
      const profit = round2(subtotal - qty * unitCost);
      detailRows.push({
        'Fecha y Hora': fechaStr,
        Comprobante: docMeta.docCode,
        'DNI / RUC Cliente': v.cliente_dni || '',
        'Cliente / Razón Social': v.cliente_nombre || '',
        'Código SKU': it.cod_prod || '',
        'Producto / Servicio': it.producto || '',
        Tipo: it.es_servicio ? 'Servicio' : 'Producto',
        Cantidad: qty,
        'Precio Unit. (S/)': unitPrice,
        'Costo Unit. (S/)': unitCost,
        'Subtotal (S/)': subtotal,
        'Utilidad Bruta (S/)': profit,
        'Seriales S/N': (it.seriales_vendidos || []).join(', '),
        'Estado Venta': v.estado === 'anulada' ? 'Anulada' : 'Completada',
      });
    }
  }

  const wb = XLSX.utils.book_new();
  appendSheetWithAutoWidth(wb, summaryRows, 'Historial de Ventas');
  if (detailRows.length > 0) {
    appendSheetWithAutoWidth(wb, detailRows, 'Detalle de Ítems');
  }

  const filename = `historial_ventas_${stamp}.xlsx`;
  XLSX.writeFile(wb, filename);
  return { filename, count: summaryRows.length };
}

/**
 * Exports the Products & Stock Report table (Reporte de Productos) to .xlsx or .csv
 * including unit cost, selling price in PEN/USD, margin %, stock valuation, and serials.
 */
export function exportProductsReportTable(
  productos: ProductoDoc[],
  tipoCambio: number,
  format: TableExportFormat,
  soldUnitsByCode?: Map<string, number>
): { filename: string; count: number } {
  const safeTc = tipoCambio > 0 ? tipoCambio : 3.75;

  const rows = productos.map((p) => {
    const isSrv = isServiceProduct(p);
    const stock = isSrv ? 0 : Number(p.stock_actual) || 0;
    const costo = round2(Number(p.costo_compra) || 0);
    const precio = round2(Number(p.precio_venta) || 0);
    const costoUsd =
      p.costo_usd_base !== undefined && Number(p.costo_usd_base) > 0
        ? round2(Number(p.costo_usd_base))
        : round2(costo / safeTc);
    const precioUsd = round2(precio / safeTc);
    const margenPct = costo > 0 ? round2(((precio - costo) / costo) * 100) : 0;
    const valorizadoPen = isSrv ? 0 : round2(stock * costo);
    const valorizadoUsd = isSrv ? 0 : round2(valorizadoPen / safeTc);

    return {
      'Código SKU': p.cod_prod || '',
      Tipo: isSrv ? 'Servicio' : 'Producto',
      Categoría: isSrv ? 'Servicios Técnicos' : p.categoria || 'Otros',
      'Producto / Servicio': p.producto || '',
      Marca: p.marca || '',
      Modelo: p.modelo || '',
      'Stock Actual': isSrv ? 'N/A' : stock,
      'Costo Compra (S/)': costo,
      'Costo Ref. (USD)': costoUsd,
      'Precio Venta (S/)': precio,
      'Precio Venta (USD)': precioUsd,
      'Margen (%)': margenPct,
      'Valorizado Stock (S/)': valorizadoPen,
      'Valorizado Stock (USD)': valorizadoUsd,
      'Unidades Vendidas': soldUnitsByCode ? soldUnitsByCode.get(p.cod_prod) || 0 : 0,
      Proveedor: p.proveedor || '',
      'Comprobante Compra': [p.tipo_comprobante, p.serie_comprobante].filter(Boolean).join(' '),
      'Fecha Compra': p.fecha_compra || '',
      'Seriales S/N': isSrv ? '' : (p.seriales || []).join(', '),
      Estado: p.estado === 'anulado' ? 'Anulado' : 'Activo',
    };
  });

  const stamp = getFileDateStamp();

  if (format === 'csv') {
    const filename = `reporte_productos_${stamp}.csv`;
    exportRowsToCsv(rows, filename);
    return { filename, count: rows.length };
  }

  const wb = XLSX.utils.book_new();
  appendSheetWithAutoWidth(wb, rows, 'Reporte de Productos');
  const filename = `reporte_productos_${stamp}.xlsx`;
  XLSX.writeFile(wb, filename);
  return { filename, count: rows.length };
}

export interface KardexMovementExportItem {
  fechaLabel: string;
  tipo: string;
  tipoLabel: string;
  categoriaFiltro: 'entrada' | 'salida' | 'edicion_precio' | 'anulacion' | 'otros';
  codProd: string;
  productoNombre: string;
  autorNombre: string;
  autorSuspendido?: boolean;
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

/**
 * Exports all Kardex movements (Bitácora de Eventos) to a detailed multi-sheet .xlsx workbook
 * containing the chronological movement ledger plus an executive summary sheet.
 */
export function exportKardexMovementsToExcel(
  movements: KardexMovementExportItem[],
  scopeLabel?: string
): { filename: string; count: number } {
  const movementRows = movements.map((ev, index) => {
    const isIngresoAnulado = ev.tipo === 'ingreso_anulado';
    const isEntrada = ev.categoriaFiltro === 'entrada' || ev.tipo === 'venta_anulada';
    const isSalida = ev.categoriaFiltro === 'salida';

    const signedQty =
      ev.cantidad !== undefined && ev.cantidad > 0
        ? isIngresoAnulado || isSalida
          ? -Number(ev.cantidad)
          : isEntrada
          ? Number(ev.cantidad)
          : Number(ev.cantidad)
        : '';

    return {
      '#': index + 1,
      'Fecha y Hora': ev.fechaLabel || '',
      'Tipo Movimiento': ev.tipoLabel || '',
      'Código SKU': ev.codProd || '',
      'Producto / Servicio': ev.productoNombre || '',
      'Cantidad (+/-)': signedQty,
      'Stock Anterior': ev.stockAnterior !== undefined ? ev.stockAnterior : '',
      'Stock Resultante': ev.stockEnMomento !== undefined ? ev.stockEnMomento : '',
      'Precio Anterior (S/)': ev.precioAnterior !== undefined ? round2(ev.precioAnterior) : '',
      'Precio Nuevo (S/)': ev.precioNuevo !== undefined ? round2(ev.precioNuevo) : '',
      'Costo Anterior (S/)': ev.costoAnterior !== undefined ? round2(ev.costoAnterior) : '',
      'Costo Nuevo (S/)': ev.costoNuevo !== undefined ? round2(ev.costoNuevo) : '',
      'Referencia / Comprobante': ev.referencia || '',
      Motivo: ev.motivo || '',
      Detalles: ev.detalles || '',
      'Seriales S/N': (ev.seriales || []).join(', '),
      'Usuario Responsable': ev.autorNombre || 'Usuario del Sistema',
      'Estado Usuario': ev.autorSuspendido ? 'Suspendido' : 'Activo',
    };
  });

  let entradasCount = 0;
  let salidasCount = 0;
  let preciosCount = 0;
  let anulacionesCount = 0;
  let otrosCount = 0;
  let unidadesIngresadas = 0;
  let unidadesSalidas = 0;

  for (const ev of movements) {
    if (ev.categoriaFiltro === 'entrada') {
      entradasCount += 1;
      unidadesIngresadas += Number(ev.cantidad) || 0;
    } else if (ev.categoriaFiltro === 'salida') {
      salidasCount += 1;
      unidadesSalidas += Number(ev.cantidad) || 0;
    } else if (ev.categoriaFiltro === 'edicion_precio') {
      preciosCount += 1;
    } else if (ev.categoriaFiltro === 'anulacion') {
      anulacionesCount += 1;
    } else {
      otrosCount += 1;
    }
  }

  const summaryRows: Array<Record<string, unknown>> = [
    { Concepto: 'Alcance del Reporte', Valor: scopeLabel || 'Kardex General (Todos los productos)' },
    { Concepto: 'Fecha de Generación', Valor: formatDateIsoLocal(new Date()) },
    { Concepto: 'Total Movimientos Exportados', Valor: movements.length },
    { Concepto: 'Entradas / Altas', Valor: entradasCount },
    { Concepto: 'Salidas (Ventas)', Valor: salidasCount },
    { Concepto: 'Ediciones de Precio', Valor: preciosCount },
    { Concepto: 'Anulaciones (Productos / Ingresos / Ventas)', Valor: anulacionesCount },
    { Concepto: 'Otros Eventos', Valor: otrosCount },
    { Concepto: 'Total Unidades Ingresadas (+)', Valor: unidadesIngresadas },
    { Concepto: 'Total Unidades Salidas (-)', Valor: unidadesSalidas },
  ];

  const wb = XLSX.utils.book_new();
  appendSheetWithAutoWidth(wb, movementRows, 'Movimientos Kardex');
  appendSheetWithAutoWidth(wb, summaryRows, 'Resumen Kardex');

  const stamp = getFileDateStamp();
  const safeScope = scopeLabel
    ? `_${scopeLabel
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28)}`
    : '';
  const filename = `kardex_movimientos${safeScope}_${stamp}.xlsx`;
  XLSX.writeFile(wb, filename);
  return { filename, count: movementRows.length };
}

const SYSTEM_AUDIT_CATEGORY_LABELS: Record<string, string> = {
  acceso: 'Intentos de Acceso',
  cambio_precio: 'Cambio de Precio',
  anulacion_venta: 'Anulación de Venta',
  anulacion_operativa: 'Anulación Operativa',
  usuarios_seguridad: 'Usuarios y Seguridad',
  configuracion: 'Configuración',
};

const SYSTEM_AUDIT_SEVERITY_LABELS: Record<string, string> = {
  critico: 'Crítico',
  advertencia: 'Advertencia',
  info: 'Informativo',
};

/**
 * Exports centralized System Audit Log entries to .xlsx or .csv for admin compliance.
 */
export function exportSystemAuditLogsToTable(
  events: NormalizedSystemAuditEvent[],
  format: TableExportFormat
): { filename: string; count: number } {
  const rows: Array<Record<string, unknown>> = events.map((ev, idx) => ({
    '#': idx + 1,
    'Fecha y Hora': formatDateIsoLocal(ev.fecha) || 'Sin fecha',
    Categoría: SYSTEM_AUDIT_CATEGORY_LABELS[ev.categoria] || ev.categoria,
    Severidad: SYSTEM_AUDIT_SEVERITY_LABELS[ev.severidad] || ev.severidad,
    Acción: ev.accion,
    Módulo: ev.modulo,
    Usuario: ev.actor_nombre,
    Correo: ev.actor_email || '',
    Rol: ev.actor_rol || '',
    'Estado Usuario': ev.actor_suspendido ? 'Suspendido' : 'Activo',
    'Referencia / Entidad': ev.entidad_ref || ev.entidad_id || '',
    Resumen: ev.resumen,
    'Valor Anterior': ev.valor_anterior || '',
    'Valor Nuevo': ev.valor_nuevo || '',
    'Monto (S/)': ev.monto_pen !== undefined ? round2(ev.monto_pen) : '',
    Detalle: ev.detalle || '',
    'Tabla Supabase': ev.origen,
  }));

  const stamp = getFileDateStamp();
  const baseName = `bitacora_sistema_${stamp}`;

  if (format === 'csv') {
    const headers = Object.keys(
      rows[0] || {
        '#': '',
        'Fecha y Hora': '',
        Categoría: '',
        Severidad: '',
        Acción: '',
        Módulo: '',
        Usuario: '',
        Resumen: '',
      }
    );
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
    ];
    const bom = '\uFEFF';
    const blob = new Blob([bom + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const filename = `${baseName}.csv`;
    downloadBlob(blob, filename);
    return { filename, count: rows.length };
  }

  const wb = XLSX.utils.book_new();
  appendSheetWithAutoWidth(wb, rows, 'Bitácora de Sistema');

  const summaryRows: Array<Record<string, unknown>> = [
    { Concepto: 'Fecha de Exportación', Valor: formatDateIsoLocal(new Date()) },
    { Concepto: 'Total Eventos Exportados', Valor: events.length },
    {
      Concepto: 'Eventos Críticos',
      Valor: events.filter((e) => e.severidad === 'critico').length,
    },
    {
      Concepto: 'Intentos de Acceso',
      Valor: events.filter((e) => e.categoria === 'acceso').length,
    },
    {
      Concepto: 'Cambios de Precios',
      Valor: events.filter((e) => e.categoria === 'cambio_precio').length,
    },
    {
      Concepto: 'Anulaciones de Ventas',
      Valor: events.filter((e) => e.categoria === 'anulacion_venta').length,
    },
    {
      Concepto: 'Otras Anulaciones Operativas',
      Valor: events.filter((e) => e.categoria === 'anulacion_operativa').length,
    },
    {
      Concepto: 'Gestión de Usuarios / Seguridad',
      Valor: events.filter((e) => e.categoria === 'usuarios_seguridad').length,
    },
  ];
  appendSheetWithAutoWidth(wb, summaryRows, 'Resumen Auditoría');

  const filename = `${baseName}.xlsx`;
  XLSX.writeFile(wb, filename);
  return { filename, count: rows.length };
}


