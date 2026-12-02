import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type {
  AdelantoDoc,
  ClienteDoc,
  CompanyInfo,
  CompraDoc,
  CompraItem,
  CotizacionDoc,
  CotizacionItem,
  GarantiaDoc,
  GuiaModalidadTransporte,
  GuiaRemisionDoc,
  GuiaRemisionItem,
  KardexMovementType,
  MovimientoKardexDoc,
  PagoDualDetalle,
  PaymentMethod,
  ProductAuditEntry,
  ProductoDoc,
  ProductoSerieDoc,
  SaleDocumentType,
  SystemAuditLogDoc,
  UserRole,
  UsuarioDoc,
  VentaDoc,
  VentaItem,
} from '../types';

export const IGV_RATE = 0.18;

// ============================================================================
// NORMALIZED ROW MAPPERS (PostgreSQL <-> Mega ERP Domain Types)
// ============================================================================

export function mapProductoRow(
  row: Record<string, unknown>,
  availableSerialsByProduct?: Map<string, string[]>
): ProductoDoc {
  const id = String(row.id);
  const serialesFromTable = availableSerialsByProduct?.get(id);
  return {
    id,
    cod_prod: String(row.cod_prod || ''),
    codigo_barras: String(row.codigo_barras || row.cod_prod || ''),
    producto: String(row.producto || ''),
    tipo: row.tipo === 'servicio' ? 'servicio' : 'producto',
    es_regalo: Boolean(row.es_regalo),
    categoria: String(row.categoria || 'Otros'),
    marca: String(row.marca || ''),
    modelo: String(row.modelo || ''),
    stock_actual: Number(row.stock_actual) || 0,
    stock_minimo: Number(row.stock_minimo ?? 5),
    costo_compra: Number(row.costo_compra) || 0,
    costo_usd_base: row.costo_usd_base !== null && row.costo_usd_base !== undefined ? Number(row.costo_usd_base) : undefined,
    margen_ref: row.margen_ref !== null && row.margen_ref !== undefined ? Number(row.margen_ref) : undefined,
    precio_venta: Number(row.precio_venta) || 0,
    estado: row.estado === 'anulado' || row.estado === 'inactivo' ? 'anulado' : 'activo',
    proveedor: String(row.proveedor || ''),
    tipo_comprobante: String(row.tipo_comprobante || ''),
    serie_comprobante: String(row.serie_comprobante || ''),
    fecha_compra: String(row.fecha_compra || ''),
    seriales: serialesFromTable ?? [],
    especificaciones: String(row.especificaciones || ''),
    anulado_por: row.anulado_por ? String(row.anulado_por) : undefined,
    anulado_fecha: row.anulado_fecha ? String(row.anulado_fecha) : undefined,
    motivo_anulacion: row.motivo_anulacion ? String(row.motivo_anulacion) : undefined,
    historial_estados: Array.isArray(row.historial_estados)
      ? (row.historial_estados as ProductAuditEntry[])
      : [],
  };
}

export function mapMovimientoKardexRow(row: Record<string, unknown>): MovimientoKardexDoc {
  const tipo = String(row.tipo_movimiento || 'ENTRADA').toUpperCase();
  const safeTipo: KardexMovementType =
    tipo === 'SALIDA' ? 'SALIDA' : tipo === 'AJUSTE' ? 'AJUSTE' : 'ENTRADA';
  return {
    id: String(row.id),
    fecha: (row.fecha as string) || (row.created_at as string) || new Date().toISOString(),
    producto_id: String(row.producto_id || ''),
    producto_nombre: String(row.producto_nombre || ''),
    cod_prod: String(row.cod_prod || ''),
    tipo_movimiento: safeTipo,
    motivo: String(row.motivo || ''),
    cantidad: Number(row.cantidad) || 0,
    costo_unitario: Number(row.costo_unitario) || 0,
    saldo_resultante: Number(row.saldo_resultante) || 0,
    referencia: String(row.referencia || ''),
    seriales: Array.isArray(row.seriales) ? (row.seriales as string[]) : [],
    estado: row.estado === 'anulado' ? 'anulado' : 'activo',
    usuario_id: row.usuario_id ? String(row.usuario_id) : undefined,
    usuario_nombre: row.usuario_nombre ? String(row.usuario_nombre) : undefined,
  };
}

export function mapVentaRow(row: Record<string, unknown>): VentaDoc {
  const detallesRaw = Array.isArray(row.venta_detalles)
    ? (row.venta_detalles as Array<Record<string, unknown>>)
    : [];
  const items: VentaItem[] = detallesRaw.map((d) => ({
    producto_id: d.producto_id ? String(d.producto_id) : undefined,
    cod_prod: String(d.cod_prod || ''),
    producto: String(d.producto || ''),
    cantidad: Number(d.cantidad) || 1,
    precio_unitario: Number(d.precio_unitario) || 0,
    precio_original:
      d.precio_original !== null && d.precio_original !== undefined
        ? Number(d.precio_original)
        : undefined,
    costo_unitario: Number(d.costo_unitario) || 0,
    es_servicio: Boolean(d.es_servicio),
    es_regalo: Boolean(d.es_regalo),
    seriales_vendidos: Array.isArray(d.seriales_vendidos)
      ? (d.seriales_vendidos as string[])
      : [],
    marca: d.marca ? String(d.marca) : undefined,
    modelo: d.modelo ? String(d.modelo) : undefined,
    categoria: d.categoria ? String(d.categoria) : undefined,
  }));

  const serie = String(row.serie || '');
  const correlativo = String(row.correlativo || '');
  const rawDocType = String(row.tipo_comprobante || 'Boleta');
  const tipoComprobante: SaleDocumentType =
    rawDocType === 'Factura' || rawDocType === 'FACTURA'
      ? 'Factura'
      : rawDocType === 'Nota de Venta' || rawDocType === 'NOTA_VENTA'
      ? 'Nota de Venta'
      : 'Boleta';

  return {
    id: String(row.id),
    fecha: (row.fecha as string) || (row.created_at as string) || new Date().toISOString(),
    usuario_id: String(row.usuario_id || ''),
    cliente_id: row.cliente_id ? String(row.cliente_id) : null,
    empresa_nombre: row.empresa_nombre ? String(row.empresa_nombre) : undefined,
    empresa_ruc: row.empresa_ruc ? String(row.empresa_ruc) : undefined,
    empresa_direccion: row.empresa_direccion ? String(row.empresa_direccion) : undefined,
    empresa_telefono: row.empresa_telefono ? String(row.empresa_telefono) : undefined,
    tipo_comprobante: tipoComprobante,
    serie_comprobante: serie,
    numero_comprobante: correlativo,
    comprobante_completo:
      String(row.comprobante_completo || '') ||
      (serie && correlativo ? `${serie}-${correlativo}` : ''),
    cliente_tipo_doc: row.cliente_tipo_doc === 'RUC' ? 'RUC' : 'DNI',
    cliente_dni: String(row.cliente_dni || ''),
    cliente_nombre: String(row.cliente_nombre || 'CLIENTES VARIOS'),
    cliente_celular: row.cliente_celular ? String(row.cliente_celular) : undefined,
    cliente_direccion: row.cliente_direccion ? String(row.cliente_direccion) : undefined,
    comentarios: row.comentarios ? String(row.comentarios) : undefined,
    metodo_pago: (row.metodo_pago as PaymentMethod) || 'Efectivo',
    pago_dual: (row.pago_dual as PagoDualDetalle | null) || null,
    codigo_transaccion: row.codigo_transaccion ? String(row.codigo_transaccion) : undefined,
    monto_recibido:
      row.monto_recibido !== null && row.monto_recibido !== undefined
        ? Number(row.monto_recibido)
        : undefined,
    vuelto: Number(row.vuelto) || 0,
    adelanto_origen_id: row.adelanto_origen_id ? String(row.adelanto_origen_id) : null,
    adelanto_origen_num: row.adelanto_origen_num ? String(row.adelanto_origen_num) : null,
    monto_adelanto:
      row.monto_adelanto !== null && row.monto_adelanto !== undefined
        ? Number(row.monto_adelanto)
        : undefined,
    cotizacion_origen_id: row.cotizacion_origen_id ? String(row.cotizacion_origen_id) : null,
    cotizacion_origen_num: row.cotizacion_origen_num ? String(row.cotizacion_origen_num) : null,
    tipo_cambio: Number(row.tipo_cambio) || 3.75,
    items,
    total: Number(row.total_pen) || 0,
    estado: row.estado === 'anulada' ? 'anulada' : 'completada',
    anulado_por: row.anulado_por ? String(row.anulado_por) : undefined,
    anulado_por_id: row.anulado_por_id ? String(row.anulado_por_id) : undefined,
    anulado_fecha: row.anulado_fecha ? String(row.anulado_fecha) : undefined,
  };
}

export function mapCotizacionRow(row: Record<string, unknown>): CotizacionDoc {
  const detallesRaw = Array.isArray(row.cotizacion_detalles)
    ? (row.cotizacion_detalles as Array<Record<string, unknown>>)
    : [];
  const items: CotizacionItem[] = detallesRaw.map((d) => ({
    producto_id: d.producto_id ? String(d.producto_id) : undefined,
    cod_prod: String(d.cod_prod || ''),
    producto: String(d.producto || ''),
    cantidad: Number(d.cantidad) || 1,
    precio_unitario: Number(d.precio_unitario) || 0,
    precio_original:
      d.precio_original !== null && d.precio_original !== undefined
        ? Number(d.precio_original)
        : undefined,
    costo_unitario: Number(d.costo_unitario) || 0,
    subtotal: Number(d.subtotal) || 0,
    es_servicio: Boolean(d.es_servicio),
    es_regalo: Boolean(d.es_regalo),
    seriales_seleccionados: Array.isArray(d.seriales_seleccionados)
      ? (d.seriales_seleccionados as string[])
      : [],
    marca: d.marca ? String(d.marca) : undefined,
    modelo: d.modelo ? String(d.modelo) : undefined,
    categoria: d.categoria ? String(d.categoria) : undefined,
  }));

  const rawEstado = String(row.estado || 'pendiente');
  const estado: CotizacionDoc['estado'] =
    rawEstado === 'facturada' || rawEstado === 'convertida'
      ? 'facturada'
      : rawEstado === 'anulada'
      ? 'anulada'
      : 'pendiente';

  return {
    id: String(row.id),
    numero_cotizacion: String(row.numero_cotizacion || ''),
    fecha: (row.fecha as string) || (row.created_at as string) || new Date().toISOString(),
    usuario_id: String(row.usuario_id || ''),
    cliente_id: row.cliente_id ? String(row.cliente_id) : null,
    cliente_doc: String(row.cliente_doc || ''),
    cliente_tipo_doc: row.cliente_tipo_doc === 'RUC' ? 'RUC' : 'DNI',
    cliente_nombre: String(row.cliente_nombre || 'CLIENTES VARIOS'),
    cliente_celular: row.cliente_celular ? String(row.cliente_celular) : undefined,
    cliente_direccion: row.cliente_direccion ? String(row.cliente_direccion) : undefined,
    comentarios: row.comentarios ? String(row.comentarios) : undefined,
    moneda: row.moneda === 'USD' ? 'USD' : 'PEN',
    tipo_cambio: Number(row.tipo_cambio) || 3.75,
    items,
    total: Number(row.total) || 0,
    estado,
  };
}

export function mapCompraRow(row: Record<string, unknown>): CompraDoc {
  const detallesRaw = Array.isArray(row.compra_detalles)
    ? (row.compra_detalles as Array<Record<string, unknown>>)
    : [];
  const items: CompraItem[] = detallesRaw.map((d) => ({
    producto_id: d.producto_id ? String(d.producto_id) : undefined,
    cod_prod: String(d.cod_prod || ''),
    producto: String(d.producto || ''),
    cantidad: Number(d.cantidad) || 1,
    costo_unitario: Number(d.costo_unitario) || 0,
    seriales_ingresados: Array.isArray(d.seriales_ingresados)
      ? (d.seriales_ingresados as string[])
      : [],
  }));

  return {
    id: String(row.id),
    fecha: (row.fecha as string) || (row.created_at as string) || new Date().toISOString(),
    proveedor: String(row.proveedor || 'PROVEEDOR VARIOS'),
    proveedor_ruc: row.proveedor_ruc ? String(row.proveedor_ruc) : undefined,
    tipo_comprobante: row.tipo_comprobante ? String(row.tipo_comprobante) : undefined,
    serie_comprobante: row.serie_comprobante ? String(row.serie_comprobante) : undefined,
    fecha_comprobante: row.fecha_comprobante ? String(row.fecha_comprobante) : undefined,
    incluye_igv: Boolean(row.incluye_igv),
    base_imponible: Number(row.base_imponible) || 0,
    igv_monto: Number(row.igv_monto) || 0,
    usuario_id: String(row.usuario_id || ''),
    tipo_cambio: Number(row.tipo_cambio) || 3.75,
    items,
    total: Number(row.total) || 0,
    estado: row.estado === 'anulada' ? 'anulada' : 'completada',
    anulado_por: row.anulado_por ? String(row.anulado_por) : undefined,
    anulado_fecha: row.anulado_fecha ? String(row.anulado_fecha) : undefined,
    motivo_anulacion: row.motivo_anulacion ? String(row.motivo_anulacion) : undefined,
  };
}

