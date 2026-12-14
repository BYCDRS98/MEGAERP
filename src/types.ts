export type DateValue =
  | Date
  | string
  | number
  | { toDate?: () => Date; seconds?: number }
  | null
  | undefined;

export type UserRole = 'admin' | 'soporte' | 'vendedor';

export const HARDWARE_CATEGORIES = [
  'Servicios Técnicos',
  'Procesadores',
  'Placas Madre',
  'Memorias RAM',
  'Almacenamiento SSD/HDD',
  'Tarjetas de Video',
  'Fuentes de Poder',
  'Cases / Gabinetes',
  'Refrigeración',
  'Monitores',
  'Laptops / Equipos',
  'Periféricos',
  'Redes y Conectividad',
  'Accesorios',
  'Regalos',
  'Otros',
] as const;

export type HardwareCategory = (typeof HARDWARE_CATEGORIES)[number];

export const COMMON_SERVICE_TEMPLATES = [
  { nombre: 'Instalación de Sistema Operativo (Windows + Drivers)', precioSugerido: 50 },
  { nombre: 'Mantenimiento Preventivo Laptop (Limpieza + Pasta Térmica)', precioSugerido: 80 },
  { nombre: 'Mantenimiento Preventivo PC de Escritorio', precioSugerido: 70 },
  { nombre: 'Formateo, Respaldo de Datos y Programas Básicos', precioSugerido: 70 },
  { nombre: 'Instalación de Programas / Paquete Office', precioSugerido: 40 },
  { nombre: 'Ensamblaje Profesional de PC + Gestión de Cables', precioSugerido: 100 },
  { nombre: 'Cambio de Pasta Térmica y Optimización Térmica', precioSugerido: 50 },
  { nombre: 'Diagnóstico Técnico de Hardware / Software', precioSugerido: 30 },
] as const;

export type SaleDocumentType = 'Boleta' | 'Factura' | 'Nota de Venta';

export const SALE_DOCUMENT_TYPES: SaleDocumentType[] = [
  'Boleta',
  'Factura',
  'Nota de Venta',
];

export const COMPROBANTE_TYPES = [
  'Factura',
  'Guía de Remisión',
  'Factura + Guía',
  'Recibo',
  'Sin comprobante',
] as const;

export type ComprobanteType = (typeof COMPROBANTE_TYPES)[number];

export type SinglePaymentMethod =
  | 'Efectivo'
  | 'Yape'
  | 'Plin'
  | 'Transferencia'
  | 'Tarjeta';

export const SINGLE_PAYMENT_METHODS: SinglePaymentMethod[] = [
  'Efectivo',
  'Yape',
  'Plin',
  'Transferencia',
  'Tarjeta',
];

export type PaymentMethod = SinglePaymentMethod | 'Pago Dual';

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Efectivo',
  'Yape',
  'Plin',
  'Transferencia',
  'Tarjeta',
  'Pago Dual',
];

export interface PagoSplitItem {
  metodo: SinglePaymentMethod;
  monto: number;
  codigo_operacion?: string;
}

export interface PagoDualDetalle {
  metodo_1: SinglePaymentMethod;
  monto_1: number;
  metodo_2: SinglePaymentMethod;
  monto_2: number;
  codigo_operacion_2?: string;
  pagos?: PagoSplitItem[];
}

export interface UsuarioDoc {
  uid: string;
  nombre: string;
  email: string;
  rol: UserRole;
  activo: boolean;
  suspendido_por?: string;
  suspendido_fecha?: string;
  motivo_suspension?: string;
}

export type ProductAuditAction =
  | 'creacion'
  | 'entrada'
  | 'salida'
  | 'edicion_precio'
  | 'edicion'
  | 'anulado'
  | 'reactivado'
  | 'ingreso_anulado'
  | 'venta_anulada';

export interface ProductAuditEntry {
  id: string;
  fecha: string;
  accion: ProductAuditAction;
  autor_id: string;
  autor_nombre: string;
  motivo?: string;
  cantidad?: number;
  stock_anterior?: number;
  stock_en_momento?: number;
  precio_anterior?: number;
  precio_nuevo?: number;
  costo_anterior?: number;
  costo_nuevo?: number;
  referencia?: string;
  seriales?: string[];
  detalles?: string;
}

export interface ProductoDoc {
  id: string;
  cod_prod: string;
  codigo_barras?: string;
  producto: string;
  tipo?: 'producto' | 'servicio';
  es_regalo?: boolean;
  categoria?: string;
  marca?: string;
  modelo?: string;
  stock_actual: number;
  stock_minimo?: number;
  costo_compra: number;
  costo_usd_base?: number;
  margen_ref?: number;
  precio_venta: number;
  peso_unitario_kg?: number;
  estado: 'activo' | 'anulado';
  proveedor?: string;
  tipo_comprobante?: string;
  serie_comprobante?: string;
  fecha_compra?: string;
  seriales?: string[];
  especificaciones?: string;
  anulado_por?: string;
  anulado_fecha?: string;
  motivo_anulacion?: string;
  historial_estados?: ProductAuditEntry[];
}

