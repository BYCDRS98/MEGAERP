import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'vendedor';

export const HARDWARE_CATEGORIES = [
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
  'Otros',
] as const;

export type HardwareCategory = (typeof HARDWARE_CATEGORIES)[number];

export const COMPROBANTE_TYPES = [
  'Factura',
  'Guía de Remisión',
  'Factura + Guía',
  'Recibo',
  'Sin comprobante',
] as const;

export type ComprobanteType = (typeof COMPROBANTE_TYPES)[number];

export type PaymentMethod =
  | 'Efectivo'
  | 'Yape'
  | 'Plin'
  | 'Transferencia'
  | 'Tarjeta';

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Efectivo',
  'Yape',
  'Plin',
  'Transferencia',
  'Tarjeta',
];

export interface UsuarioDoc {
  uid: string;
  nombre: string;
  email: string;
  rol: UserRole;
  clave_acceso: string;
  activo: boolean;
}

export interface ProductoDoc {
  id: string;
  cod_prod: string;
  producto: string;
  categoria?: string;
  marca?: string;
  modelo?: string;
  stock_actual: number;
  costo_compra: number;
  costo_usd_base?: number;
  margen_ref?: number;
  precio_venta: number;
  estado: 'activo' | 'anulado';
  proveedor?: string;
  tipo_comprobante?: string;
  serie_comprobante?: string;
  fecha_compra?: string;
  seriales?: string[];
  especificaciones?: string;
}

export interface CotizacionItem {
  cod_prod: string;
  producto: string;
  cantidad: number;
  precio_unitario: number;
  costo_unitario: number;
  subtotal: number;
  producto_id?: string;
  marca?: string;
  modelo?: string;
  categoria?: string;
}

export interface CotizacionDoc {
  id: string;
  numero_cotizacion: string;
  fecha: Timestamp | Date | number | null;
  usuario_id: string;
  cliente_doc: string;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_nombre: string;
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
  costo_unitario: number;
  producto_id?: string;
  seriales_vendidos?: string[];
  marca?: string;
  modelo?: string;
  categoria?: string;
}

export interface VentaDoc {
  id: string;
  fecha: Timestamp | Date | number | null;
  usuario_id: string;
  cliente_dni: string;
  cliente_tipo_doc?: 'DNI' | 'RUC';
  cliente_nombre: string;
  cliente_direccion?: string;
  comentarios?: string;
  metodo_pago?: PaymentMethod;
  codigo_transaccion?: string;
  monto_recibido?: number;
  vuelto?: number;
  cotizacion_origen_id: string | null;
  cotizacion_origen_num?: string | null;
  tipo_cambio: number;
  items: VentaItem[];
  total: number;
  estado: 'completada' | 'anulada';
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
  fecha: Timestamp | Date | number | null;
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
  clienteNombre: string;
  clienteTelefono: string;
  mostrarFotoCase: boolean;
  customCaseImage?: string;
  lines: ExpressQuoteLine[];
  totalPEN: number;
  nota?: string;
}

export type RoundingRule = 'none' | 'ceil' | 'multiple5';

export interface CompanyInfo {
  nombre: string;
  ruc: string;
  direccion: string;
  telefono: string;
}

export interface CorporateLogos {
  horizontalLight: string;
  horizontalDark: string;
  isotipo: string;
}

export interface ApiSettings {
  tcToken: string;
  dniRucToken: string;
  manualTc: number;
  autoFetchTc: boolean;
}

export interface FirebaseConfigFields {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId: string;
}

export type ActiveView =
  | 'pos'
  | 'cotizaciones'
  | 'kardex'
  | 'dashboard'
  | 'configuracion';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}