export function mapUsuarioRow(row: Record<string, unknown>): UsuarioDoc {
  const rolRaw = String(row.rol || 'vendedor');
  const rol: UserRole =
    rolRaw === 'admin' ? 'admin' : rolRaw === 'soporte' ? 'soporte' : 'vendedor';
  return {
    uid: String(row.auth_uid || row.id),
    nombre: String(row.nombre || 'Usuario'),
    email: String(row.email || '').toLowerCase(),
    rol,
    activo: row.activo !== false,
    suspendido_por: row.suspendido_por ? String(row.suspendido_por) : undefined,
    suspendido_fecha: row.suspendido_fecha ? String(row.suspendido_fecha) : undefined,
    motivo_suspension: row.motivo_suspension ? String(row.motivo_suspension) : undefined,
  };
}

export function mapAdelantoRow(row: Record<string, unknown>): AdelantoDoc {
  const rawEstado = String(row.estado || 'pendiente');
  const estado: AdelantoDoc['estado'] =
    rawEstado === 'aplicado'
      ? 'aplicado'
      : rawEstado === 'anulado'
      ? 'anulado'
      : 'pendiente';
  return {
    id: String(row.id),
    numero_recibo: String(row.numero_recibo || ''),
    fecha: (row.fecha as string) || (row.created_at as string) || new Date().toISOString(),
    usuario_id: String(row.usuario_id || ''),
    usuario_nombre: row.usuario_nombre ? String(row.usuario_nombre) : undefined,
    cliente_tipo_doc: row.cliente_tipo_doc === 'RUC' ? 'RUC' : 'DNI',
    cliente_doc: String(row.cliente_doc || ''),
    cliente_nombre: String(row.cliente_nombre || ''),
    cliente_celular: row.cliente_celular ? String(row.cliente_celular) : undefined,
    cliente_direccion: row.cliente_direccion ? String(row.cliente_direccion) : undefined,
    concepto: String(row.concepto || ''),
    items: Array.isArray(row.items) ? (row.items as VentaItem[]) : [],
    total_estimado: Number(row.total_estimado) || 0,
    monto_adelanto: Number(row.monto_adelanto) || 0,
    saldo_pendiente: Number(row.saldo_pendiente) || 0,
    metodo_pago: (row.metodo_pago as PaymentMethod) || 'Efectivo',
    pago_dual: (row.pago_dual as PagoDualDetalle | null) || null,
    codigo_transaccion: row.codigo_transaccion ? String(row.codigo_transaccion) : undefined,
    estado,
    venta_aplicada_id: row.venta_aplicada_id ? String(row.venta_aplicada_id) : null,
    venta_aplicada_comprobante: row.venta_aplicada_comprobante
      ? String(row.venta_aplicada_comprobante)
      : null,
    fecha_aplicacion: (row.fecha_aplicacion as string) || null,
    anulado_por: row.anulado_por ? String(row.anulado_por) : undefined,
    anulado_fecha: row.anulado_fecha ? String(row.anulado_fecha) : undefined,
    motivo_anulacion: row.motivo_anulacion ? String(row.motivo_anulacion) : undefined,
  };
}

export function mapGarantiaRow(row: Record<string, unknown>): GarantiaDoc {
  return {
    id: String(row.id),
    codigo: String(row.codigo || ''),
    fecha_ingreso: (row.fecha_ingreso as string) || new Date().toISOString(),
    fecha_entrega: (row.fecha_entrega as string) || null,
    venta_origen_id: row.venta_origen_id ? String(row.venta_origen_id) : null,
    venta_comprobante: row.venta_comprobante ? String(row.venta_comprobante) : null,
    cliente_tipo_doc: row.cliente_tipo_doc === 'RUC' ? 'RUC' : 'DNI',
    cliente_doc: String(row.cliente_doc || ''),
    cliente_nombre: String(row.cliente_nombre || ''),
    cliente_celular: String(row.cliente_celular || ''),
    cliente_email: row.cliente_email ? String(row.cliente_email) : undefined,
    equipo_tipo: (row.equipo_tipo as GarantiaDoc['equipo_tipo']) || 'Laptop',
    equipo_cod_prod: row.equipo_cod_prod ? String(row.equipo_cod_prod) : undefined,
    equipo_nombre: row.equipo_nombre ? String(row.equipo_nombre) : undefined,
    equipo_marca: String(row.equipo_marca || ''),
    equipo_modelo: String(row.equipo_modelo || ''),
    equipo_serie: String(row.equipo_serie || ''),
    estado_fisico: String(row.estado_fisico || ''),
    accesorios: Array.isArray(row.accesorios) ? (row.accesorios as string[]) : [],
    accesorios_extra: row.accesorios_extra ? String(row.accesorios_extra) : undefined,
    falla_reportada: String(row.falla_reportada || ''),
    diagnostico_inicial: String(row.diagnostico_inicial || ''),
    tecnico_asignado: String(row.tecnico_asignado || ''),
    estado: (row.estado as GarantiaDoc['estado']) || 'Ingresado / Pendiente de revisión',
    historial_notas: Array.isArray(row.historial_notas)
      ? (row.historial_notas as GarantiaDoc['historial_notas'])
      : [],
    creado_por_id: row.creado_por_id ? String(row.creado_por_id) : undefined,
    creado_por_nombre: row.creado_por_nombre ? String(row.creado_por_nombre) : undefined,
  };
}

// ============================================================================
// FETCHERS (Initial Load & Realtime Resync)
// ============================================================================

export async function fetchProductosWithSeries(): Promise<{
  productos: ProductoDoc[];
  series: ProductoSerieDoc[];
}> {
  const [prodRes, seriesRes] = await Promise.all([
    supabase.from('productos').select('*').order('created_at', { ascending: false }),
    supabase.from('producto_series').select('*').order('created_at', { ascending: false }),
  ]);
  if (prodRes.error) throw prodRes.error;
  if (seriesRes.error) throw seriesRes.error;

  const seriesList: ProductoSerieDoc[] = (seriesRes.data || []).map((s) => ({
    id: String(s.id),
    producto_id: String(s.producto_id),
    numero_serie: String(s.numero_serie),
    estado: s.estado as ProductoSerieDoc['estado'],
    compra_id: s.compra_id ? String(s.compra_id) : null,
    venta_id: s.venta_id ? String(s.venta_id) : null,
    notas: s.notas ? String(s.notas) : '',
    created_at: s.created_at ? String(s.created_at) : undefined,
  }));

  const availableMap = new Map<string, string[]>();
  for (const s of seriesList) {
    if (s.estado === 'DISPONIBLE') {
      const list = availableMap.get(s.producto_id) || [];
      list.push(s.numero_serie);
      availableMap.set(s.producto_id, list);
    }
  }

  const productos = (prodRes.data || []).map((row) =>
    mapProductoRow(row as Record<string, unknown>, availableMap)
  );
  return { productos, series: seriesList };
}

export async function fetchMovimientosKardex(): Promise<MovimientoKardexDoc[]> {
  const { data, error } = await supabase
    .from('movimientos_kardex')
    .select('*')
    .order('fecha', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return (data || []).map((r) => mapMovimientoKardexRow(r as Record<string, unknown>));
}

export async function fetchVentasWithDetalles(): Promise<VentaDoc[]> {
  const { data, error } = await supabase
    .from('ventas')
    .select('*, venta_detalles(*)')
    .order('fecha', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapVentaRow(r as Record<string, unknown>));
}

export async function fetchCotizacionesWithDetalles(): Promise<CotizacionDoc[]> {
  const { data, error } = await supabase
    .from('cotizaciones')
    .select('*, cotizacion_detalles(*)')
    .order('fecha', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapCotizacionRow(r as Record<string, unknown>));
}

export async function fetchComprasWithDetalles(): Promise<CompraDoc[]> {
  const { data, error } = await supabase
    .from('compras')
    .select('*, compra_detalles(*)')
    .order('fecha', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapCompraRow(r as Record<string, unknown>));
}

export async function fetchClientes(): Promise<ClienteDoc[]> {
  const { data, error } = await supabase
    .from('clientes')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => ({
    id: String(r.id),
    tipo_doc: (r.tipo_doc as ClienteDoc['tipo_doc']) || 'DNI',
    num_doc: String(r.num_doc || ''),
    nombre: String(r.nombre || ''),
    direccion: String(r.direccion || ''),
    telefono: String(r.telefono || ''),
    email: String(r.email || ''),
  }));
}

export async function fetchAdelantos(): Promise<AdelantoDoc[]> {
  const { data, error } = await supabase
    .from('adelantos')
    .select('*')
    .order('fecha', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapAdelantoRow(r as Record<string, unknown>));
}

export async function fetchGarantias(): Promise<GarantiaDoc[]> {
  const { data, error } = await supabase
    .from('garantias')
    .select('*')
    .order('fecha_ingreso', { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => mapGarantiaRow(r as Record<string, unknown>));
}

export async function fetchUsuarios(): Promise<UsuarioDoc[]> {
  const { data, error } = await supabase
    .from('usuarios')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []).map((r) => mapUsuarioRow(r as Record<string, unknown>));
}

export async function fetchBitacoraSistema(): Promise<SystemAuditLogDoc[]> {
  const { data, error } = await supabase
    .from('bitacora_sistema')
    .select('*')
    .order('fecha', { ascending: false })
    .limit(600);
  if (error) throw error;
  return (data || []).map((r) => ({
    id: String(r.id),
    fecha: (r.fecha as string) || (r.fecha_iso as string) || new Date().toISOString(),
    fecha_iso: r.fecha_iso ? String(r.fecha_iso) : undefined,
    categoria: r.categoria as SystemAuditLogDoc['categoria'],
    accion: String(r.accion || 'evento'),
    severidad: (r.severidad as SystemAuditLogDoc['severidad']) || 'info',
    actor_id: r.actor_id ? String(r.actor_id) : undefined,
    actor_nombre: String(r.actor_nombre || 'Sistema'),
    actor_email: r.actor_email ? String(r.actor_email) : undefined,
    actor_rol: r.actor_rol ? String(r.actor_rol) : undefined,
    modulo: String(r.modulo || 'Sistema'),
    entidad_id: r.entidad_id ? String(r.entidad_id) : undefined,
    entidad_ref: r.entidad_ref ? String(r.entidad_ref) : undefined,
    resumen: String(r.resumen || ''),
    detalle: r.detalle ? String(r.detalle) : undefined,
    valor_anterior: r.valor_anterior ? String(r.valor_anterior) : undefined,
    valor_nuevo: r.valor_nuevo ? String(r.valor_nuevo) : undefined,
    monto_pen:
      r.monto_pen !== null && r.monto_pen !== undefined ? Number(r.monto_pen) : undefined,
    origen: (r.origen as SystemAuditLogDoc['origen']) || 'bitacora_sistema',
  }));
}

export async function fetchConfiguracionMap(): Promise<Record<string, Record<string, unknown>>> {
  const { data, error } = await supabase.from('configuracion').select('clave, valor');
  if (error) throw error;
  const map: Record<string, Record<string, unknown>> = {};
  for (const row of data || []) {
    if (row.clave && typeof row.valor === 'object' && row.valor !== null) {
      map[String(row.clave)] = row.valor as Record<string, unknown>;
    }
  }
  return map;
}

export async function saveConfigSection(
  clave: string,
  valor: Record<string, unknown>
): Promise<void> {
  const { error } = await supabase.from('configuracion').upsert(
    {
      clave,
      valor,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'clave' }
  );
  if (error) throw error;
}

// ============================================================================
// ATOMIC STOCK HELPER
// ============================================================================

export async function applyAtomicStockDelta(
  productoId: string,
  delta: number
): Promise<number> {
  // Primary path: atomic PostgreSQL RPC
  const rpcRes = await supabase.rpc('aplicar_delta_stock', {
    p_producto_id: productoId,
    p_delta: Math.trunc(delta),
  });
  if (!rpcRes.error && typeof rpcRes.data === 'number') {
    return rpcRes.data;
  }

  // Fallback path if RPC is not yet deployed
  const { data: prod, error: fetchErr } = await supabase
    .from('productos')
    .select('stock_actual')
    .eq('id', productoId)
    .single();
  if (fetchErr || !prod) throw fetchErr || new Error('Producto no encontrado.');
  const nextStock = Math.max(0, (Number(prod.stock_actual) || 0) + Math.trunc(delta));
  const { error: updErr } = await supabase
    .from('productos')
    .update({ stock_actual: nextStock, updated_at: new Date().toISOString() })
    .eq('id', productoId);
  if (updErr) throw updErr;
  return nextStock;
}

// ============================================================================
// CLIENTES (Upsert + Autocomplete by DNI/RUC)
// ============================================================================

