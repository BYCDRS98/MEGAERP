-- ============================================================================
-- MEGA ERP - ESQUEMA RELACIONAL COMPLETO PARA SUPABASE (PostgreSQL + Realtime)
-- Ejecutar en el SQL Editor de Supabase: https://supabase.com/dashboard
-- 100% idempotente (seguro para re-ejecutar).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. USUARIOS Y PERMISOS (enlazado a Supabase Auth)
CREATE TABLE IF NOT EXISTS public.usuarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_uid UUID UNIQUE,
  email TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL DEFAULT 'Usuario',
  rol TEXT NOT NULL DEFAULT 'vendedor' CHECK (rol IN ('admin', 'soporte', 'vendedor', 'almacen')),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  suspendido_por TEXT DEFAULT '',
  suspendido_fecha TEXT DEFAULT '',
  motivo_suspension TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. CONFIGURACION GENERAL (empresa, alertas, metas, tipo_cambio, moneda, stock_minimo)
CREATE TABLE IF NOT EXISTS public.configuracion (
  clave TEXT PRIMARY KEY,
  valor JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CLIENTES (autocompletado DNI / RUC + datos SUNAT)
CREATE TABLE IF NOT EXISTS public.clientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo_doc TEXT NOT NULL DEFAULT 'DNI' CHECK (tipo_doc IN ('DNI', 'RUC', 'CE', 'SIN_DOC')),
  num_doc TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  direccion TEXT DEFAULT '',
  telefono TEXT DEFAULT '',
  email TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clientes_num_doc ON public.clientes (num_doc);

-- 4. PRODUCTOS (catalogo principal de inventario)
CREATE TABLE IF NOT EXISTS public.productos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cod_prod TEXT NOT NULL,
  codigo_barras TEXT DEFAULT '',
  producto TEXT NOT NULL,
  marca TEXT DEFAULT '',
  modelo TEXT DEFAULT '',
  categoria TEXT NOT NULL DEFAULT 'Otros',
  tipo TEXT NOT NULL DEFAULT 'producto' CHECK (tipo IN ('producto', 'servicio')),
  costo_compra NUMERIC(12, 2) NOT NULL DEFAULT 0,
  costo_usd_base NUMERIC(12, 2) DEFAULT 0,
  margen_ref NUMERIC(8, 2) DEFAULT 0,
  precio_venta NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stock_actual INTEGER NOT NULL DEFAULT 0,
  stock_minimo INTEGER NOT NULL DEFAULT 5,
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'anulado', 'inactivo')),
  es_regalo BOOLEAN NOT NULL DEFAULT FALSE,
  proveedor TEXT DEFAULT '',
  tipo_comprobante TEXT DEFAULT '',
  serie_comprobante TEXT DEFAULT '',
  fecha_compra TEXT DEFAULT '',
  especificaciones TEXT DEFAULT '',
  anulado_por TEXT DEFAULT '',
  anulado_fecha TEXT DEFAULT '',
  motivo_anulacion TEXT DEFAULT '',
  historial_estados JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_productos_cod_prod ON public.productos (cod_prod);
CREATE INDEX IF NOT EXISTS idx_productos_categoria ON public.productos (categoria);

-- 5. CONTROL DE SERIES POR PRODUCTO (trazabilidad SN)
CREATE TABLE IF NOT EXISTS public.producto_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  numero_serie TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'DISPONIBLE' CHECK (estado IN ('DISPONIBLE', 'VENDIDO', 'GARANTIA', 'ANULADO')),
  compra_id UUID,
  venta_id UUID,
  notas TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_producto_series_producto_id ON public.producto_series (producto_id);
CREATE INDEX IF NOT EXISTS idx_producto_series_estado ON public.producto_series (estado);
CREATE UNIQUE INDEX IF NOT EXISTS idx_producto_series_unique_active
  ON public.producto_series (UPPER(numero_serie))
  WHERE estado IN ('DISPONIBLE', 'GARANTIA');