export type KardexMovementType = 'ENTRADA' | 'SALIDA' | 'AJUSTE';

export interface MovimientoKardexDoc {
  id: string;
  fecha: DateValue;
  producto_id: string;
  producto_nombre?: string;
  cod_prod?: string;
  tipo_movimiento: KardexMovementType;
  motivo: string;
  cantidad: number;
  costo_unitario: number;
  saldo_resultante: number;
  referencia?: string;
  seriales?: string[];
  estado: 'activo' | 'anulado';
  usuario_id?: string;
  usuario_nombre?: string;
}

export interface ProductoSerieDoc {
  id: string;
  producto_id: string;
  numero_serie: string;
  estado: 'DISPONIBLE' | 'VENDIDO' | 'GARANTIA' | 'ANULADO';
  compra_id?: string | null;
  venta_id?: string | null;
  notas?: string;
  created_at?: string;
}

export interface ClienteDoc {
  id: string;
  tipo_doc: 'DNI' | 'RUC' | 'CE' | 'SIN_DOC';
  num_doc: string;
  nombre: string;
  direccion?: string;
  telefono?: string;
  email?: string;
}

export interface CotizacionItem {
  cod_prod: string;
  producto: string;
  cantidad: number;
  precio_unitario: number;
  precio_original?: number;
  costo_unitario: number;
  subtotal: number;
  producto_id?: string;
  es_servicio?: boolean;
  es_regalo?: boolean;
  seriales_seleccionados?: string[];
  marca?: string;
  modelo?: string;
  categoria?: string;
}

export interface CotizacionDoc {
  id: string;
  numero_cotizacion: string;
  fecha: DateValue;
  usuario_id: string;
  cliente_id?: string | null;
  cliente_doc: string;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_nombre: string;
  cliente_celular?: string;
  cliente_direccion?: string;
  comentarios?: string;
  moneda?: 'PEN' | 'USD';
  tipo_cambio: number;
  items: CotizacionItem[];
  total: number;
  estado: 'pendiente' | 'facturada' | 'anulada';
}

export interface VentaItem {
  cod_prod: string;
  producto: string;
  cantidad: number;
  precio_unitario: number;
  precio_original?: number;
  costo_unitario: number;
  producto_id?: string;
  es_servicio?: boolean;
  es_regalo?: boolean;
  seriales_vendidos?: string[];
  marca?: string;
  modelo?: string;
  categoria?: string;
}

export interface VentaDoc {
  id: string;
  fecha: DateValue;
  usuario_id: string;
  cliente_id?: string | null;
  empresa_nombre?: string;
  empresa_ruc?: string;
  empresa_direccion?: string;
  empresa_telefono?: string;
  tipo_comprobante?: SaleDocumentType;
  serie_comprobante?: string;
  numero_comprobante?: string;
  comprobante_completo?: string;
  cliente_dni: string;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_nombre: string;
  cliente_celular?: string;
  cliente_direccion?: string;
  comentarios?: string;
  metodo_pago?: PaymentMethod;
  pago_dual?: PagoDualDetalle | null;
  codigo_transaccion?: string;
  monto_recibido?: number;
  vuelto?: number;
  adelanto_origen_id?: string | null;
  adelanto_origen_num?: string | null;
  monto_adelanto?: number;
  cotizacion_origen_id: string | null;
  cotizacion_origen_num?: string | null;
  tipo_cambio: number;
  items: VentaItem[];
  total: number;
  estado: 'completada' | 'anulada';
  anulado_por?: string;
  anulado_por_id?: string;
  anulado_fecha?: string;
}

export const GUIA_MOTIVOS_TRASLADO = [
  '01 - Venta',
  '02 - Compra',
  '04 - Traslado entre establecimientos de la misma empresa',
  '08 - Importación',
  '09 - Exportación',
  '13 - Otros',
  '18 - Traslado emisor itinerante',
  '19 - Traslado a zona primaria',
] as const;

export type GuiaMotivoTraslado = (typeof GUIA_MOTIVOS_TRASLADO)[number];

export const GUIA_UNIDADES_MEDIDA_SUNAT = [
  { code: 'NIU', label: 'NIU - Unidad' },
  { code: 'KGM', label: 'KGM - Kilogramo' },
  { code: 'BX', label: 'BX - Caja' },
  { code: 'BG', label: 'BG - Bolsa' },
  { code: 'PK', label: 'PK - Paquete' },
  { code: 'SET', label: 'SET - Juego' },
  { code: 'ZZ', label: 'ZZ - Servicio' },
] as const;