export async function upsertClienteRecord(input: {
  tipo_doc: 'DNI' | 'RUC' | 'CE' | 'SIN_DOC';
  num_doc: string;
  nombre: string;
  direccion?: string;
  telefono?: string;
  email?: string;
}): Promise<string | null> {
  const cleanDoc = input.num_doc.replace(/\D/g, '');
  const cleanName = input.nombre.trim();
  if (!cleanDoc || cleanDoc === '00000000' || !cleanName) return null;

  const { data, error } = await supabase
    .from('clientes')
    .upsert(
      {
        tipo_doc: input.tipo_doc,
        num_doc: cleanDoc,
        nombre: cleanName,
        direccion: (input.direccion || '').trim(),
        telefono: (input.telefono || '').trim(),
        email: (input.email || '').trim(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'num_doc' }
    )
    .select('id')
    .single();

  if (error) {
    // Non-fatal so sales/quotes proceed even if client upsert hits constraint
    return null;
  }
  return data?.id ? String(data.id) : null;
}

// ============================================================================
// A. KARDEX MANUAL MOVEMENTS (Crear, Editar, Anular, Eliminar + Recalculo Atomico)
// ============================================================================

function computeSignedStockDelta(tipo: KardexMovementType, cantidad: number): number {
  const qty = Math.trunc(Number(cantidad) || 0);
  if (tipo === 'ENTRADA') return Math.abs(qty);
  if (tipo === 'SALIDA') return -Math.abs(qty);
  // AJUSTE accepts signed quantity (+N or -N)
  return qty;
}

/**
 * Recalcula cronológicamente `saldo_resultante` de todos los asientos activos
 * de un producto en `movimientos_kardex` para que cada fila refleje el saldo
 * acumulado real y el último asiento coincida exactamente con `productos.stock_actual`.
 */
export async function recalculateProductKardexBalances(
  productoId: string,
  liveStockActual: number
): Promise<number> {
  const { data: rows, error } = await supabase
    .from('movimientos_kardex')
    .select('id, tipo_movimiento, cantidad, saldo_resultante, estado')
    .eq('producto_id', productoId)
    .neq('estado', 'anulado')
    .order('fecha', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });

  if (error) throw error;
  const activeRows = rows || [];
  if (activeRows.length === 0) return liveStockActual;

  const totalActiveDelta = activeRows.reduce((sum, r) => {
    return sum + computeSignedStockDelta(r.tipo_movimiento as KardexMovementType, Number(r.cantidad) || 0);
  }, 0);

  let runningBalance = Math.max(0, liveStockActual - totalActiveDelta);
  const nowIso = new Date().toISOString();

  for (const row of activeRows) {
    const rowDelta = computeSignedStockDelta(
      row.tipo_movimiento as KardexMovementType,
      Number(row.cantidad) || 0
    );
    runningBalance = Math.max(0, runningBalance + rowDelta);
    if (Number(row.saldo_resultante) !== runningBalance) {
      const { error: updErr } = await supabase
        .from('movimientos_kardex')
        .update({ saldo_resultante: runningBalance, updated_at: nowIso })
        .eq('id', row.id);
      if (updErr) throw updErr;
    }
  }

  return runningBalance;
}

export async function createKardexMovementInSupabase(input: {
  producto_id: string;
  tipo_movimiento: KardexMovementType;
  motivo: string;
  cantidad: number;
  costo_unitario?: number;
  referencia?: string;
  seriales?: string[];
  usuario_id?: string;
  usuario_nombre?: string;
}): Promise<{ movement: MovimientoKardexDoc; saldo_resultante: number }> {
  const { data: prod, error: prodErr } = await supabase
    .from('productos')
    .select('*')
    .eq('id', input.producto_id)
    .single();
  if (prodErr || !prod) throw new Error('Producto no encontrado en Supabase.');

  const prevStock = Number(prod.stock_actual) || 0;
  const delta = computeSignedStockDelta(input.tipo_movimiento, input.cantidad);
  if (delta === 0) {
    throw new Error('La cantidad del movimiento no puede ser 0.');
  }
  if (delta < 0 && prevStock + delta < 0) {
    throw new Error(
      `Stock insuficiente para salida/ajuste (${prevStock} u. disponibles, solicitado ${Math.abs(delta)} u.).`
    );
  }

  const cleanSerials = (input.seriales || [])
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  if (cleanSerials.length > 0 && delta > 0) {
    await ensureUniqueActiveSerials(cleanSerials, input.producto_id);
  }

  const nextStock = await applyAtomicStockDelta(input.producto_id, delta);
  const nowIso = new Date().toISOString();
  const unitCost =
    input.costo_unitario !== undefined && Number.isFinite(input.costo_unitario)
      ? Math.max(0, Number(input.costo_unitario))
      : Number(prod.costo_compra) || 0;

  // Sync serials if provided
  if (cleanSerials.length > 0) {
    if (delta > 0) {
      const rows = cleanSerials.map((sn) => ({
        producto_id: input.producto_id,
        numero_serie: sn,
        estado: 'DISPONIBLE',
      }));
      const { error: snErr } = await supabase.from('producto_series').insert(rows);
      if (snErr) throw snErr;
    } else if (delta < 0) {
      const { error: snUpdErr } = await supabase
        .from('producto_series')
        .update({ estado: 'ANULADO', updated_at: nowIso })
        .eq('producto_id', input.producto_id)
        .in('numero_serie', cleanSerials)
        .eq('estado', 'DISPONIBLE');
      if (snUpdErr) throw snUpdErr;
    }
  }

  const { data: inserted, error: insErr } = await supabase
    .from('movimientos_kardex')
    .insert({
      fecha: nowIso,
      producto_id: input.producto_id,
      producto_nombre: String(prod.producto || ''),
      cod_prod: String(prod.cod_prod || ''),
      tipo_movimiento: input.tipo_movimiento,
      motivo: input.motivo.trim() || `${input.tipo_movimiento} manual`,
      cantidad: input.tipo_movimiento === 'AJUSTE' ? delta : Math.abs(delta),
      costo_unitario: unitCost,
      saldo_resultante: nextStock,
      referencia: (input.referencia || '').trim(),
      seriales: cleanSerials,
      estado: 'activo',
      usuario_id: input.usuario_id || '',
      usuario_nombre: input.usuario_nombre || 'Sistema',
    })
    .select('*')
    .single();
  if (insErr || !inserted) throw insErr || new Error('No se pudo registrar el movimiento Kardex.');

  // Append product audit trail entry
  const prevHistory = Array.isArray(prod.historial_estados)
    ? (prod.historial_estados as ProductAuditEntry[])
    : [];
  const auditEntry: ProductAuditEntry = {
    id: `aud-km-${Date.now()}`,
    fecha: nowIso,
    accion: delta >= 0 ? 'entrada' : 'salida',
    autor_id: input.usuario_id || '',
    autor_nombre: input.usuario_nombre || 'Sistema',
    motivo: input.motivo.trim(),
    cantidad: Math.abs(delta),
    stock_anterior: prevStock,
    stock_en_momento: nextStock,
    costo_nuevo: unitCost,
    referencia: (input.referencia || '').trim() || `Kardex ${input.tipo_movimiento}`,
    ...(cleanSerials.length > 0 ? { seriales: cleanSerials } : {}),
    detalles: `Movimiento ${input.tipo_movimiento}: ${input.motivo.trim()} (${delta >= 0 ? '+' : ''}${delta} u. → Saldo ${nextStock})`,
  };
  const { error: histErr } = await supabase
    .from('productos')
    .update({ historial_estados: [auditEntry, ...prevHistory], updated_at: nowIso })
    .eq('id', input.producto_id);
  if (histErr) throw histErr;

  return {
    movement: mapMovimientoKardexRow(inserted as Record<string, unknown>),
    saldo_resultante: nextStock,
  };
}