-- 6. MOVIMIENTOS DE KARDEX (Entradas, Salidas, Ajustes + saldo resultante)
CREATE TABLE IF NOT EXISTS public.movimientos_kardex (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  producto_nombre TEXT DEFAULT '',
  cod_prod TEXT DEFAULT '',
  tipo_movimiento TEXT NOT NULL CHECK (tipo_movimiento IN ('ENTRADA', 'SALIDA', 'AJUSTE')),
  motivo TEXT NOT NULL DEFAULT '',
  cantidad INTEGER NOT NULL,
  costo_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  saldo_resultante INTEGER NOT NULL DEFAULT 0,
  referencia TEXT DEFAULT '',
  seriales JSONB NOT NULL DEFAULT '[]'::jsonb,
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'anulado')),
  usuario_id TEXT DEFAULT '',
  usuario_nombre TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_movimientos_kardex_producto_id ON public.movimientos_kardex (producto_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_kardex_fecha ON public.movimientos_kardex (fecha DESC);

-- 7. COMPRAS MAYORISTAS (cabecera + detalles)
CREATE TABLE IF NOT EXISTS public.compras (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  proveedor TEXT NOT NULL DEFAULT 'PROVEEDOR VARIOS',
  proveedor_ruc TEXT DEFAULT '',
  tipo_comprobante TEXT NOT NULL DEFAULT 'Factura',
  serie_comprobante TEXT DEFAULT '',
  fecha_comprobante TEXT DEFAULT '',
  incluye_igv BOOLEAN NOT NULL DEFAULT TRUE,
  base_imponible NUMERIC(12, 2) NOT NULL DEFAULT 0,
  igv_monto NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tipo_cambio NUMERIC(10, 4) NOT NULL DEFAULT 3.75,
  estado TEXT NOT NULL DEFAULT 'completada' CHECK (estado IN ('completada', 'registrada', 'anulada')),
  usuario_id TEXT DEFAULT '',
  anulado_por TEXT DEFAULT '',
  anulado_fecha TEXT DEFAULT '',
  motivo_anulacion TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_compras_fecha ON public.compras (fecha DESC);

CREATE TABLE IF NOT EXISTS public.compra_detalles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  compra_id UUID NOT NULL REFERENCES public.compras(id) ON DELETE CASCADE,
  producto_id UUID REFERENCES public.productos(id) ON DELETE SET NULL,
  cod_prod TEXT DEFAULT '',
  producto TEXT NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 1,
  costo_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  seriales_ingresados JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_compra_detalles_compra_id ON public.compra_detalles (compra_id);

-- 8. COTIZACIONES (sin alterar stock ni kardex)
CREATE TABLE IF NOT EXISTS public.cotizaciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_cotizacion TEXT NOT NULL,
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario_id TEXT DEFAULT '',
  cliente_id UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  cliente_tipo_doc TEXT DEFAULT 'DNI',
  cliente_doc TEXT DEFAULT '',
  cliente_nombre TEXT NOT NULL DEFAULT 'CLIENTES VARIOS',
  cliente_celular TEXT DEFAULT '',
  cliente_direccion TEXT DEFAULT '',
  comentarios TEXT DEFAULT '',
  moneda TEXT NOT NULL DEFAULT 'PEN' CHECK (moneda IN ('PEN', 'USD')),
  tipo_cambio NUMERIC(10, 4) NOT NULL DEFAULT 3.75,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'facturada', 'convertida', 'anulada', 'vencida')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_fecha ON public.cotizaciones (fecha DESC);

CREATE TABLE IF NOT EXISTS public.cotizacion_detalles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cotizacion_id UUID NOT NULL REFERENCES public.cotizaciones(id) ON DELETE CASCADE,
  producto_id UUID REFERENCES public.productos(id) ON DELETE SET NULL,
  cod_prod TEXT DEFAULT '',
  producto TEXT NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 1,
  precio_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  precio_original NUMERIC(12, 2) DEFAULT 0,
  costo_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  es_servicio BOOLEAN NOT NULL DEFAULT FALSE,
  es_regalo BOOLEAN NOT NULL DEFAULT FALSE,
  seriales_seleccionados JSONB NOT NULL DEFAULT '[]'::jsonb,
  marca TEXT DEFAULT '',
  modelo TEXT DEFAULT '',
  categoria TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_cotizacion_detalles_cotizacion_id ON public.cotizacion_detalles (cotizacion_id);

-- 9. VENTAS Y DETALLES (POS y Facturacion)
CREATE TABLE IF NOT EXISTS public.ventas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario_id TEXT DEFAULT '',
  cliente_id UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  empresa_nombre TEXT DEFAULT '',
  empresa_ruc TEXT DEFAULT '',
  empresa_direccion TEXT DEFAULT '',
  empresa_telefono TEXT DEFAULT '',
  tipo_comprobante TEXT NOT NULL DEFAULT 'Boleta',
  serie TEXT NOT NULL DEFAULT 'B001',
  correlativo TEXT NOT NULL DEFAULT '000001',
  comprobante_completo TEXT DEFAULT '',
  cliente_tipo_doc TEXT DEFAULT 'DNI',
  cliente_dni TEXT DEFAULT '',
  cliente_nombre TEXT NOT NULL DEFAULT 'CLIENTES VARIOS',
  cliente_celular TEXT DEFAULT '',
  cliente_direccion TEXT DEFAULT '',
  comentarios TEXT DEFAULT '',
  tipo_cambio NUMERIC(10, 4) NOT NULL DEFAULT 3.75,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  igv NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_pen NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_usd NUMERIC(12, 2) NOT NULL DEFAULT 0,
  metodo_pago TEXT NOT NULL DEFAULT 'Efectivo',
  pago_dual JSONB,
  codigo_transaccion TEXT DEFAULT '',
  monto_recibido NUMERIC(12, 2) DEFAULT 0,
  vuelto NUMERIC(12, 2) NOT NULL DEFAULT 0,
  adelanto_origen_id UUID,
  adelanto_origen_num TEXT,
  monto_adelanto NUMERIC(12, 2) DEFAULT 0,
  cotizacion_origen_id UUID,
  cotizacion_origen_num TEXT,
  estado TEXT NOT NULL DEFAULT 'completada' CHECK (estado IN ('completada', 'anulada')),
  anulado_por TEXT DEFAULT '',
  anulado_por_id TEXT DEFAULT '',
  anulado_fecha TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON public.ventas (fecha DESC);
CREATE INDEX IF NOT EXISTS idx_ventas_estado ON public.ventas (estado);

CREATE TABLE IF NOT EXISTS public.venta_detalles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venta_id UUID NOT NULL REFERENCES public.ventas(id) ON DELETE CASCADE,
  producto_id UUID REFERENCES public.productos(id) ON DELETE SET NULL,
  cod_prod TEXT DEFAULT '',
  producto TEXT NOT NULL,
  cantidad INTEGER NOT NULL DEFAULT 1,
  precio_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  precio_original NUMERIC(12, 2) DEFAULT 0,
  costo_unitario NUMERIC(12, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  es_servicio BOOLEAN NOT NULL DEFAULT FALSE,
  es_regalo BOOLEAN NOT NULL DEFAULT FALSE,
  seriales_vendidos JSONB NOT NULL DEFAULT '[]'::jsonb,
  marca TEXT DEFAULT '',
  modelo TEXT DEFAULT '',
  categoria TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_venta_detalles_venta_id ON public.venta_detalles (venta_id);

-- 10. RECIBOS PROVISIONALES / ADELANTOS
CREATE TABLE IF NOT EXISTS public.adelantos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_recibo TEXT NOT NULL,
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  usuario_id TEXT DEFAULT '',
  usuario_nombre TEXT DEFAULT '',
  cliente_id UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  cliente_tipo_doc TEXT DEFAULT 'DNI',
  cliente_doc TEXT DEFAULT '',
  cliente_nombre TEXT NOT NULL,
  cliente_celular TEXT DEFAULT '',
  cliente_direccion TEXT DEFAULT '',
  concepto TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_estimado NUMERIC(12, 2) DEFAULT 0,
  monto_adelanto NUMERIC(12, 2) NOT NULL DEFAULT 0,
  saldo_pendiente NUMERIC(12, 2) DEFAULT 0,
  metodo_pago TEXT NOT NULL DEFAULT 'Efectivo',
  pago_dual JSONB,
  codigo_transaccion TEXT DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'disponible', 'aplicado', 'anulado')),
  venta_aplicada_id UUID,
  venta_aplicada_comprobante TEXT,
  fecha_aplicacion TIMESTAMPTZ,
  anulado_por TEXT DEFAULT '',
  anulado_fecha TEXT DEFAULT '',
  motivo_anulacion TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. GARANTIAS / RMA