export type GuiaModalidadTransporte =
  | '01 - Transporte Público'
  | '02 - Transporte Privado';

export type GuiaDocRefTipo =
  | '01 - Factura'
  | '03 - Boleta'
  | 'Venta'
  | 'Garantía'
  | 'Sin comprobante';

export interface GuiaRemisionItem {
  producto_id?: string;
  cod_prod: string;
  producto: string;
  unidad_medida: string;
  cantidad: number;
  peso_unitario_kg?: number;
  peso_total_kg?: number;
  marca?: string;
  modelo?: string;
  seriales?: string[];
  es_servicio?: boolean;
  es_regalo?: boolean;
  es_manual?: boolean;
}

export interface GuiaRemisionDoc {
  id: string;
  serie: string;
  correlativo: string;
  numero_completo: string;
  fecha_emision: DateValue;
  fecha_traslado: string;
  motivo_traslado: string;
  motivo_otros_detalle?: string;
  modalidad: GuiaModalidadTransporte;
  doc_ref_tipo: GuiaDocRefTipo;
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
  unidad_peso: 'KGM' | 'TNE';
  bultos: number;
  items: GuiaRemisionItem[];
  observaciones?: string;
  desconto_stock?: boolean;
  estado: 'Emitida' | 'Anulada';
  usuario_id: string;
  usuario_nombre?: string;
  anulado_por?: string;
  anulado_fecha?: string;
}

export interface GuiaRemisionPayload {
  serie_guia: string;
  numero_guia: string;
  fecha_traslado: string;
  motivo_traslado: string;
  modalidad: 'Transporte Público' | 'Transporte Privado' | GuiaModalidadTransporte;
  punto_partida: string;
  ubigeo_partida?: string;
  punto_llegada: string;
  ubigeo_llegada?: string;
  destinatario_nombre: string;
  destinatario_tipo_doc: 'DNI' | 'RUC';
  destinatario_doc: string;
  destinatario_celular?: string;
  transportista_nombre?: string;
  transportista_ruc?: string;
  placa_vehiculo?: string;
  conductor_nombre?: string;
  conductor_doc?: string;
  peso_bruto_kg?: string;
  unidad_peso?: 'KGM' | 'TNE';
  bultos?: string;
  observaciones?: string;
}

export interface AdelantoDoc {
  id: string;
  numero_recibo: string;
  fecha: DateValue;
  usuario_id: string;
  usuario_nombre?: string;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_doc: string;
  cliente_nombre: string;
  cliente_celular?: string;
  cliente_direccion?: string;
  concepto: string;
  items?: VentaItem[];
  total_estimado?: number;
  monto_adelanto: number;
  saldo_pendiente?: number;
  metodo_pago: PaymentMethod;
  pago_dual?: PagoDualDetalle | null;
  codigo_transaccion?: string;
  estado: 'pendiente' | 'aplicado' | 'anulado';
  venta_aplicada_id?: string | null;
  venta_aplicada_comprobante?: string | null;
  fecha_aplicacion?: DateValue;
  anulado_por?: string;
  anulado_fecha?: string;
  motivo_anulacion?: string;
}

export interface CompraItem {
  cod_prod: string;
  producto: string;
  cantidad: number;
  costo_unitario: number;
  producto_id?: string;
  seriales_ingresados?: string[];
}

export interface CompraDoc {
  id: string;
  fecha: DateValue;
  proveedor: string;
  proveedor_ruc?: string;
  tipo_comprobante?: string;
  serie_comprobante?: string;
  fecha_comprobante?: string;
  incluye_igv?: boolean;
  base_imponible?: number;
  igv_monto?: number;
  usuario_id: string;
  tipo_cambio: number;
  items: CompraItem[];
  total: number;
  estado: 'completada' | 'anulada';
  anulado_por?: string;
  anulado_fecha?: string;
  motivo_anulacion?: string;
}

export type ExpressLineCategory = 'hardware' | 'perifericos' | 'regalos';

export interface ExpressQuoteLine {
  id: string;
  cantidad: number;
  descripcion: string;
  precio_unitario: number;
  grupo: ExpressLineCategory;
}

export interface ExpressQuotePayload {
  tipoEquipo: 'PC / Componentes' | 'Laptop / Equipo';
  clienteTipoDoc?: 'DNI' | 'RUC';
  clienteDoc?: string;
  clienteNombre: string;
  clienteDireccion?: string;
  clienteTelefono: string;
  tipoComprobante?: 'Boleta' | 'Factura';
  numeroCotizacion?: string;
  mostrarFotoCase: boolean;
  customCaseImage?: string;
  lines: ExpressQuoteLine[];
  totalPEN: number;
  nota?: string;
}