export async function updateKardexMovementInSupabase(
  movementId: string,
  patch: {
    tipo_movimiento: KardexMovementType;
    cantidad: number;
    costo_unitario: number;
    motivo: string;
    referencia?: string;
  }
): Promise<{ movement: MovimientoKardexDoc; saldo_resultante: number }> {
  const { data: existing, error: getErr } = await supabase
    .from('movimientos_kardex')
    .select('*')
    .eq('id', movementId)
    .single();
  if (getErr || !existing) throw new Error('Movimiento Kardex no encontrado.');
  if (existing.estado === 'anulado') {
    throw new Error('No se puede editar un movimiento que ya fue anulado.');
  }

  const productoId = String(existing.producto_id);
  const oldDelta = computeSignedStockDelta(
    existing.tipo_movimiento as KardexMovementType,
    Number(existing.cantidad) || 0
  );
  const newDelta = computeSignedStockDelta(patch.tipo_movimiento, patch.cantidad);
  if (newDelta === 0) throw new Error('La nueva cantidad no puede ser 0.');

  const stockDiff = newDelta - oldDelta;

  const { data: prodRow, error: prodErr } = await supabase
    .from('productos')
    .select('stock_actual')
    .eq('id', productoId)
    .single();
  if (prodErr || !prodRow) throw new Error('Producto asociado no encontrado en Supabase.');

  const liveStock = Number(prodRow.stock_actual) || 0;
  if (liveStock + stockDiff < 0) {
    throw new Error(
      `No se puede aplicar la edición porque dejaría el stock negativo (stock actual: ${liveStock} u., variación: ${stockDiff} u.).`
    );
  }

  const finalStock =
    stockDiff !== 0 ? await applyAtomicStockDelta(productoId, stockDiff) : liveStock;

  const { error: updErr } = await supabase
    .from('movimientos_kardex')
    .update({
      tipo_movimiento: patch.tipo_movimiento,
      cantidad: patch.tipo_movimiento === 'AJUSTE' ? newDelta : Math.abs(newDelta),
      costo_unitario: Math.max(0, Number(patch.costo_unitario) || 0),
      motivo: patch.motivo.trim() || String(existing.motivo || ''),
      referencia: (patch.referencia ?? String(existing.referencia || '')).trim(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', movementId);
  if (updErr) throw updErr;

  await recalculateProductKardexBalances(productoId, finalStock);

  const { data: refreshed, error: refErr } = await supabase
    .from('movimientos_kardex')
    .select('*')
    .eq('id', movementId)
    .single();
  if (refErr || !refreshed) {
    throw refErr || new Error('No se pudo leer el movimiento actualizado.');
  }

  return {
    movement: mapMovimientoKardexRow(refreshed as Record<string, unknown>),
    saldo_resultante: finalStock,
  };
}

export async function annulKardexMovementInSupabase(
  movementId: string,
  actor?: { uid: string; nombre: string }
): Promise<{ saldo_resultante: number }> {
  const { data: existing, error: getErr } = await supabase
    .from('movimientos_kardex')
    .select('*')
    .eq('id', movementId)
    .single();
  if (getErr || !existing) throw new Error('Movimiento Kardex no encontrado.');
  if (existing.estado === 'anulado') throw new Error('Este movimiento ya fue anulado.');

  const productoId = String(existing.producto_id);
  const oldDelta = computeSignedStockDelta(
    existing.tipo_movimiento as KardexMovementType,
    Number(existing.cantidad) || 0
  );
  const reverseDelta = -oldDelta;

  const { data: prodRow, error: prodErr } = await supabase
    .from('productos')
    .select('stock_actual')
    .eq('id', productoId)
    .single();
  if (prodErr || !prodRow) throw new Error('Producto asociado no encontrado en Supabase.');

  const liveStock = Number(prodRow.stock_actual) || 0;
  if (liveStock + reverseDelta < 0) {
    throw new Error(
      `No se puede anular esta entrada porque parte del stock ya fue vendido o retirado (stock actual: ${liveStock} u., a revertir: ${Math.abs(reverseDelta)} u.).`
    );
  }

  const nextStock = await applyAtomicStockDelta(productoId, reverseDelta);
  const nowIso = new Date().toISOString();

  const { error: updErr } = await supabase
    .from('movimientos_kardex')
    .update({
      estado: 'anulado',
      motivo: `${String(existing.motivo || '')} [ANULADO${actor?.nombre ? ` por ${actor.nombre}` : ''}]`.trim(),
      updated_at: nowIso,
    })
    .eq('id', movementId);
  if (updErr) throw updErr;

  await recalculateProductKardexBalances(productoId, nextStock);

  return { saldo_resultante: nextStock };
}

export async function deleteKardexMovementInSupabase(
  movementId: string
): Promise<{ saldo_resultante: number; producto_id: string }> {
  const { data: existing, error: getErr } = await supabase
    .from('movimientos_kardex')
    .select('*')
    .eq('id', movementId)
    .single();
  if (getErr || !existing) throw new Error('Movimiento Kardex no encontrado.');

  const productoId = String(existing.producto_id);
  const { data: prodRow, error: prodErr } = await supabase
    .from('productos')
    .select('stock_actual')
    .eq('id', productoId)
    .single();
  if (prodErr || !prodRow) throw new Error('Producto asociado no encontrado en Supabase.');

  let finalStock = Number(prodRow.stock_actual) || 0;

  if (existing.estado !== 'anulado') {
    const oldDelta = computeSignedStockDelta(
      existing.tipo_movimiento as KardexMovementType,
      Number(existing.cantidad) || 0
    );
    const reverseDelta = -oldDelta;
    if (finalStock + reverseDelta < 0) {
      throw new Error(
        `No se puede eliminar esta entrada porque dejaría el stock negativo (stock actual: ${finalStock} u., movimiento: +${oldDelta} u.).`
      );
    }
    finalStock = await applyAtomicStockDelta(productoId, reverseDelta);
  }

  const { error: delErr } = await supabase
    .from('movimientos_kardex')
    .delete()
    .eq('id', movementId);
  if (delErr) throw delErr;

  await recalculateProductKardexBalances(productoId, finalStock);

  return { saldo_resultante: finalStock, producto_id: productoId };
}

// ============================================================================
// SERIAL NUMBER UNIQUENESS GUARD
// ============================================================================

export async function ensureUniqueActiveSerials(
  serials: string[],
  excludeProductId?: string
): Promise<void> {
  const cleaned = Array.from(
    new Set(serials.map((s) => s.trim().toUpperCase()).filter(Boolean))
  );
  if (cleaned.length === 0) return;

  const { data, error } = await supabase
    .from('producto_series')
    .select('numero_serie, producto_id, estado, productos(cod_prod, producto)')
    .in('estado', ['DISPONIBLE', 'GARANTIA']);
  if (error) throw error;

  const incomingSet = new Set(cleaned);
  for (const row of data || []) {
    const existingSn = String(row.numero_serie || '').trim().toUpperCase();
    if (!incomingSet.has(existingSn)) continue;
    if (excludeProductId && String(row.producto_id) === excludeProductId) continue;
    const rel = row.productos as { cod_prod?: string; producto?: string } | null;
    const ownerLabel = rel ? `${rel.cod_prod || ''} · ${rel.producto || ''}` : 'otro producto';
    throw new Error(
      `La serie "${existingSn}" ya existe activa en el sistema (${ownerLabel}). El ingreso fue bloqueado para evitar duplicados.`
    );
  }
}

// ============================================================================
// B. PUNTO DE VENTA (POS) & FACTURACION ('ventas', 'venta_detalles')
// ============================================================================

export interface RegisterSaleInput {
  usuario_id: string;
  usuario_nombre: string;
  empresa_nombre: string;
  empresa_ruc: string;
  empresa_direccion: string;
  empresa_telefono: string;
  tipo_comprobante: SaleDocumentType;
  serie: string;
  correlativo: string;
  comprobante_completo: string;
  cliente_tipo_doc: 'DNI' | 'RUC';
  cliente_dni: string;
  cliente_nombre: string;
  cliente_celular?: string;
  cliente_direccion?: string;
  comentarios?: string;
  metodo_pago: PaymentMethod;
  pago_dual?: PagoDualDetalle | null;
  codigo_transaccion?: string;
  monto_recibido?: number;
  vuelto?: number;
  adelanto_origen_id?: string | null;
  adelanto_origen_num?: string | null;
  monto_adelanto?: number;
  cotizacion_origen_id?: string | null;
  cotizacion_origen_num?: string | null;
  tipo_cambio: number;
  items: Array<
    VentaItem & {
      producto_id?: string;
      es_servicio?: boolean;
      seriales_vendidos?: string[];
    }
  >;
  total_pen: number;
}

export async function registerSaleInSupabase(
  input: RegisterSaleInput
): Promise<{ ventaId: string; comprobante: string }> {
  const nowIso = new Date().toISOString();
  const safeTc = input.tipo_cambio > 0 ? input.tipo_cambio : 3.75;
  const totalPen = Math.round(input.total_pen * 100) / 100;
  const subtotal = Math.round((totalPen / (1 + IGV_RATE)) * 100) / 100;
  const igv = Math.round((totalPen - subtotal) * 100) / 100;
  const totalUsd = Math.round((totalPen / safeTc) * 100) / 100;

  // Step 1: Validate all physical products & serial availability in live DB
  const liveProducts = new Map<string, Record<string, unknown>>();
  const liveAvailableSerials = new Map<string, Set<string>>();

  for (const item of input.items) {
    if (item.es_servicio) continue;
    if (!item.producto_id) {
      throw new Error(`El producto ${item.cod_prod} no existe en el catálogo activo.`);
    }
    const { data: prod, error: pErr } = await supabase
      .from('productos')
      .select('*')
      .eq('id', item.producto_id)
      .single();
    if (pErr || !prod) {
      throw new Error(`El producto ${item.cod_prod} ya no existe en Supabase.`);
    }
    if (prod.tipo === 'servicio' || prod.categoria === 'Servicios Técnicos') continue;
    if (prod.estado === 'anulado') {
      throw new Error(`El producto ${item.producto} se encuentra anulado.`);
    }
    const currentStock = Number(prod.stock_actual) || 0;
    if (currentStock < item.cantidad) {
      throw new Error(
        `Stock insuficiente para "${item.producto}". Disponible: ${currentStock}, requerido: ${item.cantidad}.`
      );
    }

    const { data: availSerials } = await supabase
      .from('producto_series')
      .select('numero_serie')
      .eq('producto_id', item.producto_id)
      .eq('estado', 'DISPONIBLE');

    const serialSet = new Set(
      (availSerials || []).map((s) => String(s.numero_serie).trim().toUpperCase())
    );
    if (serialSet.size > 0) {
      const selected = (item.seriales_vendidos || []).map((s) => s.trim().toUpperCase());
      if (selected.length !== item.cantidad) {
        throw new Error(
          `Debes seleccionar ${item.cantidad} número(s) de serie para "${item.producto}".`
        );
      }
      const missingSn = selected.find((s) => !serialSet.has(s));
      if (missingSn) {
        throw new Error(
          `La serie "${missingSn}" de "${item.producto}" ya no está disponible en Kardex.`
        );
      }
    }

    liveProducts.set(item.producto_id, prod as Record<string, unknown>);
    liveAvailableSerials.set(item.producto_id, serialSet);
  }

  // Validate linked cotizacion / adelanto if present
  if (input.cotizacion_origen_id) {
    const { data: cot } = await supabase
      .from('cotizaciones')
      .select('estado')
      .eq('id', input.cotizacion_origen_id)
      .single();
    if (cot && cot.estado !== 'pendiente') {
      throw new Error('La cotización importada ya fue facturada o anulada previamente.');
    }
  }
  if (input.adelanto_origen_id) {
    const { data: adel } = await supabase
      .from('adelantos')
      .select('estado')
      .eq('id', input.adelanto_origen_id)
      .single();
    if (!adel || (adel.estado !== 'pendiente' && adel.estado !== 'disponible')) {
      throw new Error(
        `El recibo provisional ${input.adelanto_origen_num || ''} ya fue aplicado o anulado.`
      );
    }
  }

  // Step 2: Upsert client in `clientes`
  const clienteId = await upsertClienteRecord({
    tipo_doc: input.cliente_tipo_doc,
    num_doc: input.cliente_dni,
    nombre: input.cliente_nombre,
    direccion: input.cliente_direccion,
    telefono: input.cliente_celular,
  });

  // Step 3: Insert header into `ventas`
  const { data: createdVenta, error: ventaErr } = await supabase
    .from('ventas')
    .insert({
      fecha: nowIso,
      usuario_id: input.usuario_id,
      cliente_id: clienteId,
      empresa_nombre: input.empresa_nombre,
      empresa_ruc: input.empresa_ruc,
      empresa_direccion: input.empresa_direccion,
      empresa_telefono: input.empresa_telefono,
      tipo_comprobante: input.tipo_comprobante,
      serie: input.serie,
      correlativo: input.correlativo,
      comprobante_completo: input.comprobante_completo,
      cliente_tipo_doc: input.cliente_tipo_doc,
      cliente_dni: input.cliente_dni || '00000000',
      cliente_nombre: input.cliente_nombre || 'CLIENTES VARIOS',
      cliente_celular: input.cliente_celular || '',
      cliente_direccion: input.cliente_direccion || '',
      comentarios: input.comentarios || '',
      tipo_cambio: safeTc,
      subtotal,
      igv,
      total_pen: totalPen,
      total_usd: totalUsd,
      metodo_pago: input.metodo_pago,
      pago_dual: input.pago_dual || null,
      codigo_transaccion: input.codigo_transaccion || '',
      monto_recibido: input.monto_recibido ?? totalPen,
      vuelto: Math.max(0, Number(input.vuelto) || 0),
      adelanto_origen_id: input.adelanto_origen_id || null,
      adelanto_origen_num: input.adelanto_origen_num || null,
      monto_adelanto: input.monto_adelanto || 0,
      cotizacion_origen_id: input.cotizacion_origen_id || null,
      cotizacion_origen_num: input.cotizacion_origen_num || null,
      estado: 'completada',
    })
    .select('id')
    .single();
  if (ventaErr || !createdVenta) {
    throw ventaErr || new Error('No se pudo registrar la cabecera de venta.');
  }

  const ventaId = String(createdVenta.id);

  // Step 4: Insert line items into `venta_detalles`
  const detailRows = input.items.map((it) => ({
    venta_id: ventaId,
    producto_id: it.producto_id || null,
    cod_prod: it.cod_prod,
    producto: it.producto,
    cantidad: it.cantidad,
    precio_unitario: it.es_regalo ? 0 : Math.round(it.precio_unitario * 100) / 100,
    precio_original: it.precio_original ?? it.precio_unitario,
    costo_unitario: it.costo_unitario,
    subtotal: Math.round(it.cantidad * (it.es_regalo ? 0 : it.precio_unitario) * 100) / 100,
    es_servicio: Boolean(it.es_servicio),
    es_regalo: Boolean(it.es_regalo),
    seriales_vendidos: it.seriales_vendidos || [],
    marca: it.marca || '',
    modelo: it.modelo || '',
    categoria: it.categoria || '',
  }));
  const { error: detErr } = await supabase.from('venta_detalles').insert(detailRows);
  if (detErr) throw detErr;

  // Step 5: Deduct stock atomically, insert SALIDA in `movimientos_kardex`, mark `producto_series` as VENDIDO
  for (const item of input.items) {
    if (item.es_servicio || !item.producto_id) continue;
    const prod = liveProducts.get(item.producto_id);
    if (!prod) continue;

    const prevStock = Number(prod.stock_actual) || 0;
    const newStock = await applyAtomicStockDelta(item.producto_id, -item.cantidad);

    const soldSerials = (item.seriales_vendidos || []).map((s) => s.trim().toUpperCase());
    if (soldSerials.length > 0) {
      const { error: snErr } = await supabase
        .from('producto_series')
        .update({ estado: 'VENDIDO', venta_id: ventaId, updated_at: nowIso })
        .eq('producto_id', item.producto_id)
        .in('numero_serie', soldSerials)
        .eq('estado', 'DISPONIBLE');
      if (snErr) throw snErr;
    }

    const { error: movErr } = await supabase.from('movimientos_kardex').insert({
      fecha: nowIso,
      producto_id: item.producto_id,
      producto_nombre: item.producto,
      cod_prod: item.cod_prod,
      tipo_movimiento: 'SALIDA',
      motivo: item.es_regalo
        ? `VENTA (REGALO) ${input.comprobante_completo}`
        : `VENTA ${input.comprobante_completo}`,
      cantidad: item.cantidad,
      costo_unitario: item.costo_unitario,
      saldo_resultante: newStock,
      referencia: `${input.comprobante_completo} · ${input.cliente_nombre}`,
      seriales: soldSerials,
      estado: 'activo',
      usuario_id: input.usuario_id,
      usuario_nombre: input.usuario_nombre,
    });
    if (movErr) throw movErr;

    const prevHistory = Array.isArray(prod.historial_estados)
      ? (prod.historial_estados as ProductAuditEntry[])
      : [];
    const auditEntry: ProductAuditEntry = {
      id: `aud-sal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fecha: nowIso,
      accion: 'salida',
      autor_id: input.usuario_id,
      autor_nombre: input.usuario_nombre,
      cantidad: item.cantidad,
      stock_anterior: prevStock,
      stock_en_momento: newStock,
      precio_nuevo: item.es_regalo ? 0 : Math.round(item.precio_unitario * 100) / 100,
      referencia: `${input.comprobante_completo} · ${input.cliente_nombre || 'CLIENTE VARIOS'}`,
      ...(soldSerials.length > 0 ? { seriales: soldSerials } : {}),
      detalles: `${item.es_regalo ? 'Salida como REGALO' : 'Salida por venta'} ${input.comprobante_completo} (-${item.cantidad} u.)`,
    };
    const { error: histErr } = await supabase
      .from('productos')
      .update({ historial_estados: [auditEntry, ...prevHistory], updated_at: nowIso })
      .eq('id', item.producto_id);
    if (histErr) throw histErr;
  }

  // Step 6: Update linked cotizacion & adelanto
  if (input.cotizacion_origen_id) {
    const { error: cotUpdErr } = await supabase
      .from('cotizaciones')
      .update({ estado: 'facturada' })
      .eq('id', input.cotizacion_origen_id);
    if (cotUpdErr) throw cotUpdErr;
  }
  if (input.adelanto_origen_id) {
    const { error: adelUpdErr } = await supabase
      .from('adelantos')
      .update({
        estado: 'aplicado',
        venta_aplicada_id: ventaId,
        venta_aplicada_comprobante: input.comprobante_completo,
        fecha_aplicacion: nowIso,
      })
      .eq('id', input.adelanto_origen_id);
    if (adelUpdErr) throw adelUpdErr;
  }

  return { ventaId, comprobante: input.comprobante_completo };
}

export async function annulSaleInSupabase(
  venta: VentaDoc,
  productos: ProductoDoc[],
  actor: { uid: string; nombre: string }
): Promise<void> {
  const { data: liveVenta, error: vErr } = await supabase
    .from('ventas')
    .select('estado, cotizacion_origen_id, adelanto_origen_id')
    .eq('id', venta.id)
    .single();
  if (vErr || !liveVenta) throw new Error('Venta no encontrada en Supabase.');
  if (liveVenta.estado === 'anulada') throw new Error('Esta venta ya estaba anulada.');

  const nowIso = new Date().toISOString();
  const saleRefLabel = venta.comprobante_completo || venta.id.slice(0, 8).toUpperCase();

  const { error: updVentaErr } = await supabase
    .from('ventas')
    .update({
      estado: 'anulada',
      anulado_por: actor.nombre,
      anulado_por_id: actor.uid,
      anulado_fecha: nowIso,
    })
    .eq('id', venta.id);
  if (updVentaErr) throw updVentaErr;

  for (const item of venta.items || []) {
    if (item.es_servicio) continue;
    const prodMatch =
      (item.producto_id && productos.find((p) => p.id === item.producto_id)) ||
      productos.find((p) => p.cod_prod === item.cod_prod);
    if (!prodMatch || prodMatch.tipo === 'servicio') continue;

    const qty = Number(item.cantidad) || 0;
    const nextStock = await applyAtomicStockDelta(prodMatch.id, qty);
    const prevStock = Math.max(0, nextStock - qty);

    const soldSerials = (item.seriales_vendidos || []).map((s) => s.trim().toUpperCase());
    if (soldSerials.length > 0) {
      const { error: snErr } = await supabase
        .from('producto_series')
        .update({ estado: 'DISPONIBLE', venta_id: null, updated_at: nowIso })
        .eq('producto_id', prodMatch.id)
        .in('numero_serie', soldSerials);
      if (snErr) throw snErr;
    }

    const { error: movErr } = await supabase.from('movimientos_kardex').insert({
      fecha: nowIso,
      producto_id: prodMatch.id,
      producto_nombre: prodMatch.producto,
      cod_prod: prodMatch.cod_prod,
      tipo_movimiento: 'ENTRADA',
      motivo: `ANULACION VENTA ${saleRefLabel}`,
      cantidad: qty,
      costo_unitario: Number(item.costo_unitario) || Number(prodMatch.costo_compra) || 0,
      saldo_resultante: nextStock,
      referencia: `${saleRefLabel}${venta.cliente_nombre ? ` · ${venta.cliente_nombre}` : ''}`,
      seriales: soldSerials,
      estado: 'activo',
      usuario_id: actor.uid,
      usuario_nombre: actor.nombre,
    });
    if (movErr) throw movErr;

    const auditEntry: ProductAuditEntry = {
      id: `aud-va-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fecha: nowIso,
      accion: 'venta_anulada',
      autor_id: actor.uid,
      autor_nombre: actor.nombre,
      motivo: 'Anulación de venta y retorno de stock',
      cantidad: qty,
      stock_anterior: prevStock,
      stock_en_momento: nextStock,
      precio_nuevo: Number(item.precio_unitario) || 0,
      referencia: `${saleRefLabel}${venta.cliente_nombre ? ` · ${venta.cliente_nombre}` : ''}`,
      ...(soldSerials.length > 0 ? { seriales: soldSerials } : {}),
      detalles: `Retorno por anulación de venta ${saleRefLabel} (+${qty} u.)`,
    };
    const prevHistory = Array.isArray(prodMatch.historial_estados)
      ? prodMatch.historial_estados
      : [];
    const { error: histErr } = await supabase
      .from('productos')
      .update({ historial_estados: [auditEntry, ...prevHistory], updated_at: nowIso })
      .eq('id', prodMatch.id);
    if (histErr) throw histErr;
  }

  if (liveVenta.cotizacion_origen_id) {
    const { error: cotErr } = await supabase
      .from('cotizaciones')
      .update({ estado: 'pendiente' })
      .eq('id', liveVenta.cotizacion_origen_id)
      .eq('estado', 'facturada');
    if (cotErr) throw cotErr;
  }
  if (liveVenta.adelanto_origen_id) {
    const { error: adelErr } = await supabase
      .from('adelantos')
      .update({
        estado: 'pendiente',
        venta_aplicada_id: null,
        venta_aplicada_comprobante: null,
        fecha_aplicacion: null,
      })
      .eq('id', liveVenta.adelanto_origen_id)
      .eq('estado', 'aplicado');
    if (adelErr) throw adelErr;
  }
}

// ============================================================================
// C & D. COMPRAS MAYORISTAS, PRODUCTOS Y CONTROL DE SERIES
// ============================================================================

export interface PurchasePreparedLine {
  matchedProduct: ProductoDoc | null;
  cleanCode: string;
  cleanName: string;
  categoria: string;
  marca: string;
  modelo: string;
  qty: number;
  costoPen: number;
  usdBase: number;
  margin: number;
  finalPrecio: number;
  serials: string[];
}

export async function registerPurchaseInSupabase(input: {
  proveedor: string;
  proveedor_ruc: string;
  tipo_comprobante: string;
  serie_comprobante: string;
  fecha_compra: string;
  base_imponible: number;
  igv_monto: number;
  tipo_cambio: number;
  usuario_id: string;
  usuario_nombre: string;
  lines: PurchasePreparedLine[];
}): Promise<{ compraId: string }> {
  const nowIso = new Date().toISOString();
  const allIncomingSerials = input.lines.flatMap((l) => l.serials);
  if (allIncomingSerials.length > 0) {
    await ensureUniqueActiveSerials(allIncomingSerials);
  }

  const voucherRefLabel = [
    input.proveedor,
    [input.tipo_comprobante, input.serie_comprobante].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(' · ');

  const totalVoucherPen =
    Math.round(input.lines.reduce((acc, l) => acc + l.costoPen * l.qty, 0) * 100) / 100;

  // 1. Insert purchase header into `compras`
  const { data: compraRow, error: compraErr } = await supabase
    .from('compras')
    .insert({
      fecha: nowIso,
      proveedor: input.proveedor,
      proveedor_ruc: input.proveedor_ruc,
      tipo_comprobante: input.tipo_comprobante,
      serie_comprobante: input.serie_comprobante,
      fecha_comprobante: input.fecha_compra,
      incluye_igv: input.igv_monto > 0,
      base_imponible: input.base_imponible,
      igv_monto: input.igv_monto,
      total: totalVoucherPen,
      tipo_cambio: input.tipo_cambio,
      usuario_id: input.usuario_id,
      estado: 'completada',
    })
    .select('id')
    .single();
  if (compraErr || !compraRow) throw compraErr || new Error('No se pudo crear la compra.');
  const compraId = String(compraRow.id);

  // 2. Process each line: update/create product, insert `producto_series`, insert `movimientos_kardex`, insert `compra_detalles`
  const compraDetallesRows: Array<Record<string, unknown>> = [];

  for (const item of input.lines) {
    let productIdFinal = '';
    let resultingStock = item.qty;

    if (item.matchedProduct) {
      const { data: current, error: fetchErr } = await supabase
        .from('productos')
        .select('*')
        .eq('id', item.matchedProduct.id)
        .single();
      if (fetchErr || !current) throw new Error(`Producto ${item.cleanCode} no encontrado.`);

      const prevStock = Number(current.stock_actual) || 0;
      const prevCost = Number(current.costo_compra) || 0;
      const prevPrice = Number(current.precio_venta) || 0;
      const newStock = await applyAtomicStockDelta(item.matchedProduct.id, item.qty);
      resultingStock = newStock;

      const weightedCost =
        item.costoPen > 0
          ? Math.round(
              ((prevStock * prevCost + item.qty * item.costoPen) / Math.max(1, newStock)) * 100
            ) / 100
          : prevCost;

      const newEvents: ProductAuditEntry[] = [
        {
          id: `aud-ent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fecha: nowIso,
          accion: 'entrada',
          autor_id: input.usuario_id,
          autor_nombre: input.usuario_nombre,
          cantidad: item.qty,
          stock_anterior: prevStock,
          stock_en_momento: newStock,
          costo_anterior: prevCost,
          costo_nuevo: weightedCost,
          precio_nuevo: item.finalPrecio,
          referencia: voucherRefLabel,
          ...(item.serials.length > 0 ? { seriales: item.serials } : {}),
          detalles: `Ingreso de mercadería (+${item.qty} u.) desde ${input.proveedor}`,
        },
      ];

      if (Math.abs(item.finalPrecio - prevPrice) >= 0.005) {
        newEvents.unshift({
          id: `aud-prc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fecha: nowIso,
          accion: 'edicion_precio',
          autor_id: input.usuario_id,
          autor_nombre: input.usuario_nombre,
          precio_anterior: prevPrice,
          precio_nuevo: item.finalPrecio,
          costo_anterior: prevCost,
          costo_nuevo: weightedCost,
          stock_en_momento: newStock,
          referencia: voucherRefLabel,
          detalles: `Precio actualizado durante reposición: S/ ${prevPrice.toFixed(2)} → S/ ${item.finalPrecio.toFixed(2)}`,
        });
      }

      const prevHistory = Array.isArray(current.historial_estados)
        ? (current.historial_estados as ProductAuditEntry[])
        : [];

      const { error: updErr } = await supabase
        .from('productos')
        .update({
          producto: item.cleanName,
          categoria: item.categoria || String(current.categoria || 'Otros'),
          marca: item.marca || String(current.marca || ''),
          modelo: item.modelo || String(current.modelo || ''),
          costo_compra: weightedCost,
          costo_usd_base: item.usdBase > 0 ? item.usdBase : Number(current.costo_usd_base) || 0,
          margen_ref: item.margin,
          precio_venta: item.finalPrecio,
          estado: 'activo',
          proveedor: input.proveedor,
          tipo_comprobante: input.tipo_comprobante,
          serie_comprobante: input.serie_comprobante,
          fecha_compra: input.fecha_compra,
          es_regalo: item.categoria === 'Regalos' ? true : Boolean(current.es_regalo),
          historial_estados: [...newEvents, ...prevHistory],
          updated_at: nowIso,
        })
        .eq('id', item.matchedProduct.id);
      if (updErr) throw updErr;
      productIdFinal = item.matchedProduct.id;
    } else {
      const createAudit: ProductAuditEntry = {
        id: `aud-new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fecha: nowIso,
        accion: 'creacion',
        autor_id: input.usuario_id,
        autor_nombre: input.usuario_nombre,
        cantidad: item.qty,
        stock_anterior: 0,
        stock_en_momento: item.qty,
        costo_nuevo: item.costoPen,
        precio_nuevo: item.finalPrecio,
        referencia: voucherRefLabel,
        ...(item.serials.length > 0 ? { seriales: item.serials } : {}),
        detalles: `Alta de producto e ingreso inicial (+${item.qty} u.) desde ${input.proveedor}`,
      };
      const { data: createdProd, error: insProdErr } = await supabase
        .from('productos')
        .insert({
          cod_prod: item.cleanCode,
          codigo_barras: item.cleanCode,
          producto: item.cleanName,
          tipo: 'producto',
          categoria: item.categoria || 'Otros',
          marca: item.marca,
          modelo: item.modelo,
          stock_actual: item.qty,
          stock_minimo: 5,
          costo_compra: item.costoPen,
          costo_usd_base: item.usdBase,
          margen_ref: item.margin,
          precio_venta: item.finalPrecio,
          estado: 'activo',
          proveedor: input.proveedor,
          tipo_comprobante: input.tipo_comprobante,
          serie_comprobante: input.serie_comprobante,
          fecha_compra: input.fecha_compra,
          es_regalo: item.categoria === 'Regalos',
          historial_estados: [createAudit],
        })
        .select('id')
        .single();
      if (insProdErr || !createdProd) throw insProdErr || new Error('No se pudo crear el producto.');
      productIdFinal = String(createdProd.id);
      resultingStock = item.qty;
    }

    if (item.serials.length > 0) {
      const serialRows = item.serials.map((sn) => ({
        producto_id: productIdFinal,
        numero_serie: sn.trim().toUpperCase(),
        estado: 'DISPONIBLE',
        compra_id: compraId,
      }));
      const { error: snErr } = await supabase.from('producto_series').insert(serialRows);
      if (snErr) throw snErr;
    }

    const { error: movErr } = await supabase.from('movimientos_kardex').insert({
      fecha: nowIso,
      producto_id: productIdFinal,
      producto_nombre: item.cleanName,
      cod_prod: item.cleanCode,
      tipo_movimiento: 'ENTRADA',
      motivo: `COMPRA MAYORISTA (${input.proveedor})`,
      cantidad: item.qty,
      costo_unitario: item.costoPen,
      saldo_resultante: resultingStock,
      referencia: voucherRefLabel,
      seriales: item.serials,
      estado: 'activo',
      usuario_id: input.usuario_id,
      usuario_nombre: input.usuario_nombre,
    });
    if (movErr) throw movErr;

    compraDetallesRows.push({
      compra_id: compraId,
      producto_id: productIdFinal,
      cod_prod: item.cleanCode,
      producto: item.cleanName,
      cantidad: item.qty,
      costo_unitario: item.costoPen,
      seriales_ingresados: item.serials,
    });
  }

  if (compraDetallesRows.length > 0) {
    const { error: detErr } = await supabase.from('compra_detalles').insert(compraDetallesRows);
    if (detErr) throw detErr;
  }

  return { compraId };
}

export async function annulPurchaseInSupabase(
  compra: CompraDoc,
  productos: ProductoDoc[],
  reason: string,
  actor: { uid: string; nombre: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const voucherLabel = [compra.tipo_comprobante, compra.serie_comprobante]
    .filter(Boolean)
    .join(' ');

  const { error: updErr } = await supabase
    .from('compras')
    .update({
      estado: 'anulada',
      anulado_por: actor.nombre,
      anulado_fecha: nowIso,
      motivo_anulacion: reason,
    })
    .eq('id', compra.id);
  if (updErr) throw updErr;

  for (const it of compra.items || []) {
    const match =
      (it.producto_id && productos.find((p) => p.id === it.producto_id)) ||
      productos.find((p) => p.cod_prod === it.cod_prod);
    if (!match) continue;

    const { data: liveProd } = await supabase
      .from('productos')
      .select('stock_actual')
      .eq('id', match.id)
      .single();
    const prevStock = Number(liveProd?.stock_actual ?? match.stock_actual) || 0;
    const qtyVoided = Number(it.cantidad) || 0;
    const nextStock = await applyAtomicStockDelta(match.id, -qtyVoided);

    if (it.seriales_ingresados && it.seriales_ingresados.length > 0) {
      const { error: snErr } = await supabase
        .from('producto_series')
        .update({ estado: 'ANULADO', updated_at: nowIso })
        .eq('producto_id', match.id)
        .in('numero_serie', it.seriales_ingresados)
        .eq('estado', 'DISPONIBLE');
      if (snErr) throw snErr;
    }

    const { error: movErr } = await supabase.from('movimientos_kardex').insert({
      fecha: nowIso,
      producto_id: match.id,
      producto_nombre: match.producto,
      cod_prod: match.cod_prod,
      tipo_movimiento: 'SALIDA',
      motivo: `ANULACION COMPRA (${reason})`,
      cantidad: qtyVoided,
      costo_unitario: Number(it.costo_unitario) || Number(match.costo_compra) || 0,
      saldo_resultante: nextStock,
      referencia: `${compra.proveedor || 'Proveedor'}${voucherLabel ? ` · ${voucherLabel}` : ''}`,
      seriales: it.seriales_ingresados || [],
      estado: 'activo',
      usuario_id: actor.uid,
      usuario_nombre: actor.nombre,
    });
    if (movErr) throw movErr;

    const auditEntry: ProductAuditEntry = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fecha: nowIso,
      accion: 'ingreso_anulado',
      autor_id: actor.uid,
      autor_nombre: actor.nombre,
      motivo: reason,
      cantidad: qtyVoided,
      stock_anterior: prevStock,
      stock_en_momento: nextStock,
      referencia: `${compra.proveedor || 'Proveedor'}${voucherLabel ? ` · ${voucherLabel}` : ''}`,
      ...(it.seriales_ingresados?.length ? { seriales: it.seriales_ingresados } : {}),
      detalles: `Ingreso anulado: ${compra.proveedor || 'Proveedor'}${voucherLabel ? ` (${voucherLabel})` : ''} · -${qtyVoided} u.`,
    };
    const prevHistory = Array.isArray(match.historial_estados) ? match.historial_estados : [];
    const { error: histErr } = await supabase
      .from('productos')
      .update({ historial_estados: [auditEntry, ...prevHistory], updated_at: nowIso })
      .eq('id', match.id);
    if (histErr) throw histErr;
  }
}

export async function updateProductWithSerialsInSupabase(
  productoId: string,
  payload: Record<string, unknown>,
  desiredAvailableSerials: string[],
  stockAdjustment?: { prevStock: number; nextStock: number; actor: { uid: string; nombre: string } }
): Promise<{ saldo_resultante: number }> {
  const cleanDesired = Array.from(
    new Set(desiredAvailableSerials.map((s) => s.trim().toUpperCase()).filter(Boolean))
  );
  if (cleanDesired.length > 0) {
    await ensureUniqueActiveSerials(cleanDesired, productoId);
  }

  // Read live stock before modifying so any stock adjustment uses the atomic RPC
  const { data: liveProd, error: fetchErr } = await supabase
    .from('productos')
    .select('stock_actual, producto, cod_prod, costo_compra')
    .eq('id', productoId)
    .single();
  if (fetchErr || !liveProd) throw new Error('Producto no encontrado en Supabase.');

  const livePrevStock = Number(liveProd.stock_actual) || 0;
  const nowIso = new Date().toISOString();

  // Strip `stock_actual` from direct update so stock changes ONLY via atomic RPC
  const safePayload = { ...payload };
  delete safePayload.stock_actual;

  const { error: updErr } = await supabase
    .from('productos')
    .update({ ...safePayload, updated_at: nowIso })
    .eq('id', productoId);
  if (updErr) throw updErr;

  let finalStock = livePrevStock;
  if (stockAdjustment && Number.isFinite(stockAdjustment.nextStock)) {
    const targetStock = Math.max(0, Math.trunc(Number(stockAdjustment.nextStock)));
    const delta = targetStock - livePrevStock;
    if (delta !== 0) {
      finalStock = await applyAtomicStockDelta(productoId, delta);
      const { error: movErr } = await supabase.from('movimientos_kardex').insert({
        fecha: nowIso,
        producto_id: productoId,
        producto_nombre: String(payload.producto || liveProd.producto || ''),
        cod_prod: String(payload.cod_prod || liveProd.cod_prod || ''),
        tipo_movimiento: 'AJUSTE',
        motivo: 'AJUSTE MANUAL EN FICHA DE PRODUCTO',
        cantidad: delta,
        costo_unitario: Number(payload.costo_compra ?? liveProd.costo_compra) || 0,
        saldo_resultante: finalStock,
        referencia: String(payload.cod_prod || liveProd.cod_prod || ''),
        seriales: [],
        estado: 'activo',
        usuario_id: stockAdjustment.actor.uid,
        usuario_nombre: stockAdjustment.actor.nombre,
      });
      if (movErr) throw movErr;
    }
  }

  // Sync `producto_series` for DISPONIBLE serials of this product
  const { data: currentRows, error: snListErr } = await supabase
    .from('producto_series')
    .select('id, numero_serie')
    .eq('producto_id', productoId)
    .eq('estado', 'DISPONIBLE');
  if (snListErr) throw snListErr;

  const currentMap = new Map<string, string>();
  for (const r of currentRows || []) {
    currentMap.set(String(r.numero_serie).trim().toUpperCase(), String(r.id));
  }

  const desiredSet = new Set(cleanDesired);
  const toDeleteIds: string[] = [];
  currentMap.forEach((rowId, sn) => {
    if (!desiredSet.has(sn)) toDeleteIds.push(rowId);
  });
  const toInsert = cleanDesired.filter((sn) => !currentMap.has(sn));

  if (toDeleteIds.length > 0) {
    const { error: delSnErr } = await supabase
      .from('producto_series')
      .delete()
      .in('id', toDeleteIds);
    if (delSnErr) throw delSnErr;
  }
  if (toInsert.length > 0) {
    const { error: insSnErr } = await supabase.from('producto_series').insert(
      toInsert.map((sn) => ({
        producto_id: productoId,
        numero_serie: sn,
        estado: 'DISPONIBLE',
      }))
    );
    if (insSnErr) throw insSnErr;
  }

  return { saldo_resultante: finalStock };
}

export async function deleteProductInSupabase(productoId: string): Promise<void> {
  const { data: prod, error: fetchErr } = await supabase
    .from('productos')
    .select('id, cod_prod, estado')
    .eq('id', productoId)
    .single();
  if (fetchErr || !prod) throw new Error('Producto no encontrado en Supabase.');

  // Guard: do not hard-delete products referenced by active (non-annulled) sales
  const { data: saleRefs, error: refErr } = await supabase
    .from('venta_detalles')
    .select('id, ventas!inner(estado)')
    .eq('producto_id', productoId)
    .neq('ventas.estado', 'anulada')
    .limit(1);
  if (refErr) throw refErr;
  if (saleRefs && saleRefs.length > 0) {
    throw new Error(
      `El producto ${prod.cod_prod} tiene ventas activas registradas. Anúlalo en lugar de eliminarlo para conservar el historial fiscal.`
    );
  }

  const { error: delErr } = await supabase.from('productos').delete().eq('id', productoId);
  if (delErr) throw delErr;
}

// ============================================================================
// D. COTIZACIONES (sin alterar Kardex ni descontar stock)
// ============================================================================

export async function saveQuotationInSupabase(input: {
  numero_cotizacion: string;
  usuario_id: string;
  cliente_tipo_doc: 'DNI' | 'RUC';
  cliente_doc: string;
  cliente_nombre: string;
  cliente_celular?: string;
  cliente_direccion?: string;
  comentarios?: string;
  moneda: 'PEN' | 'USD';
  tipo_cambio: number;
  items: CotizacionItem[];
  total: number;
}): Promise<{ id: string }> {
  const nowIso = new Date().toISOString();
  const clienteId = await upsertClienteRecord({
    tipo_doc: input.cliente_tipo_doc,
    num_doc: input.cliente_doc,
    nombre: input.cliente_nombre,
    direccion: input.cliente_direccion,
    telefono: input.cliente_celular,
  });

  const { data: cotRow, error: cotErr } = await supabase
    .from('cotizaciones')
    .insert({
      numero_cotizacion: input.numero_cotizacion,
      fecha: nowIso,
      usuario_id: input.usuario_id,
      cliente_id: clienteId,
      cliente_tipo_doc: input.cliente_tipo_doc,
      cliente_doc: input.cliente_doc || '00000000',
      cliente_nombre: input.cliente_nombre,
      cliente_celular: input.cliente_celular || '',
      cliente_direccion: input.cliente_direccion || '',
      comentarios: input.comentarios || '',
      moneda: input.moneda,
      tipo_cambio: input.tipo_cambio,
      total: input.total,
      estado: 'pendiente',
    })
    .select('id')
    .single();
  if (cotErr || !cotRow) throw cotErr || new Error('No se pudo guardar la cotización.');

  const cotId = String(cotRow.id);
  if (input.items.length > 0) {
    const detRows = input.items.map((it) => ({
      cotizacion_id: cotId,
      producto_id: it.producto_id || null,
      cod_prod: it.cod_prod,
      producto: it.producto,
      cantidad: it.cantidad,
      precio_unitario: it.precio_unitario,
      precio_original: it.precio_original ?? it.precio_unitario,
      costo_unitario: it.costo_unitario,
      subtotal: it.subtotal,
      es_servicio: Boolean(it.es_servicio),
      es_regalo: Boolean(it.es_regalo),
      seriales_seleccionados: it.seriales_seleccionados || [],
      marca: it.marca || '',
      modelo: it.modelo || '',
      categoria: it.categoria || '',
    }));
    const { error: detErr } = await supabase.from('cotizacion_detalles').insert(detRows);
    if (detErr) throw detErr;
  }

  return { id: cotId };
}

export async function updateQuotationInSupabase(
  cotId: string,
  input: {
    cliente_tipo_doc: 'DNI' | 'RUC';
    cliente_doc: string;
    cliente_nombre: string;
    cliente_celular?: string;
    cliente_direccion?: string;
    comentarios?: string;
    moneda: 'PEN' | 'USD';
    tipo_cambio: number;
    items: CotizacionItem[];
    total: number;
  }
): Promise<void> {
  const { data: existing, error: fetchErr } = await supabase
    .from('cotizaciones')
    .select('id, estado')
    .eq('id', cotId)
    .single();
  if (fetchErr || !existing) throw new Error('Cotización no encontrada en Supabase.');
  if (existing.estado !== 'pendiente') {
    throw new Error('Solo se pueden editar cotizaciones en estado pendiente.');
  }

  const clienteId = await upsertClienteRecord({
    tipo_doc: input.cliente_tipo_doc,
    num_doc: input.cliente_doc,
    nombre: input.cliente_nombre,
    direccion: input.cliente_direccion,
    telefono: input.cliente_celular,
  });

  const { error: updErr } = await supabase
    .from('cotizaciones')
    .update({
      cliente_id: clienteId,
      cliente_tipo_doc: input.cliente_tipo_doc,
      cliente_doc: input.cliente_doc || '00000000',
      cliente_nombre: input.cliente_nombre,
      cliente_celular: input.cliente_celular || '',
      cliente_direccion: input.cliente_direccion || '',
      comentarios: input.comentarios || '',
      moneda: input.moneda,
      tipo_cambio: input.tipo_cambio,
      total: input.total,
    })
    .eq('id', cotId);
  if (updErr) throw updErr;

  const { error: delDetErr } = await supabase
    .from('cotizacion_detalles')
    .delete()
    .eq('cotizacion_id', cotId);
  if (delDetErr) throw delDetErr;

  if (input.items.length > 0) {
    const detRows = input.items.map((it) => ({
      cotizacion_id: cotId,
      producto_id: it.producto_id || null,
      cod_prod: it.cod_prod,
      producto: it.producto,
      cantidad: it.cantidad,
      precio_unitario: it.precio_unitario,
      precio_original: it.precio_original ?? it.precio_unitario,
      costo_unitario: it.costo_unitario,
      subtotal: it.subtotal,
      es_servicio: Boolean(it.es_servicio),
      es_regalo: Boolean(it.es_regalo),
      seriales_seleccionados: it.seriales_seleccionados || [],
      marca: it.marca || '',
      modelo: it.modelo || '',
      categoria: it.categoria || '',
    }));
    const { error: insDetErr } = await supabase.from('cotizacion_detalles').insert(detRows);
    if (insDetErr) throw insDetErr;
  }
}

export async function deleteQuotationInSupabase(cotId: string): Promise<void> {
  const { data: existing, error: fetchErr } = await supabase
    .from('cotizaciones')
    .select('id, estado')
    .eq('id', cotId)
    .single();
  if (fetchErr || !existing) throw new Error('Cotización no encontrada en Supabase.');
  if (existing.estado === 'facturada') {
    throw new Error('No se puede eliminar una cotización que ya fue facturada en una venta.');
  }
  const { error: delErr } = await supabase.from('cotizaciones').delete().eq('id', cotId);
  if (delErr) throw delErr;
}

export async function deleteGarantiaInSupabase(garantiaId: string): Promise<void> {
  const { error } = await supabase.from('garantias').delete().eq('id', garantiaId);
  if (error) throw error;
}

export async function deleteAdelantoInSupabase(adelantoId: string): Promise<void> {
  const { data: existing, error: fetchErr } = await supabase
    .from('adelantos')
    .select('id, estado')
    .eq('id', adelantoId)
    .single();
  if (fetchErr || !existing) throw new Error('Recibo provisional no encontrado en Supabase.');
  if (existing.estado === 'aplicado') {
    throw new Error('No se puede eliminar un recibo provisional que ya fue aplicado a una venta.');
  }
  const { error: delErr } = await supabase.from('adelantos').delete().eq('id', adelantoId);
  if (delErr) throw delErr;
}

// ============================================================================
// SYSTEM RESET (Mantenimiento - Limpiar Datos en Supabase)
// ============================================================================

export async function wipeSupabaseTable(tableName: string): Promise<number> {
  const { data, error } = await supabase.from(tableName).select('id');
  if (error) throw error;
  const ids = (data || []).map((r) => String(r.id));
  if (ids.length === 0) return 0;

  const CHUNK = 200;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const { error: delErr } = await supabase.from(tableName).delete().in('id', slice);
    if (delErr) throw delErr;
  }
  return ids.length;
}

// ============================================================================
// SUPABASE REALTIME SUBSCRIPTION MANAGER (Single Channel, Zero Memory Leaks)
// ============================================================================

export interface MegaErpRealtimeHandlers {
  onKardexChange: (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => void;
  onProductosChange: () => void;
  onVentasChange: () => void;
  onCotizacionesChange: () => void;
  onComprasChange: () => void;
  onClientesChange: () => void;
  onConfiguracionChange: () => void;
  onAdelantosChange: () => void;
  onGarantiasChange: () => void;
  onUsuariosChange: () => void;
  onBitacoraChange: () => void;
  onStatusChange?: (status: string) => void;
}

export function subscribeMegaErpRealtime(handlers: MegaErpRealtimeHandlers): () => void {
  const channelName = 'mega-erp-realtime-main';

  // Ensure no stale channel with the same name remains active
  const existing = supabase
    .getChannels()
    .filter((ch) => ch.topic === `realtime:${channelName}`);
  for (const ch of existing) {
    void supabase.removeChannel(ch);
  }

  const channel: RealtimeChannel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'movimientos_kardex' },
      (payload) => handlers.onKardexChange(payload as RealtimePostgresChangesPayload<Record<string, unknown>>)
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'productos' },
      () => handlers.onProductosChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'producto_series' },
      () => handlers.onProductosChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'ventas' },
      () => handlers.onVentasChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'venta_detalles' },
      () => handlers.onVentasChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'cotizaciones' },
      () => handlers.onCotizacionesChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'cotizacion_detalles' },
      () => handlers.onCotizacionesChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'compras' },
      () => handlers.onComprasChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'compra_detalles' },
      () => handlers.onComprasChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'clientes' },
      () => handlers.onClientesChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'configuracion' },
      () => handlers.onConfiguracionChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'adelantos' },
      () => handlers.onAdelantosChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'garantias' },
      () => handlers.onGarantiasChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'usuarios' },
      () => handlers.onUsuariosChange()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'bitacora_sistema' },
      () => handlers.onBitacoraChange()
    )
    .subscribe((status) => {
      handlers.onStatusChange?.(status);
    });

  return () => {
    void supabase.removeChannel(channel);
  };
}

// ============================================================================
// GUÍAS DE REMISIÓN REMITENTE ELECTRÓNICA (SUNAT - PERÚ)
// Persists in public.guias_remision if available, otherwise atomically in
// Supabase PostgreSQL configuracion (clave = 'guias_remision') for zero-downtime
// real database persistence + Realtime sync.
// ============================================================================

const GUIAS_CONFIG_KEY = 'guias_remision';

function isMissingGuiasTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  const code = String(e.code || '');
  const msg = String(e.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('guias_remision') && (msg.includes('could not find') || msg.includes('does not exist'))
  );
}

function mapGuiaRemisionRow(row: Record<string, unknown>): GuiaRemisionDoc {
  const serie = String(row.serie || 'T001').trim().toUpperCase();
  const correlativo = String(row.correlativo || '00000001').replace(/\D/g, '').padStart(8, '0');
  const rawMod = String(row.modalidad || '01 - Transporte Público');
  const modalidad: GuiaModalidadTransporte = rawMod.includes('Privado')
    ? '02 - Transporte Privado'
    : '01 - Transporte Público';
  const rawRefTipo = String(row.doc_ref_tipo || 'Sin comprobante');
  const validRefTipos: GuiaRemisionDoc['doc_ref_tipo'][] = [
    '01 - Factura',
    '03 - Boleta',
    'Venta',
    'Garantía',
    'Sin comprobante',
  ];
  const doc_ref_tipo: GuiaRemisionDoc['doc_ref_tipo'] = validRefTipos.includes(
    rawRefTipo as GuiaRemisionDoc['doc_ref_tipo']
  )
    ? (rawRefTipo as GuiaRemisionDoc['doc_ref_tipo'])
    : 'Sin comprobante';

  const rawItems = Array.isArray(row.items) ? (row.items as GuiaRemisionItem[]) : [];
  const items: GuiaRemisionItem[] = rawItems.map((it) => {
    const qty = Math.max(1, Number(it.cantidad) || 1);
    const unitKg = Math.max(0, Number(it.peso_unitario_kg) || 0);
    const totalKg =
      it.peso_total_kg !== undefined && it.peso_total_kg !== null
        ? Math.max(0, Number(it.peso_total_kg) || 0)
        : Math.round(qty * unitKg * 1000) / 1000;
    return {
      ...it,
      cantidad: qty,
      unidad_medida: it.unidad_medida || 'NIU',
      peso_unitario_kg: Math.round(unitKg * 1000) / 1000,
      peso_total_kg: Math.round(totalKg * 1000) / 1000,
    };
  });

  const computedSumKg =
    Math.round(items.reduce((acc, it) => acc + (Number(it.peso_total_kg) || 0), 0) * 1000) / 1000;

  return {
    id: String(row.id || `GR-${Date.now()}`),
    serie,
    correlativo,
    numero_completo: String(row.numero_completo || `${serie}-${correlativo}`),
    fecha_emision: (row.fecha_emision as string) || new Date().toISOString(),
    fecha_traslado: String(row.fecha_traslado || new Date().toISOString().slice(0, 10)),
    motivo_traslado: String(row.motivo_traslado || '01 - Venta'),
    motivo_otros_detalle: row.motivo_otros_detalle ? String(row.motivo_otros_detalle) : '',
    modalidad,
    doc_ref_tipo,
    doc_ref_id: row.doc_ref_id ? String(row.doc_ref_id) : null,
    doc_ref_numero: row.doc_ref_numero ? String(row.doc_ref_numero) : '',
    punto_partida: String(row.punto_partida || ''),
    partida_departamento: row.partida_departamento ? String(row.partida_departamento) : '',
    partida_provincia: row.partida_provincia ? String(row.partida_provincia) : '',
    partida_distrito: row.partida_distrito ? String(row.partida_distrito) : '',
    partida_ubigeo: row.partida_ubigeo ? String(row.partida_ubigeo) : '',
    punto_llegada: String(row.punto_llegada || ''),
    llegada_departamento: row.llegada_departamento ? String(row.llegada_departamento) : '',
    llegada_provincia: row.llegada_provincia ? String(row.llegada_provincia) : '',
    llegada_distrito: row.llegada_distrito ? String(row.llegada_distrito) : '',
    llegada_ubigeo: row.llegada_ubigeo ? String(row.llegada_ubigeo) : '',
    destinatario_tipo_doc: row.destinatario_tipo_doc === 'RUC' ? 'RUC' : 'DNI',
    destinatario_doc: String(row.destinatario_doc || ''),
    destinatario_nombre: String(row.destinatario_nombre || ''),
    destinatario_celular: row.destinatario_celular ? String(row.destinatario_celular) : '',
    transportista_ruc: row.transportista_ruc ? String(row.transportista_ruc) : '',
    transportista_nombre: row.transportista_nombre ? String(row.transportista_nombre) : '',
    placa_vehiculo: row.placa_vehiculo ? String(row.placa_vehiculo) : '',
    conductor_tipo_doc: row.conductor_tipo_doc === 'CE' ? 'CE' : 'DNI',
    conductor_dni: row.conductor_dni ? String(row.conductor_dni) : '',
    conductor_licencia: row.conductor_licencia ? String(row.conductor_licencia) : '',
    conductor_nombre: row.conductor_nombre ? String(row.conductor_nombre) : '',
    peso_bruto_kg: Math.round((Number(row.peso_bruto_kg) || 0) * 1000) / 1000,
    peso_calculado_kg:
      row.peso_calculado_kg !== undefined && row.peso_calculado_kg !== null
        ? Math.round((Number(row.peso_calculado_kg) || 0) * 1000) / 1000
        : computedSumKg,
    peso_editado_manual: Boolean(row.peso_editado_manual),
    justificacion_peso_manual: row.justificacion_peso_manual
      ? String(row.justificacion_peso_manual)
      : '',
    unidad_peso: row.unidad_peso === 'TNE' ? 'TNE' : 'KGM',
    bultos: Math.max(1, Math.floor(Number(row.bultos) || 1)),
    items,
    observaciones: row.observaciones ? String(row.observaciones) : '',
    desconto_stock: Boolean(row.desconto_stock),
    estado: row.estado === 'Anulada' ? 'Anulada' : 'Emitida',
    usuario_id: String(row.usuario_id || ''),
    usuario_nombre: row.usuario_nombre ? String(row.usuario_nombre) : '',
    anulado_por: row.anulado_por ? String(row.anulado_por) : undefined,
    anulado_fecha: row.anulado_fecha ? String(row.anulado_fecha) : undefined,
  };
}

export function getNextGuiaCorrelativo(guias: GuiaRemisionDoc[], serie: string): string {
  const cleanSerie = (serie || 'T001').trim().toUpperCase();
  let maxNum = 0;
  for (const g of guias) {
    if ((g.serie || '').trim().toUpperCase() !== cleanSerie) continue;
    const n = parseInt(String(g.correlativo || '0').replace(/\D/g, ''), 10);
    if (Number.isFinite(n) && n > maxNum) maxNum = n;
  }
  return String(maxNum + 1).padStart(8, '0');
}

export async function fetchGuiasRemision(): Promise<GuiaRemisionDoc[]> {
  const { data, error } = await supabase
    .from('guias_remision')
    .select('*')
    .order('fecha_emision', { ascending: false });

  if (!error && Array.isArray(data)) {
    return data.map((row) => mapGuiaRemisionRow(row as Record<string, unknown>));
  }

  if (error && !isMissingGuiasTableError(error)) {
    throw error;
  }

  // Fallback to Supabase configuracion JSONB storage (persisted in real PostgreSQL)
  const { data: cfgRow, error: cfgErr } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', GUIAS_CONFIG_KEY)
    .maybeSingle();

  if (cfgErr) throw cfgErr;
  const rawItems =
    cfgRow?.valor && typeof cfgRow.valor === 'object' && Array.isArray((cfgRow.valor as { items?: unknown[] }).items)
      ? ((cfgRow.valor as { items: Record<string, unknown>[] }).items)
      : [];

  return rawItems
    .map((r) => mapGuiaRemisionRow(r))
    .sort((a, b) => new Date(String(b.fecha_emision)).getTime() - new Date(String(a.fecha_emision)).getTime());
}

/**
 * Reads a single Guía de Remisión directly from Supabase to strictly verify
 * that the record is persisted in the database before generating or printing
 * a Shipping Label (Rótulo).
 */
export async function fetchGuiaRemisionByIdFromSupabase(
  id: string
): Promise<GuiaRemisionDoc | null> {
  const cleanId = (id || '').trim();
  if (!cleanId) return null;

  const { data, error } = await supabase
    .from('guias_remision')
    .select('*')
    .eq('id', cleanId)
    .maybeSingle();

  if (!error) {
    return data ? mapGuiaRemisionRow(data as Record<string, unknown>) : null;
  }

  if (!isMissingGuiasTableError(error)) {
    throw error;
  }

  // Fallback to persisted PostgreSQL configuracion JSONB storage
  const { data: cfgRow, error: cfgErr } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', GUIAS_CONFIG_KEY)
    .maybeSingle();

  if (cfgErr) throw cfgErr;

  const rawItems =
    cfgRow?.valor &&
    typeof cfgRow.valor === 'object' &&
    Array.isArray((cfgRow.valor as { items?: unknown[] }).items)
      ? (cfgRow.valor as { items: Record<string, unknown>[] }).items
      : [];

  const found = rawItems.find((r) => String(r.id || '') === cleanId);
  return found ? mapGuiaRemisionRow(found) : null;
}

/**
 * Fetches latest Remitente (company) info directly from Supabase configuracion.
 */
export async function fetchEmpresaConfigFromSupabase(): Promise<Partial<CompanyInfo> | null> {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', 'empresa')
    .maybeSingle();

  if (error) throw error;
  if (!data?.valor || typeof data.valor !== 'object') return null;
  return data.valor as Partial<CompanyInfo>;
}

export interface CreateGuiaRemisionInput {
  serie: string;
  correlativo?: string;
  fecha_traslado: string;
  motivo_traslado: string;
  motivo_otros_detalle?: string;
  modalidad: GuiaModalidadTransporte;
  doc_ref_tipo: '01 - Factura' | '03 - Boleta' | 'Venta' | 'Garantía' | 'Sin comprobante';
  doc_ref_id?: string | null;
  doc_ref_numero?: string;
  punto_partida: string;
  partida_departamento?: string;
  partida_provincia?: string;
  partida_distrito?: string;
  partida_ubigeo?: string;
  punto_llegada: string;
  llegada_departamento?: string;
  llegada_provincia?: string;
  llegada_distrito?: string;
  llegada_ubigeo?: string;
  destinatario_tipo_doc: 'DNI' | 'RUC';
  destinatario_doc: string;
  destinatario_nombre: string;
  destinatario_celular?: string;
  transportista_ruc?: string;
  transportista_nombre?: string;
  placa_vehiculo?: string;
  conductor_tipo_doc?: 'DNI' | 'CE';
  conductor_dni?: string;
  conductor_licencia?: string;
  conductor_nombre?: string;
  peso_calculado_kg?: number;
  peso_bruto_kg: number;
  peso_editado_manual?: boolean;
  justificacion_peso_manual?: string;
  unidad_peso?: 'KGM' | 'TNE';
  bultos: number;
  items: GuiaRemisionItem[];
  observaciones?: string;
  descontar_stock?: boolean;
  usuario_id: string;
  usuario_nombre: string;
}

export async function createGuiaRemisionInSupabase(
  input: CreateGuiaRemisionInput
): Promise<GuiaRemisionDoc> {
  const nowIso = new Date().toISOString();
  const serieClean = (input.serie || 'T001').trim().toUpperCase();
  const existingGuias = await fetchGuiasRemision();
  const correlativoClean = input.correlativo?.trim()
    ? input.correlativo.replace(/\D/g, '').padStart(8, '0')
    : getNextGuiaCorrelativo(existingGuias, serieClean);
  const numeroCompleto = `${serieClean}-${correlativoClean}`;

  if (
    existingGuias.some(
      (g) => g.numero_completo.toUpperCase() === numeroCompleto.toUpperCase() && g.estado !== 'Anulada'
    )
  ) {
    throw new Error(`Ya existe una Guía de Remisión emitida con el número ${numeroCompleto}.`);
  }

  // If stock deduction requested, validate stock availability BEFORE inserting
  const isLinkedSale =
    input.doc_ref_tipo === 'Venta' ||
    ((input.doc_ref_tipo === '01 - Factura' || input.doc_ref_tipo === '03 - Boleta') &&
      Boolean(input.doc_ref_id));
  const shouldDeduct = Boolean(input.descontar_stock && !isLinkedSale);
  const validatedProducts = new Map<string, Record<string, unknown>>();
  if (shouldDeduct) {
    for (const item of input.items) {
      if (item.es_manual || item.es_servicio || !item.producto_id) continue;
      const { data: prod, error: pErr } = await supabase
        .from('productos')
        .select('*')
        .eq('id', item.producto_id)
        .single();
      if (pErr || !prod) {
        throw new Error(`El producto "${item.producto}" ya no existe en el inventario.`);
      }
      if (prod.tipo === 'servicio') continue;
      const stock = Number(prod.stock_actual) || 0;
      if (stock < item.cantidad) {
        throw new Error(
          `Stock insuficiente para "${item.producto}". Disponible: ${stock}, requerido: ${item.cantidad}.`
        );
      }
      validatedProducts.set(item.producto_id, prod as Record<string, unknown>);
    }
  }

  // Upsert destinatario into clientes table when valid DNI/RUC
  if (input.destinatario_doc && input.destinatario_nombre) {
    await upsertClienteRecord({
      tipo_doc: input.destinatario_tipo_doc,
      num_doc: input.destinatario_doc,
      nombre: input.destinatario_nombre,
      direccion: input.punto_llegada,
      telefono: input.destinatario_celular,
    }).catch(() => {});
  }

  const newDocId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `GR-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const normalizedItems: GuiaRemisionItem[] = input.items.map((it) => {
    const qty = Math.max(1, Number(it.cantidad) || 1);
    const unitW = Math.max(0, Math.round((Number(it.peso_unitario_kg) || 0) * 1000) / 1000);
    const totalW = Math.round(qty * unitW * 1000) / 1000;
    return {
      ...it,
      cantidad: qty,
      peso_unitario_kg: unitW,
      peso_total_kg: totalW,
    };
  });
  const computedSumKg =
    Math.round(normalizedItems.reduce((acc, it) => acc + (it.peso_total_kg || 0), 0) * 1000) / 1000;

  const payload: GuiaRemisionDoc = {
    id: newDocId,
    serie: serieClean,
    correlativo: correlativoClean,
    numero_completo: numeroCompleto,
    fecha_emision: nowIso,
    fecha_traslado: input.fecha_traslado || nowIso.slice(0, 10),
    motivo_traslado: input.motivo_traslado || '01 - Venta',
    motivo_otros_detalle: (input.motivo_otros_detalle || '').trim(),
    modalidad: input.modalidad,
    doc_ref_tipo: input.doc_ref_tipo,
    doc_ref_id: input.doc_ref_id || null,
    doc_ref_numero: input.doc_ref_numero || '',
    punto_partida: input.punto_partida.trim(),
    partida_departamento: (input.partida_departamento || '').trim(),
    partida_provincia: (input.partida_provincia || '').trim(),
    partida_distrito: (input.partida_distrito || '').trim(),
    partida_ubigeo: (input.partida_ubigeo || '').trim(),
    punto_llegada: input.punto_llegada.trim(),
    llegada_departamento: (input.llegada_departamento || '').trim(),
    llegada_provincia: (input.llegada_provincia || '').trim(),
    llegada_distrito: (input.llegada_distrito || '').trim(),
    llegada_ubigeo: (input.llegada_ubigeo || '').trim(),
    destinatario_tipo_doc: input.destinatario_tipo_doc,
    destinatario_doc: input.destinatario_doc.trim(),
    destinatario_nombre: input.destinatario_nombre.trim(),
    destinatario_celular: (input.destinatario_celular || '').trim(),
    transportista_ruc: (input.transportista_ruc || '').trim(),
    transportista_nombre: (input.transportista_nombre || '').trim(),
    placa_vehiculo: (input.placa_vehiculo || '').trim().toUpperCase(),
    conductor_tipo_doc: input.conductor_tipo_doc === 'CE' ? 'CE' : 'DNI',
    conductor_dni: (input.conductor_dni || '').trim(),
    conductor_licencia: (input.conductor_licencia || '').trim().toUpperCase(),
    conductor_nombre: (input.conductor_nombre || '').trim(),
    peso_calculado_kg:
      input.peso_calculado_kg !== undefined
        ? Math.round(Number(input.peso_calculado_kg) * 1000) / 1000
        : computedSumKg,
    peso_bruto_kg: Math.round(Number(input.peso_bruto_kg) * 1000) / 1000,
    peso_editado_manual: Boolean(input.peso_editado_manual),
    justificacion_peso_manual: (input.justificacion_peso_manual || '').trim(),
    unidad_peso: input.unidad_peso || 'KGM',
    bultos: Math.max(1, Math.floor(Number(input.bultos) || 1)),
    items: normalizedItems,
    observaciones: (input.observaciones || '').trim(),
    desconto_stock: shouldDeduct,
    estado: 'Emitida',
    usuario_id: input.usuario_id,
    usuario_nombre: input.usuario_nombre,
  };

  // Try native guias_remision table first, fallback to configuracion row
  const { data: insertedRow, error: insertErr } = await supabase
    .from('guias_remision')
    .insert(payload)
    .select('*')
    .single();

  let savedGuia = payload;
  if (!insertErr && insertedRow) {
    savedGuia = mapGuiaRemisionRow(insertedRow as Record<string, unknown>);
  } else if (insertErr && isMissingGuiasTableError(insertErr)) {
    const nextList = [payload, ...existingGuias];
    await saveConfigSection(GUIAS_CONFIG_KEY, {
      items: nextList,
      updated_at: nowIso,
    });
  } else if (insertErr) {
    throw insertErr;
  }

  // Atomic Kardex stock deduction when requested
  if (shouldDeduct) {
    for (const item of input.items) {
      if (item.es_manual || item.es_servicio || !item.producto_id) continue;
      const prod = validatedProducts.get(item.producto_id);
      if (!prod) continue;
      const qty = Math.max(1, Number(item.cantidad) || 0);
      const nextStock = await applyAtomicStockDelta(item.producto_id, -qty);
      const prevStock = nextStock + qty;

      const serials = (item.seriales || []).map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (serials.length > 0) {
        await supabase
          .from('producto_series')
          .update({ estado: 'VENDIDO', updated_at: nowIso })
          .eq('producto_id', item.producto_id)
          .in('numero_serie', serials);
      }

      const { error: movErr } = await supabase.from('movimientos_kardex').insert({
        fecha: nowIso,
        producto_id: item.producto_id,
        cod_prod: item.cod_prod,
        producto_nombre: item.producto,
        tipo_movimiento: 'SALIDA',
        motivo: `SALIDA POR GUÍA DE REMISIÓN (${numeroCompleto})`,
        cantidad: qty,
        costo_unitario: Number(prod.costo_compra) || 0,
        saldo_resultante: nextStock,
        referencia: `${numeroCompleto} · ${payload.destinatario_nombre} (${payload.punto_llegada})`,
        seriales: serials,
        usuario_id: input.usuario_id,
        usuario_nombre: input.usuario_nombre,
        estado: 'activo',
      });
      if (movErr) throw movErr;
    }
  }

  return savedGuia;
}

export async function annulGuiaRemisionInSupabase(
  guia: GuiaRemisionDoc,
  actor: { uid: string; nombre: string }
): Promise<void> {
  if (guia.estado === 'Anulada') {
    throw new Error('Esta Guía de Remisión ya se encuentra anulada.');
  }
  const nowIso = new Date().toISOString();

  const { error: updErr } = await supabase
    .from('guias_remision')
    .update({
      estado: 'Anulada',
      anulado_por: actor.nombre,
      anulado_fecha: nowIso,
    })
    .eq('id', guia.id);

  if (updErr && isMissingGuiasTableError(updErr)) {
    const existing = await fetchGuiasRemision();
    const updated = existing.map((g) =>
      g.id === guia.id
        ? { ...g, estado: 'Anulada' as const, anulado_por: actor.nombre, anulado_fecha: nowIso }
        : g
    );
    await saveConfigSection(GUIAS_CONFIG_KEY, {
      items: updated,
      updated_at: nowIso,
    });
  } else if (updErr) {
    throw updErr;
  }

  // Restore stock atomically if the guide deducted inventory
  if (guia.desconto_stock) {
    for (const item of guia.items || []) {
      if (item.es_manual || item.es_servicio || !item.producto_id) continue;
      const qty = Math.max(1, Number(item.cantidad) || 0);
      const nextStock = await applyAtomicStockDelta(item.producto_id, qty);
      const prevStock = Math.max(0, nextStock - qty);
      const serials = (item.seriales || []).map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (serials.length > 0) {
        await supabase
          .from('producto_series')
          .update({ estado: 'DISPONIBLE', updated_at: nowIso })
          .eq('producto_id', item.producto_id)
          .in('numero_serie', serials);
      }
      const { error: movErr } = await supabase.from('movimientos_kardex').insert({
        fecha: nowIso,
        producto_id: item.producto_id,
        cod_prod: item.cod_prod,
        producto_nombre: item.producto,
        tipo_movimiento: 'ENTRADA',
        motivo: `ANULACIÓN GUÍA DE REMISIÓN (${guia.numero_completo})`,
        cantidad: qty,
        costo_unitario: 0,
        saldo_resultante: nextStock,
        referencia: `${guia.numero_completo} · Anulado por ${actor.nombre}`,
        seriales: serials,
        usuario_id: actor.uid,
        usuario_nombre: actor.nombre,
        estado: 'activo',
      });
      if (movErr) throw movErr;
    }
  }
}

export async function deleteGuiaRemisionInSupabase(guiaId: string): Promise<void> {
  const { error: delErr } = await supabase.from('guias_remision').delete().eq('id', guiaId);
  if (delErr && isMissingGuiasTableError(delErr)) {
    const existing = await fetchGuiasRemision();
    const filtered = existing.filter((g) => g.id !== guiaId);
    await saveConfigSection(GUIAS_CONFIG_KEY, {
      items: filtered,
      updated_at: new Date().toISOString(),
    });
  } else if (delErr) {
    throw delErr;
  }
}
