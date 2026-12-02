import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  Search,
  Edit3,
  Ban,
  RotateCcw,
  AlertTriangle,
  History,
  X,
  Check,
  Loader2,
  Sparkles,
  Wand2,
  Hash,
  FileSpreadsheet,
  FileText,
  PackagePlus,
  Trash2,
  Building2,
  CheckCircle2,
  Package,
  Wrench,
  Download,
  Barcode,
  Printer,
  ScanBarcode,
  Gift,
  ArrowDownCircle,
  ArrowUpCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  annulKardexMovementInSupabase,
  annulPurchaseInSupabase,
  createKardexMovementInSupabase,
  deleteKardexMovementInSupabase,
  deleteProductInSupabase,
  ensureUniqueActiveSerials,
  registerPurchaseInSupabase,
  updateKardexMovementInSupabase,
  updateProductWithSerialsInSupabase,
} from '../lib/supabaseService';
import {
  COMMON_SERVICE_TEMPLATES,
  COMPROBANTE_TYPES,
  HARDWARE_CATEGORIES,
  type AlertSettings,
  type CompanyInfo,
  type CompraDoc,
  type CorporateLogos,
  type CotizacionDoc,
  type KardexMovementType,
  type MovimientoKardexDoc,
  type ProductAuditEntry,
  type ProductoDoc,
  type RoundingRule,
  type ToastMessage,
  type UsuarioDoc,
  type VentaDoc,
} from '../types';
import {
  applyRoundingRule,
  formatDateTime,
  formatPEN,
  formatRawUSD,
  formatUSD,
  isServiceProduct,
  lookupDniOrRuc,
  parseSerialNumbers,
  toDateObj,
} from '../lib/utils';
import {
  exportKardexMovementsToExcel,
  exportProductsReportTable,
  type TableExportFormat,
} from '../lib/tableExporters';
import {
  exportBarcodeTicketsToPng,
  exportKardexMovementsToPdf,
  generateCode128SvgDataUrl,
  getBarcodeFormatDimensions,
  printBarcodeTickets,
  type BarcodeTicketFormat,
  type BarcodeTicketItem,
} from '../lib/exporters';
import {
  BitacoraEventos,
  buildUnifiedKardexEvents,
  mapBitacoraEventsToExportItems,
} from './BitacoraEventos';

interface KardexViewProps {
  productos: ProductoDoc[];
  ventas: VentaDoc[];
  compras: CompraDoc[];
  cotizaciones: CotizacionDoc[];
  movimientosKardex?: MovimientoKardexDoc[];
  usuarios?: UsuarioDoc[];
  tipoCambio: number;
  roundingRule: RoundingRule;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  company?: CompanyInfo;
  logos?: CorporateLogos;
  alertSettings: AlertSettings;
  targetTab?: 'stock' | 'ingresos' | 'movimientos' | 'bitacora' | null;
  onClearTargetTab?: () => void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

interface EntryLineDraft {
  key: string;
  mode: 'new' | 'existing';
  existingProductId: string;
  cod_prod: string;
  categoria: string;
  marca: string;
  modelo: string;
  producto: string;
  costoUsdBase: string;
  igvPct: string;
  margenPct: string;
  precioVenta: string;
  precioManual: boolean;
  cantidad: string;
  serialesTexto: string;
}

interface SerialConflictInfo {
  serial: string;
  reason: 'kardex' | 'same_line' | 'other_line';
  ownerCode?: string;
  ownerName?: string;
  otherLineIndex?: number;
}

/**
 * Extracts raw normalized serial tokens without deduplicating so duplicate pastes
 * inside a single text area are explicitly caught and flagged.
 */
function extractRawSerialTokens(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

export const KardexView: React.FC<KardexViewProps> = ({
  productos,
  ventas,
  compras,
  cotizaciones,
  movimientosKardex = [],
  usuarios = [],
  tipoCambio,
  roundingRule,
  dniRucToken,
  currentUser,
  company,
  logos,
  alertSettings,
  targetTab,
  onClearTargetTab,
  onNotify,
}) => {
  const companySafe: CompanyInfo = company || {
    nombre: 'MEGA ERP',
    ruc: '',
    direccion: '',
    telefono: '',
  };
  const logosSafe: CorporateLogos = logos || {
    horizontalLight: '',
    horizontalDark: '',
    isotipo: '',
  };
  const lowStockThreshold = Math.max(0, Number(alertSettings?.lowStockThreshold ?? 5));
  const alertsEnabled = alertSettings?.lowStockNotificationsEnabled !== false;
  const [subTab, setSubTab] = useState<'stock' | 'ingresos' | 'movimientos' | 'bitacora'>('stock');
  const [search, setSearch] = useState('');
  const [ingresosSearch, setIngresosSearch] = useState('');
  const [ingresosFilter, setIngresosFilter] = useState<'all' | 'completada' | 'anulada'>('all');
  const [filter, setFilter] = useState<'all' | 'activo' | 'servicio' | 'low' | 'anulado'>('activo');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  // Manual Kardex Movements (movimientos_kardex) state
  const [movSearch, setMovSearch] = useState('');
  const [movTypeFilter, setMovTypeFilter] = useState<'ALL' | KardexMovementType>('ALL');
  const [movModalOpen, setMovModalOpen] = useState(false);
  const [editingMovement, setEditingMovement] = useState<MovimientoKardexDoc | null>(null);
  const [movProductId, setMovProductId] = useState('');
  const [movTipo, setMovTipo] = useState<KardexMovementType>('ENTRADA');
  const [movCantidad, setMovCantidad] = useState('1');
  const [movCostoUnitario, setMovCostoUnitario] = useState('');
  const [movMotivo, setMovMotivo] = useState('');
  const [movReferencia, setMovReferencia] = useState('');
  const [movSerialesTexto, setMovSerialesTexto] = useState('');
  const [savingMovement, setSavingMovement] = useState(false);
  const [annullingMovementId, setAnnullingMovementId] = useState<string | null>(null);
  const [deletingMovementId, setDeletingMovementId] = useState<string | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<string | null>(null);

  // Modals
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryModalMode, setEntryModalMode] = useState<'productos' | 'servicios'>('productos');
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductoDoc | null>(null);
  const [kardexProductId, setKardexProductId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [voidingCompraId, setVoidingCompraId] = useState<string | null>(null);
  const [voidModalTarget, setVoidModalTarget] = useState<
    { type: 'producto'; item: ProductoDoc } | { type: 'compra'; item: CompraDoc } | null
  >(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidSubmitting, setVoidSubmitting] = useState(false);

  // Scanner quick-input drafts per entry line (for barcode gun scanning on qty > 1)
  const [scannerInputDrafts, setScannerInputDrafts] = useState<Record<string, string>>({});

  // Barcode Ticket Print / PNG Export Modal state
  const [barcodeModalProduct, setBarcodeModalProduct] = useState<ProductoDoc | null>(null);
  const [barcodeMode, setBarcodeMode] = useState<'sku' | 'serials'>('sku');
  const [barcodeCopies, setBarcodeCopies] = useState('1');
  const [barcodeSelectedSerials, setBarcodeSelectedSerials] = useState<string[]>([]);
  const [barcodeFormat, setBarcodeFormat] = useState<BarcodeTicketFormat>('50x25');
  const [barcodeCustomWidthMm, setBarcodeCustomWidthMm] = useState('50');
  const [barcodeCustomHeightMm, setBarcodeCustomHeightMm] = useState('25');
  const [barcodeShowPrice, setBarcodeShowPrice] = useState(true);

  const activeBarcodeCustomDims = useMemo(
    () => ({
      widthMm: Math.max(25, Math.min(210, parseFloat(barcodeCustomWidthMm) || 50)),
      heightMm: Math.max(15, Math.min(297, parseFloat(barcodeCustomHeightMm) || 25)),
    }),
    [barcodeCustomWidthMm, barcodeCustomHeightMm]
  );

  const activeBarcodeDims = useMemo(
    () => getBarcodeFormatDimensions(barcodeFormat, activeBarcodeCustomDims),
    [barcodeFormat, activeBarcodeCustomDims]
  );

  const openBarcodeModal = (prod: ProductoDoc) => {
    const productSerials = prod.seriales || [];
    setBarcodeModalProduct(prod);
    setBarcodeMode(productSerials.length > 0 ? 'sku' : 'sku');
    setBarcodeCopies(String(Math.max(1, Math.min(20, Number(prod.stock_actual) || 1))));
    setBarcodeSelectedSerials([...productSerials]);
    setBarcodeShowPrice(true);
  };

  const barcodePreviewTickets = useMemo<BarcodeTicketItem[]>(() => {
    if (!barcodeModalProduct) return [];
    const subtitle = [barcodeModalProduct.marca, barcodeModalProduct.categoria]
      .filter(Boolean)
      .join(' · ');
    if (barcodeMode === 'serials' && barcodeSelectedSerials.length > 0) {
      return barcodeSelectedSerials.map((sn) => ({
        code: sn,
        codeLabel: `SKU ${barcodeModalProduct.cod_prod}`,
        productName: barcodeModalProduct.producto,
        subtitle,
        pricePen: barcodeModalProduct.precio_venta,
        showPrice: barcodeShowPrice,
      }));
    }
    const copies = Math.max(1, Math.min(50, parseInt(barcodeCopies, 10) || 1));
    return Array.from({ length: copies }, () => ({
      code: barcodeModalProduct.cod_prod,
      codeLabel: barcodeModalProduct.modelo ? `Serie ${barcodeModalProduct.modelo}` : undefined,
      productName: barcodeModalProduct.producto,
      subtitle,
      pricePen: barcodeModalProduct.precio_venta,
      showPrice: barcodeShowPrice,
    }));
  }, [barcodeModalProduct, barcodeMode, barcodeCopies, barcodeSelectedSerials, barcodeShowPrice]);

  const firstBarcodePreviewUrl = useMemo(() => {
    const first = barcodePreviewTickets[0];
    if (!first) return '';
    return generateCode128SvgDataUrl(first.code, {
      width: 1.7,
      height: 46,
      fontSize: 12,
      displayValue: true,
    });
  }, [barcodePreviewTickets]);

  const [kardexModalSection, setKardexModalSection] = useState<'split' | 'stock' | 'historial'>('split');
  const kardexProduct = useMemo(
    () => (kardexProductId ? productos.find((p) => p.id === kardexProductId) || null : null),
    [kardexProductId, productos]
  );
  const setKardexProduct = (prod: ProductoDoc | null) => {
    setKardexProductId(prod ? prod.id : null);
    if (prod) setKardexModalSection('split');
  };

  // Internal service registration state inside Ingreso de Productos modal
  const [srvCode, setSrvCode] = useState('');
  const [srvNombre, setSrvNombre] = useState('');
  const [srvPrecioVenta, setSrvPrecioVenta] = useState('');
  const [srvCostoRef, setSrvCostoRef] = useState('0');
  const [srvDescripcion, setSrvDescripcion] = useState('');
  const [savingService, setSavingService] = useState(false);
  const [updatingSrvId, setUpdatingSrvId] = useState<string | null>(null);
  const [srvPriceDrafts, setSrvPriceDrafts] = useState<Record<string, string>>({});

  // Supplier / Multi-product entry header state
  const [proveedorRuc, setProveedorRuc] = useState('');
  const [proveedorNombre, setProveedorNombre] = useState('');
  const [lookingUpRuc, setLookingUpRuc] = useState(false);
  const [tipoComprobante, setTipoComprobante] = useState<string>(COMPROBANTE_TYPES[0]);
  const [serieComprobante, setSerieComprobante] = useState('');
  const [fechaCompra, setFechaCompra] = useState(() => new Date().toISOString().slice(0, 10));
  const [entryLines, setEntryLines] = useState<EntryLineDraft[]>([]);

  // Single-product edit state
  const [editCodProd, setEditCodProd] = useState('');
  const [editCategoria, setEditCategoria] = useState<string>(HARDWARE_CATEGORIES[0]);
  const [editMarca, setEditMarca] = useState('');
  const [editModelo, setEditModelo] = useState('');
  const [editNombreProd, setEditNombreProd] = useState('');
  const [editCostoUsdBase, setEditCostoUsdBase] = useState('');
  const [editMargenPct, setEditMargenPct] = useState('25');
  const [editPrecioVenta, setEditPrecioVenta] = useState('');
  const [editStockActual, setEditStockActual] = useState('0');
  const [editProveedor, setEditProveedor] = useState('');
  const [editTipoComprobante, setEditTipoComprobante] = useState<string>(COMPROBANTE_TYPES[0]);
  const [editSerieComprobante, setEditSerieComprobante] = useState('');
  const [editFechaCompra, setEditFechaCompra] = useState(() => new Date().toISOString().slice(0, 10));
  const [editSerialesTexto, setEditSerialesTexto] = useState('');
  const [editEsRegalo, setEditEsRegalo] = useState(false);

  const activeProducts = useMemo(
    () =>
      productos
        .filter((p) => p.estado !== 'anulado')
        .sort((a, b) => (a.cod_prod || '').localeCompare(b.cod_prod || '')),
    [productos]
  );

  const registeredServices = useMemo(
    () =>
      productos
        .filter((p) => p.estado !== 'anulado' && isServiceProduct(p))
        .sort((a, b) => (a.producto || '').localeCompare(b.producto || '')),
    [productos]
  );

  const generateNextServiceCode = () => {
    const existingNums = productos
      .filter((p) => /^SRV-\d+$/i.test(p.cod_prod || ''))
      .map((p) => parseInt((p.cod_prod || '').replace(/\D/g, ''), 10) || 0);
    const nextNum = (existingNums.length > 0 ? Math.max(...existingNums) : 0) + 1;
    return `SRV-${String(nextNum).padStart(4, '0')}`;
  };

  // Known suppliers derived from past purchases & products
  const frequentSuppliers = useMemo(() => {
    const map = new Map<string, { nombre: string; ruc: string }>();
    for (const c of compras) {
      const name = (c.proveedor || '').trim();
      if (!name) continue;
      const key = name.toUpperCase();
      if (!map.has(key)) {
        map.set(key, { nombre: name, ruc: c.proveedor_ruc || '' });
      }
    }
    for (const p of productos) {
      const name = (p.proveedor || '').trim();
      if (!name) continue;
      const key = name.toUpperCase();
      if (!map.has(key)) {
        map.set(key, { nombre: name, ruc: '' });
      }
    }
    return Array.from(map.values()).slice(0, 12);
  }, [compras, productos]);

  const generateSku = (catName: string, offset = 0) => {
    const prefix =
      catName
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 3)
        .toUpperCase() || 'HW';
    const nextNum = String(productos.length + 1 + offset).padStart(4, '0');
    return `${prefix}-${nextNum}`;
  };

  const generateAutoSeries = (sku: string, marca: string) => {
    const brandPrefix = (marca || sku || 'SER')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 4)
      .toUpperCase();
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `SER-${brandPrefix || 'HW'}-${rand}`;
  };

  const generateFactorySerials = (sku: string, qty: number) => {
    const cleanSku = (sku || 'ITEM').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();
    const stamp = Date.now().toString().slice(-4);
    const count = Math.max(1, Math.min(qty || 1, 100));
    const list: string[] = [];
    for (let i = 1; i <= count; i++) {
      list.push(`SN-${cleanSku}-${stamp}-${String(i).padStart(2, '0')}`);
    }
    return list.join('\n');
  };

  const computeLinePricing = (costoUsdStr: string, margenStr: string, igvStr = '18') => {
    const usdSinIgv = Math.max(0, parseFloat(costoUsdStr) || 0);
    const igvPercent = Math.max(0, parseFloat(igvStr));
    const safeIgvPct = Number.isFinite(igvPercent) ? igvPercent : 18;
    const margin = parseFloat(margenStr) || 0;
    const costoBasePen = Math.round(usdSinIgv * tipoCambio * 100) / 100;
    const usdConIgv = usdSinIgv * (1 + safeIgvPct / 100);
    const costoTotalPen = Math.round(usdConIgv * tipoCambio * 100) / 100;
    const igvPen = Math.round((costoTotalPen - costoBasePen) * 100) / 100;
    const rawVentaPen = costoTotalPen * (1 + margin / 100);
    const precioReferencialPen = applyRoundingRule(rawVentaPen, roundingRule);
    return {
      usdSinIgv,
      igvPct: safeIgvPct,
      costoBasePen,
      usdConIgv,
      igvPen,
      costoTotalPen,
      precioReferencialPen,
    };
  };

  const createBlankEntryLine = (offset = 0): EntryLineDraft => {
    const defaultCat = HARDWARE_CATEGORIES[0];
    return {
      key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      mode: 'new',
      existingProductId: '',
      cod_prod: generateSku(defaultCat, offset),
      categoria: defaultCat,
      marca: '',
      modelo: '',
      producto: '',
      costoUsdBase: '',
      igvPct: '18',
      margenPct: '25',
      precioVenta: '',
      precioManual: false,
      cantidad: '1',
      serialesTexto: '',
    };
  };

  const createLineFromProduct = (prod: ProductoDoc): EntryLineDraft => {
    const derivedUsdBase =
      prod.costo_usd_base !== undefined
        ? prod.costo_usd_base
        : prod.costo_compra > 0
        ? prod.costo_compra / tipoCambio / 1.18
        : 0;
    const derivedMargin =
      prod.margen_ref !== undefined
        ? prod.margen_ref
        : prod.costo_compra > 0
        ? Math.max(0, Math.round(((prod.precio_venta - prod.costo_compra) / prod.costo_compra) * 100))
        : 25;
    return {
      key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      mode: 'existing',
      existingProductId: prod.id,
      cod_prod: prod.cod_prod,
      categoria: prod.categoria || 'Otros',
      marca: prod.marca || '',
      modelo: prod.modelo || '',
      producto: prod.producto,
      costoUsdBase: derivedUsdBase > 0 ? derivedUsdBase.toFixed(2) : '',
      igvPct: '18',
      margenPct: String(derivedMargin),
      precioVenta: String(prod.precio_venta ?? 0),
      precioManual: true,
      cantidad: '1',
      serialesTexto: '',
    };
  };

  const openSupplierEntryModal = (prefillProduct?: ProductoDoc | null) => {
    setEntryModalMode('productos');
    setProveedorRuc('');
    setProveedorNombre(prefillProduct?.proveedor || '');
    setTipoComprobante(prefillProduct?.tipo_comprobante || COMPROBANTE_TYPES[0]);
    setSerieComprobante('');
    setFechaCompra(new Date().toISOString().slice(0, 10));
    if (prefillProduct) {
      setEntryLines([createLineFromProduct(prefillProduct)]);
    } else {
      setEntryLines([createBlankEntryLine(0)]);
    }
    setSrvCode(generateNextServiceCode());
    setSrvNombre('');
    setSrvPrecioVenta('');
    setSrvCostoRef('0');
    setSrvDescripcion('');
    setEntryModalOpen(true);
  };

  const handleSaveServiceEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = srvNombre.trim();
    const cleanCode = (srvCode.trim() || generateNextServiceCode()).toUpperCase();
    const priceNum = parseFloat(srvPrecioVenta);
    const costNum = Math.max(0, parseFloat(srvCostoRef) || 0);

    if (!cleanName) {
      onNotify({
        type: 'error',
        title: 'Nombre requerido',
        message: 'Ingresa el nombre del servicio técnico.',
      });
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      onNotify({
        type: 'error',
        title: 'Precio inválido',
        message: 'Ingresa un precio de venta válido en Soles.',
      });
      return;
    }
    const duplicate = productos.find(
      (p) => p.estado !== 'anulado' && (p.cod_prod || '').toUpperCase() === cleanCode
    );
    if (duplicate) {
      onNotify({
        type: 'error',
        title: 'Código duplicado',
        message: `Ya existe un ítem registrado con el código ${cleanCode}.`,
      });
      return;
    }