export type RoundingRule = 'none' | 'ceil' | 'multiple5';

export interface CompanyInfo {
  nombre: string;
  nombre_comercial?: string;
  ruc: string;
  direccion: string;
  telefono: string;
  correo?: string;
  serie_boleta?: string;
  serie_factura?: string;
  serie_nota?: string;
}

export interface CorporateLogos {
  horizontalLight: string;
  horizontalDark: string;
  isotipo: string;
}

export type ApiProviderId =
  | 'auto'
  | 'apisperu'
  | 'apiperu_dev'
  | 'apis_net_pe'
  | 'apidev_pe'
  | 'decolecta'
  | 'json_pe'
  | 'migo_pe';

export interface ApiSettings {
  tcToken: string;
  dniRucToken: string;
  tcProvider?: ApiProviderId;
  dniRucProvider?: ApiProviderId;
  manualTc: number;
  autoFetchTc: boolean;
}

export type TcSyncStatus = 'synced' | 'stale' | 'failed';

export interface AlertSettings {
  lowStockThreshold: number;
  lowStockNotificationsEnabled: boolean;
}

export interface SalesGoalSettings {
  defaultMonthlyGoal: number;
  monthlyGoals: Record<string, number>; // key: 'YYYY-MM', value: target PEN
}

export const SERVICE_CATEGORIES = [
  'Servicios Técnicos',
] as const;

export const PRODUCT_CATEGORIES = HARDWARE_CATEGORIES.filter(
  (cat) => cat !== 'Servicios Técnicos'
);

export interface SupabaseConnectionInfo {
  url: string;
  realtimeConnected: boolean;
  schemaReady: boolean;
}

export const WARRANTY_EQUIPMENT_TYPES = [
  'Laptop',
  'PC de escritorio',
  'Impresora',
  'Componente',
  'Periférico',
] as const;

export type WarrantyEquipmentType = (typeof WARRANTY_EQUIPMENT_TYPES)[number];

export const WARRANTY_STATUSES = [
  'Ingresado / Pendiente de revisión',
  'En diagnóstico',
  'En espera de repuesto / Envío a CAS (Centro Autorizado)',
  'Reparado / Listo para entrega',
  'Rechazado / Sin solución',
  'Entregado al cliente',
] as const;

export type WarrantyStatus = (typeof WARRANTY_STATUSES)[number];

export const COMMON_WARRANTY_ACCESSORIES = [
  'Cargador',
  'Cable de poder',
  'Adaptador',
  'Caja original',
  'Mouse',
  'Funda / Mochila',
  'Batería',
  'Comprobante / Boleta',
] as const;

export interface WarrantyNoteEntry {
  id: string;
  fecha: string;
  autor_id: string;
  autor_nombre: string;
  estado_anterior?: WarrantyStatus;
  estado_nuevo: WarrantyStatus;
  nota: string;
}

export interface GarantiaDoc {
  id: string;
  codigo: string;
  fecha_ingreso: DateValue;
  fecha_entrega?: DateValue;
  venta_origen_id?: string | null;
  venta_comprobante?: string | null;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_doc: string;
  cliente_nombre: string;
  cliente_celular: string;
  cliente_email?: string;
  equipo_tipo: WarrantyEquipmentType;
  equipo_cod_prod?: string;
  equipo_nombre?: string;
  equipo_marca: string;
  equipo_modelo: string;
  equipo_serie: string;
  estado_fisico: string;
  accesorios: string[];
  accesorios_extra?: string;
  falla_reportada: string;
  diagnostico_inicial: string;
  tecnico_asignado: string;
  estado: WarrantyStatus;
  historial_notas: WarrantyNoteEntry[];
  creado_por_id?: string;
  creado_por_nombre?: string;
}

export type ActiveView =
  | 'pos'
  | 'cotizaciones'
  | 'kardex'
  | 'garantias'
  | 'dashboard'
  | 'configuracion';

export type SystemAuditCategory =
  | 'acceso'
  | 'cambio_precio'
  | 'anulacion_venta'
  | 'anulacion_operativa'
  | 'usuarios_seguridad'
  | 'configuracion';

export type SystemAuditSeverity = 'critico' | 'advertencia' | 'info';

export type SystemAuditSource =
  | 'bitacora_sistema'
  | 'productos'
  | 'venta'
  | 'compras'
  | 'adelantos'
  | 'cotizaciones'
  | 'usuario';

export interface SystemAuditLogDoc {
  id: string;
  fecha: DateValue;
  fecha_iso?: string;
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
  origen?: SystemAuditSource;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}