CREATE TABLE IF NOT EXISTS public.garantias (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo TEXT NOT NULL,
  fecha_ingreso TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_entrega TIMESTAMPTZ,
  venta_origen_id UUID,
  venta_comprobante TEXT DEFAULT '',
  cliente_tipo_doc TEXT DEFAULT 'DNI',
  cliente_doc TEXT DEFAULT '',
  cliente_nombre TEXT NOT NULL,
  cliente_celular TEXT DEFAULT '',
  cliente_email TEXT DEFAULT '',
  equipo_tipo TEXT NOT NULL DEFAULT 'Laptop',
  equipo_cod_prod TEXT DEFAULT '',
  equipo_nombre TEXT DEFAULT '',
  equipo_marca TEXT DEFAULT '',
  equipo_modelo TEXT DEFAULT '',
  equipo_serie TEXT DEFAULT '',
  estado_fisico TEXT DEFAULT '',
  accesorios JSONB NOT NULL DEFAULT '[]'::jsonb,
  accesorios_extra TEXT DEFAULT '',
  falla_reportada TEXT NOT NULL DEFAULT '',
  diagnostico_inicial TEXT DEFAULT '',
  tecnico_asignado TEXT DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'Ingresado / Pendiente de revisión',
  historial_notas JSONB NOT NULL DEFAULT '[]'::jsonb,
  creado_por_id TEXT DEFAULT '',
  creado_por_nombre TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. BITACORA DE SISTEMA (Auditoria critica)
CREATE TABLE IF NOT EXISTS public.bitacora_sistema (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fecha TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_iso TEXT DEFAULT '',
  categoria TEXT NOT NULL DEFAULT 'configuracion',
  accion TEXT NOT NULL DEFAULT 'evento',
  severidad TEXT NOT NULL DEFAULT 'info',
  actor_id TEXT DEFAULT '',
  actor_nombre TEXT NOT NULL DEFAULT 'Sistema',
  actor_email TEXT DEFAULT '',
  actor_rol TEXT DEFAULT '',
  modulo TEXT NOT NULL DEFAULT 'Sistema',
  entidad_id TEXT DEFAULT '',
  entidad_ref TEXT DEFAULT '',
  resumen TEXT NOT NULL DEFAULT '',
  detalle TEXT DEFAULT '',
  valor_anterior TEXT DEFAULT '',
  valor_nuevo TEXT DEFAULT '',
  monto_pen NUMERIC(12, 2),
  origen TEXT NOT NULL DEFAULT 'bitacora_sistema'
);
CREATE INDEX IF NOT EXISTS idx_bitacora_fecha ON public.bitacora_sistema (fecha DESC);

-- 13. GUIAS DE REMISION REMITENTE ELECTRONICA (SUNAT - PERU)
CREATE TABLE IF NOT EXISTS public.guias_remision (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  serie TEXT NOT NULL DEFAULT 'T001',
  correlativo TEXT NOT NULL,
  numero_completo TEXT NOT NULL UNIQUE,
  fecha_emision TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  fecha_traslado TEXT NOT NULL,
  motivo_traslado TEXT NOT NULL DEFAULT '01 - Venta',
  motivo_otros_detalle TEXT DEFAULT '',
  modalidad TEXT NOT NULL DEFAULT '01 - Transporte Público',
  doc_ref_tipo TEXT NOT NULL DEFAULT 'Sin comprobante',
  doc_ref_id TEXT,
  doc_ref_numero TEXT DEFAULT '',
  punto_partida TEXT NOT NULL,
  partida_departamento TEXT DEFAULT '',
  partida_provincia TEXT DEFAULT '',
  partida_distrito TEXT DEFAULT '',
  partida_ubigeo TEXT DEFAULT '',
  punto_llegada TEXT NOT NULL,
  llegada_departamento TEXT DEFAULT '',
  llegada_provincia TEXT DEFAULT '',
  llegada_distrito TEXT DEFAULT '',
  llegada_ubigeo TEXT DEFAULT '',
  destinatario_tipo_doc TEXT NOT NULL DEFAULT 'DNI',
  destinatario_doc TEXT NOT NULL,
  destinatario_nombre TEXT NOT NULL,
  destinatario_celular TEXT DEFAULT '',
  transportista_ruc TEXT DEFAULT '',
  transportista_nombre TEXT DEFAULT '',
  placa_vehiculo TEXT DEFAULT '',
  conductor_tipo_doc TEXT DEFAULT 'DNI',
  conductor_dni TEXT DEFAULT '',
  conductor_licencia TEXT DEFAULT '',
  conductor_nombre TEXT DEFAULT '',
  peso_bruto_kg NUMERIC(12, 3) NOT NULL DEFAULT 1.000,
  peso_calculado_kg NUMERIC(12, 3) DEFAULT 0.000,
  peso_editado_manual BOOLEAN NOT NULL DEFAULT FALSE,
  justificacion_peso_manual TEXT DEFAULT '',
  unidad_peso TEXT NOT NULL DEFAULT 'KGM',
  bultos INTEGER NOT NULL DEFAULT 1,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  observaciones TEXT DEFAULT '',
  desconto_stock BOOLEAN NOT NULL DEFAULT FALSE,
  estado TEXT NOT NULL DEFAULT 'Emitida' CHECK (estado IN ('Emitida', 'Anulada')),
  usuario_id TEXT DEFAULT '',
  usuario_nombre TEXT DEFAULT '',
  anulado_por TEXT DEFAULT '',
  anulado_fecha TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guias_remision_fecha ON public.guias_remision (fecha_emision DESC);
CREATE INDEX IF NOT EXISTS idx_guias_remision_serie ON public.guias_remision (serie, correlativo);

-- ============================================================================
-- FUNCION ATOMICA DE AJUSTE DE STOCK EN PRODUCTOS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.aplicar_delta_stock(
  p_producto_id UUID,
  p_delta INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_nuevo_stock INTEGER;
BEGIN
  UPDATE public.productos
  SET stock_actual = GREATEST(0, COALESCE(stock_actual, 0) + p_delta),
      updated_at = NOW()
  WHERE id = p_producto_id
  RETURNING stock_actual INTO v_nuevo_stock;

  RETURN COALESCE(v_nuevo_stock, 0);
END;
$$;

-- ============================================================================
-- POLITICAS RLS (Acceso operativo completo para el ERP en Supabase)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  tables TEXT[] := ARRAY[
    'usuarios', 'configuracion', 'clientes', 'productos', 'producto_series',
    'movimientos_kardex', 'compras', 'compra_detalles', 'cotizaciones',
    'cotizacion_detalles', 'ventas', 'venta_detalles', 'adelantos',
    'garantias', 'bitacora_sistema', 'guias_remision'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "erp_full_access_%I" ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "erp_full_access_%I" ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ============================================================================
-- HABILITAR SUPABASE REALTIME (WebSockets postgres_changes)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
  rt_tables TEXT[] := ARRAY[
    'movimientos_kardex', 'productos', 'producto_series',
    'ventas', 'venta_detalles', 'cotizaciones', 'cotizacion_detalles',
    'compras', 'compra_detalles', 'clientes', 'configuracion',
    'adelantos', 'garantias', 'usuarios', 'bitacora_sistema', 'guias_remision'
  ];
BEGIN
  FOREACH tbl IN ARRAY rt_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', tbl);
  END LOOP;
END $$;

-- Semilla inicial de configuracion general
INSERT INTO public.configuracion (clave, valor)
VALUES
  ('parametros_generales', '{"tipo_cambio": 3.75, "moneda": "PEN", "stock_minimo": 5}'::jsonb),
  ('alertas', '{"lowStockThreshold": 5, "lowStockNotificationsEnabled": true}'::jsonb)
ON CONFLICT (clave) DO NOTHING;