    setSavingService(true);
    try {
      const finalPrice = Math.round(priceNum * 100) / 100;
      const finalCost = Math.round(costNum * 100) / 100;
      const createAudit: ProductAuditEntry = {
        id: `aud-srv-${Date.now()}`,
        fecha: new Date().toISOString(),
        accion: 'creacion',
        autor_id: currentUser.uid,
        autor_nombre: currentUser.nombre,
        precio_nuevo: finalPrice,
        costo_nuevo: finalCost,
        detalles: `Servicio técnico registrado en catálogo (${cleanCode})`,
      };
      const { error: srvErr } = await supabase.from('productos').insert({
        cod_prod: cleanCode,
        codigo_barras: cleanCode,
        producto: cleanName,
        tipo: 'servicio',
        categoria: 'Servicios Técnicos',
        marca: 'Servicio Técnico',
        modelo: '',
        stock_actual: 0,
        stock_minimo: 0,
        costo_compra: finalCost,
        precio_venta: finalPrice,
        estado: 'activo',
        especificaciones: srvDescripcion.trim(),
        historial_estados: [createAudit],
      });
      if (srvErr) throw srvErr;

      onNotify({
        type: 'success',
        title: 'Servicio registrado en catálogo',
        message: `${cleanCode} · ${cleanName} (${formatPEN(finalPrice)})`,
      });
      setSrvCode(generateNextServiceCode());
      setSrvNombre('');
      setSrvPrecioVenta('');
      setSrvCostoRef('0');
      setSrvDescripcion('');
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al registrar servicio',
        message: err instanceof Error ? err.message : 'No se pudo guardar el servicio.',
      });
    } finally {
      setSavingService(false);
    }
  };

  const handleQuickUpdateServicePrice = async (srv: ProductoDoc) => {
    const raw = srvPriceDrafts[srv.id];
    const parsed = parseFloat(raw ?? String(srv.precio_venta));
    if (!Number.isFinite(parsed) || parsed < 0) {
      onNotify({
        type: 'error',
        title: 'Precio inválido',
        message: 'Ingresa un monto válido mayor o igual a 0.',
      });
      return;
    }
    setUpdatingSrvId(srv.id);
    try {
      const finalPrice = Math.round(parsed * 100) / 100;
      const prevPrice = Number(srv.precio_venta) || 0;
      const patch: Record<string, unknown> = {
        precio_venta: finalPrice,
        updated_at: new Date().toISOString(),
      };
      if (Math.abs(finalPrice - prevPrice) >= 0.005) {
        const priceAudit: ProductAuditEntry = {
          id: `aud-pr-${Date.now()}`,
          fecha: new Date().toISOString(),
          accion: 'edicion_precio',
          autor_id: currentUser.uid,
          autor_nombre: currentUser.nombre,
          precio_anterior: prevPrice,
          precio_nuevo: finalPrice,
          detalles: `Actualización de tarifa de servicio: ${formatPEN(prevPrice)} → ${formatPEN(finalPrice)}`,
        };
        patch.historial_estados = [priceAudit, ...(srv.historial_estados || [])];
      }
      const { error: updErr } = await supabase.from('productos').update(patch).eq('id', srv.id);
      if (updErr) throw updErr;
      onNotify({
        type: 'success',
        title: 'Precio actualizado',
        message: `${srv.producto}: ${formatPEN(finalPrice)}`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo actualizar el precio',
        message: err instanceof Error ? err.message : 'Intenta nuevamente.',
      });
    } finally {
      setUpdatingSrvId(null);
    }
  };

  // Sync external targetTab from App (e.g. clicking purchase in Dashboard)
  useEffect(() => {
    if (!targetTab) return;
    setSubTab(targetTab);
    onClearTargetTab?.();
  }, [targetTab, onClearTargetTab]);

  const filteredProducts = useMemo(() => {
    return productos
      .filter((p) => {
        const isSrv = isServiceProduct(p);
        if (filter === 'activo') return p.estado !== 'anulado';
        if (filter === 'servicio') return p.estado !== 'anulado' && isSrv;
        if (filter === 'anulado') return p.estado === 'anulado';
        if (filter === 'low') {
          return p.estado !== 'anulado' && !isSrv && Number(p.stock_actual) <= lowStockThreshold;
        }
        return true;
      })
      .filter((p) => {
        if (categoryFilter === 'ALL') return true;
        return (p.categoria || 'Otros') === categoryFilter;
      })
      .filter((p) => {
        const trimmed = search.trim();
        if (!trimmed) return true;
        const q = trimmed.toLowerCase();
        return (
          (p.cod_prod || '').toLowerCase().includes(q) ||
          (p.producto || '').toLowerCase().includes(q) ||
          (p.marca || '').toLowerCase().includes(q) ||
          (p.modelo || '').toLowerCase().includes(q) ||
          (p.proveedor || '').toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q) ||
          (p.seriales || []).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (a.cod_prod || '').localeCompare(b.cod_prod || ''));
  }, [productos, filter, categoryFilter, search, lowStockThreshold]);

  const filteredCompras = useMemo(() => {
    return compras
      .filter((c) => {
        if (ingresosFilter === 'completada' && c.estado === 'anulada') return false;
        if (ingresosFilter === 'anulada' && c.estado !== 'anulada') return false;
        if (!ingresosSearch.trim()) return true;
        const q = ingresosSearch.toLowerCase();
        return (
          (c.proveedor || '').toLowerCase().includes(q) ||
          (c.proveedor_ruc || '').toLowerCase().includes(q) ||
          (c.serie_comprobante || '').toLowerCase().includes(q) ||
          (c.tipo_comprobante || '').toLowerCase().includes(q) ||
          (c.motivo_anulacion || '').toLowerCase().includes(q) ||
          (c.items || []).some(
            (it) =>
              (it.cod_prod || '').toLowerCase().includes(q) ||
              (it.producto || '').toLowerCase().includes(q) ||
              (it.seriales_ingresados || []).some((sn) => sn.toLowerCase().includes(q))
          )
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [compras, ingresosSearch, ingresosFilter]);

  const voidedComprasCount = useMemo(
    () => compras.filter((c) => c.estado === 'anulada').length,
    [compras]
  );

  const stats = useMemo(() => {
    const active = productos.filter((p) => p.estado !== 'anulado');
    const voidedCount = productos.filter((p) => p.estado === 'anulado').length;
    const physicalActive = active.filter((p) => !isServiceProduct(p));
    const critical2 = physicalActive.filter((p) => Number(p.stock_actual) <= 2).length;
    const lowStock = physicalActive.filter(
      (p) => Number(p.stock_actual) <= lowStockThreshold
    ).length;
    const totalUnits = physicalActive.reduce((acc, p) => acc + (Number(p.stock_actual) || 0), 0);
    const valuation = physicalActive.reduce(
      (acc, p) => acc + (Number(p.stock_actual) || 0) * (Number(p.costo_compra) || 0),
      0
    );
    return { activeCount: active.length, voidedCount, critical2, lowStock, totalUnits, valuation };
  }, [productos, lowStockThreshold]);

  const productRelations = useMemo(() => {
    const map = new Map<
      string,
      { bought: number; sold: number; quotedPending: number; pendingQuotes: CotizacionDoc[] }
    >();
    const ensure = (code: string) => {
      let entry = map.get(code);
      if (!entry) {
        entry = { bought: 0, sold: 0, quotedPending: 0, pendingQuotes: [] };
        map.set(code, entry);
      }
      return entry;
    };

    for (const c of compras) {
      if (c.estado === 'anulada') continue;
      for (const it of c.items || []) {
        ensure(it.cod_prod).bought += Number(it.cantidad) || 0;
      }
    }
    for (const v of ventas) {
      if (v.estado === 'anulada') continue;
      for (const it of v.items || []) {
        ensure(it.cod_prod).sold += Number(it.cantidad) || 0;
      }
    }
    for (const q of cotizaciones) {
      if (q.estado !== 'pendiente') continue;
      for (const it of q.items || []) {
        const entry = ensure(it.cod_prod);
        entry.quotedPending += Number(it.cantidad) || 0;
        if (!entry.pendingQuotes.some((x) => x.id === q.id)) {
          entry.pendingQuotes.push(q);
        }
      }
    }
    return map;
  }, [compras, ventas, cotizaciones]);

  const handleExportProductsReport = (format: TableExportFormat) => {
    if (filteredProducts.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin datos para exportar',
        message: 'No hay productos visibles con los filtros actuales.',
      });
      return;
    }
    try {
      const soldMap = new Map<string, number>();
      productRelations.forEach((rel, code) => {
        soldMap.set(code, rel.sold);
      });
      exportProductsReportTable(filteredProducts, tipoCambio, format, soldMap);
      onNotify({
        type: 'success',
        title: format === 'xlsx' ? 'Excel generado' : 'CSV generado',
        message: `Se exportaron ${filteredProducts.length} registro(s) del Reporte de Productos.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al exportar',
        message: err instanceof Error ? err.message : 'No se pudo generar el archivo.',
      });
    }
  };

  const handleExportAllKardexMovements = (format: 'xlsx' | 'pdf') => {
    const events = buildUnifiedKardexEvents({
      productos,
      compras,
      ventas,
      usuarios,
    });
    if (events.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin movimientos en Kardex',
        message: 'Aún no existen movimientos registrados para exportar.',
      });
      return;
    }
    try {
      const items = mapBitacoraEventsToExportItems(events);
      if (format === 'xlsx') {
        const res = exportKardexMovementsToExcel(items);
        onNotify({
          type: 'success',
          title: 'Excel de movimientos generado',
          message: `${res.count} movimiento(s) del Kardex exportados en ${res.filename}`,
        });
      } else {
        const res = exportKardexMovementsToPdf(items, companySafe, logosSafe, {
          scopeLabel: 'Kardex General (Todos los productos)',
        });
        onNotify({
          type: 'success',
          title: 'PDF detallado del Kardex generado',
          message: `${res.count} movimiento(s) exportados en ${res.filename}`,
        });
      }
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al exportar Kardex',
        message: err instanceof Error ? err.message : 'Intenta nuevamente.',
      });
    }
  };

  const entrySummary = useMemo(() => {
    let totalUnits = 0;
    let totalPen = 0;
    let baseImponible = 0;
    let igvMonto = 0;
    let totalSerials = 0;
    for (const line of entryLines) {
      const qty = Math.max(0, parseInt(line.cantidad, 10) || 0);
      const calc = computeLinePricing(line.costoUsdBase, line.margenPct, line.igvPct);
      totalUnits += qty;
      totalPen += calc.costoTotalPen * qty;
      baseImponible += calc.costoBasePen * qty;
      igvMonto += calc.igvPen * qty;
      totalSerials += parseSerialNumbers(line.serialesTexto).length;
    }
    return {
      lineCount: entryLines.length,
      totalUnits,
      totalPen: Math.round(totalPen * 100) / 100,
      baseImponible: Math.round(baseImponible * 100) / 100,
      igvMonto: Math.round(igvMonto * 100) / 100,
      totalSerials,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryLines, tipoCambio, roundingRule]);

  // Global index of every serial number currently ACTIVE in the Kardex
  const activeSerialOwnerMap = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) {
      if (p.estado === 'anulado' || isServiceProduct(p)) continue;
      for (const rawSn of p.seriales || []) {
        const sn = rawSn.trim().toUpperCase();
        if (sn && !map.has(sn)) {
          map.set(sn, p);
        }
      }
    }
    return map;
  }, [productos]);

  // Real-time duplicate serial validation across all lines of the inventory entry form
  const entrySerialValidation = useMemo(() => {
    const byLine = new Map<
      string,
      {
        conflicts: SerialConflictInfo[];
        conflictSet: Set<string>;
      }
    >();
    const firstSeenInVoucher = new Map<string, { lineKey: string; lineIndex: number }>();
    let totalConflicts = 0;

    entryLines.forEach((line, idx) => {
      const qty = Math.max(0, parseInt(line.cantidad, 10) || 0);
      const rawTokens =
        qty === 1
          ? line.modelo.trim()
            ? [line.modelo.trim().toUpperCase()]
            : extractRawSerialTokens(line.serialesTexto).slice(0, 1)
          : extractRawSerialTokens(line.serialesTexto);

      const conflicts: SerialConflictInfo[] = [];
      const conflictSet = new Set<string>();
      const seenInThisLine = new Set<string>();

      for (const sn of rawTokens) {
        if (seenInThisLine.has(sn)) {
          if (!conflicts.some((c) => c.serial === sn && c.reason === 'same_line')) {
            conflicts.push({ serial: sn, reason: 'same_line' });
          }
          conflictSet.add(sn);
          continue;
        }
        seenInThisLine.add(sn);

        const activeOwner = activeSerialOwnerMap.get(sn);
        if (activeOwner) {
          conflicts.push({
            serial: sn,
            reason: 'kardex',
            ownerCode: activeOwner.cod_prod,
            ownerName: activeOwner.producto,
          });
          conflictSet.add(sn);
        } else {
          const prevInVoucher = firstSeenInVoucher.get(sn);
          if (prevInVoucher && prevInVoucher.lineKey !== line.key) {
            conflicts.push({
              serial: sn,
              reason: 'other_line',
              otherLineIndex: prevInVoucher.lineIndex + 1,
            });
            conflictSet.add(sn);
          } else if (!prevInVoucher) {
            firstSeenInVoucher.set(sn, { lineKey: line.key, lineIndex: idx });
          }
        }
      }

      totalConflicts += conflicts.length;
      byLine.set(line.key, { conflicts, conflictSet });
    });

    return {
      byLine,
      totalConflicts,
      hasDuplicates: totalConflicts > 0,
    };
  }, [entryLines, activeSerialOwnerMap]);

  const handleLookupSupplierRuc = async () => {
    const clean = proveedorRuc.replace(/\D/g, '');
    if (clean.length !== 11) {
      onNotify({
        type: 'warning',
        title: 'RUC inválido',
        message: 'Ingresa un RUC de proveedor de 11 dígitos.',
      });
      return;
    }
    setLookingUpRuc(true);
    try {
      const res = await lookupDniOrRuc(clean, dniRucToken, 'RUC');
      setProveedorRuc(res.documento);
      setProveedorNombre(res.nombre);
      onNotify({
        type: 'success',
        title: `Proveedor encontrado (${res.source || 'SUNAT'})`,
        message: res.nombre,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error consultando RUC',
        message: err instanceof Error ? err.message : 'No se pudo consultar el RUC del proveedor.',
      });
    } finally {
      setLookingUpRuc(false);
    }
  };

  const updateEntryLine = (key: string, patch: Partial<EntryLineDraft>) => {
    setEntryLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const next = { ...line, ...patch };
        if (
          !next.precioManual &&
          (patch.costoUsdBase !== undefined ||
            patch.margenPct !== undefined ||
            patch.igvPct !== undefined)
        ) {
          const calc = computeLinePricing(next.costoUsdBase, next.margenPct, next.igvPct);
          next.precioVenta =
            calc.precioReferencialPen > 0 ? calc.precioReferencialPen.toFixed(2) : '';
        }
        return next;
      })
    );
  };

  const handleSelectExistingProductForLine = (key: string, productId: string) => {
    const found = activeProducts.find((p) => p.id === productId);
    if (!found) {
      updateEntryLine(key, { existingProductId: '' });
      return;
    }
    const derivedUsdBase =
      found.costo_usd_base !== undefined
        ? found.costo_usd_base
        : found.costo_compra > 0
        ? found.costo_compra / tipoCambio / 1.18
        : 0;
    const derivedMargin =
      found.margen_ref !== undefined
        ? found.margen_ref
        : found.costo_compra > 0
        ? Math.max(0, Math.round(((found.precio_venta - found.costo_compra) / found.costo_compra) * 100))
        : 25;
    updateEntryLine(key, {
      mode: 'existing',
      existingProductId: found.id,
      cod_prod: found.cod_prod,
      categoria: found.categoria || 'Otros',
      marca: found.marca || '',
      modelo: found.modelo || '',
      producto: found.producto,
      costoUsdBase: derivedUsdBase > 0 ? derivedUsdBase.toFixed(2) : '',
      margenPct: String(derivedMargin),
      precioVenta: String(found.precio_venta ?? 0),
      precioManual: true,
    });
  };

  const handleAddEntryLine = () => {
    setEntryLines((prev) => [...prev, createBlankEntryLine(prev.length)]);
  };

  const handleRemoveEntryLine = (key: string) => {
    setEntryLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  };

  const handleScanOrAddSerialToLine = (line: EntryLineDraft, rawInput: string) => {
    const cleaned = rawInput.trim().toUpperCase();
    if (!cleaned) return;

    const activeOwner = activeSerialOwnerMap.get(cleaned);
    if (activeOwner) {
      onNotify({
        type: 'error',
        title: 'Serie ya existe en el Kardex',
        message: `La serie "${cleaned}" ya está activa en ${activeOwner.cod_prod} · ${activeOwner.producto}. No se permiten duplicados activos.`,
      });
      setScannerInputDrafts((prev) => ({ ...prev, [line.key]: '' }));
      return;
    }

    const existing = parseSerialNumbers(line.serialesTexto);
    if (existing.includes(cleaned)) {
      onNotify({
        type: 'error',
        title: 'Serie duplicada en este producto',
        message: `La serie "${cleaned}" ya fue ingresada en este lote.`,
      });
      setScannerInputDrafts((prev) => ({ ...prev, [line.key]: '' }));
      return;
    }

    const otherLineIdx = entryLines.findIndex((other) => {
      if (other.key === line.key) return false;
      const otherQty = Math.max(0, parseInt(other.cantidad, 10) || 0);
      const otherSerials =
        otherQty === 1
          ? other.modelo.trim()
            ? [other.modelo.trim().toUpperCase()]
            : parseSerialNumbers(other.serialesTexto).slice(0, 1)
          : parseSerialNumbers(other.serialesTexto);
      return otherSerials.includes(cleaned);
    });
    if (otherLineIdx !== -1) {
      onNotify({
        type: 'error',
        title: 'Serie duplicada en el comprobante',
        message: `La serie "${cleaned}" ya fue asignada al Producto #${otherLineIdx + 1} de este mismo ingreso.`,
      });
      setScannerInputDrafts((prev) => ({ ...prev, [line.key]: '' }));
      return;
    }

    const nextList = [...existing, cleaned];
    updateEntryLine(line.key, {
      serialesTexto: nextList.join('\n'),
      modelo: nextList[0] || line.modelo,
    });
    setScannerInputDrafts((prev) => ({ ...prev, [line.key]: '' }));
  };

  const handleGenerateMissingSerialsForLine = (line: EntryLineDraft, targetQty: number) => {
    const qty = Math.max(1, Math.min(targetQty || 1, 100));
    const existing = parseSerialNumbers(line.serialesTexto);
    const cleanSku = (line.cod_prod || 'ITEM')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 8)
      .toUpperCase();
    const stamp = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 89)}`;

    // Collect all serials already used across Kardex + other lines so generated serials are strictly unique
    const reservedSerials = new Set<string>(activeSerialOwnerMap.keys());
    for (const other of entryLines) {
      if (other.key === line.key) continue;
      for (const sn of parseSerialNumbers(other.serialesTexto)) {
        reservedSerials.add(sn);
      }
      if (other.modelo.trim()) reservedSerials.add(other.modelo.trim().toUpperCase());
    }

    const nextUniqueSerial = (startSeq: number): { serial: string; nextSeq: number } => {
      let seq = startSeq;
      let candidate = `SN-${cleanSku}-${stamp}-${String(seq).padStart(2, '0')}`;
      while (reservedSerials.has(candidate)) {
        seq += 1;
        candidate = `SN-${cleanSku}-${stamp}-${String(seq).padStart(2, '0')}`;
      }
      reservedSerials.add(candidate);
      return { serial: candidate, nextSeq: seq + 1 };
    };

    if (qty === 1) {
      const { serial } = nextUniqueSerial(1);
      updateEntryLine(line.key, { modelo: serial, serialesTexto: serial });
      return;
    }

    const nextSet = new Set(existing.filter((sn) => !reservedSerials.has(sn)));
    nextSet.forEach((sn) => reservedSerials.add(sn));
    let seq = 1;
    while (nextSet.size < qty) {
      const res = nextUniqueSerial(seq);
      nextSet.add(res.serial);
      seq = res.nextSeq;
    }
    const finalList = Array.from(nextSet);
    updateEntryLine(line.key, {
      serialesTexto: finalList.join('\n'),
      modelo: finalList[0] || '',
    });
  };

  const handleRemoveSerialFromLine = (line: EntryLineDraft, serialToRemove: string) => {
    const nextList = parseSerialNumbers(line.serialesTexto).filter((sn) => sn !== serialToRemove);
    updateEntryLine(line.key, {
      serialesTexto: nextList.join('\n'),
      modelo: nextList[0] || '',
    });
  };

  const handleSubmitSupplierEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entryLines.length === 0) return;

    const cleanProveedor = proveedorNombre.trim() || 'Proveedor General';
    const cleanRuc = proveedorRuc.replace(/\D/g, '');
    const cleanSerie = serieComprobante.trim().toUpperCase();

    // Validate all lines
    const seenNewCodes = new Set<string>();
    const preparedLines: Array<{
      line: EntryLineDraft;
      cleanCode: string;
      cleanName: string;
      qty: number;
      costoPen: number;
      usdBase: number;
      margin: number;
      finalPrecio: number;
      serials: string[];
      matchedProduct: ProductoDoc | null;
    }> = [];

    for (let i = 0; i < entryLines.length; i++) {
      const line = entryLines[i];
      const cleanCode = line.cod_prod.trim().toUpperCase();
      const cleanName = line.producto.trim();
      const qty = parseInt(line.cantidad, 10) || 0;
      const calc = computeLinePricing(line.costoUsdBase, line.margenPct, line.igvPct);
      const rawPrecio = parseFloat(line.precioVenta) || calc.precioReferencialPen;
      const finalPrecio = applyRoundingRule(rawPrecio, roundingRule);
      const rawBatchTokens = extractRawSerialTokens(line.serialesTexto);
      const parsedBatchSerials = parseSerialNumbers(line.serialesTexto);
      const singleSerieClean = line.modelo.trim().toUpperCase();
      const serials =
        qty === 1
          ? singleSerieClean
            ? [singleSerieClean]
            : parsedBatchSerials.slice(0, 1)
          : parsedBatchSerials;

      if (!cleanCode || !cleanName) {
        onNotify({
          type: 'error',
          title: `Producto #${i + 1} incompleto`,
          message: 'El Código/SKU y Nombre completo son obligatorios.',
        });
        return;
      }
      if (qty <= 0) {
        onNotify({
          type: 'error',
          title: `Cantidad inválida en ${cleanCode}`,
          message: 'La cantidad ingresada debe ser mayor o igual a 1.',
        });
        return;
      }
      if (qty > 1 && rawBatchTokens.length !== parsedBatchSerials.length) {
        const seenToken = new Set<string>();
        const repeated = rawBatchTokens.find((sn) => {
          if (seenToken.has(sn)) return true;
          seenToken.add(sn);
          return false;
        });
        onNotify({
          type: 'error',
          title: `Serie repetida en ${cleanCode}`,
          message: `La serie "${repeated}" está duplicada dentro del mismo lote. Cada unidad debe tener un S/N único.`,
        });
        return;
      }
      if (qty > 1 && serials.length < qty) {
        onNotify({
          type: 'error',
          title: `Faltan series en ${cleanCode}`,
          message: `Ingresaste ${qty} unidades y solo hay ${serials.length} serie(s). Escanéalas, escríbelas en el campo de series o haz clic en "Generar ${qty} series".`,
        });
        return;
      }
      const isGiftLine = line.categoria === 'Regalos';
      if (!Number.isFinite(finalPrecio) || (isGiftLine ? finalPrecio < 0 : finalPrecio <= 0)) {
        onNotify({
          type: 'error',
          title: `Precio de venta inválido en ${cleanCode}`,
          message: isGiftLine
            ? 'Ingresa un Precio Venta S/ mayor o igual a 0.'
            : 'Ingresa un Costo Base USD o un Precio Venta S/ válido.',
        });
        return;
      }

      const matched =
        (line.existingProductId &&
          productos.find((p) => p.id === line.existingProductId && p.estado !== 'anulado')) ||
        productos.find((p) => p.cod_prod.toUpperCase() === cleanCode && p.estado !== 'anulado') ||
        null;

      if (!matched) {
        if (seenNewCodes.has(cleanCode)) {
          onNotify({
            type: 'warning',
            title: `Código duplicado (${cleanCode})`,
            message: 'Dos productos nuevos en el mismo comprobante tienen el mismo SKU.',
          });
          return;
        }
        seenNewCodes.add(cleanCode);
      }

      preparedLines.push({
        line: {
          ...line,
          modelo: serials[0] || singleSerieClean,
        },
        cleanCode,
        cleanName,
        qty,
        costoPen: calc.costoTotalPen,
        usdBase: calc.usdSinIgv,
        margin: parseFloat(line.margenPct) || 0,
        finalPrecio,
        serials,
        matchedProduct: matched,
      });
    }

    // Strict client-side uniqueness check across Kardex active inventory + across voucher lines
    const voucherSerialSeen = new Map<string, string>();
    for (const item of preparedLines) {
      for (const sn of item.serials) {
        const activeOwner = activeSerialOwnerMap.get(sn);
        if (activeOwner) {
          onNotify({
            type: 'error',
            title: 'Serie duplicada en Kardex',
            message: `La serie "${sn}" ya existe activa en el sistema (${activeOwner.cod_prod} · ${activeOwner.producto}). Corrige o elimina la serie duplicada antes de registrar.`,
          });
          return;
        }
        const prevProd = voucherSerialSeen.get(sn);
        if (prevProd) {
          onNotify({
            type: 'error',
            title: 'Serie repetida en el comprobante',
            message: `La serie "${sn}" aparece más de una vez en este ingreso (${prevProd} y ${item.cleanCode}). Cada serie debe ser única.`,
          });
          return;
        }
        voucherSerialSeen.set(sn, item.cleanCode);
      }
    }

    setSaving(true);
    try {
      await registerPurchaseInSupabase({
        proveedor: cleanProveedor,
        proveedor_ruc: cleanRuc,
        tipo_comprobante: tipoComprobante,
        serie_comprobante: cleanSerie,
        fecha_compra: fechaCompra,
        base_imponible: entrySummary.baseImponible,
        igv_monto: entrySummary.igvMonto,
        tipo_cambio: tipoCambio,
        usuario_id: currentUser.uid,
        usuario_nombre: currentUser.nombre,
        lines: preparedLines.map((item) => ({
          matchedProduct: item.matchedProduct,
          cleanCode: item.cleanCode,
          cleanName: item.cleanName,
          categoria: item.line.categoria || 'Otros',
          marca: item.line.marca.trim(),
          modelo: item.line.modelo.trim(),
          qty: item.qty,
          costoPen: item.costoPen,
          usdBase: item.usdBase,
          margin: item.margin,
          finalPrecio: item.finalPrecio,
          serials: item.serials,
        })),
      });

      onNotify({
        type: 'success',
        title: 'Ingreso registrado en Kardex',
        message: `${preparedLines.length} producto(s) de ${cleanProveedor} (${entrySummary.totalUnits} u. · ${formatPEN(entrySummary.totalPen)})`,
      });
      setEntryModalOpen(false);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al registrar ingreso',
        message: err instanceof Error ? err.message : 'Verifica la conexión con Supabase.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Void a supplier purchase voucher (Admin only) with atomic stock/serial reversal & full traceability
  const handleVoidCompra = async (compra: CompraDoc, reason: string) => {
    if (currentUser.rol !== 'admin' || compra.estado === 'anulada') return;
    const cleanReason = reason.trim() || 'Anulación administrativa de ingreso';
    setVoidingCompraId(compra.id);
    try {
      await annulPurchaseInSupabase(compra, productos, cleanReason, {
        uid: currentUser.uid,
        nombre: currentUser.nombre,
      });

      onNotify({
        type: 'warning',
        title: 'Ingreso anulado (con trazabilidad)',
        message: `El registro ${compra.serie_comprobante || compra.proveedor} permanece en el historial y su stock fue revertido.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo anular el ingreso',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setVoidingCompraId(null);
    }
  };

  // Single-product edit modal handlers
  const editCostCalc = useMemo(
    () => computeLinePricing(editCostoUsdBase, editMargenPct),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editCostoUsdBase, editMargenPct, tipoCambio, roundingRule]
  );

  const editParsedSerials = useMemo(
    () => parseSerialNumbers(editSerialesTexto),
    [editSerialesTexto]
  );

  const editSerialValidation = useMemo(() => {
    const rawTokens = extractRawSerialTokens(editSerialesTexto);
    const conflicts: SerialConflictInfo[] = [];
    const seen = new Set<string>();

    for (const sn of rawTokens) {
      if (seen.has(sn)) {
        if (!conflicts.some((c) => c.serial === sn && c.reason === 'same_line')) {
          conflicts.push({ serial: sn, reason: 'same_line' });
        }
        continue;
      }
      seen.add(sn);

      const owner = activeSerialOwnerMap.get(sn);
      if (owner && editingProduct && owner.id !== editingProduct.id) {
        conflicts.push({
          serial: sn,
          reason: 'kardex',
          ownerCode: owner.cod_prod,
          ownerName: owner.producto,
        });
      }
    }

    return {
      conflicts,
      hasConflicts: conflicts.length > 0,
    };
  }, [editSerialesTexto, activeSerialOwnerMap, editingProduct]);

  const openEditModal = (prod: ProductoDoc) => {
    setEditingProduct(prod);
    setEditCodProd(prod.cod_prod);
    setEditCategoria(prod.categoria || 'Otros');
    setEditMarca(prod.marca || '');
    setEditModelo(prod.modelo || '');
    setEditNombreProd(prod.producto);
    setEditStockActual(String(prod.stock_actual ?? 0));

    const derivedUsdBase =
      prod.costo_usd_base !== undefined
        ? prod.costo_usd_base
        : prod.costo_compra > 0
        ? prod.costo_compra / tipoCambio / 1.18
        : 0;
    setEditCostoUsdBase(derivedUsdBase > 0 ? derivedUsdBase.toFixed(2) : '');
    setEditMargenPct(
      String(
        prod.margen_ref !== undefined
          ? prod.margen_ref
          : prod.costo_compra > 0
          ? Math.max(0, Math.round(((prod.precio_venta - prod.costo_compra) / prod.costo_compra) * 100))
          : 25
      )
    );
    setEditPrecioVenta(String(prod.precio_venta ?? 0));
    setEditProveedor(prod.proveedor || '');
    setEditTipoComprobante(prod.tipo_comprobante || COMPROBANTE_TYPES[0]);
    setEditSerieComprobante(prod.serie_comprobante || '');
    setEditFechaCompra(prod.fecha_compra || new Date().toISOString().slice(0, 10));
    setEditSerialesTexto((prod.seriales || []).join('\n'));
    setEditEsRegalo(Boolean(prod.es_regalo || prod.categoria === 'Regalos'));
    setEditModalOpen(true);
  };

  const handleSaveEditedProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    const cleanCode = editCodProd.trim().toUpperCase();
    const cleanName = editNombreProd.trim();
    const stock = Number(editStockActual);
    const costoPen = Math.round(editCostCalc.costoTotalPen * 100) / 100;
    const isGiftProduct = editEsRegalo || editCategoria === 'Regalos';
    const parsedEditPrice = parseFloat(editPrecioVenta);
    const rawPrecio =
      Number.isFinite(parsedEditPrice) ? parsedEditPrice : isGiftProduct ? 0 : editCostCalc.precioReferencialPen;

    if (!cleanCode || !cleanName) {
      onNotify({ type: 'error', title: 'Datos incompletos', message: 'Código/SKU y nombre son obligatorios.' });
      return;
    }
    if (
      !Number.isFinite(stock) ||
      stock < 0 ||
      !Number.isFinite(rawPrecio) ||
      (isGiftProduct ? rawPrecio < 0 : rawPrecio <= 0)
    ) {
      onNotify({ type: 'error', title: 'Valores inválidos', message: 'Verifica stock y precio de venta.' });
      return;
    }

    if (editSerialValidation.hasConflicts) {
      const first = editSerialValidation.conflicts[0];
      onNotify({
        type: 'error',
        title: 'Serie duplicada detectada',
        message:
          first.reason === 'kardex'
            ? `La serie "${first.serial}" ya está activa en ${first.ownerCode} · ${first.ownerName}.`
            : `La serie "${first.serial}" está repetida en el listado. Cada S/N debe ser único.`,
      });
      return;
    }

    const finalPrecio = applyRoundingRule(rawPrecio, roundingRule);
    const prevPrice = Number(editingProduct.precio_venta) || 0;
    const prevCost = Number(editingProduct.costo_compra) || 0;
    const prevStock = Number(editingProduct.stock_actual) || 0;
    const priceChanged = Math.abs(finalPrecio - prevPrice) >= 0.005;
    const costChanged = Math.abs(costoPen - prevCost) >= 0.005;
    const stockChanged = stock !== prevStock;

    const changeParts: string[] = [];
    if (priceChanged) changeParts.push(`PV ${formatPEN(prevPrice)} → ${formatPEN(finalPrecio)}`);
    if (costChanged) changeParts.push(`Costo ${formatPEN(prevCost)} → ${formatPEN(costoPen)}`);
    if (stockChanged) changeParts.push(`Stock ${prevStock} → ${stock} u.`);
    if (cleanName !== editingProduct.producto) changeParts.push('Nombre actualizado');
    if (isGiftProduct !== Boolean(editingProduct.es_regalo)) {
      changeParts.push(isGiftProduct ? 'Marcado como Regalo' : 'Desmarcado como Regalo');
    }
    if (editParsedSerials.length !== (editingProduct.seriales?.length || 0)) {
      changeParts.push(`Series S/N: ${editParsedSerials.length}`);
    }

    const editAudit: ProductAuditEntry = {
      id: `aud-ed-${Date.now()}`,
      fecha: new Date().toISOString(),
      accion: priceChanged || costChanged ? 'edicion_precio' : 'edicion',
      autor_id: currentUser.uid,
      autor_nombre: currentUser.nombre,
      ...(priceChanged ? { precio_anterior: prevPrice, precio_nuevo: finalPrecio } : {}),
      ...(costChanged ? { costo_anterior: prevCost, costo_nuevo: costoPen } : {}),
      ...(stockChanged ? { stock_anterior: prevStock, stock_en_momento: stock } : { stock_en_momento: stock }),
      detalles:
        changeParts.length > 0
          ? changeParts.join(' · ')
          : `Edición de ficha de producto (${cleanCode})`,
    };
    const nextHistory = [editAudit, ...(editingProduct.historial_estados || [])];

    setSaving(true);
    try {
      await updateProductWithSerialsInSupabase(
        editingProduct.id,
        {
          cod_prod: cleanCode,
          codigo_barras: cleanCode,
          producto: cleanName,
          categoria: editCategoria,
          marca: editMarca.trim(),
          modelo: editModelo.trim(),
          stock_actual: stock,
          costo_compra: costoPen,
          costo_usd_base: editCostCalc.usdSinIgv,
          margen_ref: parseFloat(editMargenPct) || 0,
          precio_venta: finalPrecio,
          proveedor: editProveedor.trim(),
          tipo_comprobante: editTipoComprobante,
          serie_comprobante: editSerieComprobante.trim().toUpperCase(),
          fecha_compra: editFechaCompra,
          es_regalo: isGiftProduct,
          historial_estados: nextHistory,
        },
        editParsedSerials,
        {
          prevStock,
          nextStock: stock,
          actor: { uid: currentUser.uid, nombre: currentUser.nombre },
        }
      );
      onNotify({
        type: 'success',
        title: 'Producto actualizado',
        message: `${cleanName} · ${editParsedSerials.length} S/N registrados.`,
      });
      setEditModalOpen(false);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al actualizar producto',
        message: err instanceof Error ? err.message : 'Verifica la conexión con Supabase.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEstado = async (prod: ProductoDoc) => {
    if (prod.estado !== 'anulado') {
      // Never delete — open traceability modal to capture reason and preserve full history
      setVoidReason('');
      setVoidModalTarget({ type: 'producto', item: prod });
      return;
    }

    // Strict guard: prevent reactivating a product whose serials are now active on another product
    if (!isServiceProduct(prod) && (prod.seriales || []).length > 0) {
      for (const rawSn of prod.seriales || []) {
        const sn = rawSn.trim().toUpperCase();
        const owner = activeSerialOwnerMap.get(sn);
        if (owner && owner.id !== prod.id) {
          onNotify({
            type: 'error',
            title: 'No se puede reactivar: serie duplicada',
            message: `La serie "${sn}" de este producto ya se encuentra activa en ${owner.cod_prod} · ${owner.producto}. Edita las series antes de reactivar.`,
          });
          return;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const auditEntry: ProductAuditEntry = {
      id: `aud-${Date.now()}`,
      fecha: nowIso,
      accion: 'reactivado',
      autor_id: currentUser.uid,
      autor_nombre: currentUser.nombre,
      motivo: 'Reactivación manual en catálogo activo',
      stock_en_momento: Number(prod.stock_actual) || 0,
      detalles: `Producto reactivado con ${prod.stock_actual} u. en inventario.`,
    };
    const nextHistory = [auditEntry, ...(prod.historial_estados || [])];

    try {
      if (!isServiceProduct(prod) && (prod.seriales || []).length > 0) {
        await ensureUniqueActiveSerials(prod.seriales || [], prod.id);
      }
      const { error: updErr } = await supabase
        .from('productos')
        .update({
          estado: 'activo',
          historial_estados: nextHistory,
          updated_at: nowIso,
        })
        .eq('id', prod.id);
      if (updErr) throw updErr;
      onNotify({
        type: 'success',
        title: 'Producto reactivado',
        message: `${prod.cod_prod} · ${prod.producto} volvió al catálogo activo.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al reactivar producto',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    }
  };

  const handleConfirmVoidModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidModalTarget) return;
    const cleanReason = voidReason.trim();
    if (!cleanReason) {
      onNotify({
        type: 'warning',
        title: 'Motivo requerido',
        message: 'Indica el motivo de la anulación para conservar la trazabilidad.',
      });
      return;
    }

    setVoidSubmitting(true);
    try {
      if (voidModalTarget.type === 'compra') {
        await handleVoidCompra(voidModalTarget.item, cleanReason);
      } else {
        const prod = voidModalTarget.item;
        const nowIso = new Date().toISOString();
        const auditEntry: ProductAuditEntry = {
          id: `aud-${Date.now()}`,
          fecha: nowIso,
          accion: 'anulado',
          autor_id: currentUser.uid,
          autor_nombre: currentUser.nombre,
          motivo: cleanReason,
          stock_en_momento: Number(prod.stock_actual) || 0,
          detalles: `Anulado sin eliminar. Stock al anular: ${prod.stock_actual} u. · S/N: ${prod.seriales?.length || 0}`,
        };
        const nextHistory = [auditEntry, ...(prod.historial_estados || [])];

        const { error: updErr } = await supabase
          .from('productos')
          .update({
            estado: 'anulado',
            anulado_por: currentUser.nombre,
            anulado_fecha: nowIso,
            motivo_anulacion: cleanReason,
            historial_estados: nextHistory,
            updated_at: nowIso,
          })
          .eq('id', prod.id);
        if (updErr) throw updErr;
        onNotify({
          type: 'warning',
          title: 'Producto anulado (conservado en historial)',
          message: `${prod.cod_prod} · ${prod.producto} permanece consultable en la pestaña Anulados y en su Kardex.`,
        });
      }
      setVoidModalTarget(null);
      setVoidReason('');
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al anular',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setVoidSubmitting(false);
    }
  };

  // ---- Manual Kardex Movements (movimientos_kardex) helpers & handlers ----
  const physicalProductsForMov = useMemo(
    () => productos.filter((p) => p.estado !== 'anulado' && !isServiceProduct(p)),
    [productos]
  );

  const kardexBalanceStats = useMemo(() => {
    let totalEntradas = 0;
    let totalSalidas = 0;
    let ajustesNeto = 0;
    let activosCount = 0;
    for (const m of movimientosKardex) {
      if (m.estado === 'anulado') continue;
      activosCount += 1;
      const qty = Number(m.cantidad) || 0;
      if (m.tipo_movimiento === 'ENTRADA') totalEntradas += Math.abs(qty);
      else if (m.tipo_movimiento === 'SALIDA') totalSalidas += Math.abs(qty);
      else if (m.tipo_movimiento === 'AJUSTE') ajustesNeto += qty;
    }
    return {
      totalEntradas,
      totalSalidas,
      ajustesNeto,
      activosCount,
      totalRows: movimientosKardex.length,
    };
  }, [movimientosKardex]);

  const filteredMovimientos = useMemo(() => {
    const q = movSearch.trim().toLowerCase();
    return movimientosKardex.filter((m) => {
      if (movTypeFilter !== 'ALL' && m.tipo_movimiento !== movTypeFilter) return false;
      if (!q) return true;
      return (
        (m.producto_nombre || '').toLowerCase().includes(q) ||
        (m.cod_prod || '').toLowerCase().includes(q) ||
        (m.motivo || '').toLowerCase().includes(q) ||
        (m.referencia || '').toLowerCase().includes(q) ||
        (m.usuario_nombre || '').toLowerCase().includes(q)
      );
    });
  }, [movimientosKardex, movSearch, movTypeFilter]);

  const openNewMovementModal = (presetProduct?: ProductoDoc | null) => {
    const targetProd = presetProduct || physicalProductsForMov[0] || null;
    setEditingMovement(null);
    setMovProductId(targetProd?.id || '');
    setMovTipo('ENTRADA');
    setMovCantidad('1');
    setMovCostoUnitario(targetProd ? String(Number(targetProd.costo_compra) || 0) : '0');
    setMovMotivo('');
    setMovReferencia('');
    setMovSerialesTexto('');
    setMovModalOpen(true);
  };

  const openEditMovementModal = (mov: MovimientoKardexDoc) => {
    setEditingMovement(mov);
    setMovProductId(mov.producto_id);
    setMovTipo(mov.tipo_movimiento);
    setMovCantidad(String(mov.cantidad));
    setMovCostoUnitario(String(Number(mov.costo_unitario) || 0));
    setMovMotivo(mov.motivo || '');
    setMovReferencia(mov.referencia || '');
    setMovSerialesTexto((mov.seriales || []).join('\n'));
    setMovModalOpen(true);
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedQty = parseInt(movCantidad, 10);
    const parsedCost = parseFloat(movCostoUnitario);

    if (!editingMovement && !movProductId) {
      onNotify({
        type: 'warning',
        title: 'Selecciona un producto',
        message: 'Debes elegir un producto físico del inventario.',
      });
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty === 0) {
      onNotify({
        type: 'error',
        title: 'Cantidad inválida',
        message:
          movTipo === 'AJUSTE'
            ? 'Para ajustes ingresa un número entero positivo (+N) o negativo (-N) distinto de 0.'
            : 'Ingresa una cantidad mayor a 0.',
      });
      return;
    }
    if (movTipo !== 'AJUSTE' && parsedQty < 0) {
      onNotify({
        type: 'error',
        title: 'Cantidad positiva requerida',
        message: 'Para Entradas y Salidas ingresa una cantidad mayor a 0.',
      });
      return;
    }
    if (!movMotivo.trim()) {
      onNotify({
        type: 'warning',
        title: 'Motivo requerido',
        message: 'Describe brevemente el motivo del movimiento de Kardex.',
      });
      return;
    }

    setSavingMovement(true);
    try {
      if (editingMovement) {
        const res = await updateKardexMovementInSupabase(editingMovement.id, {
          tipo_movimiento: movTipo,
          cantidad: parsedQty,
          costo_unitario: Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : 0,
          motivo: movMotivo.trim(),
          referencia: movReferencia.trim(),
        });
        onNotify({
          type: 'success',
          title: 'Movimiento actualizado',
          message: `Stock recalculado atómicamente a ${res.saldo_resultante} u.`,
        });
      } else {
        const parsedSerials = parseSerialNumbers(movSerialesTexto);
        const res = await createKardexMovementInSupabase({
          producto_id: movProductId,
          tipo_movimiento: movTipo,
          motivo: movMotivo.trim(),
          cantidad: parsedQty,
          costo_unitario: Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : undefined,
          referencia: movReferencia.trim(),
          seriales: parsedSerials,
          usuario_id: currentUser.uid,
          usuario_nombre: currentUser.nombre,
        });
        onNotify({
          type: 'success',
          title: `Movimiento ${movTipo} registrado`,
          message: `Saldo resultante actualizado a ${res.saldo_resultante} u. en tiempo real.`,
        });
      }
      setMovModalOpen(false);
      setEditingMovement(null);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error en movimiento Kardex',
        message: err instanceof Error ? err.message : 'No se pudo guardar el movimiento.',
      });
    } finally {
      setSavingMovement(false);
    }
  };

  const handleAnnulMovement = async (mov: MovimientoKardexDoc) => {
    if (mov.estado === 'anulado') return;
    setAnnullingMovementId(mov.id);
    try {
      const res = await annulKardexMovementInSupabase(mov.id, {
        uid: currentUser.uid,
        nombre: currentUser.nombre,
      });
      onNotify({
        type: 'warning',
        title: 'Movimiento Kardex anulado',
        message: `El stock del producto fue revertido atómicamente a ${res.saldo_resultante} u.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo anular el movimiento',
        message: err instanceof Error ? err.message : 'Error al revertir stock en Supabase.',
      });
    } finally {
      setAnnullingMovementId(null);
    }
  };

  const handleDeleteMovement = async (mov: MovimientoKardexDoc) => {
    if (currentUser.rol !== 'admin') return;
    setDeletingMovementId(mov.id);
    try {
      const res = await deleteKardexMovementInSupabase(mov.id);
      onNotify({
        type: 'success',
        title: 'Movimiento Kardex eliminado',
        message: `Registro eliminado en Supabase. Stock recalculado atómicamente a ${res.saldo_resultante} u.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo eliminar el movimiento',
        message: err instanceof Error ? err.message : 'Error al eliminar movimiento en Supabase.',
      });
    } finally {
      setDeletingMovementId(null);
    }
  };

  const handleDeleteProduct = async (prod: ProductoDoc) => {
    if (currentUser.rol !== 'admin' || prod.estado !== 'anulado') return;
    setDeletingProductId(prod.id);
    try {
      await deleteProductInSupabase(prod.id);
      onNotify({
        type: 'success',
        title: 'Producto eliminado de Supabase',
        message: `${prod.cod_prod} · ${prod.producto} fue eliminado permanentemente.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo eliminar el producto',
        message: err instanceof Error ? err.message : 'Verifica si tiene ventas vinculadas.',
      });
    } finally {
      setDeletingProductId(null);
    }
  };

  const totalAuditEventsCount = useMemo(() => {
    let count = 0;
    for (const p of productos) {
      count += p.historial_estados?.length || 0;
    }
    if (count === 0) {
      // Estimate from legacy compras + ventas items if productos haven't accumulated historial_estados yet
      for (const c of compras) count += c.items?.length || 0;
      for (const v of ventas) count += v.items?.length || 0;
    }
    return count;
  }, [productos, compras, ventas]);

  const roundingLabel =
    roundingRule === 'ceil'
      ? 'Entero superior'
      : roundingRule === 'multiple5'
      ? 'Múltiplo de 5'
      : 'Sin redondeo (2 dec.)';

  const hasActiveStockFilters =
    search.trim().length > 0 || categoryFilter !== 'ALL' || filter !== 'activo';

  return (
    <div className="view-enter space-y-5">
      {/* Top 4-Column KPI Strip (Clean Single-Elevation Cards, Tabular Numerals, Zero Pill Clutter) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-5 border border-neutral-200/90 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500">Valorizado de Inventario</p>
            <span className="text-[11px] font-mono-num tabular-nums font-semibold text-neutral-500">
              TC S/ {tipoCambio.toFixed(3)}
            </span>
          </div>
          <p className="font-display text-2xl font-extrabold text-[#1c1917] font-mono-num tabular-nums mt-2 tracking-tight">
            {formatPEN(stats.valuation)}
          </p>
          <p className="text-xs text-emerald-700 font-semibold font-mono-num tabular-nums mt-1.5">
            ≈ {formatUSD(stats.valuation, tipoCambio)} USD en stock activo
          </p>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-neutral-200/90 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500">Catálogo Activo</p>
            <Package className="w-4 h-4 text-neutral-400 shrink-0" />
          </div>
          <p className="font-display text-2xl font-extrabold text-[#1c1917] font-mono-num tabular-nums mt-2 tracking-tight">
            {stats.activeCount}
          </p>
          <p className="text-xs text-neutral-500 mt-1.5 font-mono-num tabular-nums">
            {stats.totalUnits.toLocaleString('es-PE')} unidades físicas en almacén
          </p>
        </div>

        <div
          className={`rounded-2xl p-5 border shadow-2xs flex flex-col justify-between transition-colors ${
            alertsEnabled && stats.lowStock > 0
              ? 'bg-amber-50/75 border-amber-200'
              : 'bg-white border-neutral-200/90'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p
              className={`text-xs font-semibold ${
                alertsEnabled && stats.lowStock > 0 ? 'text-amber-900' : 'text-neutral-500'
              }`}
            >
              Stock Bajo (≤ {lowStockThreshold})
            </p>
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                alertsEnabled && stats.lowStock > 0 ? 'text-amber-600' : 'text-neutral-400'
              }`}
            />
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <p
              className={`font-display text-2xl font-extrabold font-mono-num tabular-nums tracking-tight ${
                alertsEnabled && stats.lowStock > 0 ? 'text-amber-950' : 'text-[#1c1917]'
              }`}
            >
              {stats.lowStock}
            </p>
            <span className="text-xs text-neutral-500 font-medium">
              {alertsEnabled ? `${stats.critical2} críticos (≤ 2)` : 'Alertas silenciadas'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSubTab('stock');
              setFilter('low');
            }}
            className={`text-left text-xs font-semibold mt-1.5 hover:underline cursor-pointer ${
              alertsEnabled && stats.lowStock > 0 ? 'text-amber-900' : 'text-neutral-600'
            }`}
          >
            Filtrar productos con stock bajo →
          </button>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-neutral-200/90 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500">Movimientos Kardex</p>
            <History className="w-4 h-4 text-neutral-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <p className="font-display text-2xl font-extrabold text-[#1c1917] font-mono-num tabular-nums tracking-tight">
              {totalAuditEventsCount}
            </p>
            <span className="text-xs text-neutral-500 font-medium font-mono-num tabular-nums">
              {compras.length} {compras.length === 1 ? 'ingreso' : 'ingresos'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('bitacora')}
            className="text-left text-xs font-semibold text-neutral-600 hover:text-[#1c1917] hover:underline mt-1.5 cursor-pointer"
          >
            Abrir bitácora cronológica →
          </button>
        </div>
      </div>

      {/* Main Unified Kardex Workspace */}
      <div className="bg-white rounded-3xl border border-neutral-200/90 shadow-2xs overflow-hidden">
        {/* Workspace Header: Navigation Tabs & Primary Actions */}
        <div className="px-5 md:px-6 pt-5 pb-4 border-b border-neutral-200/80 flex flex-col xl:flex-row xl:items-center justify-between gap-4 bg-[#fcfcfb]">
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#f3f2ef] border border-neutral-200/80">
            <button
              type="button"
              onClick={() => setSubTab('stock')}
              title="Ver todos los productos activos, stock actual, precios y series"
              className={`h-10 px-4 rounded-lg text-xs sm:text-[13px] font-bold transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                subTab === 'stock'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:bg-white hover:text-[#1c1917]'
              }`}
            >
              <Package className="w-4 h-4 shrink-0" />
              <span>Catálogo y Stock</span>
              <span
                className={`font-mono-num tabular-nums text-[11px] font-bold ${
                  subTab === 'stock' ? 'text-neutral-300' : 'text-neutral-400'
                }`}
              >
                {stats.activeCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('ingresos')}
              title="Ver comprobantes y compras ingresadas de proveedores"
              className={`h-10 px-4 rounded-lg text-xs sm:text-[13px] font-bold transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                subTab === 'ingresos'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:bg-white hover:text-[#1c1917]'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Ingresos de Proveedores</span>
              <span
                className={`font-mono-num tabular-nums text-[11px] font-bold ${
                  subTab === 'ingresos' ? 'text-neutral-300' : 'text-neutral-400'
                }`}
              >
                {compras.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('movimientos')}
              title="Crear, editar o anular movimientos manuales (Entrada, Salida, Ajuste) en tiempo real"
              className={`h-10 px-4 rounded-lg text-xs sm:text-[13px] font-bold transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                subTab === 'movimientos'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:bg-white hover:text-[#1c1917]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>Movimientos Kardex</span>
              <span
                className={`font-mono-num tabular-nums text-[11px] font-bold ${
                  subTab === 'movimientos' ? 'text-neutral-300' : 'text-neutral-400'
                }`}
              >
                {movimientosKardex.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('bitacora')}
              title="Bitácora cronológica inmutable de entradas, salidas, precios y anulaciones"
              className={`h-10 px-4 rounded-lg text-xs sm:text-[13px] font-bold transition-colors cursor-pointer inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                subTab === 'bitacora'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:bg-white hover:text-[#1c1917]'
              }`}
            >
              <History className="w-4 h-4 shrink-0" />
              <span>Bitácora de Eventos</span>
              <span
                className={`font-mono-num tabular-nums text-[11px] font-bold ${
                  subTab === 'bitacora' ? 'text-neutral-300' : 'text-neutral-400'
                }`}
              >
                {totalAuditEventsCount}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start xl:self-auto shrink-0">
            {subTab === 'stock' && (
              <>
                <button
                  type="button"
                  disabled={filteredProducts.length === 0}
                  onClick={() => handleExportProductsReport('xlsx')}
                  title="Exportar Reporte de Productos y Stock a Excel (.xlsx)"
                  className="h-10 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Stock Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportAllKardexMovements('xlsx')}
                  title="Descargar todos los movimientos del Kardex en Excel (.xlsx)"
                  className="h-10 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#1c1917]" />
                  <span>Kardex Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportAllKardexMovements('pdf')}
                  title="Descargar reporte detallado en PDF de todos los movimientos del Kardex"
                  className="h-10 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-red-700" />
                  <span>Kardex PDF</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => openSupplierEntryModal(null)}
              className="h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-2xs"
            >
              <PackagePlus className="w-4 h-4 shrink-0" />
              <span>Ingresar Productos / Compra</span>
            </button>
          </div>
        </div>

        <div className="p-5 md:p-6">
        {subTab === 'stock' && (
          <>
            {/* Unified Search, Category & Status Filter Toolbar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-[230px] max-w-md">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por código, producto, marca, modelo o serie S/N..."
                    className="h-10 w-full pl-10 pr-9 rounded-xl bg-[#f7f6f4] focus:bg-white border border-neutral-200 text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      title="Limpiar búsqueda"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-10 px-3 rounded-xl bg-[#f7f6f4] focus:bg-white border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                >
                  <option value="ALL">Todas las categorías</option>
                  {HARDWARE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#f3f2ef] border border-neutral-200/80 rounded-xl">
                  {(
                    [
                      { id: 'activo', label: 'Activos' },
                      { id: 'servicio', label: 'Servicios' },
                      { id: 'low', label: `Stock bajo ≤ ${lowStockThreshold}` },
                      {
                        id: 'anulado',
                        label:
                          stats.voidedCount > 0 ? `Anulados (${stats.voidedCount})` : 'Anulados',
                      },
                      { id: 'all', label: 'Todos' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilter(t.id)}
                      className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        filter === t.id
                          ? 'bg-white text-[#1c1917] shadow-2xs'
                          : 'text-neutral-600 hover:text-[#1c1917]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between lg:justify-end gap-3 text-xs text-neutral-500 shrink-0">
                <span className="font-mono-num tabular-nums">
                  Mostrando <strong className="text-[#1c1917]">{filteredProducts.length}</strong> de{' '}
                  {productos.length}
                </span>
                {hasActiveStockFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setCategoryFilter('ALL');
                      setFilter('activo');
                    }}
                    className="text-xs font-semibold text-[#1c1917] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="py-14 px-6 text-center rounded-2xl border border-dashed border-neutral-200 bg-[#faf9f7]">
                <Package className="w-8 h-8 text-neutral-300 mx-auto mb-2.5" />
                <p className="text-sm font-bold text-[#1c1917]">
                  No se encontraron productos con estos filtros
                </p>
                <p className="text-xs text-neutral-500 mt-1 mb-4 max-w-md mx-auto">
                  Los ingresos de mercadería y nuevos productos se registran exclusivamente desde Kardex con trazabilidad y números de serie únicos (S/N).
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {hasActiveStockFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setCategoryFilter('ALL');
                        setFilter('activo');
                      }}
                      className="h-9 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-semibold cursor-pointer"
                    >
                      Ver catálogo activo
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openSupplierEntryModal(null)}
                    className="h-9 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <PackagePlus className="w-3.5 h-3.5" />
                    <span>Ingresar Productos / Compra</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#faf9f7] border-b border-neutral-200/80 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                      <th className="py-3 pl-4 pr-3">SKU / Categoría</th>
                      <th className="py-3 pr-3">Producto / Especificación</th>
                      <th className="py-3 pr-3 text-right">Stock</th>
                      <th className="py-3 pr-3 text-center">Series S/N</th>
                      <th className="py-3 pr-3 text-right">Costo S/</th>
                      <th className="py-3 pr-3 text-right">Venta S/</th>
                      <th className="py-3 pr-3 text-right hidden lg:table-cell">Ref. USD</th>
                      <th className="py-3 pr-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs bg-white">
                    {filteredProducts.map((prod) => {
                      const isSrv = isServiceProduct(prod);
                      const isCrit =
                        !isSrv && prod.estado !== 'anulado' && Number(prod.stock_actual) <= 2;
                      const isLow =
                        !isSrv &&
                        prod.estado !== 'anulado' &&
                        Number(prod.stock_actual) <= lowStockThreshold;
                      const isAnulado = prod.estado === 'anulado';
                      const serialCount = prod.seriales?.length || 0;
                      const rel = productRelations.get(prod.cod_prod);
                      const quotedPending = rel?.quotedPending || 0;
                      const soldUnits = rel?.sold || 0;
                      const realMargin =
                        prod.costo_compra > 0
                          ? ((prod.precio_venta - prod.costo_compra) / prod.costo_compra) * 100
                          : 0;
                      return (
                        <tr
                          key={prod.id}
                          className={`hover:bg-[#faf9f7] transition-colors ${
                            isAnulado ? 'opacity-55' : ''
                          }`}
                        >
                          <td className="py-3.5 pl-4 pr-3 whitespace-nowrap align-middle">
                            <p className="font-mono-num tabular-nums font-bold text-[#1c1917]">
                              {prod.cod_prod}
                            </p>
                            <p className="text-[11px] text-neutral-500 mt-0.5 flex items-center gap-1">
                              <span>{isSrv ? 'Servicios Técnicos' : prod.categoria || 'Otros'}</span>
                              {!isSrv && (prod.es_regalo || prod.categoria === 'Regalos') && (
                                <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
                                  · <Gift className="w-3 h-3" /> Regalo
                                </span>
                              )}
                            </p>
                          </td>
                          <td className="py-3.5 pr-3 align-middle">
                            <button
                              type="button"
                              onClick={() => setKardexProduct(prod)}
                              className="text-left font-semibold text-[#1c1917] hover:underline max-w-[300px] truncate block cursor-pointer"
                              title={`Ver Kardex completo de ${prod.producto}`}
                            >
                              {prod.producto}
                            </button>
                            <p className="text-[11px] text-neutral-500 truncate max-w-[300px] mt-0.5">
                              {isSrv ? 'Servicio Técnico' : prod.marca || 'Sin marca'}
                              {prod.modelo ? ` · ${isSrv ? prod.modelo : prod.modelo}` : ''}
                              {prod.proveedor ? ` · ${prod.proveedor}` : ''}
                              {soldUnits > 0 ? ` · ${soldUnits} vend.` : ''}
                            </p>
                            {isAnulado && (
                              <p className="text-[11px] font-semibold text-red-700 mt-0.5 max-w-[320px] truncate">
                                Anulado
                                {prod.anulado_por ? ` por ${prod.anulado_por}` : ''}
                                {prod.anulado_fecha
                                  ? ` (${formatDateTime(new Date(prod.anulado_fecha))})`
                                  : ''}
                                {prod.motivo_anulacion ? ` · ${prod.motivo_anulacion}` : ''}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 pr-3 text-right whitespace-nowrap align-middle">
                            <div className="inline-flex flex-col items-end">
                              {isSrv ? (
                                <span className="inline-flex items-center gap-1 text-neutral-600 font-semibold text-[11px]">
                                  <Wrench className="w-3.5 h-3.5 text-neutral-400" />
                                  Servicio
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 font-mono-num tabular-nums text-sm font-extrabold ${
                                    isAnulado
                                      ? 'text-neutral-400'
                                      : isCrit
                                      ? 'text-red-700'
                                      : isLow
                                      ? 'text-amber-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {isLow && !isAnulado && <AlertTriangle className="w-3.5 h-3.5" />}
                                  {prod.stock_actual}
                                </span>
                              )}
                              {quotedPending > 0 && !isAnulado && (
                                <span
                                  title={`${quotedPending} u. en cotizaciones pendientes`}
                                  className="text-[10px] font-mono-num tabular-nums font-semibold text-amber-700 mt-0.5"
                                >
                                  {quotedPending} cotiz.
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 pr-3 text-center whitespace-nowrap align-middle">
                            {isSrv ? (
                              <span className="text-[11px] text-neutral-400">—</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setKardexProduct(prod)}
                                title="Ver detalle de series registradas"
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg font-mono-num tabular-nums text-xs font-semibold cursor-pointer transition-colors ${
                                  serialCount > 0
                                    ? 'text-emerald-700 hover:bg-emerald-50'
                                    : 'text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100'
                                }`}
                              >
                                <Hash className="w-3 h-3" />
                                <span>{serialCount}</span>
                              </button>
                            )}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono-num tabular-nums text-neutral-600 whitespace-nowrap align-middle">
                            {formatPEN(prod.costo_compra)}
                          </td>
                          <td className="py-3.5 pr-3 text-right whitespace-nowrap align-middle">
                            <p className="font-mono-num tabular-nums font-bold text-[#1c1917]">
                              {formatPEN(prod.precio_venta)}
                            </p>
                            {prod.costo_compra > 0 && (
                              <p className="text-[10px] font-mono-num tabular-nums font-semibold text-emerald-700">
                                +{realMargin.toFixed(0)}%
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono-num tabular-nums text-neutral-600 font-medium whitespace-nowrap hidden lg:table-cell align-middle">
                            {formatUSD(prod.precio_venta, tipoCambio)}
                          </td>
                          <td className="py-3.5 pr-4 text-right whitespace-nowrap align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setKardexProduct(prod)}
                                title="Abrir Kardex ampliado: stock, series S/N y Bitácora de Eventos"
                                className="h-8 px-3 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <History className="w-3.5 h-3.5" />
                                <span>Kardex</span>
                              </button>
                              {!isAnulado && !isSrv && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openBarcodeModal(prod)}
                                    title="Imprimir código de barras o descargar PNG listo para imprimir"
                                    className="h-8 px-2.5 rounded-lg bg-white hover:bg-neutral-100 text-[#1c1917] border border-neutral-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <Barcode className="w-3.5 h-3.5" />
                                    <span>Código</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openSupplierEntryModal(prod)}
                                    title="Registrar nuevo ingreso de stock o compra de proveedor para este producto"
                                    className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                      isLow
                                        ? 'bg-amber-100 border-amber-300 text-amber-950 hover:bg-amber-200'
                                        : 'bg-amber-50/80 border-amber-200 text-amber-900 hover:bg-amber-100'
                                    }`}
                                  >
                                    <PackagePlus className="w-3.5 h-3.5" />
                                    <span>Ingresar</span>
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(prod)}
                                title="Editar datos, costos, precio de venta o series del producto"
                                className="h-8 px-2.5 rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Editar</span>
                              </button>
                              {(currentUser.rol === 'admin' || !isAnulado) && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleEstado(prod)}
                                  title={
                                    isAnulado
                                      ? 'Reactivar este producto para volver a venderlo'
                                      : 'Anular / desactivar este producto del catálogo activo'
                                  }
                                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                                    isAnulado
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                      : 'bg-white border-red-200 text-red-700 hover:bg-red-50'
                                  }`}
                                >
                                  {isAnulado ? (
                                    <>
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>Activar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Ban className="w-3.5 h-3.5" />
                                      <span>Anular</span>
                                    </>
                                  )}
                                </button>
                              )}
                              {isAnulado && currentUser.rol === 'admin' && (
                                <button
                                  type="button"
                                  disabled={deletingProductId === prod.id}
                                  onClick={() => handleDeleteProduct(prod)}
                                  title="Eliminar producto anulado permanentemente de Supabase (Solo Admin)"
                                  className="h-8 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                                >
                                  {deletingProductId === prod.id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>Eliminar</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* TAB 2: INGRESOS DE PROVEEDORES (MULTI-PRODUCT VOUCHER HISTORY) */}
        {subTab === 'ingresos' && (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ingresosSearch}
                    onChange={(e) => setIngresosSearch(e.target.value)}
                    placeholder="Buscar proveedor, RUC, comprobante, producto, S/N o motivo..."
                    className="h-10 w-full pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-full">
                  {(
                    [
                      { id: 'all', label: `Todos (${compras.length})` },
                      {
                        id: 'completada',
                        label: `Ingresados (${compras.length - voidedComprasCount})`,
                      },
                      {
                        id: 'anulada',
                        label: `Anulados (${voidedComprasCount})`,
                      },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setIngresosFilter(t.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        ingresosFilter === t.id
                          ? 'bg-white text-[#1c1917] shadow-xs'
                          : 'text-neutral-500 hover:text-[#1c1917]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-neutral-500">
                Los ingresos anulados se conservan en el historial para trazabilidad completa.
              </p>
            </div>

            {filteredCompras.length === 0 ? (
              <div className="py-14 text-center">
                <p className="text-sm font-semibold text-neutral-700">
                  No hay ingresos de proveedores registrados
                </p>
                <p className="text-xs text-neutral-500 mt-1 mb-4">
                  Usa "Ingresar Productos / Compra" para registrar una factura o guía con uno o varios productos.
                </p>
                <button
                  type="button"
                  onClick={() => openSupplierEntryModal(null)}
                  className="px-4 py-2 rounded-full bg-[#1c1917] text-white text-xs font-semibold cursor-pointer"
                >
                  Registrar primer ingreso
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredCompras.map((c) => {
                  const isAnulada = c.estado === 'anulada';
                  const totalUnits = (c.items || []).reduce(
                    (acc, it) => acc + (Number(it.cantidad) || 0),
                    0
                  );
                  return (
                    <div
                      key={c.id}
                      className={`rounded-2xl border p-4 transition-colors ${
                        isAnulada
                          ? 'bg-red-50/30 border-red-200/80'
                          : 'bg-[#faf9f7] border-neutral-200/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-neutral-200/70">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1.5 font-display text-sm font-bold text-[#1c1917]">
                              <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                              {c.proveedor || 'Proveedor General'}
                            </span>
                            {c.proveedor_ruc && (
                              <span className="text-[11px] font-mono-num px-2 py-0.5 rounded-full bg-white border border-neutral-200 text-neutral-600">
                                RUC {c.proveedor_ruc}
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                                isAnulada
                                  ? 'bg-red-100 text-red-800 border border-red-200'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {isAnulada ? 'Anulado (en historial)' : 'Ingresado'}
                            </span>
                          </div>
                          <p className="text-[11px] text-neutral-500 mt-1">
                            {c.tipo_comprobante || 'Comprobante'}
                            {c.serie_comprobante ? ` · ${c.serie_comprobante}` : ''}
                            {c.fecha_comprobante ? ` · Emisión: ${c.fecha_comprobante}` : ''}
                            {' · '}Registrado: {formatDateTime(c.fecha)}
                          </p>
                          {isAnulada && (
                            <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] text-red-800">
                              <History className="w-3.5 h-3.5 text-red-600 shrink-0" />
                              <span>
                                <strong>Trazabilidad de anulación:</strong> Anulado
                                {c.anulado_por ? ` por ${c.anulado_por}` : ''}
                                {c.anulado_fecha
                                  ? ` el ${formatDateTime(new Date(c.anulado_fecha))}`
                                  : ''}
                                {c.motivo_anulacion ? ` · Motivo: ${c.motivo_anulacion}` : ''}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p
                              className={`font-mono-num text-sm font-extrabold ${
                                isAnulada ? 'line-through text-neutral-400' : 'text-[#1c1917]'
                              }`}
                            >
                              {formatPEN(c.total)}
                            </p>
                            <p className="text-[10px] font-mono-num text-neutral-500">
                              {(c.items || []).length} prod. · {totalUnits} u. ·{' '}
                              {formatUSD(c.total, c.tipo_cambio || tipoCambio)}
                            </p>
                          </div>
                          {currentUser.rol === 'admin' && !isAnulada && (
                            <button
                              type="button"
                              disabled={voidingCompraId === c.id}
                              onClick={() => {
                                setVoidReason('');
                                setVoidModalTarget({ type: 'compra', item: c });
                              }}
                              title="Anular ingreso, revertir stock y conservar en historial"
                              className="h-8 px-3 rounded-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {voidingCompraId === c.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                              Anular
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Products in this supplier voucher */}
                      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
                        {(c.items || []).map((it, idx) => (
                          <div
                            key={`${c.id}-${it.cod_prod}-${idx}`}
                            className="rounded-xl bg-white border border-neutral-200/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#1c1917] truncate">
                                <span className="font-mono-num text-emerald-700 mr-1.5">
                                  {it.cod_prod}
                                </span>
                                {it.producto}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-neutral-500 mt-0.5">
                                <span className="font-mono-num">
                                  Cant: <strong className="text-[#1c1917]">{it.cantidad}</strong>
                                </span>
                                <span className="font-mono-num">
                                  Costo u.: {formatPEN(it.costo_unitario)}
                                </span>
                                {it.seriales_ingresados && it.seriales_ingresados.length > 0 && (
                                  <span className="font-mono-num text-emerald-700 font-semibold">
                                    {it.seriales_ingresados.length} S/N
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="font-mono-num font-bold text-[#1c1917] shrink-0">
                              {formatPEN((Number(it.costo_unitario) || 0) * (Number(it.cantidad) || 0))}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subTab === 'movimientos' && (
          <div className="space-y-5">
            {/* Tarjetas de balance en tiempo real (actualizadas vía Supabase Realtime) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-500">Total Entradas</span>
                  <ArrowDownCircle className="w-4 h-4 text-emerald-600" />
                </div>
                <p className="font-mono-num tabular-nums text-2xl font-extrabold text-emerald-700 mt-1.5">
                  +{kardexBalanceStats.totalEntradas}
                  <span className="text-xs font-semibold text-neutral-500 ml-1">u.</span>
                </p>
              </div>
              <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-500">Total Salidas</span>
                  <ArrowUpCircle className="w-4 h-4 text-red-600" />
                </div>
                <p className="font-mono-num tabular-nums text-2xl font-extrabold text-red-700 mt-1.5">
                  -{kardexBalanceStats.totalSalidas}
                  <span className="text-xs font-semibold text-neutral-500 ml-1">u.</span>
                </p>
              </div>
              <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-500">Ajustes Netos</span>
                  <SlidersHorizontal className="w-4 h-4 text-amber-600" />
                </div>
                <p className="font-mono-num tabular-nums text-2xl font-extrabold text-[#1c1917] mt-1.5">
                  {kardexBalanceStats.ajustesNeto >= 0 ? '+' : ''}
                  {kardexBalanceStats.ajustesNeto}
                  <span className="text-xs font-semibold text-neutral-500 ml-1">u.</span>
                </p>
              </div>
              <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-500">Asientos Activos</span>
                  <History className="w-4 h-4 text-neutral-500" />
                </div>
                <p className="font-mono-num tabular-nums text-2xl font-extrabold text-[#1c1917] mt-1.5">
                  {kardexBalanceStats.activosCount}
                  <span className="text-xs font-semibold text-neutral-500 ml-1">
                    / {kardexBalanceStats.totalRows}
                  </span>
                </p>
              </div>
            </div>

            {/* Barra de filtros + botón Nuevo Movimiento */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={movSearch}
                    onChange={(e) => setMovSearch(e.target.value)}
                    placeholder="Buscar por producto, SKU, motivo o referencia..."
                    className="w-full h-10 pl-9 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>
                <div className="inline-flex p-1 rounded-xl bg-[#f3f2ef] border border-neutral-200/80">
                  {(['ALL', 'ENTRADA', 'SALIDA', 'AJUSTE'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setMovTypeFilter(t)}
                      className={`h-8 px-3 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                        movTypeFilter === t
                          ? 'bg-white text-[#1c1917] shadow-2xs'
                          : 'text-neutral-500 hover:text-[#1c1917]'
                      }`}
                    >
                      {t === 'ALL' ? 'Todos' : t}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                disabled={physicalProductsForMov.length === 0}
                onClick={() => openNewMovementModal(null)}
                className="h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-45 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Nuevo Movimiento Manual</span>
              </button>
            </div>

            {/* Tabla de movimientos_kardex */}
            {filteredMovimientos.length === 0 ? (
              <div className="py-14 text-center rounded-2xl border border-dashed border-neutral-200 bg-[#faf9f7]">
                <p className="text-sm font-semibold text-neutral-700">
                  No hay movimientos registrados en Kardex
                </p>
                <p className="text-xs text-neutral-500 mt-1 mb-4">
                  Las compras, ventas y ajustes manuales aparecerán aquí al instante vía Supabase Realtime.
                </p>
                {physicalProductsForMov.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openNewMovementModal(null)}
                    className="h-9 px-4 rounded-xl bg-[#2c2825] text-white text-xs font-semibold cursor-pointer"
                  >
                    Registrar primer movimiento
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f7f6f4] border-b border-neutral-200/80 text-[11px] font-bold text-neutral-500 uppercase tracking-wider">
                      <th className="py-3 px-4">Fecha</th>
                      <th className="py-3 px-4">Producto</th>
                      <th className="py-3 px-3">Tipo</th>
                      <th className="py-3 px-4">Motivo / Referencia</th>
                      <th className="py-3 px-3 text-right">Cantidad</th>
                      <th className="py-3 px-3 text-right">Costo Unit.</th>
                      <th className="py-3 px-3 text-right">Saldo</th>
                      <th className="py-3 px-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {filteredMovimientos.map((m) => {
                      const isAnulado = m.estado === 'anulado';
                      const isEntrada = m.tipo_movimiento === 'ENTRADA';
                      const isSalida = m.tipo_movimiento === 'SALIDA';
                      return (
                        <tr
                          key={m.id}
                          className={isAnulado ? 'bg-red-50/35 text-neutral-400' : 'hover:bg-[#faf9f7]'}
                        >
                          <td className="py-3 px-4 font-mono-num whitespace-nowrap text-[11px] text-neutral-600">
                            {formatDateTime(m.fecha)}
                          </td>
                          <td className="py-3 px-4 min-w-[200px]">
                            <p className={`font-semibold ${isAnulado ? 'line-through' : 'text-[#1c1917]'}`}>
                              {m.producto_nombre || 'Producto'}
                            </p>
                            <p className="text-[11px] font-mono-num text-neutral-500">
                              {m.cod_prod || m.producto_id.slice(0, 8)}
                              {m.usuario_nombre ? ` · ${m.usuario_nombre}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                isAnulado
                                  ? 'bg-neutral-100 text-neutral-500 border-neutral-200'
                                  : isEntrada
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : isSalida
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                            >
                              {isAnulado ? 'ANULADO' : m.tipo_movimiento}
                            </span>
                          </td>
                          <td className="py-3 px-4 max-w-[260px]">
                            <p className="text-neutral-700 truncate" title={m.motivo}>
                              {m.motivo}
                            </p>
                            {m.referencia && (
                              <p className="text-[11px] text-neutral-400 truncate" title={m.referencia}>
                                Ref: {m.referencia}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num tabular-nums font-bold whitespace-nowrap">
                            <span
                              className={
                                isAnulado
                                  ? 'line-through text-neutral-400'
                                  : isEntrada
                                  ? 'text-emerald-700'
                                  : isSalida
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }
                            >
                              {isEntrada ? '+' : isSalida ? '-' : m.cantidad >= 0 ? '+' : ''}
                              {Math.abs(Number(m.cantidad) || 0)}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num tabular-nums whitespace-nowrap text-neutral-700">
                            {formatPEN(Number(m.costo_unitario) || 0)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num tabular-nums font-extrabold text-[#1c1917] whitespace-nowrap">
                            {m.saldo_resultante}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {!isAnulado ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditMovementModal(m)}
                                  title="Editar movimiento y recalcular stock atómicamente"
                                  className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-200 text-neutral-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  disabled={annullingMovementId === m.id}
                                  onClick={() => handleAnnulMovement(m)}
                                  title="Anular movimiento y revertir stock atómicamente"
                                  className="h-7 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {annullingMovementId === m.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Ban className="w-3 h-3" />
                                  )}
                                  Anular
                                </button>
                                {currentUser.rol === 'admin' && (
                                  <button
                                    type="button"
                                    disabled={deletingMovementId === m.id}
                                    onClick={() => handleDeleteMovement(m)}
                                    title="Eliminar movimiento y recalcular stock y saldos atómicamente (Solo Admin)"
                                    className="h-7 px-2 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-600 hover:text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingMovementId === m.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Trash2 className="w-3 h-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <span className="text-[11px] text-neutral-400">Revertido</span>
                                {currentUser.rol === 'admin' && (
                                  <button
                                    type="button"
                                    disabled={deletingMovementId === m.id}
                                    onClick={() => handleDeleteMovement(m)}
                                    title="Eliminar registro anulado de Supabase (Solo Admin)"
                                    className="h-7 px-2 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-500 hover:text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    {deletingMovementId === m.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Trash2 className="w-3 h-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {subTab === 'bitacora' && (
          <BitacoraEventos
            productos={productos}
            compras={compras}
            ventas={ventas}
            usuarios={usuarios}
            company={companySafe}
            logos={logosSafe}
            onSelectProduct={(p) => setKardexProduct(p)}
            onNotify={onNotify}
          />
        )}
        </div>
      </div>

      {/* MODAL 1: SIMPLIFIED CALM NEUTRAL SUPPLIER ENTRY / COMPRA MODAL */}
      {entryModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-xs overflow-y-auto">
            <div className="w-full max-w-6xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
              {/* Calm Neutral Header (matching POS modal palette) */}
              <div className="px-6 py-4 bg-white border-b border-neutral-200 space-y-3 shrink-0">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-lg font-extrabold text-[#1c1917] truncate">
                        {entryModalMode === 'productos'
                          ? 'Ingreso de Productos y Compra a Proveedor'
                          : 'Registro de Servicios Técnicos y Precios'}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] font-mono-num text-xs font-semibold">
                        TC S/ {tipoCambio.toFixed(3)}
                      </span>
                      {entryModalMode === 'productos' && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-neutral-600 text-xs font-medium">
                          Redondeo: {roundingLabel}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      {entryModalMode === 'productos'
                        ? 'Completa los datos del comprobante del proveedor y agrega los productos ingresados.'
                        : 'Registra servicios técnicos y administra sus precios de venta para usarlos en POS y Cotizaciones.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEntryModalOpen(false)}
                    title="Cerrar ventana"
                    className="w-9 h-9 rounded-full bg-[#f7f6f4] hover:bg-neutral-200 text-neutral-600 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Internal Mode Switcher: Productos vs Servicios y Precios */}
                <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-[#f7f6f4] border border-neutral-200">
                  <button
                    type="button"
                    onClick={() => setEntryModalMode('productos')}
                    className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      entryModalMode === 'productos'
                        ? 'bg-[#2c2825] text-white shadow-2xs'
                        : 'text-neutral-700 hover:text-[#1c1917] hover:bg-white'
                    }`}
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Productos / Compra</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEntryModalMode('servicios');
                      if (!srvCode.trim()) setSrvCode(generateNextServiceCode());
                    }}
                    className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                      entryModalMode === 'servicios'
                        ? 'bg-[#2c2825] text-white shadow-2xs'
                        : 'text-neutral-700 hover:text-[#1c1917] hover:bg-white'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Servicios y Precios</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full font-mono-num text-[11px] font-bold ${
                        entryModalMode === 'servicios'
                          ? 'bg-white/15 text-white'
                          : 'bg-white border border-neutral-200 text-[#1c1917]'
                      }`}
                    >
                      {registeredServices.length}
                    </span>
                  </button>
                </div>
              </div>

              {entryModalMode === 'servicios' ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 space-y-5 bg-[#faf9f7]">
                    {/* Form: Registrar Nuevo Servicio */}
                    <form
                      onSubmit={handleSaveServiceEntry}
                      className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center shrink-0">
                            <Wrench className="w-3.5 h-3.5" />
                          </span>
                          <h4 className="font-display text-sm font-bold text-[#1c1917]">
                            Nuevo Servicio Técnico
                          </h4>
                        </div>
                        <span className="text-[11px] text-neutral-500">
                          Se habilitará automáticamente para búsqueda en Nueva Venta y Cotizaciones
                        </span>
                      </div>

                      {/* Quick Templates */}
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-neutral-500">
                          Plantillas frecuentes (1 clic para rellenar):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {COMMON_SERVICE_TEMPLATES.map((tpl) => (
                            <button
                              key={tpl.nombre}
                              type="button"
                              onClick={() => {
                                setSrvNombre(tpl.nombre);
                                setSrvPrecioVenta(String(tpl.precioSugerido));
                                if (!srvCode.trim()) setSrvCode(generateNextServiceCode());
                              }}
                              className="px-3 py-1.5 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-xs font-semibold text-[#1c1917] transition-colors cursor-pointer"
                            >
                              {tpl.nombre} ·{' '}
                              <span className="font-mono-num text-neutral-600">
                                S/ {tpl.precioSugerido}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-3">
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Código / SKU *
                          </label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              required
                              value={srvCode}
                              onChange={(e) => setSrvCode(e.target.value.toUpperCase())}
                              placeholder="SRV-0001"
                              className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                            <button
                              type="button"
                              onClick={() => setSrvCode(generateNextServiceCode())}
                              title="Generar código correlativo"
                              className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-200 text-neutral-700 cursor-pointer shrink-0"
                            >
                              <Wand2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div className="sm:col-span-5">
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Nombre del Servicio *
                          </label>
                          <input
                            type="text"
                            required
                            value={srvNombre}
                            onChange={(e) => setSrvNombre(e.target.value)}
                            placeholder="Ej. Mantenimiento Preventivo Laptop, Instalación Windows..."
                            className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Precio Venta (S/) *
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.50"
                            required
                            value={srvPrecioVenta}
                            onChange={(e) => setSrvPrecioVenta(e.target.value)}
                            placeholder="0.00"
                            className="w-full h-10 px-3 rounded-xl border border-neutral-300 bg-white font-mono-num text-sm font-extrabold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Costo Ref. (S/)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.50"
                            value={srvCostoRef}
                            onChange={(e) => setSrvCostoRef(e.target.value)}
                            placeholder="0.00"
                            className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div className="sm:col-span-9">
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Detalle / Alcance del Servicio (Opcional)
                          </label>
                          <input
                            type="text"
                            value={srvDescripcion}
                            onChange={(e) => setSrvDescripcion(e.target.value)}
                            placeholder="Ej. Incluye limpieza interna, cambio de pasta térmica y pruebas de temperatura"
                            className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div className="sm:col-span-3 flex items-end">
                          <button
                            type="submit"
                            disabled={savingService}
                            className="w-full h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                          >
                            {savingService ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Plus className="w-4 h-4" />
                            )}
                            <span>Guardar Servicio</span>
                          </button>
                        </div>
                      </div>
                    </form>

                    {/* Existing Services Price List */}
                    <div className="rounded-2xl bg-white border border-neutral-200 overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-neutral-100 flex items-center justify-between gap-2">
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          Servicios Registrados ({registeredServices.length})
                        </h4>
                        <span className="text-[11px] text-neutral-500">
                          Puedes ajustar precios directamente y guardar
                        </span>
                      </div>
                      {registeredServices.length === 0 ? (
                        <div className="py-10 px-6 text-center text-xs text-neutral-500">
                          Aún no hay servicios registrados. Usa el formulario o una plantilla rápida arriba.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-[#f9f8f6] border-b border-neutral-200 text-[11px] font-bold text-neutral-500 uppercase">
                              <tr>
                                <th className="py-2.5 pl-5 pr-3">Código</th>
                                <th className="py-2.5 pr-3">Servicio</th>
                                <th className="py-2.5 pr-3 text-right">Ref. USD</th>
                                <th className="py-2.5 pr-3 text-right">Precio Venta (S/)</th>
                                <th className="py-2.5 pl-2 pr-5 text-right">Guardar</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                              {registeredServices.map((srv) => {
                                const draftVal = srvPriceDrafts[srv.id] ?? String(srv.precio_venta ?? 0);
                                const parsedDraft = parseFloat(draftVal);
                                const hasChanged =
                                  srvPriceDrafts[srv.id] !== undefined &&
                                  Number.isFinite(parsedDraft) &&
                                  Math.abs(parsedDraft - (Number(srv.precio_venta) || 0)) > 0.001;
                                return (
                                  <tr key={srv.id} className="hover:bg-[#faf9f7]">
                                    <td className="py-3 pl-5 pr-3 font-mono-num font-bold text-[#1c1917] whitespace-nowrap">
                                      {srv.cod_prod}
                                    </td>
                                    <td className="py-3 pr-3">
                                      <p className="font-semibold text-[#1c1917]">{srv.producto}</p>
                                      {srv.especificaciones && (
                                        <p className="text-[11px] text-neutral-500 truncate max-w-md">
                                          {srv.especificaciones}
                                        </p>
                                      )}
                                    </td>
                                    <td className="py-3 pr-3 text-right font-mono-num text-neutral-500 whitespace-nowrap">
                                      {formatUSD(Number.isFinite(parsedDraft) ? parsedDraft : srv.precio_venta, tipoCambio)}
                                    </td>
                                    <td className="py-3 pr-3 text-right whitespace-nowrap">
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.50"
                                        value={draftVal}
                                        onChange={(e) =>
                                          setSrvPriceDrafts((prev) => ({
                                            ...prev,
                                            [srv.id]: e.target.value,
                                          }))
                                        }
                                        className="w-24 h-8 px-2.5 rounded-lg border border-neutral-300 bg-white font-mono-num text-xs font-bold text-right text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                      />
                                    </td>
                                    <td className="py-3 pl-2 pr-5 text-right whitespace-nowrap">
                                      <button
                                        type="button"
                                        disabled={!hasChanged || updatingSrvId === srv.id}
                                        onClick={() => handleQuickUpdateServicePrice(srv)}
                                        className="h-8 px-3 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                                      >
                                        {updatingSrvId === srv.id ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Check className="w-3.5 h-3.5" />
                                        )}
                                        <span>Actualizar</span>
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-6 py-3.5 border-t border-neutral-200 bg-white flex items-center justify-between shrink-0">
                    <span className="text-xs text-neutral-500">
                      Los servicios no descuentan stock y su precio también puede ajustarse en cada venta.
                    </span>
                    <button
                      type="button"
                      onClick={() => setEntryModalOpen(false)}
                      className="h-10 px-5 rounded-full bg-[#f7f6f4] border border-neutral-200 hover:bg-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer transition-colors"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>
              ) : (
              <form onSubmit={handleSubmitSupplierEntry} className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 space-y-5 bg-[#faf9f7]">
                  {/* SECTION 1: PROVEEDOR Y COMPROBANTE */}
                  <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center shrink-0">
                          1
                        </span>
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          Proveedor y Comprobante
                        </h4>
                      </div>
                      {frequentSuppliers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-neutral-400">Frecuentes:</span>
                          {frequentSuppliers.slice(0, 4).map((sup) => (
                            <button
                              key={sup.nombre}
                              type="button"
                              onClick={() => {
                                setProveedorNombre(sup.nombre);
                                if (sup.ruc) setProveedorRuc(sup.ruc);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-[11px] font-semibold text-neutral-700 transition-colors cursor-pointer"
                            >
                              {sup.nombre}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-3">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          RUC Proveedor
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            maxLength={11}
                            value={proveedorRuc}
                            onChange={(e) => setProveedorRuc(e.target.value.replace(/\D/g, ''))}
                            placeholder="20100123456"
                            className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                          <button
                            type="button"
                            disabled={lookingUpRuc}
                            onClick={handleLookupSupplierRuc}
                            title="Consultar RUC en SUNAT"
                            className="h-10 px-3 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white cursor-pointer shrink-0 disabled:opacity-50 transition-colors"
                          >
                            {lookingUpRuc ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Search className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Proveedor / Razón Social
                        </label>
                        <input
                          type="text"
                          value={proveedorNombre}
                          onChange={(e) => setProveedorNombre(e.target.value)}
                          placeholder="Deltron, Intcomex, Maxima..."
                          className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Comprobante
                        </label>
                        <select
                          value={tipoComprobante}
                          onChange={(e) => setTipoComprobante(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                        >
                          {COMPROBANTE_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3 grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Serie y N°
                          </label>
                          <input
                            type="text"
                            value={serieComprobante}
                            onChange={(e) => setSerieComprobante(e.target.value)}
                            placeholder="F001-4521"
                            className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Fecha
                          </label>
                          <input
                            type="date"
                            value={fechaCompra}
                            onChange={(e) => setFechaCompra(e.target.value)}
                            className="w-full h-10 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs sm:text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SECTION 2: PRODUCTOS INGRESADOS */}
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center shrink-0">
                          2
                        </span>
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          Detalle de Productos ({entryLines.length})
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddEntryLine}
                        className="h-9 px-4 rounded-xl bg-white hover:bg-[#f7f6f4] border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar otro producto</span>
                      </button>
                    </div>

                    <div className="space-y-3.5">
                      {entryLines.map((line, idx) => {
                        const calc = computeLinePricing(
                          line.costoUsdBase,
                          line.margenPct,
                          line.igvPct
                        );
                        const qty = Math.max(0, parseInt(line.cantidad, 10) || 0);
                        const serials = parseSerialNumbers(line.serialesTexto);
                        const lineValidation = entrySerialValidation.byLine.get(line.key) || {
                          conflicts: [],
                          conflictSet: new Set<string>(),
                        };
                        const lineHasSerialConflict = lineValidation.conflicts.length > 0;
                        const lineSubtotalPen = calc.costoTotalPen * qty;
                        const activePvPen =
                          parseFloat(line.precioVenta) || calc.precioReferencialPen;

                        return (
                          <div
                            key={line.key}
                            className={`rounded-2xl border bg-white p-5 space-y-4 ${
                              lineHasSerialConflict ? 'border-red-300' : 'border-neutral-200'
                            }`}
                          >
                            {/* Clean Row Header */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2.5 py-1 rounded-lg bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs font-bold text-[#1c1917]">
                                  #{idx + 1}
                                </span>
                                <div className="flex items-center gap-1 p-1 bg-[#f7f6f4] border border-neutral-200 rounded-xl">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        mode: 'new',
                                        existingProductId: '',
                                        precioManual: false,
                                      })
                                    }
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                                      line.mode === 'new'
                                        ? 'bg-[#2c2825] text-white'
                                        : 'text-neutral-600 hover:text-[#1c1917]'
                                    }`}
                                  >
                                    Nuevo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        mode: 'existing',
                                      })
                                    }
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                                      line.mode === 'existing'
                                        ? 'bg-[#2c2825] text-white'
                                        : 'text-neutral-600 hover:text-[#1c1917]'
                                    }`}
                                  >
                                    Reponer Existente
                                  </button>
                                </div>

                                {line.mode === 'existing' && (
                                  <select
                                    value={line.existingProductId}
                                    onChange={(e) =>
                                      handleSelectExistingProductForLine(line.key, e.target.value)
                                    }
                                    className="h-9 max-w-[340px] px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                                  >
                                    <option value="">Seleccionar producto del Kardex...</option>
                                    {activeProducts.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.cod_prod} — {p.producto} (Stock: {p.stock_actual})
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>

                              {entryLines.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveEntryLine(line.key)}
                                  className="h-8 px-3 rounded-lg bg-[#f7f6f4] hover:bg-red-50 text-neutral-600 hover:text-red-600 border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Quitar</span>
                                </button>
                              )}
                            </div>

                            {/* Ordered Fields Grid */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                              <div className="sm:col-span-3">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Código / SKU *
                                </label>
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={line.cod_prod}
                                    readOnly={line.mode === 'existing' && !!line.existingProductId}
                                    onChange={(e) =>
                                      updateEntryLine(line.key, { cod_prod: e.target.value })
                                    }
                                    placeholder="PRO-0001"
                                    required
                                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825] read-only:opacity-75"
                                  />
                                  {line.mode === 'new' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEntryLine(line.key, {
                                          cod_prod: generateSku(line.categoria, idx),
                                        })
                                      }
                                      title="Generar SKU automático"
                                      className="h-10 px-2.5 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-neutral-700 cursor-pointer shrink-0 transition-colors"
                                    >
                                      <Wand2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Categoría
                                </label>
                                <select
                                  value={line.categoria}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { categoria: e.target.value })
                                  }
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                                >
                                  {HARDWARE_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Marca
                                </label>
                                <input
                                  type="text"
                                  value={line.marca}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { marca: e.target.value })
                                  }
                                  placeholder="AMD, ASUS, Kingston..."
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Cantidad *
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={line.cantidad}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    const nextQty = Math.max(1, parseInt(nextVal, 10) || 1);
                                    const currentSingle = line.modelo.trim().toUpperCase();
                                    const existingList = parseSerialNumbers(line.serialesTexto);
                                    updateEntryLine(line.key, {
                                      cantidad: nextVal,
                                      serialesTexto:
                                        nextQty > 1 && existingList.length === 0 && currentSingle
                                          ? currentSingle
                                          : line.serialesTexto,
                                    });
                                  }}
                                  required
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-center text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              <div className="sm:col-span-12">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Nombre del Producto *
                                </label>
                                <input
                                  type="text"
                                  value={line.producto}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { producto: e.target.value })
                                  }
                                  placeholder="Ej. PROCESADOR AMD RYZEN 5 5600 3.5GHZ AM4"
                                  required
                                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              {/* Simplified Pricing Row */}
                              <div className="sm:col-span-3">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Costo Base (USD)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={line.costoUsdBase}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, {
                                      costoUsdBase: e.target.value,
                                      precioManual: false,
                                    })
                                  }
                                  placeholder="0.00"
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  IGV (%)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  step="0.5"
                                  value={line.igvPct}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, {
                                      igvPct: e.target.value,
                                      precioManual: false,
                                    })
                                  }
                                  placeholder="18"
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs font-semibold text-neutral-600 mb-1">
                                  Margen (%)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={line.margenPct}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, {
                                      margenPct: e.target.value,
                                      precioManual: false,
                                    })
                                  }
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>

                              <div className="sm:col-span-5">
                                <div className="flex items-center justify-between mb-1">
                                  <label className="text-xs font-semibold text-neutral-600">
                                    Precio Venta (S/) *
                                  </label>
                                  {calc.precioReferencialPen > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEntryLine(line.key, {
                                          precioVenta: calc.precioReferencialPen.toFixed(2),
                                          precioManual: false,
                                        })
                                      }
                                      className="text-[11px] font-semibold text-neutral-500 hover:text-[#1c1917] underline cursor-pointer"
                                    >
                                      Usar {formatPEN(calc.precioReferencialPen)}
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="number"
                                  min="0.01"
                                  step="0.01"
                                  value={line.precioVenta}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, {
                                      precioVenta: e.target.value,
                                      precioManual: true,
                                    })
                                  }
                                  placeholder={
                                    calc.precioReferencialPen > 0
                                      ? calc.precioReferencialPen.toFixed(2)
                                      : '0.00'
                                  }
                                  className="w-full h-10 px-3 rounded-xl border border-neutral-300 bg-white font-mono-num text-sm font-extrabold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                                />
                              </div>
                            </div>

                            {/* Simple, Clean 3-Value Price Strip (Soles Only) */}
                            <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-xs">
                              <div>
                                <span className="text-neutral-500">Costo Unit.: </span>
                                <strong className="font-mono-num text-[#1c1917]">
                                  {formatPEN(calc.costoTotalPen)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-neutral-500">Precio Venta: </span>
                                <strong className="font-mono-num text-[#1c1917]">
                                  {formatPEN(activePvPen)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-neutral-500">Total ({qty} u.): </span>
                                <strong className="font-mono-num text-[#1c1917]">
                                  {formatPEN(lineSubtotalPen)}
                                </strong>
                              </div>
                            </div>

                            {/* Unified Serial (S/N) Section: Manual, Barcode Scanner Gun, or Auto-Generate */}
                            {qty <= 1 ? (
                              <div className="rounded-xl bg-[#faf9f7] border border-neutral-200/80 p-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                                  <label className="text-xs font-semibold text-neutral-700 flex items-center gap-1.5">
                                    <ScanBarcode className="w-3.5 h-3.5 text-neutral-500" />
                                    <span>Serie (S/N) — manual, pistola lectora o generada</span>
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => handleGenerateMissingSerialsForLine(line, 1)}
                                    className="h-7 px-2.5 rounded-lg bg-white hover:bg-neutral-100 text-[#1c1917] border border-neutral-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <Wand2 className="w-3 h-3" />
                                    <span>Generar Serie</span>
                                  </button>
                                </div>
                                <input
                                  type="text"
                                  value={line.modelo}
                                  onChange={(e) => {
                                    const val = e.target.value.toUpperCase();
                                    updateEntryLine(line.key, {
                                      modelo: val,
                                      serialesTexto: val.trim(),
                                    });
                                  }}
                                  onKeyDown={(e) => {
                                    // Prevent barcode scanner gun's trailing Enter from submitting the whole form
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      const val = line.modelo.trim().toUpperCase();
                                      const existingOwner = val ? activeSerialOwnerMap.get(val) : undefined;
                                      if (existingOwner) {
                                        onNotify({
                                          type: 'error',
                                          title: 'Serie ya existe en el Kardex',
                                          message: `La serie "${val}" ya está activa en ${existingOwner.cod_prod} · ${existingOwner.producto}.`,
                                        });
                                      }
                                      updateEntryLine(line.key, {
                                        modelo: val,
                                        serialesTexto: val,
                                      });
                                    }
                                  }}
                                  placeholder="Escanea con pistola de barras, escribe la serie o presiona Generar..."
                                  className={`w-full h-10 px-3 rounded-xl border font-mono-num text-sm font-semibold placeholder:text-neutral-400 focus:outline-none ${
                                    lineHasSerialConflict
                                      ? 'border-red-400 bg-red-50/40 text-red-900 focus:border-red-600'
                                      : 'border-neutral-200 bg-white text-[#1c1917] focus:border-[#2c2825]'
                                  }`}
                                />
                                {lineHasSerialConflict && (
                                  <div
                                    role="alert"
                                    className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-start gap-2"
                                  >
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                                    <div className="space-y-0.5">
                                      {lineValidation.conflicts.map((c) => (
                                        <p key={`${line.key}-${c.serial}-${c.reason}`}>
                                          <strong className="font-mono-num">{c.serial}</strong>:{' '}
                                          {c.reason === 'kardex'
                                            ? `ya existe activa en el Kardex (${c.ownerCode} · ${c.ownerName}).`
                                            : `repetida en el Producto #${c.otherLineIndex} de este comprobante.`}
                                        </p>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div
                                className={`rounded-xl border p-3.5 space-y-2.5 ${
                                  lineHasSerialConflict
                                    ? 'bg-red-50/40 border-red-300'
                                    : serials.length >= qty
                                    ? 'bg-emerald-50/40 border-emerald-200'
                                    : 'bg-amber-50/40 border-amber-200'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <ScanBarcode className="w-4 h-4 text-[#1c1917] shrink-0" />
                                    <div>
                                      <p className="text-xs font-bold text-[#1c1917]">
                                        Series del Lote ({qty} unidades) *
                                      </p>
                                      <p className="text-[11px] text-neutral-600">
                                        Escanea cada unidad con pistola, escríbelas o genera las faltantes automáticamente.
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`text-xs font-mono-num font-bold ${
                                        lineHasSerialConflict
                                          ? 'text-red-700'
                                          : serials.length >= qty
                                          ? 'text-emerald-700'
                                          : 'text-amber-800'
                                      }`}
                                    >
                                      {serials.length} / {qty} series
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleGenerateMissingSerialsForLine(line, qty)}
                                      className="h-8 px-3 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                    >
                                      <Wand2 className="w-3.5 h-3.5" />
                                      <span>
                                        {serials.length > 0 && serials.length < qty
                                          ? `Generar ${qty - serials.length} faltantes`
                                          : `Generar ${qty} series`}
                                      </span>
                                    </button>
                                    {serials.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateEntryLine(line.key, {
                                            serialesTexto: '',
                                            modelo: '',
                                          })
                                        }
                                        className="h-8 px-2.5 rounded-lg bg-white hover:bg-red-50 text-neutral-600 hover:text-red-700 border border-neutral-200 text-[11px] font-semibold cursor-pointer"
                                      >
                                        Limpiar
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* Barcode Scanner Gun Quick Input (Enter adds serial without submitting form) */}
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    value={scannerInputDrafts[line.key] || ''}
                                    onChange={(e) =>
                                      setScannerInputDrafts((prev) => ({
                                        ...prev,
                                        [line.key]: e.target.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleScanOrAddSerialToLine(
                                          line,
                                          scannerInputDrafts[line.key] || ''
                                        );
                                      }
                                    }}
                                    placeholder="Pistola lectora / Escaneo rápido: escanea o escribe una serie y presiona Enter..."
                                    className="flex-1 h-9 px-3 rounded-xl border border-neutral-300 bg-white font-mono-num text-xs font-semibold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleScanOrAddSerialToLine(
                                        line,
                                        scannerInputDrafts[line.key] || ''
                                      )
                                    }
                                    className="h-9 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-[#1c1917] cursor-pointer shrink-0"
                                  >
                                    Añadir S/N
                                  </button>
                                </div>

                                {/* Interactive Chips of Captured Serials */}
                                {serials.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-0.5">
                                    {serials.map((sn, snIdx) => {
                                      const isDup = lineValidation.conflictSet.has(sn);
                                      return (
                                        <span
                                          key={`${line.key}-${sn}`}
                                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono-num text-[11px] font-semibold ${
                                            isDup
                                              ? 'bg-red-50 border-red-300 text-red-700'
                                              : 'bg-white border-neutral-200 text-[#1c1917]'
                                          }`}
                                        >
                                          <span className={isDup ? 'text-red-400' : 'text-neutral-400'}>
                                            {snIdx + 1}.
                                          </span>
                                          <span>{sn}</span>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveSerialFromLine(line, sn)}
                                            title="Quitar serie"
                                            className="text-neutral-400 hover:text-red-600 cursor-pointer"
                                          >
                                            <X className="w-3 h-3" />
                                          </button>
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Bulk Manual Paste / Edit Field */}
                                <textarea
                                  rows={2}
                                  value={line.serialesTexto}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed = parseSerialNumbers(raw);
                                    updateEntryLine(line.key, {
                                      serialesTexto: raw,
                                      modelo: parsed[0] || '',
                                    });
                                  }}
                                  placeholder="También puedes escribir o pegar varias series (una por línea o separadas por coma)..."
                                  className={`w-full px-3 py-2 rounded-xl border bg-white font-mono-num text-xs text-[#1c1917] focus:outline-none resize-none ${
                                    lineHasSerialConflict
                                      ? 'border-red-400 focus:border-red-600'
                                      : 'border-neutral-200 focus:border-[#2c2825]'
                                  }`}
                                />

                                {lineHasSerialConflict && (
                                  <div
                                    role="alert"
                                    className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-start gap-2"
                                  >
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                                    <div className="space-y-0.5">
                                      <p className="font-bold">
                                        Se detectaron {lineValidation.conflicts.length} serie(s) duplicada(s):
                                      </p>
                                      {lineValidation.conflicts.slice(0, 4).map((c) => (
                                        <p key={`${line.key}-${c.serial}-${c.reason}`}>
                                          <strong className="font-mono-num">{c.serial}</strong> —{' '}
                                          {c.reason === 'kardex'
                                            ? `ya existe activa en ${c.ownerCode} · ${c.ownerName}.`
                                            : c.reason === 'same_line'
                                            ? 'repetida dentro de este mismo listado.'
                                            : `repetida en el Producto #${c.otherLineIndex} de este comprobante.`}
                                        </p>
                                      ))}
                                      {lineValidation.conflicts.length > 4 && (
                                        <p className="text-[11px] font-semibold">
                                          y {lineValidation.conflicts.length - 4} serie(s) más con conflicto.
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Simplified Neutral Sticky Footer */}
                <div className="px-6 py-4 border-t border-neutral-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                    <div>
                      <p className="text-[11px] text-neutral-500">Resumen</p>
                      <p className="font-mono-num text-xs font-bold text-[#1c1917]">
                        {entrySummary.lineCount} prod. · {entrySummary.totalUnits} u.
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-neutral-500">Total Compra</p>
                      <p className="font-mono-num text-base font-extrabold text-[#1c1917]">
                        {formatPEN(entrySummary.totalPen)}
                      </p>
                    </div>
                    {entrySerialValidation.hasDuplicates && (
                      <div
                        role="alert"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-red-700"
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                        <span>
                          {entrySerialValidation.totalConflicts} serie(s) duplicada(s) bloquean el registro
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEntryModalOpen(false)}
                      className="h-10 px-5 rounded-full bg-[#f7f6f4] border border-neutral-200 hover:bg-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving || entrySerialValidation.hasDuplicates}
                      className="h-10 px-6 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      {saving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      Registrar Ingreso en Kardex
                    </button>
                  </div>
                </div>
              </form>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 2: EDIT SINGLE PRODUCT MODAL */}
      {editModalOpen &&
        editingProduct &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto">
            <div className="w-full max-w-2xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-base sm:text-lg font-bold text-[#1c1917] truncate">
                    Editar Ficha de Producto
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    {editingProduct.cod_prod} · TC: <strong className="font-mono-num">S/ {tipoCambio.toFixed(3)}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="p-2 rounded-full hover:bg-neutral-100 text-neutral-500 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditedProduct} className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Código / SKU
                      </label>
                      <input
                        type="text"
                        value={editCodProd}
                        onChange={(e) => setEditCodProd(e.target.value)}
                        required
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-bold text-[#1c1917]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Categoría
                      </label>
                      <select
                        value={editCategoria}
                        onChange={(e) => setEditCategoria(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold text-[#1c1917]"
                      >
                        {HARDWARE_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Marca
                      </label>
                      <input
                        type="text"
                        value={editMarca}
                        onChange={(e) => setEditMarca(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Serie
                      </label>
                      <input
                        type="text"
                        value={editModelo}
                        onChange={(e) => setEditModelo(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs"
                      />
                    </div>

                    <div className="sm:col-span-12">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Nombre Completo del Producto
                      </label>
                      <input
                        type="text"
                        value={editNombreProd}
                        onChange={(e) => setEditNombreProd(e.target.value)}
                        required
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Costo Base USD
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editCostoUsdBase}
                        onChange={(e) => setEditCostoUsdBase(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-bold"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Margen (%)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={editMargenPct}
                        onChange={(e) => setEditMargenPct(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-bold"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Precio Venta S/
                      </label>
                      <input
                        type="number"
                        min={editEsRegalo || editCategoria === 'Regalos' ? '0' : '0.01'}
                        step="0.01"
                        value={editPrecioVenta}
                        onChange={(e) => setEditPrecioVenta(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50/40 font-mono-num text-xs font-extrabold"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Stock Actual
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={editStockActual}
                        onChange={(e) => setEditStockActual(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-bold"
                      />
                    </div>
                    <div className="sm:col-span-12">
                      <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-[#faf9f7] hover:bg-neutral-100/80 transition-colors cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={editEsRegalo || editCategoria === 'Regalos'}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEditEsRegalo(checked);
                            if (checked && editCategoria !== 'Regalos') {
                              // Keep original category or allow selling at S/ 0.00 in POS/Quotes under Regalos
                            }
                          }}
                          className="w-4 h-4 rounded accent-[#2c2825] cursor-pointer"
                        />
                        <Gift className="w-4 h-4 text-amber-700 shrink-0" />
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-[#1c1917]">
                            Marcar como producto de regalo / cortesía
                          </span>
                          <span className="block text-[11px] text-neutral-500">
                            Aparecerá en la categoría Regalos al vender o cotizar (se añadirá a S/ 0.00 manteniendo control de stock y series).
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Light Live Calc Strip */}
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">Costo + IGV (18%)</p>
                      <p className="font-mono-num text-sm font-bold text-[#1c1917]">{formatRawUSD(editCostCalc.usdConIgv)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">Costo S/</p>
                      <p className="font-mono-num text-sm font-bold text-amber-800">
                        {formatPEN(editCostCalc.costoTotalPen)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">PV Sugerido S/</p>
                      <p className="font-mono-num text-sm font-extrabold text-emerald-700">
                        {formatPEN(editCostCalc.precioReferencialPen)}
                      </p>
                    </div>
                    <div className="sm:text-right">
                      <button
                        type="button"
                        disabled={editCostCalc.precioReferencialPen <= 0}
                        onClick={() => setEditPrecioVenta(editCostCalc.precioReferencialPen.toFixed(2))}
                        className="h-9 px-3.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Aplicar S/
                      </button>
                    </div>
                  </div>

                  {/* Traceability */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-neutral-100">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Último Proveedor
                      </label>
                      <input
                        type="text"
                        value={editProveedor}
                        onChange={(e) => setEditProveedor(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Comprobante
                      </label>
                      <select
                        value={editTipoComprobante}
                        onChange={(e) => setEditTipoComprobante(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs"
                      >
                        {COMPROBANTE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-neutral-700 mb-1">
                        Serie y Número
                      </label>
                      <input
                        type="text"
                        value={editSerieComprobante}
                        onChange={(e) => setEditSerieComprobante(e.target.value)}
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs"
                      />
                    </div>
                    <div className="sm:col-span-12 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold text-neutral-700">
                          Números de Serie en Stock (S/N)
                        </label>
                        <span
                          className={`text-[10px] font-mono-num font-bold ${
                            editSerialValidation.hasConflicts ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {editParsedSerials.length} S/N activos
                        </span>
                      </div>
                      <textarea
                        rows={3}
                        value={editSerialesTexto}
                        onChange={(e) => setEditSerialesTexto(e.target.value)}
                        className={`w-full px-3 py-2 rounded-xl border font-mono-num text-xs resize-none focus:outline-none ${
                          editSerialValidation.hasConflicts
                            ? 'border-red-400 bg-red-50/40 text-red-900 focus:border-red-600'
                            : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#2c2825]'
                        }`}
                      />
                      {editSerialValidation.hasConflicts && (
                        <div
                          role="alert"
                          className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-start gap-2"
                        >
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                          <div className="space-y-0.5">
                            {editSerialValidation.conflicts.slice(0, 4).map((c) => (
                              <p key={`edit-${c.serial}-${c.reason}`}>
                                <strong className="font-mono-num">{c.serial}</strong> —{' '}
                                {c.reason === 'kardex'
                                  ? `ya existe activa en ${c.ownerCode} · ${c.ownerName}.`
                                  : 'repetida dentro de este producto.'}
                              </p>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="px-6 py-4 border-t border-neutral-100 flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditModalOpen(false)}
                    className="h-9 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving || editSerialValidation.hasConflicts}
                    className="h-9 px-5 rounded-full bg-[#1c1917] hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    Guardar Cambios
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 3: EXPANSIVE KARDEX WORKSPACE MODAL (STOCK + SERIES + BITÁCORA DE EVENTOS) */}
      {kardexProduct &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setKardexProduct(null);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-[98vw] max-w-[1440px] h-[94dvh] max-h-[95dvh] mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 flex flex-col overflow-hidden">
              {/* Top Header + Internal Section Switcher */}
              <div className="px-5 sm:px-8 pt-5 pb-4 bg-white border-b border-neutral-200 space-y-4 shrink-0">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-[#2c2825] text-white font-mono-num text-xs font-bold">
                        {kardexProduct.cod_prod}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-neutral-600">
                        {kardexProduct.categoria || 'Hardware'}
                        {kardexProduct.marca ? ` · ${kardexProduct.marca}` : ''}
                        {kardexProduct.modelo ? ` · Serie ${kardexProduct.modelo}` : ''}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          kardexProduct.estado === 'anulado'
                            ? 'bg-red-100 text-red-800 border border-red-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}
                      >
                        {kardexProduct.estado === 'anulado' ? 'Anulado (en historial)' : 'Activo en catálogo'}
                      </span>
                    </div>
                    <h3 className="font-display text-xl sm:text-2xl font-extrabold text-[#1c1917] leading-snug mt-1.5">
                      {kardexProduct.producto}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setKardexProduct(null)}
                    className="h-10 px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors shadow-xs"
                  >
                    <X className="w-4 h-4" />
                    <span>Cerrar</span>
                  </button>
                </div>

                {/* Section Navigation Bar inside Kardex Modal */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-[#f7f6f4] border border-neutral-200">
                    {(
                      [
                        {
                          id: 'split',
                          label: 'Vista Completa (Stock + Bitácora)',
                          icon: FileSpreadsheet,
                        },
                        {
                          id: 'stock',
                          label: `Stock y Series S/N (${kardexProduct.seriales?.length || 0})`,
                          icon: Package,
                        },
                        {
                          id: 'historial',
                          label: 'Bitácora de Eventos (Historial)',
                          icon: History,
                        },
                      ] as const
                    ).map((sec) => {
                      const SecIcon = sec.icon;
                      const active = kardexModalSection === sec.id;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => setKardexModalSection(sec.id)}
                          className={`h-9 px-4 rounded-xl text-xs sm:text-[13px] font-bold inline-flex items-center gap-2 transition-all cursor-pointer ${
                            active
                              ? 'bg-[#2c2825] text-white shadow-2xs'
                              : 'text-neutral-700 hover:bg-white hover:text-[#1c1917]'
                          }`}
                        >
                          <SecIcon className="w-4 h-4" />
                          <span>{sec.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Quick Inline Stock Pill Summary when viewing only Historial */}
                  {kardexModalSection === 'historial' && (
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num">
                      <span className="px-3 py-1 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-bold text-[#1c1917]">
                        Stock: {kardexProduct.stock_actual} u.
                      </span>
                      <span className="px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 font-extrabold text-emerald-800">
                        PV: {formatPEN(kardexProduct.precio_venta)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Main Expansive Workspace Body */}
              <div className="flex-1 min-h-0 overflow-hidden bg-[#faf9f7]">
                {kardexModalSection === 'split' && (
                  <div className="h-full grid grid-cols-1 lg:grid-cols-12 overflow-y-auto lg:overflow-hidden">
                    {/* Left Column: Stock KPIs, Margin, Supplier & Available Serials */}
                    <aside className="lg:col-span-4 xl:col-span-4 lg:h-full lg:overflow-y-auto p-5 sm:p-6 space-y-5 border-b lg:border-b-0 lg:border-r border-neutral-200 bg-white">
                      <div className="flex items-center justify-between">
                        <h4 className="font-display text-sm font-extrabold text-[#1c1917] flex items-center gap-2">
                          <Package className="w-4 h-4 text-[#2c2825]" />
                          Resumen de Stock y Costos
                        </h4>
                        <button
                          type="button"
                          onClick={() => setKardexModalSection('stock')}
                          className="text-xs font-semibold text-neutral-500 hover:text-[#1c1917] underline cursor-pointer"
                        >
                          Ampliar
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-4">
                          <p className="text-xs font-semibold text-neutral-500">Stock Actual</p>
                          <p className="font-mono-num text-2xl font-extrabold text-[#1c1917] mt-1">
                            {kardexProduct.stock_actual} u.
                          </p>
                        </div>
                        <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200/80 p-4">
                          <p className="text-xs font-semibold text-emerald-800">Precio Venta</p>
                          <p className="font-mono-num text-xl font-extrabold text-emerald-800 mt-1">
                            {formatPEN(kardexProduct.precio_venta)}
                          </p>
                          <p className="font-mono-num text-[11px] font-semibold text-emerald-700 mt-0.5">
                            ≈ {formatUSD(kardexProduct.precio_venta, tipoCambio)}
                          </p>
                        </div>
                        <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-4">
                          <p className="text-xs font-semibold text-neutral-500">Costo Promedio</p>
                          <p className="font-mono-num text-lg font-bold text-[#1c1917] mt-1">
                            {formatPEN(kardexProduct.costo_compra)}
                          </p>
                        </div>
                        <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-4">
                          <p className="text-xs font-semibold text-neutral-500">Margen Estimado</p>
                          <p className="font-mono-num text-lg font-extrabold text-[#1c1917] mt-1">
                            {kardexProduct.costo_compra > 0
                              ? `+${(
                                  ((kardexProduct.precio_venta - kardexProduct.costo_compra) /
                                    kardexProduct.costo_compra) *
                                  100
                                ).toFixed(1)}%`
                              : '—'}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-4 space-y-1">
                        <p className="text-xs font-semibold text-neutral-500">Último Proveedor / Comprobante</p>
                        <p className="text-sm font-bold text-[#1c1917]">
                          {kardexProduct.proveedor || 'Sin proveedor registrado'}
                        </p>
                        {(kardexProduct.tipo_comprobante || kardexProduct.serie_comprobante) && (
                          <p className="text-xs font-mono-num text-neutral-600">
                            {[kardexProduct.tipo_comprobante, kardexProduct.serie_comprobante]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>

                      {/* Available Serials */}
                      <div className="rounded-2xl border border-neutral-200 bg-[#faf9f7] p-4 space-y-3">
                        <h4 className="text-xs sm:text-sm font-bold text-[#1c1917] flex items-center gap-2">
                          <Hash className="w-4 h-4 text-emerald-600" />
                          Series S/N Disponibles ({kardexProduct.seriales?.length || 0})
                        </h4>
                        {!kardexProduct.seriales || kardexProduct.seriales.length === 0 ? (
                          <p className="text-xs text-neutral-400">
                            No hay números de serie registrados actualmente en stock.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2 max-h-60 overflow-y-auto pr-1">
                            {kardexProduct.seriales.map((sn) => (
                              <span
                                key={sn}
                                className="px-3 py-1.5 rounded-xl bg-white border border-emerald-200 font-mono-num text-xs font-bold text-emerald-900 shadow-2xs"
                              >
                                {sn}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </aside>

                    {/* Right Column: Wide Chronological Bitácora de Eventos */}
                    <section className="lg:col-span-8 xl:col-span-8 lg:h-full lg:overflow-y-auto p-5 sm:p-7">
                      <BitacoraEventos
                        productos={productos}
                        compras={compras}
                        ventas={ventas}
                        usuarios={usuarios}
                        company={companySafe}
                        logos={logosSafe}
                        fixedProductId={kardexProduct.id}
                        onNotify={onNotify}
                      />
                    </section>
                  </div>
                )}

                {kardexModalSection === 'stock' && (
                  <div className="h-full overflow-y-auto p-5 sm:p-8 max-w-5xl mx-auto space-y-6">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-2xs">
                        <p className="text-xs font-semibold text-neutral-500">Stock Actual</p>
                        <p className="font-mono-num text-3xl font-extrabold text-[#1c1917] mt-1.5">
                          {kardexProduct.stock_actual} u.
                        </p>
                      </div>
                      <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-2xs">
                        <p className="text-xs font-semibold text-neutral-500">Costo Promedio</p>
                        <p className="font-mono-num text-2xl font-bold text-[#1c1917] mt-1.5">
                          {formatPEN(kardexProduct.costo_compra)}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-5 shadow-2xs">
                        <p className="text-xs font-semibold text-emerald-800">Precio Venta</p>
                        <p className="font-mono-num text-2xl font-extrabold text-emerald-800 mt-1.5">
                          {formatPEN(kardexProduct.precio_venta)}
                        </p>
                        <p className="font-mono-num text-xs font-semibold text-emerald-700 mt-0.5">
                          ≈ {formatUSD(kardexProduct.precio_venta, tipoCambio)} USD
                        </p>
                      </div>
                      <div className="rounded-2xl bg-white border border-neutral-200 p-5 shadow-2xs">
                        <p className="text-xs font-semibold text-neutral-500">Último Proveedor</p>
                        <p className="text-sm sm:text-base font-bold text-[#1c1917] mt-1.5 truncate">
                          {kardexProduct.proveedor || '—'}
                        </p>
                        {kardexProduct.serie_comprobante && (
                          <p className="text-xs font-mono-num text-neutral-500 mt-0.5 truncate">
                            {kardexProduct.serie_comprobante}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-3xl bg-white border border-neutral-200 p-6 space-y-4 shadow-2xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-display text-base font-extrabold text-[#1c1917] flex items-center gap-2">
                          <Hash className="w-4 h-4 text-emerald-600" />
                          Series S/N Disponibles en Almacén ({kardexProduct.seriales?.length || 0})
                        </h4>
                        <button
                          type="button"
                          onClick={() => setKardexModalSection('historial')}
                          className="h-9 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-xs font-bold text-[#1c1917] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                          Ir a Bitácora de Eventos →
                        </button>
                      </div>
                      {!kardexProduct.seriales || kardexProduct.seriales.length === 0 ? (
                        <p className="text-sm text-neutral-400 py-4">
                          No hay números de serie registrados actualmente en stock.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
                          {kardexProduct.seriales.map((sn) => (
                            <div
                              key={sn}
                              className="px-3.5 py-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 font-mono-num text-xs sm:text-sm font-bold text-emerald-900 truncate"
                            >
                              {sn}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {kardexModalSection === 'historial' && (
                  <div className="h-full overflow-y-auto p-5 sm:p-8 max-w-6xl mx-auto">
                    <BitacoraEventos
                      productos={productos}
                      compras={compras}
                      ventas={ventas}
                      usuarios={usuarios}
                      company={companySafe}
                      logos={logosSafe}
                      fixedProductId={kardexProduct.id}
                      onNotify={onNotify}
                    />
                  </div>
                )}
              </div>

              {/* Quick Actions Footer */}
              <div className="px-5 sm:px-8 py-4 border-t border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2.5 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {kardexProduct.estado !== 'anulado' && !isServiceProduct(kardexProduct) && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const target = kardexProduct;
                          setKardexProduct(null);
                          openBarcodeModal(target);
                        }}
                        className="h-10 px-4 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <Barcode className="w-4 h-4" />
                        <span>Código de Barras / PNG</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const target = kardexProduct;
                          setKardexProduct(null);
                          openSupplierEntryModal(target);
                        }}
                        className="h-10 px-4 rounded-full bg-amber-500 hover:bg-amber-400 text-[#1c1917] text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <PackagePlus className="w-4 h-4" />
                        <span>Ingresar Stock</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const target = kardexProduct;
                      setKardexProduct(null);
                      openEditModal(target);
                    }}
                    className="h-10 px-4 rounded-full bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>Editar Ficha</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setKardexProduct(null)}
                  className="h-10 px-6 rounded-full bg-red-600 hover:bg-red-700 text-xs sm:text-sm font-bold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                  <span>Cerrar</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 4: TRACEABILITY VOID CONFIRMATION (NEVER DELETES RECORD) */}
      {voidModalTarget &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !voidSubmitting) setVoidModalTarget(null);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          >
            <form
              onSubmit={handleConfirmVoidModal}
              className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-neutral-200 bg-red-50/60 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                    <Ban className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm sm:text-base font-extrabold text-[#1c1917] truncate">
                      {voidModalTarget.type === 'producto'
                        ? 'Anular Producto (Conservar Trazabilidad)'
                        : 'Anular Ingreso de Proveedor'}
                    </h3>
                    <p className="text-[11px] text-neutral-600 truncate">
                      {voidModalTarget.type === 'producto'
                        ? `${voidModalTarget.item.cod_prod} · ${voidModalTarget.item.producto}`
                        : `${voidModalTarget.item.proveedor || 'Proveedor'} · ${voidModalTarget.item.serie_comprobante || formatPEN(voidModalTarget.item.total)}`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={voidSubmitting}
                  onClick={() => setVoidModalTarget(null)}
                  className="h-8 px-3 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  Cerrar
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200 p-3.5 text-xs text-neutral-700 leading-relaxed">
                  <strong>No se eliminará del sistema:</strong> El registro quedará guardado con estado{' '}
                  <strong className="text-red-700">Anulado</strong>, registrando usuario ({currentUser.nombre}), fecha/hora y motivo para auditoría y trazabilidad completa en Kardex.
                  {voidModalTarget.type === 'compra' && (
                    <span> Además, el stock y las series ingresadas en este comprobante se revertirán automáticamente.</span>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Motivo de anulación *
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {[
                      'Error de digitación',
                      'Devolución a proveedor',
                      'Producto descontinuado',
                      'Mercadería dañada / defectuosa',
                    ].map((quick) => (
                      <button
                        key={quick}
                        type="button"
                        onClick={() => setVoidReason(quick)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                          voidReason === quick
                            ? 'bg-[#2c2825] border-[#2c2825] text-white'
                            : 'bg-[#f7f6f4] border-neutral-200 text-neutral-700 hover:border-neutral-400'
                        }`}
                      >
                        {quick}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="Escribe el motivo detallado de la anulación..."
                    className="w-full p-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>
              </div>

              <div className="px-6 py-4 border-t border-neutral-100 bg-[#faf9f7] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={voidSubmitting}
                  onClick={() => setVoidModalTarget(null)}
                  className="h-9 px-4 rounded-full bg-white border border-neutral-300 hover:bg-neutral-100 text-xs font-semibold text-neutral-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={voidSubmitting || !voidReason.trim()}
                  className="h-9 px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  {voidSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Ban className="w-3.5 h-3.5" />
                  )}
                  <span>Confirmar Anulación</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* MODAL 5: BARCODE TICKET / LABEL PRINT & PNG EXPORT MODAL */}
      {barcodeModalProduct &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setBarcodeModalProduct(null);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-5 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-3xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-[#2c2825] text-white flex items-center justify-center shrink-0">
                    <Barcode className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-extrabold text-[#1c1917] truncate">
                      Ticket de Código de Barras
                    </h3>
                    <p className="text-[11px] text-neutral-500 truncate">
                      {barcodeModalProduct.cod_prod} · {barcodeModalProduct.producto}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBarcodeModalProduct(null)}
                  className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <X className="w-4 h-4" />
                  Cerrar
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-[#faf9f7]">
                {/* Live Printable Label Preview */}
                <div className="flex flex-col items-center">
                  <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 mb-2 text-[11px]">
                    <p className="font-semibold text-neutral-600">
                      Vista previa Code-128 · Listo para impresión
                    </p>
                    <span className="font-mono-num tabular-nums font-bold text-[#1c1917]">
                      {activeBarcodeDims.widthMm} × {activeBarcodeDims.heightMm} mm ·{' '}
                      {activeBarcodeDims.widthPx}×{activeBarcodeDims.heightPx} px (300 DPI)
                    </span>
                  </div>
                  <div
                    className={`w-full rounded-xl bg-white border border-neutral-300 shadow-xs p-3.5 text-center flex flex-col justify-between ${
                      barcodeFormat === '80mm'
                        ? 'max-w-[380px] min-h-[185px]'
                        : barcodeFormat === 'a4'
                        ? 'max-w-[360px] min-h-[165px]'
                        : 'max-w-[340px] min-h-[155px]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-[#1c1917] border-b border-neutral-200 pb-1">
                        <span className="truncate uppercase">{companySafe.nombre}</span>
                        {barcodeShowPrice && (
                          <span className="font-mono-num font-black shrink-0">
                            {formatPEN(barcodeModalProduct.precio_venta)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-[#1c1917] leading-tight line-clamp-2 pt-1">
                        {barcodeModalProduct.producto}
                      </p>
                      <p className="text-[10px] text-neutral-500 truncate">
                        {[barcodeModalProduct.marca, barcodeModalProduct.categoria]
                          .filter(Boolean)
                          .join(' · ')}
                        {barcodeMode === 'serials'
                          ? ` · SKU ${barcodeModalProduct.cod_prod}`
                          : barcodeModalProduct.modelo
                          ? ` · Serie ${barcodeModalProduct.modelo}`
                          : ''}
                      </p>
                    </div>
                    <div className="pt-1 flex justify-center items-center flex-1">
                      {firstBarcodePreviewUrl ? (
                        <img
                          src={firstBarcodePreviewUrl}
                          alt={barcodePreviewTickets[0]?.code || barcodeModalProduct.cod_prod}
                          className="max-h-20 w-auto object-contain"
                        />
                      ) : (
                        <p className="font-mono-num text-sm font-bold py-3">
                          {barcodeModalProduct.cod_prod}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Configuration Controls */}
                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-4">
                  {/* What to encode: SKU vs Serials */}
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#1c1917]">Código a generar</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setBarcodeMode('sku')}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          barcodeMode === 'sku'
                            ? 'bg-[#2c2825] border-[#2c2825] text-white'
                            : 'bg-[#f7f6f4] border-neutral-200 text-[#1c1917] hover:border-neutral-400'
                        }`}
                      >
                        <p className="text-xs font-bold">Código SKU del Producto</p>
                        <p
                          className={`font-mono-num text-[11px] mt-0.5 ${
                            barcodeMode === 'sku' ? 'text-neutral-300' : 'text-neutral-500'
                          }`}
                        >
                          {barcodeModalProduct.cod_prod} (varias copias)
                        </p>
                      </button>

                      <button
                        type="button"
                        disabled={!barcodeModalProduct.seriales?.length}
                        onClick={() => setBarcodeMode('serials')}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          barcodeMode === 'serials'
                            ? 'bg-[#2c2825] border-[#2c2825] text-white'
                            : 'bg-[#f7f6f4] border-neutral-200 text-[#1c1917] hover:border-neutral-400'
                        }`}
                      >
                        <p className="text-xs font-bold">Etiquetas por Serie (S/N)</p>
                        <p
                          className={`font-mono-num text-[11px] mt-0.5 ${
                            barcodeMode === 'serials' ? 'text-neutral-300' : 'text-neutral-500'
                          }`}
                        >
                          {barcodeModalProduct.seriales?.length || 0} serie(s) registradas
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Copies (SKU) OR Serial Selector */}
                  {barcodeMode === 'sku' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Cantidad de etiquetas a imprimir (1–50)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="50"
                          value={barcodeCopies}
                          onChange={(e) => setBarcodeCopies(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>
                      <label className="h-10 px-3.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 flex items-center gap-2 text-xs font-semibold text-[#1c1917] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={barcodeShowPrice}
                          onChange={(e) => setBarcodeShowPrice(e.target.checked)}
                          className="w-4 h-4 accent-[#2c2825]"
                        />
                        <span>Mostrar Precio Venta ({formatPEN(barcodeModalProduct.precio_venta)})</span>
                      </label>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-600">
                          Selecciona las series ({barcodeSelectedSerials.length}/
                          {barcodeModalProduct.seriales?.length || 0})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setBarcodeSelectedSerials([...(barcodeModalProduct.seriales || [])])
                            }
                            className="text-[11px] font-semibold text-[#1c1917] underline cursor-pointer"
                          >
                            Todas
                          </button>
                          <button
                            type="button"
                            onClick={() => setBarcodeSelectedSerials([])}
                            className="text-[11px] font-semibold text-neutral-500 underline cursor-pointer"
                          >
                            Ninguna
                          </button>
                        </div>
                      </div>
                      <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-xl bg-[#f7f6f4] border border-neutral-200">
                        {(barcodeModalProduct.seriales || []).map((sn) => {
                          const checked = barcodeSelectedSerials.includes(sn);
                          return (
                            <label
                              key={sn}
                              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 text-xs font-mono-num font-semibold text-[#1c1917] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setBarcodeSelectedSerials((prev) =>
                                    prev.includes(sn)
                                      ? prev.filter((x) => x !== sn)
                                      : [...prev, sn]
                                  )
                                }
                                className="w-3.5 h-3.5 accent-[#2c2825]"
                              />
                              <span className="truncate">{sn}</span>
                            </label>
                          );
                        })}
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1c1917] cursor-pointer select-none pt-1">
                        <input
                          type="checkbox"
                          checked={barcodeShowPrice}
                          onChange={(e) => setBarcodeShowPrice(e.target.checked)}
                          className="w-4 h-4 accent-[#2c2825]"
                        />
                        <span>Incluir Precio Venta ({formatPEN(barcodeModalProduct.precio_venta)})</span>
                      </label>
                    </div>
                  )}

                  {/* Label Dimensions / Format Selector */}
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#1c1917]">
                      Dimensiones de etiqueta / formato (Impresión y PNG)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {(
                        [
                          { id: '50x25', title: '50 × 25 mm', desc: 'Térmica estándar' },
                          { id: '60x30', title: '60 × 30 mm', desc: 'Térmica mediana' },
                          { id: '80mm', title: '80 × 45 mm', desc: 'Rollo térmico POS' },
                          { id: 'a4', title: 'Hoja A4', desc: 'Grilla 3 columnas' },
                          { id: 'custom', title: 'Personalizado', desc: 'Ancho × Alto mm' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBarcodeFormat(opt.id)}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            barcodeFormat === opt.id
                              ? 'bg-[#2c2825] border-[#2c2825] text-white'
                              : 'bg-[#f7f6f4] border-neutral-200 text-[#1c1917] hover:border-neutral-400'
                          }`}
                        >
                          <p className="text-xs font-bold leading-tight">{opt.title}</p>
                          <p
                            className={`text-[10px] mt-0.5 ${
                              barcodeFormat === opt.id ? 'text-neutral-300' : 'text-neutral-500'
                            }`}
                          >
                            {opt.desc}
                          </p>
                        </button>
                      ))}
                    </div>

                    {barcodeFormat === 'custom' && (
                      <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200 p-3 space-y-2.5">
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                              Ancho (mm) · 25–210
                            </label>
                            <input
                              type="number"
                              min="25"
                              max="210"
                              step="1"
                              value={barcodeCustomWidthMm}
                              onChange={(e) => setBarcodeCustomWidthMm(e.target.value)}
                              className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                              Alto (mm) · 15–297
                            </label>
                            <input
                              type="number"
                              min="15"
                              max="297"
                              step="1"
                              value={barcodeCustomHeightMm}
                              onChange={(e) => setBarcodeCustomHeightMm(e.target.value)}
                              className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-semibold text-neutral-500 mr-1">
                            Medidas rápidas:
                          </span>
                          {[
                            { w: '40', h: '20' },
                            { w: '50', h: '30' },
                            { w: '70', h: '35' },
                            { w: '100', h: '50' },
                          ].map((preset) => (
                            <button
                              key={`${preset.w}x${preset.h}`}
                              type="button"
                              onClick={() => {
                                setBarcodeCustomWidthMm(preset.w);
                                setBarcodeCustomHeightMm(preset.h);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#2c2825] hover:text-white border border-neutral-200 text-[10px] font-mono-num font-bold text-[#1c1917] cursor-pointer transition-colors"
                            >
                              {preset.w}×{preset.h} mm
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
                <p className="text-xs text-neutral-500 font-mono-num tabular-nums">
                  <strong className="text-[#1c1917]">{barcodePreviewTickets.length}</strong>{' '}
                  {barcodePreviewTickets.length === 1 ? 'etiqueta' : 'etiquetas'} ·{' '}
                  <strong className="text-[#1c1917]">
                    {activeBarcodeDims.widthMm}×{activeBarcodeDims.heightMm} mm
                  </strong>{' '}
                  · 300 DPI listo para imprimir
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBarcodeModalProduct(null)}
                    className="h-10 px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                    Cerrar
                  </button>
                  <button
                    type="button"
                    disabled={barcodePreviewTickets.length === 0}
                    onClick={() => {
                      const res = exportBarcodeTicketsToPng(
                        barcodePreviewTickets,
                        companySafe,
                        barcodeFormat,
                        activeBarcodeCustomDims
                      );
                      if (res) {
                        onNotify({
                          type: 'success',
                          title: 'PNG listo para imprimir descargado',
                          message: `${res.widthMm}×${res.heightMm} mm (${res.widthPx}×${res.heightPx} px · 300 DPI con escala física real y guías de corte).`,
                        });
                      }
                    }}
                    title={`Descargar imagen PNG en formato de impresión exacto (${activeBarcodeDims.widthMm}×${activeBarcodeDims.heightMm} mm · 300 DPI)`}
                    className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    <span>Descargar PNG Imprimible ({activeBarcodeDims.widthMm}×{activeBarcodeDims.heightMm} mm)</span>
                  </button>
                  <button
                    type="button"
                    disabled={barcodePreviewTickets.length === 0}
                    onClick={() => {
                      try {
                        printBarcodeTickets(
                          barcodePreviewTickets,
                          companySafe,
                          barcodeFormat,
                          activeBarcodeCustomDims
                        );
                      } catch (err) {
                        onNotify({
                          type: 'error',
                          title: 'No se pudo imprimir etiquetas',
                          message:
                            err instanceof Error
                              ? err.message
                              : 'Error al abrir el diálogo de impresión.',
                        });
                      }
                    }}
                    className="h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-45 transition-colors whitespace-nowrap"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir / Elegir Impresora</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL: CREAR / EDITAR MOVIMIENTO MANUAL DE KARDEX */}
      {movModalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingMovement) {
                setMovModalOpen(false);
                setEditingMovement(null);
              }
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-lg mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    {editingMovement ? 'Editar Movimiento Kardex' : 'Nuevo Movimiento de Kardex'}
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Recalcula el stock actual atómicamente en Supabase y sincroniza en vivo
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingMovement}
                  onClick={() => {
                    setMovModalOpen(false);
                    setEditingMovement(null);
                  }}
                  className="w-8 h-8 rounded-full hover:bg-neutral-200/70 text-neutral-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveMovement} className="p-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">
                    Producto *
                  </label>
                  <select
                    required
                    disabled={Boolean(editingMovement)}
                    value={movProductId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setMovProductId(nextId);
                      const found = physicalProductsForMov.find((p) => p.id === nextId);
                      if (found) setMovCostoUnitario(String(Number(found.costo_compra) || 0));
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] disabled:opacity-65"
                  >
                    <option value="">Seleccionar producto...</option>
                    {physicalProductsForMov.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.cod_prod} · {p.producto} (Stock: {p.stock_actual})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      Tipo *
                    </label>
                    <select
                      value={movTipo}
                      onChange={(e) => setMovTipo(e.target.value as KardexMovementType)}
                      className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    >
                      <option value="ENTRADA">ENTRADA (+)</option>
                      <option value="SALIDA">SALIDA (-)</option>
                      <option value="AJUSTE">AJUSTE (+/-)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      Cantidad *
                    </label>
                    <input
                      type="number"
                      required
                      step="1"
                      min={movTipo === 'AJUSTE' ? undefined : 1}
                      value={movCantidad}
                      onChange={(e) => setMovCantidad(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      Costo Unit. (S/)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={movCostoUnitario}
                      onChange={(e) => setMovCostoUnitario(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">
                    Motivo del movimiento *
                  </label>
                  <input
                    type="text"
                    required
                    value={movMotivo}
                    onChange={(e) => setMovMotivo(e.target.value)}
                    placeholder="Ej. Reposición directa, devolución, inventario físico..."
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1">
                    Referencia / Documento (opcional)
                  </label>
                  <input
                    type="text"
                    value={movReferencia}
                    onChange={(e) => setMovReferencia(e.target.value)}
                    placeholder="Ej. Guía GR-001, Acta de Inventario..."
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                {!editingMovement && (
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 mb-1">
                      Números de Serie S/N (opcional, uno por línea)
                    </label>
                    <textarea
                      rows={2}
                      value={movSerialesTexto}
                      onChange={(e) => setMovSerialesTexto(e.target.value)}
                      placeholder="SN-001&#10;SN-002"
                      className="w-full px-3.5 py-2 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825] resize-none"
                    />
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                  <button
                    type="button"
                    disabled={savingMovement}
                    onClick={() => {
                      setMovModalOpen(false);
                      setEditingMovement(null);
                    }}
                    className="h-10 px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingMovement}
                    className="h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {savingMovement ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>{editingMovement ? 'Guardar Cambios' : 'Registrar Movimiento'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
      </div>
  );
};
