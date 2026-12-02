import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  ShoppingCart,
  UserSearch,
  Trash2,
  Plus,
  Minus,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  X,
  Printer,
  FileText,
  Eye,
  Cpu,
  CreditCard,
  Banknote,
  Smartphone,
  Building,
  Hash,
  ArrowRight,
  PackageSearch,
  Wrench,
  Receipt,
  History,
  Ban,
  Check,
  FileSpreadsheet,
  Download,
  Phone,
  Split,
  Wallet,
  Gift,
  Lock,
  Truck,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  annulSaleInSupabase,
  deleteAdelantoInSupabase,
  registerSaleInSupabase,
  upsertClienteRecord,
} from '../lib/supabaseService';
import { recordSystemAuditEvent } from '../lib/systemAudit';
import {
  HARDWARE_CATEGORIES,
  PAYMENT_METHODS,
  PRODUCT_CATEGORIES,
  SALE_DOCUMENT_TYPES,
  SERVICE_CATEGORIES,
  SINGLE_PAYMENT_METHODS,
  type AdelantoDoc,
  type ClienteDoc,
  type CompanyInfo,
  type CorporateLogos,
  type CotizacionDoc,
  type GarantiaDoc,
  type GuiaRemisionDoc,
  type PagoDualDetalle,
  type PaymentMethod,
  type ProductoDoc,
  type RoundingRule,
  type SaleDocumentType,
  type SinglePaymentMethod,
  type ToastMessage,
  type UsuarioDoc,
  type VentaDoc,
  type VentaItem,
} from '../types';
import {
  applyRoundingRule,
  formatDateTime,
  formatPagoDualSummary,
  formatPEN,
  formatUSD,
  getDefaultSeriesForDocType,
  getNextComprobanteNumber,
  getPagoDualOperationCodes,
  getPagoDualSplits,
  getSaleDocumentMeta,
  isDateWithinRange,
  isServiceProduct,
  lookupDniOrRuc,
  toDateObj,
} from '../lib/utils';
import {
  exportProvisionalReceiptToPdf,
  exportSalesHistoryToPdf,
  exportSaleToPdf,
  printProvisionalReceipt,
  printSaleReceipt,
} from '../lib/exporters';
import { exportSalesHistoryTable, type TableExportFormat } from '../lib/tableExporters';
import { GuiaRemisionModule } from './GuiaRemisionModule';
import { GuiaRemisionModal } from './GuiaRemisionModal';

interface CartItem {
  producto_id: string;
  cod_prod: string;
  producto: string;
  es_servicio?: boolean;
  es_regalo?: boolean;
  precio_original?: number;
  marca?: string;
  modelo?: string;
  categoria?: string;
  cantidad: number;
  precio_unitario: number;
  costo_unitario: number;
  seriales_vendidos: string[];
}

interface PaymentSplitDraft {
  id: string;
  metodo: SinglePaymentMethod;
  monto: string;
  codigo_operacion: string;
}

const createDefaultPaymentSplits = (): PaymentSplitDraft[] => [
  { id: 'split-1', metodo: 'Efectivo', monto: '', codigo_operacion: '' },
  { id: 'split-2', metodo: 'Yape', monto: '', codigo_operacion: '' },
];

interface POSViewProps {
  productos: ProductoDoc[];
  cotizaciones: CotizacionDoc[];
  ventas: VentaDoc[];
  garantias?: GarantiaDoc[];
  guiasRemision?: GuiaRemisionDoc[];
  adelantos?: AdelantoDoc[];
  clientes?: ClienteDoc[];
  tipoCambio: number;
  roundingRule: RoundingRule;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  company: CompanyInfo;
  logos: CorporateLogos;
  pendingImportQuote: CotizacionDoc | null;
  onClearPendingImport: () => void;
  pendingProduct?: ProductoDoc | null;
  onClearPendingProduct?: () => void;
  targetTab?: 'pos' | 'historial' | 'adelantos' | 'guia' | null;
  onClearTargetTab?: () => void;
  onGuiasChanged?: () => Promise<void> | void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

export const POSView: React.FC<POSViewProps> = ({
  productos,
  cotizaciones,
  ventas,
  garantias = [],
  guiasRemision = [],
  adelantos = [],
  clientes = [],
  tipoCambio,
  roundingRule,
  dniRucToken,
  currentUser,
  company,
  logos,
  pendingImportQuote,
  onClearPendingImport,
  pendingProduct,
  onClearPendingProduct,
  targetTab,
  onClearTargetTab,
  onGuiasChanged,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'pos' | 'historial' | 'adelantos' | 'guia'>('pos');
  const [salesSearch, setSalesSearch] = useState('');
  const [salesDateFrom, setSalesDateFrom] = useState('');
  const [salesDateTo, setSalesDateTo] = useState('');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('ALL');
  const [voidingVentaId, setVoidingVentaId] = useState<string | null>(null);

  const [prodSearch, setProdSearch] = useState('');
  const [pickerCategory, setPickerCategory] = useState<string>('ALL');
  const [pickerType, setPickerType] = useState<'ALL' | 'producto' | 'servicio' | 'regalo'>('ALL');
  const [onlyInStock, setOnlyInStock] = useState(true);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [lastAddedCode, setLastAddedCode] = useState<string | null>(null);
  const [servicePriceDrafts, setServicePriceDrafts] = useState<Record<string, string>>({});
  const [subtotalDrafts, setSubtotalDrafts] = useState<Record<string, string>>({});
  const [marginDrafts, setMarginDrafts] = useState<Record<string, string>>({});
  const [serialPickerCode, setSerialPickerCode] = useState<string | null>(null);
  const [serialPickerSearch, setSerialPickerSearch] = useState('');
  const [serialPickerFilter, setSerialPickerFilter] = useState<'all' | 'selected' | 'available'>('all');

  // Issuing Company & Sale Document (Boleta / Factura / Nota de Venta — company, RUC, series & correlative are locked)
  const [tipoComprobante, setTipoComprobante] = useState<SaleDocumentType>('Boleta');
  const activeEmpresaNombre = (company.nombre || 'MEGA ERP').trim();
  const activeEmpresaRuc = (company.ruc || '').trim();
  const activeSerie = useMemo(
    () => getDefaultSeriesForDocType(tipoComprobante, company),
    [tipoComprobante, company]
  );
  const activeNumero = useMemo(
    () => getNextComprobanteNumber(ventas, activeSerie),
    [ventas, activeSerie]
  );

  const handleSelectComprobanteType = (nextType: SaleDocumentType) => {
    setTipoComprobante(nextType);
    if (nextType === 'Boleta') {
      setDocType('DNI');
      setClienteDni((prev) => prev.replace(/\D/g, '').slice(0, 8));
    } else if (nextType === 'Factura') {
      setDocType('RUC');
    }
  };

  // Client Lookup State
  const [docType, setDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [clienteDni, setClienteDni] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteCelular, setClienteCelular] = useState('');
  const [clienteDireccion, setClienteDireccion] = useState('');
  const [comentarios, setComentarios] = useState('');
  const [cotizacionOrigenId, setCotizacionOrigenId] = useState<string | null>(null);
  const [cotizacionOrigenNum, setCotizacionOrigenNum] = useState<string | null>(null);

  // Payment State (including Pago Dual / Múltiple with 2+ methods)
  const [metodoPago, setMetodoPago] = useState<PaymentMethod>('Efectivo');
  const [codigoTransaccion, setCodigoTransaccion] = useState('');
  const [paymentSplits, setPaymentSplits] = useState<PaymentSplitDraft[]>(createDefaultPaymentSplits);

  // Advance Payment / Recibo Provisional State
  const [activeAdelanto, setActiveAdelanto] = useState<AdelantoDoc | null>(null);
  const [advanceModalOpen, setAdvanceModalOpen] = useState(false);
  const [advanceDocType, setAdvanceDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [advanceClientDoc, setAdvanceClientDoc] = useState('');
  const [advanceClientName, setAdvanceClientName] = useState('');
  const [advanceClientPhone, setAdvanceClientPhone] = useState('');
  const [advanceClientAddress, setAdvanceClientAddress] = useState('');
  const [advanceLookupLoading, setAdvanceLookupLoading] = useState(false);
  const [advanceSunatInfo, setAdvanceSunatInfo] = useState<string | null>(null);
  const [advanceTotalEstStr, setAdvanceTotalEstStr] = useState('');
  const [advanceAmountStr, setAdvanceAmountStr] = useState('');
  const [advanceConcept, setAdvanceConcept] = useState('');
  const [advanceConceptTouched, setAdvanceConceptTouched] = useState(false);
  const [advanceItems, setAdvanceItems] = useState<VentaItem[]>([]);
  const [advanceItemSearch, setAdvanceItemSearch] = useState('');
  const [advanceItemFilter, setAdvanceItemFilter] = useState<'todos' | 'productos' | 'servicios'>('todos');
  const [advanceMethod, setAdvanceMethod] = useState<PaymentMethod>('Efectivo');
  const [advanceTxCode, setAdvanceTxCode] = useState('');
  const [advanceSplits, setAdvanceSplits] = useState<PaymentSplitDraft[]>(createDefaultPaymentSplits);
  const [savingAdvance, setSavingAdvance] = useState(false);
  const [receiptAdelanto, setReceiptAdelanto] = useState<AdelantoDoc | null>(null);
  const [adelantosSearch, setAdelantosSearch] = useState('');
  const [adelantosStatusFilter, setAdelantosStatusFilter] = useState<'pendiente' | 'aplicado' | 'anulado' | 'ALL'>('pendiente');
  const [voidingAdelantoId, setVoidingAdelantoId] = useState<string | null>(null);
  const [deletingAdelantoId, setDeletingAdelantoId] = useState<string | null>(null);

  // Glow & Lookup
  const [lookupLoading, setLookupLoading] = useState(false);
  const [glowState, setGlowState] = useState<'idle' | 'success' | 'error'>('idle');
  const [addressStatus, setAddressStatus] = useState<'idle' | 'sunat' | 'manual_needed'>('idle');

  // Modals & Processing
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteFilter, setQuoteFilter] = useState<'pendiente' | 'todas'>('pendiente');
  const [quoteSearch, setQuoteSearch] = useState('');
  const [detailProduct, setDetailProduct] = useState<ProductoDoc | null>(null);
  const [detailSerialSearch, setDetailSerialSearch] = useState('');
  const [submittingSale, setSubmittingSale] = useState(false);
  const [receiptSale, setReceiptSale] = useState<VentaDoc | null>(null);
  const [guiaPreselectedSale, setGuiaPreselectedSale] = useState<VentaDoc | null>(null);
  const [guiaModalOpen, setGuiaModalOpen] = useState(false);
  const [guiaModalSale, setGuiaModalSale] = useState<VentaDoc | null>(null);

  const openGuiaRemisionModal = (venta: VentaDoc) => {
    setGuiaModalSale(venta);
    setGuiaModalOpen(true);
    setReceiptSale(null);
  };

  useEffect(() => {
    if (!targetTab) return;
    setSubTab(targetTab);
    onClearTargetTab?.();
  }, [targetTab, onClearTargetTab]);

  const requiresTransactionCode = metodoPago !== 'Efectivo' && metodoPago !== 'Pago Dual';

  const productByCode = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) {
      map.set(p.cod_prod, p);
    }
    return map;
  }, [productos]);

  const totalActiveProducts = useMemo(
    () => productos.filter((p) => p.estado !== 'anulado').length,
    [productos]
  );

  const availablePickerCategories = useMemo(() => {
    const isServiceCatName = (cat: string) =>
      cat === 'Servicios Técnicos' || /servicio/i.test(cat);

    if (pickerType === 'producto') {
      const dynamicProdCats = productos
        .filter((p) => p.estado !== 'anulado' && !isServiceProduct(p))
        .map((p) => (p.categoria || '').trim())
        .filter((c) => Boolean(c) && !isServiceCatName(c));
      return Array.from(new Set([...PRODUCT_CATEGORIES, ...dynamicProdCats]));
    }

    if (pickerType === 'servicio') {
      const dynamicSrvCats = productos
        .filter((p) => p.estado !== 'anulado' && isServiceProduct(p))
        .map((p) => (p.categoria || '').trim())
        .filter((c) => Boolean(c) && isServiceCatName(c));
      return Array.from(new Set([...SERVICE_CATEGORIES, ...dynamicSrvCats]));
    }

    if (pickerType === 'regalo') {
      return ['Regalos'];
    }

    return Array.from(HARDWARE_CATEGORIES);
  }, [pickerType, productos]);

  // Keep pickerCategory valid whenever user switches between Todos / Productos / Servicios / Regalos
  useEffect(() => {
    if (pickerCategory !== 'ALL' && !availablePickerCategories.includes(pickerCategory)) {
      setPickerCategory('ALL');
    }
  }, [pickerCategory, availablePickerCategories]);

  const activeProducts = useMemo(() => {
    return productos.filter((p) => {
      if (p.estado === 'anulado') return false;
      const isSrv = isServiceProduct(p);
      const isGiftProd = !isSrv && (p.categoria === 'Regalos' || Boolean(p.es_regalo));
      if (pickerType === 'producto' && isSrv) return false;
      if (pickerType === 'servicio' && !isSrv) return false;
      if (pickerType === 'regalo' && !isGiftProd) return false;
      if (onlyInStock && !isSrv && Number(p.stock_actual) <= 0) return false;
      if (pickerCategory !== 'ALL' && (p.categoria || 'Otros') !== pickerCategory) {
        return false;
      }
      if (!prodSearch.trim()) return true;
      const q = prodSearch.toLowerCase();
      return (
        (p.producto || '').toLowerCase().includes(q) ||
        (p.cod_prod || '').toLowerCase().includes(q) ||
        (p.marca || '').toLowerCase().includes(q) ||
        (p.modelo || '').toLowerCase().includes(q) ||
        (p.categoria || '').toLowerCase().includes(q)
      );
    });
  }, [productos, prodSearch, pickerCategory, pickerType, onlyInStock]);

  // Relational Frequent Clients directory derived from Ventas + Cotizaciones + Adelantos
  const knownClients = useMemo(() => {
    const map = new Map<
      string,
      { doc: string; tipo: 'DNI' | 'RUC'; nombre: string; celular: string; direccion: string; ops: number }
    >();
    const addEntry = (docNum?: string, nombre?: string, direccion?: string, celular?: string) => {
      const cleanDoc = (docNum || '').replace(/\D/g, '');
      const cleanName = (nombre || '').trim();
      const cleanPhone = (celular || '').replace(/\D/g, '').slice(0, 9);
      if (!cleanName || cleanName.toUpperCase() === 'CLIENTE VARIOS') return;
      const key = cleanDoc && cleanDoc !== '00000000' ? cleanDoc : cleanName.toUpperCase();
      const prev = map.get(key);
      if (prev) {
        prev.ops += 1;
        if (!prev.direccion && direccion) prev.direccion = direccion;
        if (!prev.celular && cleanPhone) prev.celular = cleanPhone;
      } else {
        map.set(key, {
          doc: cleanDoc === '00000000' ? '' : cleanDoc,
          tipo: cleanDoc.length === 11 ? 'RUC' : 'DNI',
          nombre: cleanName,
          celular: cleanPhone,
          direccion: (direccion || '').trim(),
          ops: 1,
        });
      }
    };
    for (const v of ventas) {
      if (v.estado !== 'anulada') {
        addEntry(v.cliente_dni, v.cliente_nombre, v.cliente_direccion, v.cliente_celular);
      }
    }
    for (const c of cotizaciones) {
      addEntry(c.cliente_doc, c.cliente_nombre, c.cliente_direccion, c.cliente_celular);
    }
    for (const a of adelantos) {
      if (a.estado !== 'anulado') {
        addEntry(a.cliente_doc, a.cliente_nombre, a.cliente_direccion, a.cliente_celular);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.ops - a.ops)
      .slice(0, 25);
  }, [ventas, cotizaciones, adelantos]);

  // Pending & filtered provisional advance receipts
  const pendingAdelantos = useMemo(
    () =>
      adelantos
        .filter((a) => a.estado === 'pendiente')
        .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime()),
    [adelantos]
  );

  const filteredAdelantos = useMemo(() => {
    return adelantos
      .filter((a) => (adelantosStatusFilter === 'ALL' ? true : a.estado === adelantosStatusFilter))
      .filter((a) => {
        if (!adelantosSearch.trim()) return true;
        const q = adelantosSearch.trim().toLowerCase();
        return (
          (a.numero_recibo || '').toLowerCase().includes(q) ||
          (a.cliente_nombre || '').toLowerCase().includes(q) ||
          (a.cliente_doc || '').toLowerCase().includes(q) ||
          (a.cliente_celular || '').toLowerCase().includes(q) ||
          (a.concepto || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [adelantos, adelantosStatusFilter, adelantosSearch]);

  const nextAdelantoNumber = useMemo(() => {
    const year = new Date().getFullYear();
    const prefix = `RP-${year}-`;
    let maxSeq = 0;
    for (const a of adelantos) {
      if (a.numero_recibo && a.numero_recibo.startsWith(prefix)) {
        const seq = parseInt(a.numero_recibo.slice(prefix.length), 10);
        if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }, [adelantos]);

  const pendingQuotes = useMemo(
    () =>
      cotizaciones
        .filter((c) => c.estado === 'pendiente')
        .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime()),
    [cotizaciones]
  );

  const quoteNumberById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cotizaciones) map.set(c.id, c.numero_cotizacion);
    return map;
  }, [cotizaciones]);

  const filteredSales = useMemo(() => {
    return ventas
      .filter((v) => {
        if (salesPaymentFilter !== 'ALL' && (v.metodo_pago || 'Efectivo') !== salesPaymentFilter) {
          return false;
        }
        if (!isDateWithinRange(v.fecha, salesDateFrom, salesDateTo)) {
          return false;
        }
        if (!salesSearch.trim()) return true;
        const q = salesSearch.trim().toLowerCase();
        const qDigits = q.replace(/\D/g, '');
        const clientDocClean = (v.cliente_dni || '').replace(/\D/g, '');
        return (
          (v.cliente_nombre || '').toLowerCase().includes(q) ||
          (v.cliente_dni || '').toLowerCase().includes(q) ||
          (qDigits.length > 0 && clientDocClean.includes(qDigits)) ||
          (v.metodo_pago || '').toLowerCase().includes(q) ||
          (v.codigo_transaccion || '').toLowerCase().includes(q) ||
          (v.comprobante_completo || '').toLowerCase().includes(q) ||
          (v.serie_comprobante || '').toLowerCase().includes(q) ||
          (v.tipo_comprobante || '').toLowerCase().includes(q) ||
          (v.empresa_nombre || '').toLowerCase().includes(q) ||
          v.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [ventas, salesSearch, salesDateFrom, salesDateTo, salesPaymentFilter]);

  const filteredSalesTotal = useMemo(
    () =>
      filteredSales
        .filter((v) => v.estado !== 'anulada')
        .reduce((acc, v) => acc + (Number(v.total) || 0), 0),
    [filteredSales]
  );

  const handleExportSalesHistory = (format: TableExportFormat) => {
    if (filteredSales.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin datos para exportar',
        message: 'No hay ventas en la vista actual para generar el archivo.',
      });
      return;
    }
    try {
      const result = exportSalesHistoryTable(filteredSales, company, tipoCambio, format);
      onNotify({
        type: 'success',
        title: `Historial exportado (${format.toUpperCase()})`,
        message: `${result.count} ventas exportadas en ${result.filename}`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al exportar ventas',
        message: err instanceof Error ? err.message : 'Intenta nuevamente.',
      });
    }
  };

  const handleExportSalesHistoryPdf = () => {
    if (filteredSales.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin datos para exportar',
        message: 'No hay ventas en la vista actual para generar el PDF.',
      });
      return;
    }
    try {
      const filterParts: string[] = [];
      if (salesSearch.trim()) filterParts.push(`Búsqueda: "${salesSearch.trim()}"`);
      if (salesDateFrom) filterParts.push(`Desde: ${salesDateFrom}`);
      if (salesDateTo) filterParts.push(`Hasta: ${salesDateTo}`);
      if (salesPaymentFilter !== 'ALL') filterParts.push(`Pago: ${salesPaymentFilter}`);
      const filterSummary = filterParts.length > 0 ? filterParts.join(' · ') : undefined;

      const result = exportSalesHistoryToPdf(
        filteredSales,
        company,
        logos,
        tipoCambio,
        filterSummary
      );
      onNotify({
        type: 'success',
        title: 'PDF de ventas descargado',
        message: `${result.count} ventas exportadas en ${result.filename}`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al generar PDF de ventas',
        message: err instanceof Error ? err.message : 'Intenta nuevamente.',
      });
    }
  };

  const filteredModalQuotes = useMemo(() => {
    return cotizaciones
      .filter((c) => (quoteFilter === 'pendiente' ? c.estado === 'pendiente' : true))
      .filter((c) => {
        if (!quoteSearch.trim()) return true;
        const q = quoteSearch.toLowerCase();
        return (
          (c.numero_cotizacion || '').toLowerCase().includes(q) ||
          (c.cliente_nombre || '').toLowerCase().includes(q) ||
          (c.cliente_doc || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [cotizaciones, quoteFilter, quoteSearch]);

  // Live stock + available serials validation (services never have stock conflicts)
  const cartWithStock = useMemo(() => {
    return cart.map((item) => {
      const prod = productByCode.get(item.cod_prod);
      const isSrv = Boolean(item.es_servicio || isServiceProduct(prod));
      const liveStock = isSrv
        ? Number.POSITIVE_INFINITY
        : prod && prod.estado !== 'anulado'
        ? Number(prod.stock_actual)
        : 0;
      const availableSerials = isSrv ? [] : prod?.seriales || [];
      const missingStock = isSrv
        ? false
        : !prod || prod.estado === 'anulado' || item.cantidad > liveStock;
      const isGiftEligible =
        !isSrv &&
        ((prod?.categoria || item.categoria || '').trim().toLowerCase() === 'regalos' ||
          Boolean(prod?.es_regalo) ||
          Boolean(item.es_regalo));
      const baseCost =
        item.costo_unitario > 0 ? item.costo_unitario : prod?.costo_compra || 0;
      return {
        ...item,
        es_servicio: isSrv,
        producto_id: prod?.id || item.producto_id,
        modelo: prod?.modelo || '',
        categoria: prod?.categoria || item.categoria,
        baseCost,
        isGiftEligible,
        liveStock,
        availableSerials,
        missingStock,
      };
    });
  }, [cart, productByCode]);

  const stockConflicts = useMemo(
    () => cartWithStock.filter((i) => i.missingStock),
    [cartWithStock]
  );
  const hasStockConflict = stockConflicts.length > 0;
  const missingSerialItems = useMemo(
    () =>
      cartWithStock.filter(
        (i) =>
          !i.es_servicio &&
          i.availableSerials.length > 0 &&
          i.seriales_vendidos.length !== i.cantidad
      ),
    [cartWithStock]
  );
  const hasSerialConflict = missingSerialItems.length > 0;
  const activeSerialItem = useMemo(
    () => (serialPickerCode ? cartWithStock.find((i) => i.cod_prod === serialPickerCode) || null : null),
    [serialPickerCode, cartWithStock]
  );
  const totalUnits = useMemo(() => cart.reduce((acc, i) => acc + i.cantidad, 0), [cart]);
  const cartTotal = useMemo(
    () => Math.round(cart.reduce((acc, i) => acc + i.cantidad * i.precio_unitario, 0) * 100) / 100,
    [cart]
  );
  const appliedAdvanceAmount = useMemo(
    () =>
      activeAdelanto
        ? Math.min(cartTotal, Math.max(0, Number(activeAdelanto.monto_adelanto) || 0))
        : 0,
    [activeAdelanto, cartTotal]
  );
  const netToCollect = useMemo(
    () => Math.max(0, Math.round((cartTotal - appliedAdvanceAmount) * 100) / 100),
    [cartTotal, appliedAdvanceAmount]
  );
  const cartOpGravada = cartTotal / 1.18;
  const cartIgv = cartTotal - cartOpGravada;
  const [totalPenInt, totalPenDec = '00'] = formatPEN(netToCollect).split('.');

  const parsedPaymentSplits = useMemo(
    () =>
      paymentSplits.map((sp) => {
        const raw = parseFloat(sp.monto);
        const amount = Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : 0;
        return { ...sp, amount };
      }),
    [paymentSplits]
  );

  const dualAssignedTotal = useMemo(
    () =>
      Math.round(
        parsedPaymentSplits.reduce((acc, sp) => acc + sp.amount, 0) * 100
      ) / 100,
    [parsedPaymentSplits]
  );

  const dualRemaining = useMemo(
    () => Math.round((netToCollect - dualAssignedTotal) * 100) / 100,
    [netToCollect, dualAssignedTotal]
  );

  const dualHasEmptySplit = useMemo(
    () => parsedPaymentSplits.some((sp) => sp.amount <= 0),
    [parsedPaymentSplits]
  );

  const dualSumDiff = Math.abs(dualRemaining);
  const dualPaymentInvalid =
    metodoPago === 'Pago Dual' &&
    netToCollect > 0 &&
    (parsedPaymentSplits.length < 2 || dualHasEmptySplit || dualSumDiff > 0.05);

  const handleAddPaymentSplit = () => {
    setPaymentSplits((prev) => {
      if (prev.length >= SINGLE_PAYMENT_METHODS.length) return prev;
      const used = new Set(prev.map((p) => p.metodo));
      const nextMethod =
        SINGLE_PAYMENT_METHODS.find((m) => !used.has(m)) || SINGLE_PAYMENT_METHODS[0];
      return [
        ...prev,
        {
          id: `split-${Date.now()}-${prev.length + 1}`,
          metodo: nextMethod,
          monto: '',
          codigo_operacion: '',
        },
      ];
    });
  };

  const handleRemovePaymentSplit = (id: string) => {
    setPaymentSplits((prev) => (prev.length > 2 ? prev.filter((p) => p.id !== id) : prev));
  };

  const handleUpdatePaymentSplit = (
    id: string,
    patch: Partial<Pick<PaymentSplitDraft, 'metodo' | 'monto' | 'codigo_operacion'>>
  ) => {
    setPaymentSplits((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
    );
  };

  const handleAddAdvanceSplit = () => {
    setAdvanceSplits((prev) => {
      if (prev.length >= SINGLE_PAYMENT_METHODS.length) return prev;
      const used = new Set(prev.map((p) => p.metodo));
      const nextMethod =
        SINGLE_PAYMENT_METHODS.find((m) => !used.has(m)) || SINGLE_PAYMENT_METHODS[0];
      return [
        ...prev,
        {
          id: `adv-split-${Date.now()}-${prev.length + 1}`,
          metodo: nextMethod,
          monto: '',
          codigo_operacion: '',
        },
      ];
    });
  };

  const handleRemoveAdvanceSplit = (id: string) => {
    setAdvanceSplits((prev) => (prev.length > 2 ? prev.filter((p) => p.id !== id) : prev));
  };

  const handleUpdateAdvanceSplit = (
    id: string,
    patch: Partial<Pick<PaymentSplitDraft, 'metodo' | 'monto' | 'codigo_operacion'>>
  ) => {
    setAdvanceSplits((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...patch } : p))
    );
  };

  const hasClientData = Boolean(
    clienteDni.trim() ||
      clienteNombre.trim() ||
      clienteCelular.trim() ||
      clienteDireccion.trim() ||
      comentarios.trim()
  );

  // Keyboard shortcuts: F2 opens Product Picker, Escape closes topmost modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (serialPickerCode) {
          setSerialPickerCode(null);
        } else if (detailProduct) {
          setDetailProduct(null);
        } else if (advanceModalOpen) {
          setAdvanceModalOpen(false);
        } else if (receiptAdelanto) {
          setReceiptAdelanto(null);
        } else if (productPickerOpen) {
          setProductPickerOpen(false);
        } else if (quoteModalOpen) {
          setQuoteModalOpen(false);
        } else if (receiptSale) {
          setReceiptSale(null);
        }
        return;
      }

      if (
        e.key === 'F2' &&
        subTab === 'pos' &&
        !serialPickerCode &&
        !productPickerOpen &&
        !quoteModalOpen &&
        !receiptSale &&
        !detailProduct &&
        !advanceModalOpen &&
        !receiptAdelanto
      ) {
        e.preventDefault();
        setProdSearch('');
        setPickerCategory('ALL');
        setPickerType('ALL');
        setProductPickerOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    subTab,
    serialPickerCode,
    productPickerOpen,
    quoteModalOpen,
    receiptSale,
    detailProduct,
    advanceModalOpen,
    receiptAdelanto,
  ]);

  const triggerGlow = (type: 'success' | 'error') => {
    setGlowState('idle');
    requestAnimationFrame(() => {
      setGlowState(type);
      setTimeout(() => setGlowState('idle'), 1250);
    });
  };

  const openProductPicker = () => {
    setProdSearch('');
    setPickerCategory('ALL');
    setPickerType('ALL');
    setProductPickerOpen(true);
  };

  const clearClientFields = () => {
    setClienteDni('');
    setClienteNombre('');
    setClienteCelular('');
    setClienteDireccion('');
    setComentarios('');
    setAddressStatus('idle');
  };

  const applyImportedQuote = (cot: CotizacionDoc) => {
    setSubTab('pos');
    const cleanDoc = (cot.cliente_doc || '').replace(/\D/g, '');
    const inferredDocType = cleanDoc.length === 11 ? 'RUC' : 'DNI';
    setDocType(inferredDocType);
    handleSelectComprobanteType(inferredDocType === 'RUC' ? 'Factura' : 'Boleta');
    setClienteDni(cot.cliente_doc || '');
    setClienteNombre(cot.cliente_nombre || '');
    if (cot.cliente_celular) {
      setClienteCelular(cot.cliente_celular.replace(/\D/g, '').slice(0, 9));
    }
    setClienteDireccion(cot.cliente_direccion || '');
    setComentarios(cot.comentarios || `Importado de ${cot.numero_cotizacion}`);
    setCotizacionOrigenId(cot.id);
    setCotizacionOrigenNum(cot.numero_cotizacion);

    let stockIssues = 0;
    const loadedCart: CartItem[] = (cot.items || []).map((it) => {
      const liveProd = productByCode.get(it.cod_prod);
      const isSrv = Boolean(it.es_servicio || isServiceProduct(liveProd));
      const isGift = !isSrv && Boolean(it.es_regalo || liveProd?.es_regalo || liveProd?.categoria === 'Regalos');
      const stock = liveProd && liveProd.estado !== 'anulado' ? Number(liveProd.stock_actual) : 0;
      if (!isSrv && it.cantidad > stock) stockIssues++;
      const liveSerialSet = new Set(liveProd?.seriales || []);
      const carriedSerials = isSrv
        ? []
        : (it.seriales_seleccionados || [])
            .filter((sn) => liveSerialSet.has(sn))
            .slice(0, it.cantidad);
      const regularPrice = applyRoundingRule(
        it.precio_original ?? (liveProd ? liveProd.precio_venta : it.precio_unitario),
        roundingRule
      );
      return {
        producto_id: liveProd?.id || it.producto_id || '',
        cod_prod: it.cod_prod,
        producto: it.producto,
        es_servicio: isSrv,
        es_regalo: isGift,
        precio_original: regularPrice,
        marca: liveProd?.marca || it.marca,
        modelo: liveProd?.modelo || it.modelo,
        categoria: liveProd?.categoria || it.categoria,
        cantidad: it.cantidad,
        precio_unitario: isGift ? 0 : applyRoundingRule(it.precio_unitario, roundingRule),
        costo_unitario: liveProd ? liveProd.costo_compra : it.costo_unitario,
        seriales_vendidos: carriedSerials,
      };
    });

    setCart(loadedCart);
    setQuoteModalOpen(false);
    triggerGlow('success');

    if (stockIssues > 0) {
      onNotify({
        type: 'warning',
        title: `Cotización ${cot.numero_cotizacion} importada con alertas`,
        message: `${stockIssues} ítem(s) superan el stock actual. Ajusta las cantidades antes de cobrar.`,
      });
    } else {
      onNotify({
        type: 'success',
        title: `Cotización ${cot.numero_cotizacion} cargada`,
        message: 'Cliente, ítems y stock validados en tiempo real.',
      });
    }
  };

  useEffect(() => {
    if (pendingImportQuote) {
      applyImportedQuote(pendingImportQuote);
      onClearPendingImport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingImportQuote]);

  useEffect(() => {
    if (pendingProduct) {
      handleAddToCart(pendingProduct);
      onNotify({
        type: 'success',
        title: 'Producto añadido desde Kardex',
        message: `${pendingProduct.cod_prod} · ${pendingProduct.producto}`,
      });
      onClearPendingProduct?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingProduct]);

  const handleLookupDniRuc = async (overrideDoc?: string, overrideType?: 'DNI' | 'RUC') => {
    const rawNumber = (overrideDoc ?? clienteDni).replace(/\D/g, '');
    const effectiveType: 'DNI' | 'RUC' =
      overrideType ?? (rawNumber.length === 11 ? 'RUC' : rawNumber.length === 8 ? 'DNI' : docType);

    if (effectiveType !== docType) {
      setDocType(effectiveType);
    }

    setLookupLoading(true);
    try {
      // First check local Supabase `clientes` cache for instant autocomplete
      const cachedClient = clientes.find((c) => c.num_doc.replace(/\D/g, '') === rawNumber);
      if (cachedClient) {
        setClienteDni(cachedClient.num_doc);
        setClienteNombre(cachedClient.nombre);
        const savedAddress = (cachedClient.direccion || '').trim();
        setClienteDireccion(savedAddress);
        setAddressStatus(savedAddress ? 'sunat' : 'manual_needed');
        if (cachedClient.telefono) {
          setClienteCelular(cachedClient.telefono.replace(/\D/g, '').slice(0, 9));
        }
        if (effectiveType === 'RUC' && tipoComprobante !== 'Factura') {
          handleSelectComprobanteType('Factura');
        } else if (effectiveType === 'DNI' && tipoComprobante === 'Factura') {
          handleSelectComprobanteType('Boleta');
        }
        triggerGlow('success');
        onNotify({
          type: 'success',
          title: `Cliente cargado desde Supabase (${effectiveType})`,
          message: `${cachedClient.nombre}${savedAddress ? ` · ${savedAddress}` : ''}`,
        });
        setLookupLoading(false);
        return;
      }

      const res = await lookupDniOrRuc(rawNumber, dniRucToken, effectiveType);
      setClienteDni(res.documento);
      setClienteNombre(res.nombre);
      const sunatAddress = (res.direccion || '').trim();
      if (sunatAddress) {
        setClienteDireccion(sunatAddress);
        setAddressStatus('sunat');
      } else {
        setClienteDireccion('');
        setAddressStatus('manual_needed');
      }
      if (res.tipo === 'RUC' && tipoComprobante !== 'Factura') {
        handleSelectComprobanteType('Factura');
      } else if (res.tipo === 'DNI' && tipoComprobante === 'Factura') {
        handleSelectComprobanteType('Boleta');
      }
      void upsertClienteRecord({
        tipo_doc: res.tipo,
        num_doc: res.documento,
        nombre: res.nombre,
        direccion: sunatAddress,
      });
      triggerGlow('success');
      const statusSuffix =
        res.estado || res.condicion
          ? ` (${[res.estado, res.condicion].filter(Boolean).join(' · ')})`
          : '';
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado (${res.source || 'SUNAT/RENIEC'})`,
        message: sunatAddress
          ? `${res.nombre}${statusSuffix} · Dirección SUNAT cargada.`
          : `${res.nombre}${statusSuffix} · Sin dirección en ${res.tipo === 'RUC' ? 'SUNAT' : 'RENIEC'} (puedes ingresarla manualmente).`,
      });
    } catch (err) {
      triggerGlow('error');
      onNotify({
        type: 'error',
        title: 'Consulta sin resultados',
        message: err instanceof Error ? err.message : 'Verifica el número ingresado.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  const markRecentlyAdded = (code: string) => {
    setLastAddedCode(code);
    window.setTimeout(() => {
      setLastAddedCode((curr) => (curr === code ? null : curr));
    }, 1500);
  };

  const handleAddToCart = (prod: ProductoDoc, overridePrice?: number, asGift = false) => {
    const isSrv = isServiceProduct(prod);
    const isGift = !isSrv && (asGift || prod.categoria === 'Regalos' || Boolean(prod.es_regalo));
    const draftStr = isSrv ? servicePriceDrafts[prod.cod_prod] : undefined;
    const draftNum = draftStr !== undefined ? parseFloat(draftStr) : NaN;
    const regularPrice =
      overridePrice !== undefined && Number.isFinite(overridePrice) && overridePrice >= 0
        ? overridePrice
        : isSrv && Number.isFinite(draftNum) && draftNum >= 0
        ? draftNum
        : applyRoundingRule(prod.precio_venta, roundingRule);
    const finalUnitPrice = isGift ? 0 : regularPrice;

    setCart((prev) => {
      const existing = prev.find((i) => i.cod_prod === prod.cod_prod);
      if (existing) {
        const nextQty = existing.cantidad + 1;
        return prev.map((i) =>
          i.cod_prod === prod.cod_prod
            ? {
                ...i,
                cantidad: nextQty,
                es_regalo: asGift ? true : i.es_regalo,
                precio_original: i.precio_original ?? regularPrice,
                precio_unitario: asGift
                  ? 0
                  : isSrv
                  ? regularPrice
                  : i.es_regalo
                  ? 0
                  : i.precio_unitario,
              }
            : i
        );
      }
      return [
        ...prev,
        {
          producto_id: prod.id,
          cod_prod: prod.cod_prod,
          producto: prod.producto,
          es_servicio: isSrv,
          es_regalo: isGift,
          precio_original: regularPrice,
          marca: prod.marca,
          modelo: prod.modelo,
          categoria: prod.categoria,
          cantidad: 1,
          precio_unitario: finalUnitPrice,
          costo_unitario: prod.costo_compra,
          seriales_vendidos: [],
        },
      ];
    });
    markRecentlyAdded(prod.cod_prod);
  };

  const handleToggleCartGift = (cod: string) => {
    setSubtotalDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    setMarginDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    setCart((prev) =>
      prev.map((item) => {
        if (item.cod_prod !== cod || item.es_servicio) return item;
        const nextGift = !item.es_regalo;
        const liveProd = productByCode.get(cod);
        const fallbackRegular =
          item.precio_original && item.precio_original > 0
            ? item.precio_original
            : item.precio_unitario > 0
            ? item.precio_unitario
            : liveProd
            ? applyRoundingRule(liveProd.precio_venta, roundingRule)
            : 0;
        return {
          ...item,
          es_regalo: nextGift,
          precio_original: fallbackRegular,
          precio_unitario: nextGift ? 0 : fallbackRegular,
        };
      })
    );
  };

  const handleUpdateCartItemPrice = (cod: string, rawPrice: number) => {
    const safePrice = Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice * 100) / 100 : 0;
    setCart((prev) =>
      prev.map((i) => (i.cod_prod === cod ? { ...i, precio_unitario: safePrice } : i))
    );
    setServicePriceDrafts((prev) => ({
      ...prev,
      [cod]: String(safePrice),
    }));
    setSubtotalDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    setMarginDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
  };

  const handleUpdateCartItemSubtotal = (cod: string, rawValueStr: string, qty: number) => {
    setSubtotalDrafts((prev) => ({ ...prev, [cod]: rawValueStr }));
    setMarginDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    const parsed = parseFloat(rawValueStr);
    if (!Number.isFinite(parsed) || parsed < 0 || qty <= 0) return;
    const nextUnit = Math.round((parsed / qty) * 10000) / 10000;
    setCart((prev) =>
      prev.map((i) => (i.cod_prod === cod ? { ...i, precio_unitario: nextUnit } : i))
    );
  };

  const getItemMarginPct = (precioUnitario: number, baseCost: number): number => {
    if (!baseCost || baseCost <= 0) return 0;
    return Math.round(((precioUnitario - baseCost) / baseCost) * 1000) / 10;
  };

  const handleUpdateCartItemMargin = (cod: string, rawPctStr: string, baseCost: number) => {
    setMarginDrafts((prev) => ({ ...prev, [cod]: rawPctStr }));
    const parsedPct = parseFloat(rawPctStr);
    if (!Number.isFinite(parsedPct) || parsedPct < -99 || baseCost <= 0) return;
    const rawUnit = Math.max(0, baseCost * (1 + parsedPct / 100));
    const nextUnit = applyRoundingRule(rawUnit, roundingRule);
    setSubtotalDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    setCart((prev) =>
      prev.map((i) =>
        i.cod_prod === cod
          ? { ...i, precio_unitario: nextUnit, precio_original: nextUnit }
          : i
      )
    );
  };

  const advanceItemsTotal = useMemo(
    () =>
      Math.round(
        advanceItems.reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0) * 100
      ) / 100,
    [advanceItems]
  );

  const advanceCatalogResults = useMemo(() => {
    const q = advanceItemSearch.trim().toLowerCase();
    return productos
      .filter((p) => {
        if (p.estado === 'anulado') return false;
        const srv = isServiceProduct(p);
        if (advanceItemFilter === 'servicios' && !srv) return false;
        if (advanceItemFilter === 'productos' && srv) return false;
        if (!q) return true;
        return (
          p.producto.toLowerCase().includes(q) ||
          p.cod_prod.toLowerCase().includes(q) ||
          (p.marca || '').toLowerCase().includes(q) ||
          (p.modelo || '').toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 40);
  }, [productos, advanceItemFilter, advanceItemSearch]);

  const buildAdvanceConceptFromItems = (items: VentaItem[]) => {
    if (items.length === 0) return 'Pago anticipado / separación de productos o servicios';
    const summary = items
      .map((i) => `${i.cantidad}x ${i.producto}`)
      .join(', ')
      .slice(0, 160);
    return `Pago anticipado / referencia: ${summary}`;
  };

  const syncAdvanceItemsState = (nextItems: VentaItem[], forceAutoConcept = false) => {
    setAdvanceItems(nextItems);
    const nextTotal =
      Math.round(nextItems.reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0) * 100) /
      100;
    setAdvanceTotalEstStr(nextTotal > 0 ? nextTotal.toFixed(2) : '');
    if (forceAutoConcept || !advanceConceptTouched) {
      setAdvanceConcept(buildAdvanceConceptFromItems(nextItems));
    }
  };

  const handleAddCatalogItemToAdvance = (prod: ProductoDoc) => {
    const srv = isServiceProduct(prod);
    const existingIdx = advanceItems.findIndex((it) => it.cod_prod === prod.cod_prod);
    let nextItems: VentaItem[];
    if (existingIdx >= 0) {
      nextItems = advanceItems.map((it, i) =>
        i === existingIdx ? { ...it, cantidad: it.cantidad + 1 } : it
      );
    } else {
      const newItem: VentaItem = {
        producto_id: prod.id,
        cod_prod: prod.cod_prod,
        producto: prod.producto,
        cantidad: 1,
        precio_unitario: Number(prod.precio_venta) || 0,
        costo_unitario: Number(prod.costo_compra) || 0,
        ...(srv ? { es_servicio: true } : {}),
        ...(prod.marca ? { marca: prod.marca } : {}),
        ...(prod.modelo ? { modelo: prod.modelo } : {}),
        ...(prod.categoria ? { categoria: prod.categoria } : {}),
      };
      nextItems = [...advanceItems, newItem];
    }
    syncAdvanceItemsState(nextItems);
  };

  const handleUpdateAdvanceItemQty = (index: number, delta: number) => {
    const nextItems = advanceItems
      .map((it, i) => (i === index ? { ...it, cantidad: it.cantidad + delta } : it))
      .filter((it) => it.cantidad > 0);
    syncAdvanceItemsState(nextItems);
  };

  const handleUpdateAdvanceItemPrice = (index: number, rawValue: string) => {
    const parsed = parseFloat(rawValue);
    const nextPrice = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) / 100 : 0;
    const nextItems = advanceItems.map((it, i) =>
      i === index ? { ...it, precio_unitario: nextPrice } : it
    );
    syncAdvanceItemsState(nextItems);
  };

  const handleRemoveAdvanceItem = (index: number) => {
    const nextItems = advanceItems.filter((_, i) => i !== index);
    syncAdvanceItemsState(nextItems);
  };

  const openAdvanceReceiptModal = () => {
    const cleanExistingDoc = clienteDni.replace(/\D/g, '');
    const inferredDocType: 'DNI' | 'RUC' =
      cleanExistingDoc.length === 11 ? 'RUC' : cleanExistingDoc.length === 8 ? 'DNI' : docType;
    const seededItems: VentaItem[] = cartWithStock.map((i) => ({
      ...(i.producto_id ? { producto_id: i.producto_id } : {}),
      cod_prod: i.cod_prod,
      producto: i.producto,
      cantidad: i.cantidad,
      precio_unitario: i.precio_unitario,
      costo_unitario: i.costo_unitario,
      ...(i.es_servicio ? { es_servicio: true } : {}),
      ...(i.marca ? { marca: i.marca } : {}),
      ...(i.modelo ? { modelo: i.modelo } : {}),
      ...(i.categoria ? { categoria: i.categoria } : {}),
    }));
    const seededTotal =
      Math.round(
        seededItems.reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0) * 100
      ) / 100;

    setAdvanceDocType(inferredDocType);
    setAdvanceClientDoc(cleanExistingDoc === '00000000' ? '' : cleanExistingDoc);
    setAdvanceClientName(
      clienteNombre.trim().toUpperCase() === 'CLIENTE VARIOS' ? '' : clienteNombre.trim()
    );
    setAdvanceClientPhone(clienteCelular.replace(/\D/g, '').slice(0, 9));
    setAdvanceClientAddress(clienteDireccion.trim());
    setAdvanceSunatInfo(null);
    setAdvanceItems(seededItems);
    setAdvanceItemSearch('');
    setAdvanceItemFilter('todos');
    setAdvanceConceptTouched(false);
    setAdvanceTotalEstStr(seededTotal > 0 ? seededTotal.toFixed(2) : '');
    setAdvanceAmountStr(
      seededTotal > 0 ? (Math.round(seededTotal * 0.5 * 100) / 100).toFixed(2) : ''
    );
    setAdvanceConcept(buildAdvanceConceptFromItems(seededItems));
    setAdvanceMethod('Efectivo');
    setAdvanceTxCode('');
    setAdvanceSplits(createDefaultPaymentSplits());
    setAdvanceModalOpen(true);
  };

  const handleAdvanceLookupSunat = async (overrideDoc?: string, overrideType?: 'DNI' | 'RUC') => {
    const rawNumber = (overrideDoc ?? advanceClientDoc).replace(/\D/g, '');
    const effectiveType: 'DNI' | 'RUC' =
      overrideType ??
      (rawNumber.length === 11 ? 'RUC' : rawNumber.length === 8 ? 'DNI' : advanceDocType);

    if (effectiveType !== advanceDocType) {
      setAdvanceDocType(effectiveType);
    }

    const expectedLen = effectiveType === 'RUC' ? 11 : 8;
    if (rawNumber.length !== expectedLen) {
      onNotify({
        type: 'warning',
        title: `${effectiveType} incompleto`,
        message: `Ingresa exactamente ${expectedLen} dígitos para consultar en ${
          effectiveType === 'RUC' ? 'SUNAT' : 'RENIEC'
        }.`,
      });
      return;
    }

    setAdvanceLookupLoading(true);
    setAdvanceSunatInfo(null);
    try {
      const res = await lookupDniOrRuc(rawNumber, dniRucToken, effectiveType);
      setAdvanceClientDoc(res.documento);
      setAdvanceClientName(res.nombre);
      const sunatAddress = (res.direccion || '').trim();
      if (sunatAddress) {
        setAdvanceClientAddress(sunatAddress);
      }
      const statusSuffix = [res.estado, res.condicion].filter(Boolean).join(' · ');
      setAdvanceSunatInfo(
        `Verificado en ${res.source || (res.tipo === 'RUC' ? 'SUNAT' : 'RENIEC')}${
          statusSuffix ? ` · ${statusSuffix}` : ''
        }`
      );
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado (${res.source || 'SUNAT/RENIEC'})`,
        message: sunatAddress
          ? `${res.nombre} · Dirección cargada automáticamente.`
          : `${res.nombre} · Datos del cliente cargados correctamente.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Consulta SUNAT/RENIEC sin resultados',
        message: err instanceof Error ? err.message : 'Verifica el número de documento ingresado.',
      });
    } finally {
      setAdvanceLookupLoading(false);
    }
  };

  const handleSaveProvisionalReceipt = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanDoc = advanceClientDoc.replace(/\D/g, '');
    const expectedLen = advanceDocType === 'RUC' ? 11 : 8;
    if (cleanDoc.length !== expectedLen) {
      onNotify({
        type: 'error',
        title: `${advanceDocType} del cliente requerido`,
        message: `Ingresa un ${advanceDocType} válido de ${expectedLen} dígitos y consulta con SUNAT/RENIEC.`,
      });
      return;
    }

    const cleanName = advanceClientName.trim();
    if (!cleanName) {
      onNotify({
        type: 'error',
        title: 'Nombre o Razón Social requerido',
        message: 'Consulta el documento en SUNAT/RENIEC o ingresa el nombre del cliente.',
      });
      return;
    }

    if (advanceItems.length === 0) {
      onNotify({
        type: 'error',
        title: 'Referencia productos o servicios',
        message:
          'Selecciona al menos un producto o servicio del catálogo (o agrega un ítem a pedido) antes de emitir el recibo provisional.',
      });
      return;
    }

    const amount = Math.round((parseFloat(advanceAmountStr) || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      onNotify({
        type: 'error',
        title: 'Monto inválido',
        message: 'Ingresa el monto del adelanto recibido (mayor a S/ 0.00).',
      });
      return;
    }

    const parsedTotalEst = Math.round((parseFloat(advanceTotalEstStr) || 0) * 100) / 100;
    const effectiveTotalEst =
      parsedTotalEst > 0
        ? Math.max(parsedTotalEst, amount)
        : advanceItemsTotal > 0
        ? Math.max(advanceItemsTotal, amount)
        : amount;

    let pagoDual: PagoDualDetalle | undefined;
    if (advanceMethod === 'Pago Dual') {
      const normalizedAdvSplits = advanceSplits.map((sp) => ({
        metodo: sp.metodo,
        monto: Math.round((parseFloat(sp.monto) || 0) * 100) / 100,
        ...(sp.metodo !== 'Efectivo' && sp.codigo_operacion.trim()
          ? { codigo_operacion: sp.codigo_operacion.trim() }
          : {}),
      }));
      const advSum =
        Math.round(normalizedAdvSplits.reduce((acc, sp) => acc + sp.monto, 0) * 100) / 100;
      const anyZero = normalizedAdvSplits.some((sp) => sp.monto <= 0);
      if (normalizedAdvSplits.length < 2 || anyZero || Math.abs(advSum - amount) > 0.05) {
        const diff = Math.round((amount - advSum) * 100) / 100;
        onNotify({
          type: 'error',
          title: 'Pago Múltiple descuadrado',
          message: anyZero
            ? 'Todos los campos de pago habilitados deben tener un monto mayor a S/ 0.00.'
            : diff > 0
            ? `Aún falta asignar ${formatPEN(diff)} para completar ${formatPEN(amount)}.`
            : `El monto asignado excede en ${formatPEN(Math.abs(diff))} al total de ${formatPEN(amount)}.`,
        });
        return;
      }
      const firstOp =
        normalizedAdvSplits.find((s) => s.codigo_operacion)?.codigo_operacion ||
        advanceTxCode.trim() ||
        undefined;
      pagoDual = {
        metodo_1: normalizedAdvSplits[0].metodo,
        monto_1: normalizedAdvSplits[0].monto,
        metodo_2: normalizedAdvSplits[1].metodo,
        monto_2: normalizedAdvSplits[1].monto,
        ...(firstOp ? { codigo_operacion_2: firstOp } : {}),
        pagos: normalizedAdvSplits,
      };
    }

    const receiptNum = nextAdelantoNumber;
    const cleanPhone = advanceClientPhone.replace(/\D/g, '').slice(0, 9);
    const cleanAddress = advanceClientAddress.trim();
    const itemsReferencia: VentaItem[] = advanceItems.map((i) => ({
      ...(i.producto_id ? { producto_id: i.producto_id } : {}),
      cod_prod: i.cod_prod,
      producto: i.producto,
      cantidad: i.cantidad,
      precio_unitario: i.precio_unitario,
      costo_unitario: i.costo_unitario,
      ...(i.es_servicio ? { es_servicio: true } : {}),
      ...(i.marca ? { marca: i.marca } : {}),
      ...(i.modelo ? { modelo: i.modelo } : {}),
      ...(i.categoria ? { categoria: i.categoria } : {}),
    }));

    setSavingAdvance(true);
    try {
      const nowIso = new Date().toISOString();
      const clienteId = await upsertClienteRecord({
        tipo_doc: advanceDocType,
        num_doc: cleanDoc,
        nombre: cleanName,
        direccion: cleanAddress,
        telefono: cleanPhone,
      });
      const payload = {
        numero_recibo: receiptNum,
        fecha: nowIso,
        usuario_id: currentUser.uid,
        usuario_nombre: currentUser.nombre,
        cliente_id: clienteId,
        cliente_tipo_doc: advanceDocType,
        cliente_doc: cleanDoc,
        cliente_nombre: cleanName,
        cliente_celular: cleanPhone || '',
        cliente_direccion: cleanAddress || '',
        concepto: advanceConcept.trim() || buildAdvanceConceptFromItems(itemsReferencia),
        monto_adelanto: amount,
        total_estimado: effectiveTotalEst,
        saldo_pendiente: Math.max(0, Math.round((effectiveTotalEst - amount) * 100) / 100),
        metodo_pago: advanceMethod,
        codigo_transaccion:
          advanceMethod === 'Pago Dual'
            ? getPagoDualOperationCodes(pagoDual)
            : advanceMethod !== 'Efectivo' && advanceTxCode.trim()
            ? advanceTxCode.trim()
            : '',
        pago_dual: pagoDual || null,
        items: itemsReferencia,
        estado: 'pendiente' as const,
      };

      const { data: inserted, error } = await supabase
        .from('adelantos')
        .insert(payload)
        .select('id')
        .single();
      if (error || !inserted) throw error || new Error('No se pudo guardar el recibo provisional.');

      const snapshot: AdelantoDoc = {
        id: String(inserted.id),
        ...payload,
        fecha: new Date(nowIso),
      };
      exportProvisionalReceiptToPdf(snapshot, company, logos);
      setAdvanceModalOpen(false);
      setReceiptAdelanto(snapshot);
      onNotify({
        type: 'success',
        title: `Recibo Provisional ${receiptNum} emitido`,
        message: `Adelanto de ${formatPEN(amount)} registrado para ${cleanName} (${itemsReferencia.length} ítem(s) referenciado(s)) sin descontar stock.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al emitir recibo provisional',
        message: err instanceof Error ? err.message : 'Verifica tu conexión con Supabase.',
      });
    } finally {
      setSavingAdvance(false);
    }
  };

  const handleLoadAdelantoIntoPOS = (adelanto: AdelantoDoc) => {
    setSubTab('pos');
    setActiveAdelanto(adelanto);
    const cleanDoc = (adelanto.cliente_doc || '').replace(/\D/g, '');
    const inferredType: 'DNI' | 'RUC' =
      adelanto.cliente_tipo_doc || (cleanDoc.length === 11 ? 'RUC' : 'DNI');
    setDocType(inferredType);
    handleSelectComprobanteType(inferredType === 'RUC' ? 'Factura' : 'Boleta');
    setClienteDni(cleanDoc === '00000000' ? '' : cleanDoc);
    setClienteNombre(adelanto.cliente_nombre || '');
    setClienteCelular((adelanto.cliente_celular || '').replace(/\D/g, '').slice(0, 9));
    setClienteDireccion(adelanto.cliente_direccion || '');
    setComentarios(`Aplica Recibo Provisional ${adelanto.numero_recibo} (Adelanto ${formatPEN(adelanto.monto_adelanto)})`);

    if (adelanto.items && adelanto.items.length > 0) {
      const loadedCart: CartItem[] = adelanto.items.map((it) => {
        const liveProd = productByCode.get(it.cod_prod);
        const isSrv = Boolean(it.es_servicio || isServiceProduct(liveProd));
        const isGift = !isSrv && Boolean(it.es_regalo || liveProd?.es_regalo || liveProd?.categoria === 'Regalos');
        return {
          producto_id: liveProd?.id || '',
          cod_prod: it.cod_prod,
          producto: it.producto,
          es_servicio: isSrv,
          es_regalo: isGift,
          precio_original: it.precio_original ?? (liveProd ? liveProd.precio_venta : it.precio_unitario),
          marca: liveProd?.marca || it.marca,
          modelo: liveProd?.modelo || it.modelo,
          categoria: liveProd?.categoria || it.categoria,
          cantidad: it.cantidad,
          precio_unitario: isGift ? 0 : it.precio_unitario,
          costo_unitario: liveProd ? liveProd.costo_compra : it.costo_unitario,
          seriales_vendidos: [],
        };
      });
      setCart(loadedCart);
    }

    onNotify({
      type: 'success',
      title: `Recibo ${adelanto.numero_recibo} cargado a Nueva Venta`,
      message: `Se descontarán ${formatPEN(adelanto.monto_adelanto)} del total al cobrar el saldo restante.`,
    });
  };

  const handleVoidAdelanto = async (adelanto: AdelantoDoc) => {
    if (currentUser.rol !== 'admin' || adelanto.estado !== 'pendiente') return;
    setVoidingAdelantoId(adelanto.id);
    try {
      const { error } = await supabase
        .from('adelantos')
        .update({
          estado: 'anulado',
          anulado_por: currentUser.nombre,
          anulado_fecha: new Date().toISOString(),
        })
        .eq('id', adelanto.id);
      if (error) throw error;
      if (activeAdelanto?.id === adelanto.id) setActiveAdelanto(null);
      onNotify({
        type: 'warning',
        title: `Recibo ${adelanto.numero_recibo} anulado`,
        message: 'El recibo provisional quedó marcado como anulado en el historial.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo anular el recibo',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setVoidingAdelantoId(null);
    }
  };

  const handleDeleteAdelanto = async (adelanto: AdelantoDoc) => {
    if (currentUser.rol !== 'admin' || adelanto.estado === 'aplicado') return;
    setDeletingAdelantoId(adelanto.id);
    try {
      await deleteAdelantoInSupabase(adelanto.id);
      if (activeAdelanto?.id === adelanto.id) setActiveAdelanto(null);
      onNotify({
        type: 'success',
        title: `Recibo ${adelanto.numero_recibo} eliminado`,
        message: 'El recibo provisional fue eliminado permanentemente de Supabase.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo eliminar el recibo',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setDeletingAdelantoId(null);
    }
  };

  const handleVoidSale = async (venta: VentaDoc) => {
    if (currentUser.rol !== 'admin') {
      onNotify({
        type: 'error',
        title: 'Permiso restringido',
        message: 'Solo un administrador puede anular ventas y devolver stock.',
      });
      return;
    }
    if (venta.estado === 'anulada') return;

    setVoidingVentaId(venta.id);
    try {
      await annulSaleInSupabase(venta, productos, {
        uid: currentUser.uid,
        nombre: currentUser.nombre,
      });

      const saleRefLabel = venta.comprobante_completo || venta.id.slice(0, 8).toUpperCase();
      const itemCount = (venta.items || []).reduce(
        (acc, it) => acc + (Number(it.cantidad) || 0),
        0
      );
      void recordSystemAuditEvent({
        categoria: 'anulacion_venta',
        accion: 'anulacion_venta',
        severidad: 'critico',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'POS / Ventas',
        entidad_id: venta.id,
        entidad_ref: saleRefLabel,
        resumen: `Anulación de venta ${saleRefLabel} (${venta.cliente_nombre || 'Cliente Varios'})`,
        detalle: `Cliente ${venta.cliente_tipo_doc || 'DOC'}: ${venta.cliente_dni || '-'} · ${itemCount} ítem(s) devueltos a stock · Método: ${venta.metodo_pago || 'Efectivo'}`,
        valor_anterior: `Completada (${formatPEN(Number(venta.total) || 0)})`,
        valor_nuevo: 'Anulada',
        monto_pen: Number(venta.total) || 0,
      });

      onNotify({
        type: 'warning',
        title: 'Venta anulada correctamente',
        message: venta.adelanto_origen_id
          ? 'Stock devuelto al inventario y el Recibo Provisional volvió a estado Pendiente.'
          : venta.cotizacion_origen_id
          ? 'Stock y series devueltos al inventario; la cotización vinculada volvió a Pendiente.'
          : 'Stock y números de serie devueltos al inventario automáticamente.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al anular venta',
        message: err instanceof Error ? err.message : 'No se pudo ejecutar la transacción.',
      });
    } finally {
      setVoidingVentaId(null);
    }
  };

  const handleChangeQty = (cod: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => {
          if (i.cod_prod !== cod) return i;
          const nextQty = i.cantidad + delta;
          return {
            ...i,
            cantidad: nextQty,
            seriales_vendidos: i.seriales_vendidos.slice(0, Math.max(0, nextQty)),
          };
        })
        .filter((i) => i.cantidad > 0)
    );
  };

  const handleToggleSerial = (cod: string, serial: string, maxQty: number) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.cod_prod !== cod) return item;
        const exists = item.seriales_vendidos.includes(serial);
        if (exists) {
          return {
            ...item,
            seriales_vendidos: item.seriales_vendidos.filter((s) => s !== serial),
          };
        }
        if (item.seriales_vendidos.length >= maxQty) {
          return {
            ...item,
            seriales_vendidos: [...item.seriales_vendidos.slice(1), serial],
          };
        }
        return {
          ...item,
          seriales_vendidos: [...item.seriales_vendidos, serial],
        };
      })
    );
  };

  const handleConfirmSale = async () => {
    if (cart.length === 0) {
      onNotify({ type: 'error', title: 'Carrito vacío', message: 'Añade productos antes de cobrar.' });
      return;
    }
    if (hasStockConflict) {
      onNotify({
        type: 'error',
        title: 'Stock insuficiente',
        message: 'Corrige los ítems marcados en alerta antes de confirmar la venta.',
      });
      return;
    }
    if (hasSerialConflict) {
      const firstMissing = missingSerialItems[0];
      const names = missingSerialItems
        .map((m) => `${m.producto} (${m.seriales_vendidos.length}/${m.cantidad})`)
        .join(', ');
      onNotify({
        type: 'error',
        title: 'Número de serie obligatorio',
        message: `Debes seleccionar el S/N exacto antes de finalizar la venta: ${names}.`,
      });
      setSerialPickerSearch('');
      setSerialPickerCode(firstMissing.cod_prod);
      return;
    }
    if (dualPaymentInvalid) {
      onNotify({
        type: 'error',
        title: 'Montos de Pago Dual / Múltiple inválidos',
        message: dualHasEmptySplit
          ? 'Todos los campos de pago habilitados deben tener un monto mayor a S/ 0.00 (o elimina los que no uses).'
          : dualRemaining > 0
          ? `Falta asignar ${formatPEN(dualRemaining)} para cubrir el total de ${formatPEN(netToCollect)}.`
          : `Los montos asignados exceden por ${formatPEN(Math.abs(dualRemaining))} al total de ${formatPEN(netToCollect)}.`,
      });
      return;
    }

    setSubmittingSale(true);
    try {
      const cleanSerie = activeSerie;
      const cleanNumero = activeNumero;
      const comprobanteCompleto = `${cleanSerie}-${cleanNumero}`;
      const finalEmpresaNombre = activeEmpresaNombre;
      const finalEmpresaRuc = activeEmpresaRuc;
      const cleanPhone = clienteCelular.replace(/\D/g, '').slice(0, 9);

      const ventaItems = cartWithStock.map((i) => ({
        cod_prod: i.cod_prod,
        producto: i.producto,
        cantidad: i.cantidad,
        precio_unitario: i.es_regalo ? 0 : Math.round(i.precio_unitario * 100) / 100,
        costo_unitario: i.costo_unitario,
        ...(i.es_servicio ? { es_servicio: true } : {}),
        ...(i.es_regalo ? { es_regalo: true } : {}),
        ...(i.es_regalo && i.precio_original ? { precio_original: i.precio_original } : {}),
        ...(i.seriales_vendidos.length > 0 ? { seriales_vendidos: i.seriales_vendidos } : {}),
        ...(i.marca ? { marca: i.marca } : {}),
        ...(i.modelo ? { modelo: i.modelo } : {}),
        ...(i.categoria ? { categoria: i.categoria } : {}),
      }));
      const finalTotal =
        Math.round(
          ventaItems.reduce((acc, it) => acc + it.cantidad * it.precio_unitario, 0) * 100
        ) / 100;

      const normalizedSaleSplits = parsedPaymentSplits.map((sp) => ({
        metodo: sp.metodo,
        monto: sp.amount,
        ...(sp.metodo !== 'Efectivo' && sp.codigo_operacion.trim()
          ? { codigo_operacion: sp.codigo_operacion.trim() }
          : {}),
      }));
      const firstSplitOpCode =
        normalizedSaleSplits.find((s) => s.codigo_operacion)?.codigo_operacion || '';

      const pagoDualPayload: PagoDualDetalle | undefined =
        metodoPago === 'Pago Dual' && netToCollect > 0 && normalizedSaleSplits.length >= 2
          ? {
              metodo_1: normalizedSaleSplits[0].metodo,
              monto_1: normalizedSaleSplits[0].monto,
              metodo_2: normalizedSaleSplits[1].metodo,
              monto_2: normalizedSaleSplits[1].monto,
              ...(firstSplitOpCode ? { codigo_operacion_2: firstSplitOpCode } : {}),
              pagos: normalizedSaleSplits,
            }
          : undefined;

      const txCodeClean =
        metodoPago === 'Pago Dual'
          ? getPagoDualOperationCodes(pagoDualPayload)
          : requiresTransactionCode
          ? codigoTransaccion.trim()
          : '';

      const { ventaId: createdSaleId } = await registerSaleInSupabase({
        usuario_id: currentUser.uid,
        usuario_nombre: currentUser.nombre,
        empresa_nombre: finalEmpresaNombre,
        empresa_ruc: finalEmpresaRuc,
        empresa_direccion: company.direccion || '',
        empresa_telefono: company.telefono || '',
        tipo_comprobante: tipoComprobante,
        serie: cleanSerie,
        correlativo: cleanNumero,
        comprobante_completo: comprobanteCompleto,
        cliente_tipo_doc: docType,
        cliente_dni: clienteDni.trim() || '00000000',
        cliente_nombre: clienteNombre.trim() || 'CLIENTE VARIOS',
        cliente_celular: cleanPhone || undefined,
        cliente_direccion: clienteDireccion.trim(),
        comentarios: comentarios.trim(),
        metodo_pago: metodoPago,
        pago_dual: pagoDualPayload || null,
        codigo_transaccion: txCodeClean || undefined,
        monto_recibido: finalTotal,
        vuelto: 0,
        adelanto_origen_id: activeAdelanto?.id || null,
        adelanto_origen_num: activeAdelanto?.numero_recibo || null,
        monto_adelanto: activeAdelanto ? appliedAdvanceAmount : 0,
        cotizacion_origen_id: cotizacionOrigenId || null,
        cotizacion_origen_num: cotizacionOrigenNum || null,
        tipo_cambio: tipoCambio,
        items: cartWithStock.map((i) => ({
          producto_id: i.producto_id,
          cod_prod: i.cod_prod,
          producto: i.producto,
          cantidad: i.cantidad,
          precio_unitario: i.es_regalo ? 0 : Math.round(i.precio_unitario * 100) / 100,
          precio_original: i.precio_original,
          costo_unitario: i.costo_unitario,
          es_servicio: Boolean(i.es_servicio),
          es_regalo: Boolean(i.es_regalo),
          seriales_vendidos: i.seriales_vendidos,
          marca: i.marca,
          modelo: i.modelo,
          categoria: i.categoria,
        })),
        total_pen: finalTotal,
      });

      const txCodeFinal = txCodeClean;
      const receiptSnapshot: VentaDoc = {
        id: createdSaleId,
        fecha: new Date(),
        usuario_id: currentUser.uid,
        empresa_nombre: finalEmpresaNombre,
        empresa_ruc: finalEmpresaRuc,
        empresa_direccion: company.direccion || '',
        empresa_telefono: company.telefono || '',
        tipo_comprobante: tipoComprobante,
        serie_comprobante: cleanSerie,
        numero_comprobante: cleanNumero,
        comprobante_completo: comprobanteCompleto,
        cliente_tipo_doc: docType,
        cliente_dni: clienteDni.trim() || '00000000',
        cliente_nombre: clienteNombre.trim() || 'CLIENTE VARIOS',
        cliente_celular: cleanPhone || undefined,
        cliente_direccion: clienteDireccion.trim(),
        comentarios: comentarios.trim(),
        metodo_pago: metodoPago,
        pago_dual: pagoDualPayload,
        codigo_transaccion: txCodeFinal || undefined,
        cotizacion_origen_id: cotizacionOrigenId || null,
        cotizacion_origen_num: cotizacionOrigenNum || null,
        adelanto_origen_id: activeAdelanto?.id || null,
        adelanto_origen_num: activeAdelanto?.numero_recibo || null,
        monto_adelanto: activeAdelanto ? appliedAdvanceAmount : undefined,
        tipo_cambio: tipoCambio,
        items: ventaItems,
        total: finalTotal,
        estado: 'completada',
      };

      // Automatically generate & download formal corporate PDF (essential Boleta/Factura)
      exportSaleToPdf(receiptSnapshot, company, logos, tipoCambio);

      onNotify({
        type: 'success',
        title: `${tipoComprobante} ${comprobanteCompleto} emitida`,
        message: `${metodoPago}${txCodeFinal ? ` (Op: ${txCodeFinal})` : ''} · ${formatPEN(finalTotal)}`,
      });

      setCart([]);
      setSubtotalDrafts({});
      setClienteDni('');
      setClienteNombre('');
      setClienteCelular('');
      setClienteDireccion('');
      setComentarios('');
      setCodigoTransaccion('');
      setPaymentSplits(createDefaultPaymentSplits());
      setCotizacionOrigenId(null);
      setCotizacionOrigenNum(null);
      setActiveAdelanto(null);
      setReceiptSale(receiptSnapshot);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Transacción cancelada',
        message: err instanceof Error ? err.message : 'No se pudo completar la venta.',
      });
    } finally {
      setSubmittingSale(false);
    }
  };

  const getPaymentIcon = (m: PaymentMethod) => {
    switch (m) {
      case 'Efectivo':
        return <Banknote className="w-3.5 h-3.5 shrink-0" />;
      case 'Yape':
      case 'Plin':
        return <Smartphone className="w-3.5 h-3.5 shrink-0" />;
      case 'Transferencia':
        return <Building className="w-3.5 h-3.5 shrink-0" />;
      case 'Tarjeta':
        return <CreditCard className="w-3.5 h-3.5 shrink-0" />;
      case 'Pago Dual':
        return <Split className="w-3.5 h-3.5 shrink-0" />;
    }
  };

  return (
    <div className="view-enter space-y-4">
      {/* TOP SUB-TABS: Nueva Venta | Adelantos / Recibos | Historial */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-white border border-neutral-200/90 rounded-2xl shadow-2xs">
          <button
            type="button"
            onClick={() => setSubTab('pos')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'pos'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <ShoppingCart className="w-4 h-4" />
            <span>Nueva Venta</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('adelantos')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'adelantos'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>Adelantos / Recibos</span>
            <span
              className={`px-2 py-0.5 rounded-full font-mono-num text-[11px] font-extrabold ${
                subTab === 'adelantos'
                  ? 'bg-white/15 text-white'
                  : pendingAdelantos.length > 0
                  ? 'bg-amber-100 border border-amber-300 text-amber-900'
                  : 'bg-white border border-neutral-200 text-[#1c1917]'
              }`}
            >
              {pendingAdelantos.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('historial')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'historial'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Historial</span>
            <span
              className={`px-2 py-0.5 rounded-full font-mono-num text-[11px] font-extrabold ${
                subTab === 'historial'
                  ? 'bg-white/15 text-white'
                  : 'bg-white border border-neutral-200 text-[#1c1917]'
              }`}
            >
              {ventas.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('guia')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'guia'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <Truck className="w-4 h-4" />
            <span>Guía de Remisión</span>
            <span
              className={`px-2 py-0.5 rounded-full font-mono-num text-[11px] font-extrabold ${
                subTab === 'guia'
                  ? 'bg-white/15 text-white'
                  : 'bg-white border border-neutral-200 text-[#1c1917]'
              }`}
            >
              {guiasRemision.length}
            </span>
          </button>
        </div>

        {subTab === 'pos' && (
          <p className="text-xs text-neutral-500">
            Presiona <kbd className="px-1.5 py-0.5 rounded bg-white border border-neutral-200 font-mono-num text-[11px] font-bold text-[#1c1917]">F2</kbd> para buscar y añadir productos o servicios
          </p>
        )}
      </div>

      {/* TAB 4: MÓDULO GUÍA DE REMISIÓN REMITENTE ELECTRÓNICA (SUNAT - PERÚ) */}
      {subTab === 'guia' && (
        <GuiaRemisionModule
          ventas={ventas}
          garantias={garantias}
          productos={productos}
          clientes={clientes}
          guiasRemision={guiasRemision}
          company={company}
          logos={logos}
          dniRucToken={dniRucToken}
          currentUser={currentUser}
          preselectedSale={guiaPreselectedSale}
          onClearPreselectedSale={() => setGuiaPreselectedSale(null)}
          onGuiasChanged={onGuiasChanged}
          onNotify={onNotify}
        />
      )}

      {/* TAB 3: ADELANTOS Y RECIBOS PROVISIONALES */}
      {subTab === 'adelantos' && (
        <div className="bg-white rounded-[28px] p-5 md:p-6 border border-neutral-200/80 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#1c1917] flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#2c2825]" />
                <span>Pagos Anticipados y Recibos Provisionales</span>
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Emite recibos provisionales sin descontar stock; cuando el cliente complete el pago, haz clic en <strong>Generar Venta</strong> para descontar el adelanto automáticamente.
              </p>
            </div>
            <button
              type="button"
              onClick={openAdvanceReceiptModal}
              className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Recibo Provisional</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={adelantosSearch}
                onChange={(e) => setAdelantosSearch(e.target.value)}
                placeholder="Buscar por RP-..., cliente, DNI/RUC, celular o concepto..."
                className="h-10 w-full pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-[#2c2825]"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-full">
              {(
                [
                  { id: 'pendiente', label: `Pendientes (${pendingAdelantos.length})` },
                  { id: 'aplicado', label: 'Aplicados' },
                  { id: 'anulado', label: 'Anulados' },
                  { id: 'ALL', label: 'Todos' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAdelantosStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
                    adelantosStatusFilter === tab.id
                      ? 'bg-white text-[#1c1917] shadow-xs'
                      : 'text-neutral-500 hover:text-[#1c1917]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredAdelantos.length === 0 ? (
            <div className="py-14 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-neutral-200/70">
              No hay recibos provisionales en esta vista.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#f9f8f6] border-b border-neutral-200/70 text-[11px] font-semibold text-neutral-500">
                    <th className="py-3 pl-4 pr-3">Recibo / Fecha</th>
                    <th className="py-3 pr-3">Cliente</th>
                    <th className="py-3 pr-3">Concepto / Pago</th>
                    <th className="py-3 pr-3 text-right">Adelanto S/</th>
                    <th className="py-3 pr-3">Estado</th>
                    <th className="py-3 pl-3 pr-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {filteredAdelantos.map((ad) => {
                    const isPend = ad.estado === 'pendiente';
                    const isVoid = ad.estado === 'anulado';
                    return (
                      <tr key={ad.id} className={isVoid ? 'opacity-55' : 'hover:bg-[#f9f8f6]'}>
                        <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                          <p className="font-mono-num font-bold text-[#1c1917]">{ad.numero_recibo}</p>
                          <p className="font-mono-num text-[11px] text-neutral-500">
                            {formatDateTime(ad.fecha)}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-[#1c1917]">{ad.cliente_nombre}</p>
                          <p className="font-mono-num text-[11px] text-neutral-500">
                            {ad.cliente_doc}
                            {ad.cliente_celular ? ` · +51 ${ad.cliente_celular}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-3 max-w-[290px]">
                          {ad.items && ad.items.length > 0 ? (
                            <p className="font-semibold text-[#1c1917] truncate">
                              {ad.items.map((it) => `${it.cantidad}x ${it.producto}`).join(', ')}
                            </p>
                          ) : (
                            <p className="text-[#1c1917] truncate">{ad.concepto}</p>
                          )}
                          <p className="text-[11px] text-neutral-500 truncate">
                            {ad.items && ad.items.length > 0
                              ? `${ad.items.length} ítem(s) · `
                              : ''}
                            {ad.metodo_pago === 'Pago Dual' && ad.pago_dual
                              ? formatPagoDualSummary(ad.pago_dual)
                              : ad.metodo_pago}
                          </p>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num font-extrabold text-[#1c1917] whitespace-nowrap">
                          {formatPEN(ad.monto_adelanto)}
                          {(ad.total_estimado ?? 0) > ad.monto_adelanto && (
                            <span className="block text-[10px] font-medium text-neutral-500">
                              Saldo est: {formatPEN((ad.total_estimado ?? 0) - ad.monto_adelanto)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                              isPend
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : ad.estado === 'aplicado'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {ad.estado}
                          </span>
                          {ad.venta_aplicada_comprobante && (
                            <span className="block font-mono-num text-[10px] text-emerald-700 font-semibold mt-0.5">
                              {ad.venta_aplicada_comprobante}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isPend && (
                              <button
                                type="button"
                                onClick={() => handleLoadAdelantoIntoPOS(ad)}
                                className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <ArrowRight className="w-3.5 h-3.5" />
                                <span>Generar Venta</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => exportProvisionalReceiptToPdf(ad, company, logos)}
                              className="h-8 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-200 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              title="Imprimir recibo provisional (elegir impresora)"
                              onClick={() => {
                                try {
                                  printProvisionalReceipt(ad, company, logos);
                                } catch (err) {
                                  onNotify({
                                    type: 'error',
                                    title: 'No se pudo iniciar la impresión',
                                    message:
                                      err instanceof Error
                                        ? err.message
                                        : 'Error al abrir el diálogo de impresión.',
                                  });
                                }
                              }}
                              className="h-8 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-200 text-neutral-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {isPend && currentUser.rol === 'admin' && (
                              <button
                                type="button"
                                disabled={voidingAdelantoId === ad.id}
                                onClick={() => handleVoidAdelanto(ad)}
                                title="Anular recibo provisional (Solo Admin)"
                                className="h-8 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {ad.estado !== 'aplicado' && currentUser.rol === 'admin' && (
                              <button
                                type="button"
                                disabled={deletingAdelantoId === ad.id}
                                onClick={() => handleDeleteAdelanto(ad)}
                                title="Eliminar recibo provisional de Supabase (Solo Admin)"
                                className="h-8 px-2.5 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-600 hover:text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                {deletingAdelantoId === ad.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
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
        </div>
      )}

      {/* TAB 2: HISTORIAL DE VENTAS */}
      {subTab === 'historial' && (
        <div className="bg-white rounded-[28px] p-5 md:p-6 border border-neutral-200/80 shadow-sm space-y-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#1c1917]">
                  Historial de Ventas y Comprobantes
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono-num">{filteredSales.length} ventas registradas</span>
                  <span className="text-neutral-300" aria-hidden="true">·</span>
                  <span>
                    Total cobrado:{' '}
                    <strong className="font-mono-num text-[#1c1917]">
                      {formatPEN(filteredSalesTotal)}
                    </strong>{' '}
                    <span className="font-mono-num text-emerald-700 font-semibold">
                      ({formatUSD(filteredSalesTotal, tipoCambio)})
                    </span>
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={filteredSales.length === 0}
                  onClick={handleExportSalesHistoryPdf}
                  title="Descargar reporte detallado en PDF de todas las ventas mostradas"
                  className="h-9 px-3.5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Descargar PDF</span>
                </button>
                <button
                  type="button"
                  disabled={filteredSales.length === 0}
                  onClick={() => handleExportSalesHistory('xlsx')}
                  title="Exportar historial de ventas y detalle de ítems a Excel (.xlsx)"
                  className="h-9 px-3.5 rounded-full bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  disabled={filteredSales.length === 0}
                  onClick={() => handleExportSalesHistory('csv')}
                  title="Exportar historial de ventas a CSV (UTF-8)"
                  className="h-9 px-3.5 rounded-full bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] sm:flex-initial">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={salesSearch}
                  onChange={(e) => setSalesSearch(e.target.value)}
                  placeholder="Buscar por DNI, RUC, nombre o comprobante..."
                  className="h-10 w-full sm:w-68 pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-[#2c2825] transition-colors"
                />
              </div>
              <div className="flex items-center gap-1.5 bg-[#f7f6f4] border border-neutral-200 rounded-full px-3 h-10">
                <span className="text-[11px] font-semibold text-neutral-500">De</span>
                <input
                  type="date"
                  aria-label="Fecha desde"
                  value={salesDateFrom}
                  onChange={(e) => setSalesDateFrom(e.target.value)}
                  className="bg-transparent text-xs font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
                />
                <span className="text-[11px] font-semibold text-neutral-400">a</span>
                <input
                  type="date"
                  aria-label="Fecha hasta"
                  value={salesDateTo}
                  onChange={(e) => setSalesDateTo(e.target.value)}
                  className="bg-transparent text-xs font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
                />
              </div>
              <select
                aria-label="Filtrar por método de pago"
                value={salesPaymentFilter}
                onChange={(e) => setSalesPaymentFilter(e.target.value)}
                className="h-10 px-3.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
              >
                <option value="ALL">Todos los pagos</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {(salesSearch || salesDateFrom || salesDateTo || salesPaymentFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setSalesSearch('');
                    setSalesDateFrom('');
                    setSalesDateTo('');
                    setSalesPaymentFilter('ALL');
                  }}
                  className="h-10 px-3 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              )}
            </div>
          </div>

          {filteredSales.length === 0 ? (
            <div className="py-14 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-neutral-200/70">
              No se encontraron ventas que coincidan con el filtro actual.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
              <table className="w-full text-left border-collapse text-xs sm:text-[13px]">
                <thead>
                  <tr className="bg-[#f9f8f6] border-b border-neutral-200/70 text-[11px] font-semibold text-neutral-500">
                    <th className="py-3 pl-4 pr-3">Comprobante / Fecha</th>
                    <th className="py-3 pr-3">Cliente</th>
                    <th className="py-3 pr-3">Pago / Operación</th>
                    <th className="py-3 pr-3 text-right">Total S/</th>
                    <th className="py-3 pr-3 text-right hidden sm:table-cell">USD</th>
                    <th className="py-3 pr-3">Estado</th>
                    <th className="py-3 pl-3 pr-4 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {filteredSales.map((v) => {
                    const isVoid = v.estado === 'anulada';
                    const docMeta = getSaleDocumentMeta(v, company);
                    return (
                      <tr
                        key={v.id}
                        className={`hover:bg-[#f9f8f6]/80 transition-colors ${
                          isVoid ? 'opacity-55' : ''
                        }`}
                      >
                        <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                          <p className="font-mono-num font-bold text-[#1c1917]">
                            {docMeta.docType} {docMeta.docCode}
                          </p>
                          <p className="font-mono-num text-[11px] text-neutral-500">
                            {formatDateTime(v.fecha)}
                          </p>
                          {v.empresa_nombre && (
                            <p className="text-[11px] text-neutral-400 truncate max-w-[190px]">
                              {v.empresa_nombre}
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-[#1c1917] truncate max-w-[240px]">
                            {v.cliente_nombre}
                          </p>
                          <p className="text-[11px] font-mono-num text-neutral-400">
                            {v.cliente_dni}
                            {v.cliente_celular ? ` · +51 ${v.cliente_celular}` : ''}
                            {' · '}
                            {v.items?.length || 0} ítems
                            {(v.cotizacion_origen_num ||
                              (v.cotizacion_origen_id &&
                                quoteNumberById.get(v.cotizacion_origen_id))) && (
                              <span className="text-emerald-700 font-semibold">
                                {' '}
                                ·{' '}
                                {v.cotizacion_origen_num ||
                                  quoteNumberById.get(v.cotizacion_origen_id!)}
                              </span>
                            )}
                            {v.adelanto_origen_num && (
                              <span className="text-amber-700 font-semibold">
                                {' '}
                                · {v.adelanto_origen_num}
                              </span>
                            )}
                          </p>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span className="font-semibold text-[#1c1917]">
                            {v.metodo_pago === 'Pago Dual' && getPagoDualSplits(v.pago_dual).length > 2
                              ? 'Pago Múltiple'
                              : v.metodo_pago || 'Efectivo'}
                          </span>
                          {v.metodo_pago === 'Pago Dual' && v.pago_dual && (
                            <span className="block font-mono-num text-[11px] text-neutral-600 max-w-[260px] whitespace-normal">
                              {formatPagoDualSummary(v.pago_dual)}
                            </span>
                          )}
                          {v.monto_adelanto && v.monto_adelanto > 0 && (
                            <span className="block font-mono-num text-[11px] text-amber-700 font-semibold">
                              Adelanto: {formatPEN(v.monto_adelanto)}
                            </span>
                          )}
                          {v.codigo_transaccion && (
                            <span className="block font-mono-num text-[11px] text-neutral-500">
                              Op: {v.codigo_transaccion}
                            </span>
                          )}
                        </td>
                        <td
                          className={`py-3 pr-3 text-right font-mono-num font-bold whitespace-nowrap ${
                            isVoid ? 'line-through text-neutral-400' : 'text-[#1c1917]'
                          }`}
                        >
                          {formatPEN(v.total)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num text-emerald-700 font-semibold whitespace-nowrap hidden sm:table-cell">
                          {formatUSD(v.total, v.tipo_cambio || tipoCambio)}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                              isVoid
                                ? 'bg-red-50 text-red-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {v.estado}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => exportSaleToPdf(v, company, logos, tipoCambio)}
                              title="Descargar Comprobante de Venta en PDF formal"
                              className="h-8 px-3 rounded-lg bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            {!isVoid && (
                              <button
                                type="button"
                                onClick={() => openGuiaRemisionModal(v)}
                                title="Emitir Guía de Remisión para envío de productos"
                                className="h-8 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white border border-emerald-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Truck className="w-3.5 h-3.5" />
                                <span>Guía</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setReceiptSale(v)}
                              title="Ver comprobante e imprimir"
                              className="h-8 px-3 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Ver Ticket</span>
                            </button>
                            {!isVoid && currentUser.rol === 'admin' && (
                              <button
                                type="button"
                                disabled={voidingVentaId === v.id}
                                onClick={() => handleVoidSale(v)}
                                title="Anular venta y devolver stock al inventario (Solo Admin)"
                                className="h-8 px-3 rounded-lg bg-red-50/70 hover:bg-red-100 border border-red-200/80 text-red-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {voidingVentaId === v.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Ban className="w-3.5 h-3.5" />
                                )}
                                <span>Anular</span>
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
        </div>
      )}

      {/* TAB 1: MAIN TERMINAL WORKSPACE */}
      {subTab === 'pos' && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT WORKSPACE (7 cols): Issuing Company/Comprobante + Client Identification + Itemized Hardware & Services Order */}
          <div className="xl:col-span-7 space-y-4">
            {/* Compact Read-Only Issuing Company & Locked Series/Correlative Bar */}
            <section className="bg-white rounded-2xl px-4 py-3 border border-neutral-200/80 shadow-2xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Receipt className="w-4 h-4 text-[#2c2825] shrink-0" />
                  <span className="font-display text-xs font-bold text-[#1c1917] truncate">
                    {activeEmpresaNombre}
                  </span>
                  {activeEmpresaRuc && (
                    <>
                      <span className="text-neutral-300" aria-hidden="true">·</span>
                      <span className="font-mono-num tabular-nums text-[11px] font-semibold text-neutral-600 shrink-0">
                        RUC {activeEmpresaRuc}
                      </span>
                    </>
                  )}
                  <span
                    title="Datos de empresa y numeración protegidos desde Configuración"
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-neutral-400 shrink-0"
                  >
                    <Lock className="w-3 h-3" />
                  </span>
                </div>

                <div
                  title="Serie y número correlativo automáticos (no modificables)"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#f7f6f4] border border-neutral-200 font-mono-num tabular-nums text-xs font-extrabold text-[#1c1917] select-none shrink-0"
                >
                  <Lock className="w-3 h-3 text-neutral-400" />
                  <span className="font-sans text-[11px] font-semibold text-neutral-500">
                    {tipoComprobante}
                  </span>
                  <span className="text-neutral-300" aria-hidden="true">|</span>
                  <span>
                    {activeSerie}-{activeNumero}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100">
                <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-[#f7f6f4] border border-neutral-200">
                  {SALE_DOCUMENT_TYPES.map((dt) => {
                    const active = tipoComprobante === dt;
                    return (
                      <button
                        key={dt}
                        type="button"
                        onClick={() => handleSelectComprobanteType(dt)}
                        className={`h-7 px-3 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#2c2825] text-white shadow-2xs'
                            : 'text-neutral-600 hover:text-[#1c1917] hover:bg-white/70'
                        }`}
                      >
                        {dt}
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] text-neutral-400 font-mono-num tabular-nums">
                  Serie <strong className="text-neutral-600">{activeSerie}</strong> · Correlativo{' '}
                  <strong className="text-neutral-600">{activeNumero}</strong>
                </span>
              </div>
            </section>

            {/* Client Quick Lookup Card */}
            <section
              className={`bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-2xs transition-all ${
                glowState === 'success'
                  ? 'input-success-glow'
                  : glowState === 'error'
                  ? 'input-error-glow'
                  : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-3.5">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#1c1917] whitespace-nowrap">
                    Datos del Cliente
                  </h3>
                  <span className="text-neutral-300" aria-hidden="true">·</span>
                  <span className="text-xs text-neutral-500 truncate">SUNAT / RENIEC</span>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {knownClients.length > 0 && (
                    <select
                      aria-label="Seleccionar cliente frecuente"
                      value=""
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        const chosen = knownClients[idx];
                        if (!chosen) return;
                        setDocType(chosen.tipo);
                        handleSelectComprobanteType(chosen.tipo === 'RUC' ? 'Factura' : 'Boleta');
                        setClienteDni(chosen.doc);
                        setClienteNombre(chosen.nombre);
                        setClienteCelular(chosen.celular || '');
                        setClienteDireccion(chosen.direccion);
                        triggerGlow('success');
                      }}
                      className="h-7 max-w-[175px] px-2.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-[11px] font-semibold text-neutral-700 focus:outline-none focus:border-[#2c2825] cursor-pointer"
                    >
                      <option value="">Clientes frecuentes ({knownClients.length})</option>
                      {knownClients.map((cl, idx) => (
                        <option key={`${cl.doc}-${cl.nombre}`} value={idx}>
                          {cl.nombre} {cl.doc ? `(${cl.doc})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  {glowState === 'success' && (
                    <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Verificado
                    </span>
                  )}
                  {hasClientData && (
                    <button
                      type="button"
                      onClick={clearClientFields}
                      className="text-[11px] font-semibold text-neutral-400 hover:text-[#1c1917] transition-colors cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {/* Row 1: Compound DNI/RUC Lookup + Client Name */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-6">
                    <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                      Documento ({docType === 'RUC' ? 'SUNAT' : 'RENIEC'})
                    </label>
                    <div className="flex items-stretch h-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus-within:border-[#2c2825] focus-within:bg-white transition-colors overflow-hidden">
                      <select
                        aria-label="Tipo de documento"
                        value={docType}
                        onChange={(e) => {
                          const next = e.target.value as 'DNI' | 'RUC';
                          setDocType(next);
                          setClienteDni((prev) => prev.slice(0, next === 'DNI' ? 8 : 11));
                          handleSelectComprobanteType(next === 'RUC' ? 'Factura' : 'Boleta');
                        }}
                        className="pl-3 pr-2 bg-transparent text-xs font-bold text-[#1c1917] border-r border-neutral-200 focus:outline-none cursor-pointer shrink-0"
                      >
                        <option value="DNI">DNI</option>
                        <option value="RUC">RUC</option>
                      </select>
                      <input
                        type="text"
                        value={clienteDni}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                          if (digits.length > 8 && docType === 'DNI') {
                            setDocType('RUC');
                            handleSelectComprobanteType('Factura');
                          }
                          setClienteDni(digits);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleLookupDniRuc();
                          }
                        }}
                        placeholder={docType === 'DNI' ? '8 dígitos (o pega RUC 11)' : '11 dígitos'}
                        className="flex-1 min-w-0 px-3 bg-transparent font-mono-num text-xs font-semibold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleLookupDniRuc()}
                        disabled={lookupLoading}
                        className="px-3.5 bg-[#2c2825] hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap"
                      >
                        {lookupLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <UserSearch className="w-3.5 h-3.5" />
                        )}
                        <span>Buscar</span>
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-6">
                    <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                      Nombre completo o Razón Social
                    </label>
                    <input
                      type="text"
                      value={clienteNombre}
                      onChange={(e) => setClienteNombre(e.target.value)}
                      placeholder="Nombre completo o Razón Social (opc. Cliente Varios)"
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                    />
                  </div>
                </div>

                {/* Row 2: Celular / WhatsApp (auto-pulled into Garantías) + Dirección Fiscal + Comentario */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                      Celular
                    </label>
                    <div className="flex items-stretch h-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus-within:border-[#2c2825] focus-within:bg-white transition-colors overflow-hidden">
                      <span className="px-2.5 bg-neutral-100 border-r border-neutral-200 font-mono-num text-[11px] font-bold text-neutral-600 flex items-center gap-1 shrink-0">
                        <Phone className="w-3 h-3 text-neutral-500" />
                        +51
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={9}
                        value={clienteCelular}
                        onKeyDown={(e) => {
                          if (
                            e.key.length === 1 &&
                            !/[0-9]/.test(e.key) &&
                            !e.ctrlKey &&
                            !e.metaKey &&
                            !e.altKey
                          ) {
                            e.preventDefault();
                          }
                        }}
                        onChange={(e) =>
                          setClienteCelular(e.target.value.replace(/\D/g, '').slice(0, 9))
                        }
                        placeholder="987654321"
                        className="flex-1 min-w-0 px-3 bg-transparent font-mono-num tabular-nums text-xs font-bold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="md:col-span-5">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-semibold text-neutral-500">
                        Dirección Fiscal
                      </label>
                      {addressStatus === 'sunat' && clienteDireccion && (
                        <span className="text-[10px] font-bold text-emerald-700 inline-flex items-center gap-1">
                          <Check className="w-3 h-3" />
                          SUNAT
                        </span>
                      )}
                      {addressStatus === 'manual_needed' && !clienteDireccion && (
                        <span className="text-[10px] font-semibold text-amber-700">
                          Ingreso manual
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={clienteDireccion}
                      onChange={(e) => {
                        setClienteDireccion(e.target.value);
                        if (addressStatus === 'sunat') setAddressStatus('idle');
                      }}
                      placeholder={
                        addressStatus === 'manual_needed'
                          ? 'Ingresar dirección manualmente...'
                          : 'Se completa desde SUNAT (o ingreso manual)'
                      }
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                      Comentario
                    </label>
                    <input
                      type="text"
                      value={comentarios}
                      onChange={(e) => setComentarios(e.target.value)}
                      placeholder="Comentario (opcional)"
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Hardware Order Ledger (Catálogo de Hardware y Equipos) */}
            <section className="bg-white rounded-[26px] border border-neutral-200/80 shadow-2xs overflow-hidden">
              <div className="px-5 py-4 border-b border-neutral-100 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Catálogo de Hardware y Equipos
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span>
                      {cart.length === 0
                        ? 'Sin productos ni servicios agregados'
                        : `${cart.length} ${cart.length === 1 ? 'ítem' : 'ítems'} · ${totalUnits} unid.`}
                    </span>
                    <span className="text-neutral-300" aria-hidden="true">·</span>
                    <span className="font-mono-num">{totalActiveProducts} en almacén</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {cotizacionOrigenId && (
                    <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold">
                      <span className="font-mono-num text-[11px] font-bold">
                        Proforma: {cotizacionOrigenNum}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCotizacionOrigenId(null);
                          setCotizacionOrigenNum(null);
                        }}
                        title="Desvincular cotización"
                        className="p-0.5 rounded-full hover:bg-amber-200/60 text-amber-700 transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                  {cart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCart([]);
                        setCotizacionOrigenId(null);
                        setCotizacionOrigenNum(null);
                      }}
                      className="h-9 px-3.5 rounded-full text-xs font-semibold text-red-600 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Vaciar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setQuoteModalOpen(true)}
                    title="Abrir cotizaciones guardadas para cargarlas a esta venta"
                    className="h-9 px-3.5 rounded-full bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Cargar Cotización</span>
                    {pendingQuotes.length > 0 && (
                      <span className="font-mono-num text-[11px] font-bold px-1.5 rounded-full bg-white border border-neutral-200 text-[#1c1917]">
                        {pendingQuotes.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={openProductPicker}
                    className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Buscar y Añadir Productos</span>
                  </button>
                </div>
              </div>

              {cartWithStock.length === 0 ? (
                <div className="py-14 px-6 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 text-neutral-500 flex items-center justify-center mx-auto">
                    <PackageSearch className="w-5 h-5" />
                  </div>
                  <h4 className="font-display text-sm font-bold text-[#1c1917] mt-3.5">
                    Aún no hay productos en la lista
                  </h4>
                  <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto leading-relaxed">
                    Utiliza los botones superiores para añadir productos del catálogo o cargar una cotización guardada.
                  </p>
                </div>
              ) : (
                <div>
                  {/* Clean Table Header */}
                  <div className="hidden sm:grid sm:grid-cols-12 gap-3 px-5 py-2.5 bg-[#f9f8f6] border-b border-neutral-100 text-[11px] font-semibold text-neutral-500">
                    <div className="col-span-5">Producto / Servicio</div>
                    <div className="col-span-2 text-center">Margen %</div>
                    <div className="col-span-2 text-center">Cant.</div>
                    <div className="col-span-3 text-right">Subtotal</div>
                  </div>

                  {/* Clean Hairline-Divided Line Items */}
                  <div className="divide-y divide-neutral-100 max-h-[500px] overflow-y-auto">
                    {cartWithStock.map((item) => {
                      const isJustAdded = lastAddedCode === item.cod_prod;
                      const needsSerial = !item.es_servicio && item.availableSerials.length > 0;
                      const serialComplete =
                        !needsSerial || item.seriales_vendidos.length === item.cantidad;
                      const computedMarginPct = getItemMarginPct(
                        item.precio_unitario,
                        item.baseCost
                      );
                      const canEditMargin =
                        !item.es_servicio && !item.es_regalo && item.baseCost > 0;
                      return (
                        <div
                          key={item.cod_prod}
                          className={`px-5 py-3.5 transition-colors ${
                            item.missingStock
                              ? 'bg-red-50/55'
                              : isJustAdded
                              ? 'bg-emerald-50/45'
                              : 'hover:bg-[#f9f8f6]/75'
                          }`}
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                            {/* Item Info */}
                            <div className="sm:col-span-5 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-sm font-bold text-[#1c1917] leading-snug truncate">
                                  {item.producto}
                                </p>
                                {item.es_regalo && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-md shrink-0">
                                    <Gift className="w-3 h-3" />
                                    Regalo
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-neutral-500 font-mono-num tabular-nums">
                                <span>{item.cod_prod}</span>
                                {item.marca && !item.es_servicio && (
                                  <>
                                    <span className="text-neutral-300" aria-hidden="true">·</span>
                                    <span className="font-sans">{item.marca}</span>
                                  </>
                                )}
                                <span className="text-neutral-300" aria-hidden="true">·</span>
                                {item.es_servicio ? (
                                  <div className="inline-flex items-center gap-1.5 flex-wrap">
                                    <span className="font-sans inline-flex items-center gap-1 text-amber-900 text-[11px] font-semibold">
                                      <Wrench className="w-3 h-3" />
                                      Servicio
                                    </span>
                                    <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#f7f6f4] border border-neutral-300 focus-within:border-[#2c2825] focus-within:bg-white">
                                      <span className="text-[11px] font-bold text-neutral-500">S/</span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.50"
                                        aria-label={`Precio unitario de ${item.producto}`}
                                        value={item.precio_unitario}
                                        onChange={(e) =>
                                          handleUpdateCartItemPrice(
                                            item.cod_prod,
                                            parseFloat(e.target.value)
                                          )
                                        }
                                        className="w-18 bg-transparent font-mono-num text-xs font-extrabold text-[#1c1917] focus:outline-none text-right"
                                      />
                                    </label>
                                    <span className="text-[11px] text-neutral-400">c/u</span>
                                  </div>
                                ) : (
                                  <>
                                    <span className="font-semibold text-neutral-700">
                                      {item.es_regalo ? 'S/ 0.00' : `${formatPEN(item.precio_unitario)} c/u`}
                                    </span>
                                    {item.es_regalo && (item.precio_original ?? 0) > 0 && (
                                      <span className="line-through text-neutral-400 text-[11px]">
                                        {formatPEN(item.precio_original || 0)}
                                      </span>
                                    )}
                                    <span className="text-neutral-300" aria-hidden="true">·</span>
                                    <span
                                      className={
                                        item.missingStock
                                          ? 'text-red-600 font-bold'
                                          : item.liveStock <= 2
                                          ? 'text-amber-700 font-semibold'
                                          : 'text-neutral-500'
                                      }
                                    >
                                      Stock {item.liveStock}
                                    </span>
                                  </>
                                )}
                              </div>

                              {/* Subtle Row Controls: Serial Modal Trigger + Gift Toggle (Regalos only) */}
                              {!item.es_servicio && (needsSerial || item.isGiftEligible) && (
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  {needsSerial && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSerialPickerSearch('');
                                        setSerialPickerFilter('all');
                                        setSerialPickerCode(item.cod_prod);
                                      }}
                                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                                        serialComplete
                                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                                          : 'bg-white border-neutral-200 text-neutral-700 hover:border-[#1c1917] hover:text-[#1c1917]'
                                      }`}
                                    >
                                      {!serialComplete && (
                                        <span
                                          className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <Hash className="w-3 h-3 shrink-0 text-neutral-400" />
                                      <span>
                                        {serialComplete
                                          ? `Series (${item.seriales_vendidos.length}/${item.cantidad})`
                                          : `Elegir serie (${item.seriales_vendidos.length}/${item.cantidad})`}
                                      </span>
                                    </button>
                                  )}

                                  {item.isGiftEligible && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleCartGift(item.cod_prod)}
                                      title={
                                        item.es_regalo
                                          ? 'Restaurar precio de venta normal'
                                          : 'Marcar este producto de categoría Regalos como cortesía (S/ 0.00)'
                                      }
                                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                        item.es_regalo
                                          ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                          : 'bg-white border-neutral-200 text-neutral-600 hover:border-[#2c2825] hover:text-[#1c1917]'
                                      }`}
                                    >
                                      <Gift className="w-3 h-3 shrink-0" />
                                      <span>{item.es_regalo ? 'Quitar regalo' : 'Regalo'}</span>
                                    </button>
                                  )}

                                  {needsSerial && item.seriales_vendidos.length > 0 && (
                                    <span
                                      title={item.seriales_vendidos.join(', ')}
                                      className="font-mono-num text-[11px] text-neutral-500 truncate max-w-[180px]"
                                    >
                                      S/N: {item.seriales_vendidos[0]}
                                      {item.seriales_vendidos.length > 1
                                        ? ` (+${item.seriales_vendidos.length - 1})`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              )}

                              {item.missingStock && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-red-700">
                                  <span className="inline-flex items-center gap-1">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    Supera el stock disponible ({item.liveStock}) — registra el ingreso en Kardex
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* Editable Margin % */}
                            <div className="sm:col-span-2 flex items-center sm:justify-center gap-2">
                              <span className="sm:hidden text-[11px] font-semibold text-neutral-500">
                                Margen:
                              </span>
                              {canEditMargin ? (
                                <label
                                  title={`Margen sobre costo (${formatPEN(item.baseCost)}). Cambia el % para recalcular el precio.`}
                                  className="inline-flex items-center gap-0.5 px-2 h-8 rounded-xl bg-[#f7f6f4] border border-neutral-200 focus-within:border-[#1c1917] focus-within:bg-white transition-colors"
                                >
                                  <input
                                    type="number"
                                    step="1"
                                    aria-label={`Porcentaje de margen de ${item.producto}`}
                                    value={
                                      marginDrafts[item.cod_prod] !== undefined
                                        ? marginDrafts[item.cod_prod]
                                        : String(computedMarginPct)
                                    }
                                    onChange={(e) =>
                                      handleUpdateCartItemMargin(
                                        item.cod_prod,
                                        e.target.value,
                                        item.baseCost
                                      )
                                    }
                                    onBlur={() =>
                                      setMarginDrafts((prev) => {
                                        const next = { ...prev };
                                        delete next[item.cod_prod];
                                        return next;
                                      })
                                    }
                                    className="w-12 bg-transparent font-mono-num tabular-nums text-xs font-bold text-[#1c1917] text-right focus:outline-none"
                                  />
                                  <span className="text-[11px] font-bold text-neutral-400">%</span>
                                </label>
                              ) : (
                                <span className="font-mono-num text-xs text-neutral-300">—</span>
                              )}
                            </div>

                            {/* Quantity Stepper */}
                            <div className="sm:col-span-2 flex items-center sm:justify-center">
                              <div className="inline-flex items-center bg-[#f7f6f4] border border-neutral-200 rounded-full p-0.5">
                                <button
                                  type="button"
                                  aria-label={`Reducir cantidad de ${item.producto}`}
                                  onClick={() => {
                                    setSubtotalDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[item.cod_prod];
                                      return next;
                                    });
                                    handleChangeQty(item.cod_prod, -1);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-white text-neutral-600 hover:text-[#1c1917] flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-7 text-center font-mono-num tabular-nums text-xs font-bold text-[#1c1917]">
                                  {item.cantidad}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Aumentar cantidad de ${item.producto}`}
                                  onClick={() => {
                                    setSubtotalDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[item.cod_prod];
                                      return next;
                                    });
                                    handleChangeQty(item.cod_prod, 1);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-white text-neutral-600 hover:text-[#1c1917] flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {/* Editable Subtotal + Remove */}
                            <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2">
                              <div className="sm:text-right">
                                {item.es_regalo ? (
                                  <div>
                                    <p className="font-mono-num tabular-nums text-sm font-extrabold text-amber-800">
                                      S/ 0.00
                                    </p>
                                    <p className="text-[10px] font-semibold text-neutral-500">
                                      Cortesía / Regalo
                                    </p>
                                  </div>
                                ) : (
                                  <>
                                    <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#f7f6f4] border border-neutral-300 focus-within:border-[#2c2825] focus-within:bg-white transition-colors">
                                      <span className="text-[11px] font-bold text-neutral-500">S/</span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.50"
                                        aria-label={`Subtotal editable de ${item.producto}`}
                                        title="Puedes modificar el precio subtotal directamente"
                                        value={
                                          subtotalDrafts[item.cod_prod] !== undefined
                                            ? subtotalDrafts[item.cod_prod]
                                            : (item.cantidad * item.precio_unitario).toFixed(2)
                                        }
                                        onChange={(e) =>
                                          handleUpdateCartItemSubtotal(
                                            item.cod_prod,
                                            e.target.value,
                                            item.cantidad
                                          )
                                        }
                                        onBlur={() =>
                                          setSubtotalDrafts((prev) => {
                                            const next = { ...prev };
                                            delete next[item.cod_prod];
                                            return next;
                                          })
                                        }
                                        className="w-20 bg-transparent font-mono-num tabular-nums text-sm font-extrabold text-[#1c1917] text-right focus:outline-none"
                                      />
                                    </label>
                                    <p className="font-mono-num tabular-nums text-[11px] text-emerald-700 font-medium mt-0.5">
                                      {formatUSD(item.cantidad * item.precio_unitario, tipoCambio)}
                                    </p>
                                  </>
                                )}
                              </div>
                              <button
                                type="button"
                                aria-label={`Quitar ${item.producto}`}
                                onClick={() => handleChangeQty(item.cod_prod, -item.cantidad)}
                                className="w-8 h-8 rounded-full hover:bg-red-50 text-neutral-400 hover:text-red-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT WORKSPACE (5 cols): Payflow Signature Checkout Terminal */}
          <aside className="xl:col-span-5 xl:sticky xl:top-0 bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-xs space-y-5">
            {/* Linked Advance Payment Banner */}
            {activeAdelanto && (
              <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 flex items-start justify-between gap-2 text-xs text-amber-950">
                <div className="min-w-0">
                  <p className="font-bold flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    Recibo Provisional aplicado: {activeAdelanto.numero_recibo}
                  </p>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    Adelanto pagado: <strong className="font-mono-num">{formatPEN(activeAdelanto.monto_adelanto)}</strong> — se descontará del total a cobrar.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveAdelanto(null)}
                  title="Desvincular recibo provisional"
                  className="p-1 rounded-full hover:bg-amber-200/60 text-amber-800 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Simplified & Receipt-Ordered Total a Cobrar Card */}
            <div className="rounded-[20px] p-4 bg-[#faf9f7] border border-neutral-200/80 text-[#1c1917] space-y-3">
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-neutral-500">Op. Gravada</span>
                  <span className="font-mono-num tabular-nums font-semibold text-neutral-700">
                    {formatPEN(cartOpGravada)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-neutral-500">IGV (18%)</span>
                  <span className="font-mono-num tabular-nums font-semibold text-neutral-700">
                    {formatPEN(cartIgv)}
                  </span>
                </div>
                {activeAdelanto && (
                  <div className="flex items-center justify-between gap-2 text-amber-800">
                    <span className="font-medium">
                      Adelanto ({activeAdelanto.numero_recibo})
                    </span>
                    <span className="font-mono-num tabular-nums font-semibold">
                      - {formatPEN(appliedAdvanceAmount)}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-neutral-200/80 flex items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-[#1c1917]">
                    {activeAdelanto ? 'Saldo a Cobrar' : 'Total a Cobrar'}
                  </p>
                  <p className="font-mono-num tabular-nums text-[11px] text-neutral-400 mt-0.5">
                    {cart.length} {cart.length === 1 ? 'ítem' : 'ítems'} · {totalUnits} unid.
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-display text-2xl sm:text-[30px] font-extrabold font-mono-num tabular-nums tracking-tight leading-none text-[#1c1917]">
                    {totalPenInt}
                    <span className="text-neutral-400">.{totalPenDec}</span>
                  </p>
                  <p className="font-mono-num tabular-nums text-xs font-semibold text-neutral-500 mt-1">
                    {formatUSD(netToCollect, tipoCambio)} USD
                  </p>
                </div>
              </div>
            </div>

            {/* Payment Method Selector */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1c1917]">Método de Pago</span>
                <span className="text-[11px] font-semibold text-neutral-500">
                  {metodoPago === 'Pago Dual'
                    ? `${paymentSplits.length} métodos`
                    : metodoPago}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PAYMENT_METHODS.map((m) => {
                  const active = metodoPago === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMetodoPago(m)}
                      className={`relative h-11 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#1c1917] border-[#1c1917] text-white shadow-xs ring-2 ring-[#1c1917]/15'
                          : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400 hover:bg-[#faf9f7]'
                      }`}
                    >
                      <span className={active ? 'text-emerald-400' : 'text-neutral-500'}>
                        {getPaymentIcon(m)}
                      </span>
                      <span className="truncate">
                        {m === 'Pago Dual' ? 'Pago Dual' : m}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Pago Dual / Múltiple — Compact & Organized */}
              {metodoPago === 'Pago Dual' && (() => {
                const firstZeroIdx = parsedPaymentSplits.findIndex((s) => s.amount <= 0);
                const missingTargetIdx =
                  netToCollect > 0 && dualRemaining > 0.005
                    ? firstZeroIdx >= 0
                      ? firstZeroIdx
                      : parsedPaymentSplits.length - 1
                    : -1;
                const lastPositiveIdx = (() => {
                  for (let i = parsedPaymentSplits.length - 1; i >= 0; i -= 1) {
                    if (parsedPaymentSplits[i].amount > 0) return i;
                  }
                  return parsedPaymentSplits.length - 1;
                })();
                const excessTargetIdx =
                  netToCollect > 0 && dualRemaining < -0.005 ? lastPositiveIdx : -1;

                return (
                <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/90 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#1c1917]">
                        {paymentSplits.length > 2 ? 'Pago Múltiple' : 'Pago Dual'}
                      </span>
                      {netToCollect > 0 && dualRemaining <= 0.005 && (
                        <span
                          className={`font-mono-num tabular-nums text-[11px] font-bold px-2 py-0.5 rounded-md ${
                            dualRemaining < -0.005
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {dualRemaining < -0.005
                            ? `Excede ${formatPEN(Math.abs(dualRemaining))}`
                            : '✓ Completo'}
                        </span>
                      )}
                    </div>
                    {paymentSplits.length < SINGLE_PAYMENT_METHODS.length && (
                      <button
                        type="button"
                        onClick={handleAddPaymentSplit}
                        className="h-7 px-2.5 rounded-lg bg-white hover:bg-[#2c2825] hover:text-white border border-neutral-300 text-[11px] font-bold text-[#1c1917] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        Otro
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {parsedPaymentSplits.map((sp, idx) => {
                      const othersSum = Math.round((dualAssignedTotal - sp.amount) * 100) / 100;
                      const exactTargetForRow = Math.max(
                        0,
                        Math.round((netToCollect - othersSum) * 100) / 100
                      );
                      const showMissingHere = idx === missingTargetIdx;
                      const showExcessHere = idx === excessTargetIdx;
                      const isRowFilled = netToCollect > 0 && sp.amount > 0 && !showMissingHere && !showExcessHere;

                      return (
                        <div
                          key={sp.id}
                          className={`rounded-xl bg-white border p-2 space-y-1.5 ${
                            showExcessHere
                              ? 'border-red-300'
                              : showMissingHere
                              ? 'border-amber-300'
                              : isRowFilled
                              ? 'border-emerald-200'
                              : 'border-neutral-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-neutral-500">
                              Pago {idx + 1}
                            </span>

                            <div className="flex items-center gap-1.5">
                              {showMissingHere && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdatePaymentSplit(sp.id, {
                                      monto: exactTargetForRow.toFixed(2),
                                    })
                                  }
                                  className="px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-800 font-mono-num tabular-nums cursor-pointer transition-colors"
                                >
                                  Falta {formatPEN(dualRemaining)}
                                </button>
                              )}
                              {showExcessHere && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdatePaymentSplit(sp.id, {
                                      monto: exactTargetForRow.toFixed(2),
                                    })
                                  }
                                  className="px-2 py-0.5 rounded bg-red-50 hover:bg-red-100 border border-red-200 text-[10px] font-bold text-red-700 font-mono-num tabular-nums cursor-pointer transition-colors"
                                >
                                  -{formatPEN(Math.abs(dualRemaining))}
                                </button>
                              )}
                              {isRowFilled && (
                                <span className="text-[10px] font-bold text-emerald-700">
                                  ✓
                                </span>
                              )}

                              {paymentSplits.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemovePaymentSplit(sp.id)}
                                  aria-label="Quitar método"
                                  className="p-0.5 rounded text-neutral-400 hover:text-red-600 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-12 gap-2">
                            <select
                              value={sp.metodo}
                              onChange={(e) =>
                                handleUpdatePaymentSplit(sp.id, {
                                  metodo: e.target.value as SinglePaymentMethod,
                                })
                              }
                              className="col-span-6 h-9 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                            >
                              {SINGLE_PAYMENT_METHODS.map((sm) => (
                                <option key={sm} value={sm}>
                                  {sm}
                                </option>
                              ))}
                            </select>

                            <div className="col-span-6 flex items-center h-9 px-2.5 rounded-lg border border-neutral-300 bg-white focus-within:border-[#2c2825]">
                              <span className="text-[11px] font-bold text-neutral-400 mr-1">
                                S/
                              </span>
                              <input
                                type="number"
                                min="0"
                                step="0.50"
                                value={sp.monto}
                                onChange={(e) =>
                                  handleUpdatePaymentSplit(sp.id, { monto: e.target.value })
                                }
                                placeholder={
                                  showMissingHere ? dualRemaining.toFixed(2) : '0.00'
                                }
                                className="w-full bg-transparent font-mono-num tabular-nums text-xs font-extrabold text-[#1c1917] text-right focus:outline-none"
                              />
                            </div>
                          </div>

                          {sp.metodo !== 'Efectivo' && (
                            <input
                              type="text"
                              value={sp.codigo_operacion}
                              onChange={(e) =>
                                handleUpdatePaymentSplit(sp.id, {
                                  codigo_operacion: e.target.value,
                                })
                              }
                              placeholder="N° Op. (opcional)"
                              className="w-full h-7 px-2.5 rounded-md border border-neutral-200 bg-[#faf9f7] focus:bg-white font-mono-num text-[11px] text-[#1c1917] placeholder:font-sans placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825]"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                );
              })()}

              {/* Transaction Code Input for any single non-Cash payment method */}
              {requiresTransactionCode && (
                <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-[#1c1917]">
                      Código de Transacción / N° Operación
                    </label>
                    <span className="text-[11px] font-semibold text-emerald-700">{metodoPago}</span>
                  </div>
                  <div className="relative">
                    <Hash className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={codigoTransaccion}
                      onChange={(e) => setCodigoTransaccion(e.target.value)}
                      placeholder={
                        metodoPago === 'Transferencia'
                          ? 'Ej. N° operación bancaria 00458129'
                          : metodoPago === 'Tarjeta'
                          ? 'Ej. N° lote / código voucher POS'
                          : `Ej. Código de aprobación ${metodoPago}`
                      }
                      className="w-full h-10 pl-8 pr-8 rounded-xl border border-neutral-200 bg-white font-mono-num text-xs font-bold text-[#1c1917] placeholder:text-neutral-400 placeholder:font-sans placeholder:font-normal focus:outline-none focus:border-[#2c2825]"
                    />
                    {codigoTransaccion && (
                      <button
                        type="button"
                        aria-label="Limpiar código de transacción"
                        onClick={() => setCodigoTransaccion('')}
                        className="p-1 rounded-full hover:bg-neutral-100 text-neutral-400 hover:text-[#1c1917] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Real-time Stock Validation Alert Banner */}
            {hasStockConflict && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-3.5 space-y-2 text-xs text-red-800"
              >
                <div className="flex items-start gap-2 font-bold text-red-700">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>
                    Venta bloqueada: {stockConflicts.length}{' '}
                    {stockConflicts.length === 1
                      ? 'producto supera el stock actual disponible'
                      : 'productos superan el stock actual disponible'}
                  </span>
                </div>
                <ul className="space-y-1 pl-6 list-disc text-[11px] font-medium text-red-700">
                  {stockConflicts.map((item) => (
                    <li key={item.cod_prod}>
                      <strong className="text-red-900">{item.producto}</strong>: solicitado{' '}
                      <span className="font-mono-num font-bold">{item.cantidad}</span> u., disponible{' '}
                      <span className="font-mono-num font-bold">{item.liveStock}</span> u.
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-red-600 pl-6">
                  Reduce la cantidad en el carrito o repone stock en Kardex para habilitar el botón.
                </p>
              </div>
            )}

            {/* Subtle Serial Number Reminder */}
            {!hasStockConflict && hasSerialConflict && (
              <div
                role="status"
                className="rounded-xl bg-[#faf9f7] border border-neutral-200/80 px-3.5 py-2.5 space-y-1.5 text-xs text-neutral-600"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-medium text-neutral-700">
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      {missingSerialItems.length === 1
                        ? 'Serie pendiente en 1 producto'
                        : `Series pendientes en ${missingSerialItems.length} productos`}
                    </span>
                  </span>
                  {missingSerialItems.length === 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSerialPickerSearch('');
                        setSerialPickerFilter('all');
                        setSerialPickerCode(missingSerialItems[0].cod_prod);
                      }}
                      className="text-[11px] font-semibold text-[#1c1917] hover:text-emerald-700 underline underline-offset-2 cursor-pointer whitespace-nowrap"
                    >
                      Elegir S/N
                    </button>
                  )}
                </div>
                {missingSerialItems.length > 1 && (
                  <div className="space-y-1 pl-3.5">
                    {missingSerialItems.map((item) => (
                      <div
                        key={item.cod_prod}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="truncate text-neutral-500">
                          {item.producto}{' '}
                          <span className="font-mono-num text-neutral-400">
                            ({item.seriales_vendidos.length}/{item.cantidad})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSerialPickerSearch('');
                            setSerialPickerFilter('all');
                            setSerialPickerCode(item.cod_prod);
                          }}
                          className="text-[11px] font-semibold text-[#1c1917] hover:text-emerald-700 underline underline-offset-2 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          Elegir
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Primary Checkout Action + Secondary Provisional Advance Receipt Action */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={submittingSale || cart.length === 0 || hasStockConflict || dualPaymentInvalid}
                onClick={handleConfirmSale}
                className={`w-full h-12 rounded-full text-white text-xs sm:text-[13px] font-bold flex items-center justify-center gap-2 transition-all shadow-sm ${
                  hasStockConflict
                    ? 'bg-red-600/80 cursor-not-allowed opacity-75'
                    : hasSerialConflict
                    ? 'bg-[#2c2825] hover:bg-[#1c1917] active:scale-[0.99] cursor-pointer'
                    : 'bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'
                }`}
              >
                {submittingSale ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Procesando venta...</span>
                  </>
                ) : hasStockConflict ? (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>Stock insuficiente — Finalizar Venta bloqueado</span>
                  </>
                ) : hasSerialConflict ? (
                  <>
                    <Hash className="w-4 h-4" />
                    <span>Elegir serie para finalizar</span>
                  </>
                ) : (
                  <>
                    <ShoppingCart className="w-4 h-4" />
                    <span>
                      Finalizar Venta
                      {cart.length > 0 ? ` · ${formatPEN(netToCollect)}` : ''}
                    </span>
                  </>
                )}
              </button>

              {!activeAdelanto && (
                <button
                  type="button"
                  onClick={openAdvanceReceiptModal}
                  className="w-full h-10 rounded-full bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Emitir Recibo Provisional (Pago Anticipado)</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Modal: Buscar y Añadir Productos y Servicios (Enlarged, High-Legibility, Shaded Added Rows & Integrated Services) */}
      {productPickerOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setProductPickerOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-[96vw] xl:max-w-7xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 h-[90dvh] max-h-[92dvh] flex flex-col overflow-hidden">
              <div className="px-6 sm:px-7 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#1c1917] truncate">
                    Buscar y Añadir Productos y Servicios
                  </h3>
                  <p className="text-xs sm:text-sm text-neutral-500 mt-0.5">
                    {activeProducts.length} resultados disponibles · TC activo: S/ {tipoCambio.toFixed(3)} · Los ítems agregados se resaltan en la lista
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(false)}
                  className="w-9 h-9 rounded-full hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-6 sm:px-7 py-3.5 border-b border-neutral-200 bg-white shrink-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-[#f7f6f4] border border-neutral-200 flex-wrap">
                    {(
                      [
                        { id: 'ALL', label: 'Todos' },
                        { id: 'producto', label: 'Productos' },
                        { id: 'servicio', label: 'Servicios' },
                        { id: 'regalo', label: 'Regalos' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setPickerType(tab.id);
                          setPickerCategory('ALL');
                        }}
                        className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          pickerType === tab.id
                            ? 'bg-[#2c2825] text-white shadow-2xs'
                            : 'text-neutral-700 hover:text-[#1c1917] hover:bg-white'
                        }`}
                      >
                        {tab.id === 'servicio' && <Wrench className="w-3.5 h-3.5" />}
                        {tab.id === 'regalo' && <Gift className="w-3.5 h-3.5" />}
                        <span>{tab.label}</span>
                      </button>
                    ))}
                  </div>

                  <span className="text-xs text-neutral-500">
                    La opción <strong className="text-[#1c1917]">+ Regalo</strong> aplica exclusivamente a productos de la categoría <strong className="text-[#1c1917]">Regalos</strong>.
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-neutral-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="Buscar producto o servicio por código, nombre, marca, modelo o categoría..."
                      autoFocus
                      className="w-full h-11 pl-11 pr-4 rounded-full bg-[#f7f6f4] focus:bg-white border border-neutral-300 text-sm font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <select
                    value={pickerCategory}
                    onChange={(e) => setPickerCategory(e.target.value)}
                    className="h-11 px-4 rounded-full bg-[#f7f6f4] border border-neutral-300 text-xs sm:text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                  >
                    <option value="ALL">
                      {pickerType === 'producto'
                        ? 'Todas las categorías (Productos)'
                        : pickerType === 'servicio'
                        ? 'Todas las categorías (Servicios)'
                        : 'Todas las categorías'}
                    </option>
                    {availablePickerCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setOnlyInStock((prev) => !prev)}
                    className={`h-11 px-4 rounded-full border text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      onlyInStock
                        ? 'bg-[#2c2825] border-[#2c2825] text-white'
                        : 'bg-white border-neutral-300 text-neutral-700 hover:border-neutral-400'
                    }`}
                  >
                    Solo con stock
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto">
                {activeProducts.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-2">
                    <p className="text-sm font-semibold text-neutral-600">
                      No se encontraron productos ni servicios que coincidan con tu búsqueda.
                    </p>
                    <p className="text-xs text-neutral-400">
                      Prueba con otro término o registra nuevos ítems y servicios desde el módulo Kardex &amp; Stock.
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-[#f9f8f6] border-b border-neutral-200 text-xs font-bold text-neutral-600 uppercase tracking-wide">
                      <tr>
                        <th className="py-3.5 pl-6 pr-3 whitespace-nowrap">Código</th>
                        <th className="py-3.5 pr-3">Producto / Servicio</th>
                        <th className="py-3.5 pr-3 whitespace-nowrap">Modelo / Marca</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">Costo S/</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">Costo USD</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">PV Soles</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">PV Dólares</th>
                        <th className="py-3.5 pr-3 text-center whitespace-nowrap">Stock</th>
                        <th className="py-3.5 pl-2 pr-6 text-right whitespace-nowrap">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/70">
                      {activeProducts.map((prod) => {
                        const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
                        const isSrv = isServiceProduct(prod);
                        const isGiftEligible =
                          !isSrv &&
                          ((prod.categoria || '').trim().toLowerCase() === 'regalos' ||
                            Boolean(prod.es_regalo));
                        const outOfStock = !isSrv && Number(prod.stock_actual) <= 0;
                        const criticalStock = !isSrv && !outOfStock && Number(prod.stock_actual) <= 2;
                        const inCartItem = cart.find((i) => i.cod_prod === prod.cod_prod);
                        const inCartQty = inCartItem?.cantidad || 0;
                        const draftStr =
                          servicePriceDrafts[prod.cod_prod] ??
                          String(inCartItem ? inCartItem.precio_unitario : roundedPrice);
                        const effectiveSrvPrice = Number.isFinite(parseFloat(draftStr))
                          ? Math.max(0, parseFloat(draftStr))
                          : roundedPrice;

                        return (
                          <tr
                            key={prod.id}
                            className={`transition-colors ${
                              outOfStock
                                ? 'opacity-50 bg-neutral-50/60'
                                : inCartQty > 0
                                ? 'bg-amber-50/90 hover:bg-amber-100/70'
                                : 'hover:bg-[#f7f6f4]'
                            }`}
                          >
                            <td className="py-3.5 pl-6 pr-3 whitespace-nowrap">
                              <p className="font-mono-num text-sm font-bold text-[#1c1917]">
                                {prod.cod_prod}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {isSrv ? 'Servicios Técnicos' : prod.categoria || 'Otros'}
                              </p>
                            </td>
                            <td className="py-3.5 pr-3 max-w-[290px]">
                              <div className="flex items-start gap-2">
                                <p className="text-[15px] font-bold text-[#1c1917] line-clamp-2 leading-snug">
                                  {prod.producto}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 mt-1">
                                {inCartQty > 0 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2c2825] text-white text-[11px] font-bold">
                                    <Check className="w-3 h-3" />
                                    En lista (x{inCartQty})
                                  </span>
                                )}
                                {!isSrv && prod.seriales && prod.seriales.length > 0 && (
                                  <span className="text-xs font-mono-num text-emerald-700 font-semibold">
                                    {prod.seriales.length} S/N disponibles
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 pr-3 whitespace-nowrap">
                              <p className="text-sm font-semibold text-[#1c1917]">
                                {isSrv ? 'Servicio Técnico' : prod.modelo || '—'}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {isSrv ? 'Precio editable' : prod.marca || 'Sin marca'}
                              </p>
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-sm text-neutral-600 whitespace-nowrap">
                              {formatPEN(prod.costo_compra)}
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-sm text-neutral-500 whitespace-nowrap">
                              {formatUSD(prod.costo_compra, tipoCambio)}
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num whitespace-nowrap">
                              {isSrv ? (
                                <div className="inline-flex items-center justify-end gap-1 px-2.5 py-1 rounded-xl bg-white border border-neutral-300 focus-within:border-[#2c2825]">
                                  <span className="text-xs font-bold text-neutral-500">S/</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.50"
                                    aria-label={`Precio de ${prod.producto}`}
                                    value={draftStr}
                                    onChange={(e) => {
                                      const valStr = e.target.value;
                                      setServicePriceDrafts((prev) => ({
                                        ...prev,
                                        [prod.cod_prod]: valStr,
                                      }));
                                      const parsed = parseFloat(valStr);
                                      if (inCartQty > 0 && Number.isFinite(parsed) && parsed >= 0) {
                                        setCart((prev) =>
                                          prev.map((ci) =>
                                            ci.cod_prod === prod.cod_prod
                                              ? { ...ci, precio_unitario: parsed }
                                              : ci
                                          )
                                        );
                                      }
                                    }}
                                    className="w-20 bg-transparent text-right font-mono-num text-sm font-extrabold text-[#1c1917] focus:outline-none"
                                  />
                                </div>
                              ) : (
                                <span className="text-[15px] font-extrabold text-[#1c1917]">
                                  {formatPEN(roundedPrice)}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-sm font-bold text-emerald-700 whitespace-nowrap">
                              {formatUSD(isSrv ? effectiveSrvPrice : roundedPrice, tipoCambio)}
                            </td>
                            <td className="py-3.5 pr-3 text-center whitespace-nowrap">
                              {isSrv ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-neutral-300 text-[#1c1917] text-xs font-bold">
                                  <Wrench className="w-3.5 h-3.5" />
                                  Servicio
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full font-mono-num text-xs font-bold ${
                                    outOfStock
                                      ? 'bg-red-50 text-red-600'
                                      : criticalStock
                                      ? 'bg-amber-50 text-amber-800 border border-amber-300'
                                      : 'bg-emerald-50 text-emerald-700'
                                  }`}
                                >
                                  {criticalStock && <AlertTriangle className="w-3.5 h-3.5" />}
                                  {prod.stock_actual}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 pl-2 pr-6 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailSerialSearch('');
                                    setDetailProduct(prod);
                                  }}
                                  title="Ver detalle técnico y series"
                                  className="w-9 h-9 rounded-full bg-white border border-neutral-300 hover:border-[#2c2825] text-neutral-600 hover:text-[#1c1917] flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>

                                {inCartQty > 0 ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    {(isGiftEligible || inCartItem?.es_regalo) && (
                                      <button
                                        type="button"
                                        onClick={() => handleToggleCartGift(prod.cod_prod)}
                                        title={
                                          inCartItem?.es_regalo
                                            ? 'Quitar marca de regalo'
                                            : 'Marcar como regalo (S/ 0.00)'
                                        }
                                        className={`h-9 px-2.5 rounded-full border text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                                          inCartItem?.es_regalo
                                            ? 'bg-amber-600 border-amber-600 text-white'
                                            : 'bg-white border-neutral-300 text-neutral-700 hover:border-[#2c2825]'
                                        }`}
                                      >
                                        <Gift className="w-3.5 h-3.5" />
                                        <span>Regalo</span>
                                      </button>
                                    )}
                                    <div className="inline-flex items-center bg-[#2c2825] text-white rounded-full p-0.5 h-9">
                                      <button
                                        type="button"
                                        aria-label={`Restar ${prod.producto}`}
                                        onClick={() => handleChangeQty(prod.cod_prod, -1)}
                                        className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
                                      >
                                        <Minus className="w-3.5 h-3.5" />
                                      </button>
                                      <span className="w-6 text-center font-mono-num text-sm font-bold">
                                        {inCartQty}
                                      </span>
                                      <button
                                        type="button"
                                        aria-label={`Sumar ${prod.producto}`}
                                        disabled={outOfStock}
                                        onClick={() =>
                                          handleAddToCart(
                                            prod,
                                            isSrv ? effectiveSrvPrice : undefined
                                          )
                                        }
                                        className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    {isGiftEligible && (
                                      <button
                                        type="button"
                                        disabled={outOfStock}
                                        onClick={() => handleAddToCart(prod, undefined, true)}
                                        title="Agregar este producto de Regalos como cortesía (S/ 0.00)"
                                        className="h-9 px-3 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                                      >
                                        <Gift className="w-3.5 h-3.5" />
                                        <span>+ Regalo</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={outOfStock}
                                      onClick={() =>
                                        handleAddToCart(
                                          prod,
                                          isSrv ? effectiveSrvPrice : undefined
                                        )
                                      }
                                      className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                                    >
                                      <Plus className="w-4 h-4" />
                                      <span>Añadir</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="shrink-0 flex items-center justify-between gap-3 px-6 sm:px-7 py-4 border-t border-neutral-200 bg-[#faf9f7]">
                <p className="text-sm text-neutral-600">
                  En venta:{' '}
                  <strong className="font-mono-num text-[#1c1917]">{totalUnits} unid.</strong> ·{' '}
                  <strong className="font-mono-num text-emerald-700 text-base">
                    {formatPEN(cartTotal)}
                  </strong>
                </p>
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(false)}
                  className="h-10 px-6 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-sm font-bold cursor-pointer transition-colors"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Detalle Técnico y Series S/N (Ampliado) */}
      {detailProduct &&
        (() => {
          const isSrv = isServiceProduct(detailProduct);
          const allSerials = isSrv ? [] : detailProduct.seriales || [];
          const qSn = detailSerialSearch.trim().toLowerCase();
          const filteredSerials = qSn
            ? allSerials.filter((sn) => sn.toLowerCase().includes(qSn))
            : allSerials;
          const costo = Number(detailProduct.costo_compra) || 0;
          const precio = Number(detailProduct.precio_venta) || 0;
          const margenPen = precio - costo;
          const margenPct = costo > 0 ? (margenPen / costo) * 100 : 0;

          return createPortal(
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget) setDetailProduct(null);
              }}
              className="fixed inset-0 z-[110] flex items-center justify-center p-2 sm:p-5 bg-black/60 backdrop-blur-xs overflow-y-auto"
            >
              <div className="w-[96vw] max-w-5xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 h-[86dvh] max-h-[88dvh] flex flex-col overflow-hidden">
                {/* Sticky Header */}
                <div className="px-6 sm:px-8 py-5 border-b border-neutral-200 bg-white flex items-start justify-between gap-4 shrink-0">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="w-12 h-12 rounded-2xl bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] flex items-center justify-center shrink-0">
                      {isSrv ? <Wrench className="w-6 h-6" /> : <Cpu className="w-6 h-6" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 font-mono-num">
                        <span className="font-bold text-[#1c1917]">{detailProduct.cod_prod}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {isSrv ? 'Servicios Técnicos' : detailProduct.categoria || 'Hardware'}
                        </span>
                        {detailProduct.marca && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{detailProduct.marca}</span>
                          </>
                        )}
                      </div>
                      <h3 className="font-display text-lg sm:text-2xl font-extrabold text-[#1c1917] leading-snug mt-0.5">
                        {detailProduct.producto}
                      </h3>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDetailProduct(null)}
                    className="h-10 px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-4 h-4" />
                    <span>Cerrar</span>
                  </button>
                </div>

                {/* Spacious 2-Column Body */}
                <div className="flex-1 min-h-0 overflow-y-auto bg-[#faf9f7] p-6 sm:p-8">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-full">
                    {/* Left Column (5 cols): Technical Specs, Pricing & Traceability */}
                    <div className="lg:col-span-5 space-y-5">
                      <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4">
                        <h4 className="font-display text-sm font-extrabold text-[#1c1917] pb-2.5 border-b border-neutral-100">
                          Ficha Técnica y Disponibilidad
                        </h4>
                        <dl className="grid grid-cols-2 gap-4 text-sm">
                          <div>
                            <dt className="text-xs text-neutral-500">Código SKU</dt>
                            <dd className="font-mono-num font-bold text-[#1c1917] mt-1">
                              {detailProduct.cod_prod}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-neutral-500">Categoría</dt>
                            <dd className="font-semibold text-[#1c1917] mt-1">
                              {isSrv ? 'Servicios Técnicos' : detailProduct.categoria || 'Hardware'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-neutral-500">Marca</dt>
                            <dd className="font-semibold text-[#1c1917] mt-1">
                              {isSrv ? 'Servicio Técnico' : detailProduct.marca || 'Genérico'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-neutral-500">Modelo / Referencia</dt>
                            <dd className="font-semibold text-[#1c1917] mt-1 break-words">
                              {detailProduct.modelo || '—'}
                            </dd>
                          </div>
                          <div className="col-span-2 pt-2 border-t border-neutral-100 flex items-center justify-between">
                            <dt className="text-xs font-semibold text-neutral-500">
                              Disponibilidad en Almacén
                            </dt>
                            <dd
                              className={`font-mono-num text-base font-extrabold tabular-nums ${
                                isSrv
                                  ? 'text-[#1c1917]'
                                  : detailProduct.stock_actual <= 0
                                  ? 'text-red-600'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {isSrv
                                ? 'Servicio (ilimitado)'
                                : `${detailProduct.stock_actual} unidad(es)`}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4">
                        <h4 className="font-display text-sm font-extrabold text-[#1c1917] pb-2.5 border-b border-neutral-100">
                          Precios y Referencia USD (TC {tipoCambio.toFixed(3)})
                        </h4>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <p className="text-xs text-neutral-500">Precio Venta</p>
                            <p className="font-mono-num text-2xl font-extrabold text-[#1c1917] tabular-nums mt-1">
                              {formatPEN(precio)}
                            </p>
                            <p className="font-mono-num text-xs font-bold text-emerald-700 mt-0.5 tabular-nums">
                              {formatUSD(precio, tipoCambio)} USD
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-neutral-500">Costo Referencial</p>
                            <p className="font-mono-num text-lg font-bold text-neutral-700 tabular-nums mt-1">
                              {formatPEN(costo)}
                            </p>
                            <p className="font-mono-num text-xs text-neutral-500 mt-0.5 tabular-nums">
                              {formatUSD(costo, tipoCambio)} USD
                            </p>
                          </div>
                        </div>
                        {costo > 0 && (
                          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between text-xs">
                            <span className="text-neutral-500">Margen estimado</span>
                            <span className="font-mono-num font-bold text-emerald-700 tabular-nums">
                              {formatPEN(margenPen)} ({margenPct.toFixed(1)}%)
                            </span>
                          </div>
                        )}
                      </div>

                      {detailProduct.proveedor && (
                        <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-2 text-xs">
                          <h4 className="font-display text-sm font-extrabold text-[#1c1917]">
                            Trazabilidad de Último Ingreso
                          </h4>
                          <p className="text-sm font-semibold text-[#1c1917]">
                            {detailProduct.proveedor}
                          </p>
                          <p className="text-neutral-500 font-mono-num">
                            {[
                              detailProduct.tipo_comprobante,
                              detailProduct.serie_comprobante,
                              detailProduct.fecha_compra ? `Fecha: ${detailProduct.fecha_compra}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Sin comprobante registrado'}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Right Column (7 cols): Full Searchable Serial Numbers Panel */}
                    <div className="lg:col-span-7 flex flex-col rounded-2xl bg-white border border-neutral-200 p-5 sm:p-6 min-h-[320px]">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-100">
                        <div>
                          <h4 className="font-display text-base font-extrabold text-[#1c1917] flex items-center gap-2">
                            <Hash className="w-4 h-4 text-emerald-700" />
                            <span>
                              {isSrv
                                ? 'Información del Servicio'
                                : 'Números de Serie (S/N) en Almacén'}
                            </span>
                          </h4>
                          <p className="text-xs text-neutral-500 mt-0.5 font-mono-num">
                            {isSrv
                              ? 'Los servicios técnicos no requieren control de stock ni números de serie.'
                              : `${filteredSerials.length} de ${allSerials.length} serie(s) disponibles`}
                          </p>
                        </div>

                        {!isSrv && allSerials.length > 0 && (
                          <div className="relative w-full sm:w-64">
                            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={detailSerialSearch}
                              onChange={(e) => setDetailSerialSearch(e.target.value)}
                              placeholder="Buscar S/N específico..."
                              className="h-9 w-full pl-9 pr-8 rounded-xl bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-[#2c2825]"
                            />
                            {detailSerialSearch && (
                              <button
                                type="button"
                                onClick={() => setDetailSerialSearch('')}
                                className="p-1 text-neutral-400 hover:text-[#1c1917] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex-1 overflow-y-auto pt-4">
                        {isSrv ? (
                          <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
                            <Wrench className="w-8 h-8 text-neutral-300 mb-3" />
                            <p className="text-sm font-bold text-[#1c1917]">
                              {detailProduct.producto}
                            </p>
                            <p className="text-xs text-neutral-500 mt-1 max-w-md">
                              {detailProduct.modelo ||
                                'Puedes ajustar el precio de este servicio tanto en el buscador como en la lista de la venta.'}
                            </p>
                          </div>
                        ) : allSerials.length === 0 ? (
                          <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
                            <Hash className="w-8 h-8 text-neutral-300 mb-3" />
                            <p className="text-sm font-bold text-neutral-700">
                              Sin números de serie registrados
                            </p>
                            <p className="text-xs text-neutral-500 mt-1 max-w-md">
                              Este producto se gestiona por unidades en almacén y no tiene códigos S/N individuales cargados actualmente.
                            </p>
                          </div>
                        ) : filteredSerials.length === 0 ? (
                          <div className="py-12 text-center text-sm text-neutral-500">
                            No se encontraron series que coincidan con "{detailSerialSearch}".
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {filteredSerials.map((sn, index) => (
                              <div
                                key={sn}
                                className="flex items-center justify-between gap-2 px-4 py-3 rounded-xl bg-[#faf9f7] border border-neutral-200 hover:border-neutral-400 transition-colors"
                              >
                                <span className="font-mono-num text-xs sm:text-sm font-bold text-[#1c1917] break-all">
                                  {sn}
                                </span>
                                <span className="font-mono-num text-[11px] font-semibold text-neutral-400 shrink-0 tabular-nums">
                                  #{String(index + 1).padStart(2, '0')}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sticky Footer */}
                <div className="px-6 sm:px-8 py-4 border-t border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <p className="text-xs text-neutral-500">
                    {isSrv
                      ? 'Servicio disponible para agregar a la venta.'
                      : detailProduct.stock_actual > 0
                      ? `Stock disponible: ${detailProduct.stock_actual} unidad(es) listas para venta.`
                      : 'Sin stock disponible actualmente.'}
                  </p>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDetailProduct(null)}
                      className="h-10 px-5 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs sm:text-sm font-bold cursor-pointer transition-colors"
                    >
                      Cerrar
                    </button>
                    <button
                      type="button"
                      disabled={!isSrv && detailProduct.stock_actual <= 0}
                      onClick={() => {
                        handleAddToCart(detailProduct);
                        setDetailProduct(null);
                      }}
                      className="h-10 px-6 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Añadir a la Venta</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}

      {/* Modal: Lista de Cotizaciones Creadas (Tamaño Grande igual que Buscar y Añadir Productos) */}
      {quoteModalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setQuoteModalOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-[96vw] xl:max-w-7xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 h-[90dvh] max-h-[92dvh] flex flex-col overflow-hidden">
              <div className="px-6 sm:px-7 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#1c1917] truncate">
                    Cargar Cotización al Punto de Venta
                  </h3>
                  <p className="text-xs sm:text-sm text-neutral-500 mt-0.5">
                    {filteredModalQuotes.length} cotización(es) encontradas · Elige una cotización pendiente para cargar cliente e ítems y validar stock automáticamente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
                  className="w-9 h-9 rounded-full hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-6 sm:px-7 py-3.5 border-b border-neutral-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={quoteSearch}
                    onChange={(e) => setQuoteSearch(e.target.value)}
                    placeholder="Buscar por número de cotización, nombre del cliente o DNI/RUC..."
                    autoFocus
                    className="w-full h-11 pl-11 pr-4 rounded-full bg-[#f7f6f4] focus:bg-white border border-neutral-300 text-sm font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>
                <div className="inline-flex items-center gap-1 p-1 bg-[#f7f6f4] border border-neutral-200 rounded-2xl self-start sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('pendiente')}
                    className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all whitespace-nowrap ${
                      quoteFilter === 'pendiente'
                        ? 'bg-[#2c2825] text-white shadow-2xs'
                        : 'text-neutral-700 hover:text-[#1c1917] hover:bg-white'
                    }`}
                  >
                    Pendientes ({pendingQuotes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('todas')}
                    className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all whitespace-nowrap ${
                      quoteFilter === 'todas'
                        ? 'bg-[#2c2825] text-white shadow-2xs'
                        : 'text-neutral-700 hover:text-[#1c1917] hover:bg-white'
                    }`}
                  >
                    Todas ({cotizaciones.length})
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto">
                {filteredModalQuotes.length === 0 ? (
                  <div className="py-16 px-6 text-center text-sm text-neutral-500">
                    {quoteFilter === 'pendiente'
                      ? 'No hay cotizaciones pendientes disponibles.'
                      : 'No se encontraron cotizaciones con los filtros aplicados.'}
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-[#f9f8f6] border-b border-neutral-200 text-xs font-bold text-neutral-600 uppercase tracking-wide">
                      <tr>
                        <th className="py-3.5 pl-6 pr-3 whitespace-nowrap">N° Cotización</th>
                        <th className="py-3.5 pr-3 whitespace-nowrap">Fecha</th>
                        <th className="py-3.5 pr-3">Cliente / Documento</th>
                        <th className="py-3.5 pr-3">Detalle de Ítems</th>
                        <th className="py-3.5 pr-3 text-center whitespace-nowrap">Estado</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">Total S/</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">Ref. USD</th>
                        <th className="py-3.5 pl-2 pr-6 text-right whitespace-nowrap">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/70">
                      {filteredModalQuotes.map((cot) => {
                        const isPending = cot.estado === 'pendiente';
                        const itemsList = cot.items || [];
                        return (
                          <tr
                            key={cot.id}
                            className={`transition-colors ${
                              isPending ? 'hover:bg-[#f7f6f4]' : 'opacity-55 bg-neutral-50/60'
                            }`}
                          >
                            <td className="py-4 pl-6 pr-3 whitespace-nowrap">
                              <span className="font-mono-num text-sm font-extrabold text-[#1c1917]">
                                {cot.numero_cotizacion}
                              </span>
                            </td>
                            <td className="py-4 pr-3 font-mono-num text-xs text-neutral-600 whitespace-nowrap">
                              {formatDateTime(cot.fecha)}
                            </td>
                            <td className="py-4 pr-3 max-w-[260px]">
                              <p className="text-sm font-bold text-[#1c1917] truncate">
                                {cot.cliente_nombre}
                              </p>
                              <p className="text-xs text-neutral-500 font-mono-num mt-0.5">
                                {cot.cliente_tipo_doc || (cot.cliente_doc?.length === 11 ? 'RUC' : 'DNI')}: {cot.cliente_doc}
                              </p>
                            </td>
                            <td className="py-4 pr-3 max-w-[300px]">
                              <p className="text-xs font-semibold text-[#1c1917]">
                                {itemsList.length} {itemsList.length === 1 ? 'ítem' : 'ítems'}
                              </p>
                              <p className="text-xs text-neutral-500 truncate mt-0.5">
                                {itemsList
                                  .slice(0, 3)
                                  .map((it) => `${it.cantidad}x ${it.producto}`)
                                  .join(' · ')}
                                {itemsList.length > 3 ? ` (+${itemsList.length - 3} más)` : ''}
                              </p>
                            </td>
                            <td className="py-4 pr-3 text-center whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold capitalize ${
                                  cot.estado === 'pendiente'
                                    ? 'bg-amber-50 border border-amber-200 text-amber-800'
                                    : cot.estado === 'facturada'
                                    ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                                    : 'bg-red-50 border border-red-200 text-red-700'
                                }`}
                              >
                                {cot.estado}
                              </span>
                            </td>
                            <td className="py-4 pr-3 text-right font-mono-num text-sm font-extrabold text-[#1c1917] whitespace-nowrap">
                              {formatPEN(cot.total)}
                            </td>
                            <td className="py-4 pr-3 text-right font-mono-num text-xs font-semibold text-emerald-700 whitespace-nowrap">
                              {formatUSD(cot.total, tipoCambio)}
                            </td>
                            <td className="py-4 pl-2 pr-6 text-right whitespace-nowrap">
                              <button
                                type="button"
                                disabled={!isPending}
                                onClick={() => applyImportedQuote(cot)}
                                className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                              >
                                <span>
                                  {isPending
                                    ? 'Cargar a Venta'
                                    : cot.estado === 'facturada'
                                    ? 'Facturada'
                                    : 'Anulada'}
                                </span>
                                {isPending && <ArrowRight className="w-3.5 h-3.5" />}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="px-6 sm:px-7 py-3.5 border-t border-neutral-200 bg-[#faf9f7] flex items-center justify-between text-xs text-neutral-500 shrink-0">
                <span>
                  Al cargar una cotización, el stock de cada producto se valida en tiempo real antes de finalizar la venta.
                </span>
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
                  className="h-9 px-4 rounded-full bg-white border border-neutral-300 hover:bg-neutral-100 text-xs font-semibold text-[#1c1917] cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Comprobante de Venta (Solo datos esenciales de Boleta/Factura + Botón Cerrar vistoso) */}
      {receiptSale &&
        (() => {
          const docMeta = getSaleDocumentMeta(receiptSale, company);
          return createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setReceiptSale(null);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-2xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    {docMeta.docTitle}
                  </h3>
                  <p className="text-xs text-neutral-500 font-mono-num">
                    N° {docMeta.docCode} · {formatDateTime(receiptSale.fecha)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        printSaleReceipt(receiptSale, company, logos, tipoCambio);
                      } catch (err) {
                        onNotify({
                          type: 'error',
                          title: 'No se pudo iniciar la impresión',
                          message:
                            err instanceof Error
                              ? err.message
                              : 'Error al abrir el diálogo de impresión.',
                        });
                      }
                    }}
                    className="h-10 px-4 rounded-full bg-[#18181b] hover:bg-neutral-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportSaleToPdf(receiptSale, company, logos, tipoCambio)}
                    className="h-10 px-4 rounded-full bg-white hover:bg-neutral-100 border border-neutral-300 text-[#18181b] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <FileText className="w-4 h-4" />
                    <span>PDF</span>
                  </button>
                  {receiptSale.estado !== 'anulada' && (
                    <button
                      type="button"
                      onClick={() => openGuiaRemisionModal(receiptSale)}
                      className="h-10 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer shadow-xs transition-colors"
                    >
                      <Truck className="w-4 h-4" />
                      <span>Guía de Remisión</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setReceiptSale(null)}
                    aria-label="Cerrar comprobante"
                    className="h-10 px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                  >
                    <X className="w-4 h-4" />
                    <span>Cerrar</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-6 bg-white">
                <div
                  id="printable-document"
                  className="bg-white border border-neutral-300 rounded-2xl p-6 text-[#18181b] space-y-5 text-xs sm:text-sm"
                >
                  {/* Classic Commercial Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b-2 border-[#18181b]">
                    <div className="min-w-0 space-y-1">
                      {logos.horizontalLight && (
                        <img
                          src={logos.horizontalLight}
                          alt={docMeta.issuerName}
                          referrerPolicy="no-referrer"
                          className="h-10 max-w-[190px] object-contain mb-1.5"
                        />
                      )}
                      <p className="font-display font-extrabold text-base sm:text-lg text-[#09090b] uppercase leading-tight">
                        {docMeta.issuerName}
                      </p>
                      <p className="text-xs text-neutral-600">{docMeta.issuerAddress}</p>
                      {docMeta.issuerPhone && (
                        <p className="text-xs text-neutral-600">
                          Tel / WhatsApp: {docMeta.issuerPhone}
                        </p>
                      )}
                    </div>

                    <div className="sm:w-56 shrink-0 border-2 border-[#18181b] rounded-xl text-center overflow-hidden">
                      <p className="py-1.5 px-3 text-xs font-bold text-[#18181b] border-b border-neutral-300">
                        R.U.C. {docMeta.issuerRuc}
                      </p>
                      <p className="py-1.5 px-3 bg-neutral-100 text-xs font-extrabold tracking-wide text-[#09090b] border-b border-neutral-300">
                        {docMeta.docTitle}
                      </p>
                      <p className="pt-2 pb-0.5 px-3 font-mono-num font-extrabold text-base text-[#09090b]">
                        {docMeta.docCode}
                      </p>
                      <p className="pb-2 px-3 text-[11px] text-neutral-500">
                        {formatDateTime(receiptSale.fecha)}
                      </p>
                    </div>
                  </div>

                  {/* Essential Client Details Only (No Payment Method, No Exchange Rate) */}
                  <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-4 text-xs sm:text-[13px] space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">
                      Datos del Cliente
                    </p>
                    <p className="font-bold text-[#09090b] text-sm">
                      {receiptSale.cliente_nombre || 'CLIENTE VARIOS'}
                    </p>
                    <p className="text-neutral-700">
                      <span className="text-neutral-500">
                        {receiptSale.cliente_tipo_doc ||
                          (receiptSale.cliente_dni?.length === 11 ? 'RUC' : 'DNI')}
                        :{' '}
                      </span>
                      <span className="font-mono-num font-semibold text-[#18181b]">
                        {receiptSale.cliente_dni || '00000000'}
                      </span>
                      {receiptSale.cliente_celular && (
                        <span className="ml-3 font-mono-num text-neutral-700">
                          <span className="text-neutral-500 font-sans">Cel: </span>
                          +51 {receiptSale.cliente_celular}
                        </span>
                      )}
                    </p>
                    {receiptSale.cliente_direccion && (
                      <p className="text-neutral-700">
                        <span className="text-neutral-500">Dirección: </span>
                        {receiptSale.cliente_direccion}
                      </p>
                    )}
                  </div>

                  {receiptSale.comentarios && (
                    <div className="rounded-xl bg-neutral-50 border border-neutral-200 border-l-4 border-l-neutral-700 px-4 py-2.5 text-xs text-neutral-800">
                      <strong>Comentario:</strong> {receiptSale.comentarios}
                    </div>
                  )}

                  {/* Itemized Products Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs sm:text-[13px]">
                      <thead>
                        <tr className="bg-neutral-100 border-y-2 border-[#18181b] text-[#18181b] text-[11px] uppercase tracking-wide">
                          <th className="py-2.5 px-2 text-center w-12">Cant.</th>
                          <th className="py-2.5 px-2 text-left">Descripción / Código / S/N</th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap">P. Unit.</th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap">Importe</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {(receiptSale.items || []).map((it, idx) => (
                          <tr
                            key={`${it.cod_prod}-${idx}`}
                            className={idx % 2 === 1 ? 'bg-neutral-50/70' : ''}
                          >
                            <td className="py-2.5 px-2 text-center align-top font-mono-num font-bold text-[#09090b]">
                              {it.cantidad}
                            </td>
                            <td className="py-2.5 px-2 align-top">
                              <p className="font-bold text-[#09090b] leading-snug">{it.producto}</p>
                              <p className="text-[11px] text-neutral-500 font-mono-num mt-0.5">
                                Cód: {it.cod_prod}
                                {it.marca ? ` · ${it.marca}` : ''}
                                {it.modelo ? ` · ${it.modelo}` : ''}
                              </p>
                              {it.seriales_vendidos && it.seriales_vendidos.length > 0 && (
                                <p className="text-[11px] font-mono-num font-bold text-neutral-800 mt-0.5">
                                  S/N: {it.seriales_vendidos.join(', ')}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-right align-top font-mono-num text-neutral-700 whitespace-nowrap">
                              {formatPEN(it.precio_unitario)}
                            </td>
                            <td className="py-2.5 px-2 text-right align-top font-mono-num font-bold text-[#09090b] whitespace-nowrap">
                              {formatPEN(it.cantidad * it.precio_unitario)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Classic Soles-Only Totals Box (No USD Reference, No Exchange Rate) */}
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-3 border-t border-neutral-300">
                    <p className="text-[11px] text-neutral-500 max-w-xs leading-relaxed">
                      Conserve este comprobante y los números de serie (S/N) para hacer válida la garantía oficial.
                    </p>
                    <div className="sm:w-72 rounded-xl border-2 border-[#18181b] p-3.5 space-y-1.5 bg-white">
                      <div className="flex items-center justify-between text-xs text-neutral-600">
                        <span>Op. Gravada (Sin IGV)</span>
                        <span className="font-mono-num font-semibold text-[#18181b]">
                          {formatPEN(receiptSale.total / 1.18)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-neutral-600">
                        <span>IGV (18%)</span>
                        <span className="font-mono-num font-semibold text-[#18181b]">
                          {formatPEN(receiptSale.total - receiptSale.total / 1.18)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between rounded-lg bg-neutral-100 border border-[#18181b] px-3 py-2 mt-1">
                        <span className="text-xs font-extrabold text-[#09090b]">TOTAL A PAGAR</span>
                        <span className="font-mono-num text-lg font-extrabold text-[#09090b]">
                          {formatPEN(receiptSale.total)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
        })()}

      {/* Modal: Emitir Recibo Provisional (Pago Anticipado) - Large 2-Column with SUNAT/RENIEC & Product/Service Reference */}
      {advanceModalOpen &&
        (() => {
          const parsedAmt = Math.max(0, parseFloat(advanceAmountStr) || 0);
          const parsedEst = Math.max(0, parseFloat(advanceTotalEstStr) || 0);
          const effectiveEst =
            parsedEst > 0
              ? Math.max(parsedEst, parsedAmt)
              : advanceItemsTotal > 0
              ? Math.max(advanceItemsTotal, parsedAmt)
              : parsedAmt;
          const pendingBalance = Math.max(0, Math.round((effectiveEst - parsedAmt) * 100) / 100);
          const expectedDocLen = advanceDocType === 'RUC' ? 11 : 8;
          const totalReferencedUnits = advanceItems.reduce((acc, it) => acc + it.cantidad, 0);

          const applyDepositRatio = (ratio: number) => {
            const base = effectiveEst > 0 ? effectiveEst : advanceItemsTotal;
            if (base <= 0) return;
            const nextAmt = Math.round(base * ratio * 100) / 100;
            setAdvanceAmountStr(nextAmt.toFixed(2));
          };

          return createPortal(
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget && !savingAdvance) setAdvanceModalOpen(false);
              }}
              className="fixed inset-0 z-[105] flex items-center justify-center p-2.5 sm:p-4 bg-black/55 backdrop-blur-xs"
            >
              <form
                onSubmit={handleSaveProvisionalReceipt}
                className="w-[96vw] max-w-6xl max-h-[93dvh] bg-white rounded-3xl shadow-2xl border border-neutral-200 flex flex-col overflow-hidden"
              >
                {/* Sticky Header */}
                <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-4 shrink-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="font-display text-lg font-extrabold text-[#1c1917] tracking-tight">
                        Emitir Recibo Provisional
                      </h3>
                      <span className="font-mono-num text-xs font-bold text-[#1c1917] tabular-nums">
                        · {nextAdelantoNumber}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Valida al cliente en SUNAT / RENIEC, referencia los productos o servicios y registra el adelanto sin descontar stock.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingAdvance}
                    onClick={() => setAdvanceModalOpen(false)}
                    className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    <X className="w-4 h-4" />
                    <span>Cerrar</span>
                  </button>
                </div>

                {/* Spacious 2-Column Body */}
                <div className="flex-1 overflow-y-auto p-5 sm:p-6">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* LEFT COLUMN: 1. Datos del Cliente + 2. Productos y Servicios Referenciados */}
                    <div className="lg:col-span-7 space-y-5">
                      {/* Section 1: Datos del Cliente (SUNAT / RENIEC) */}
                      <div className="space-y-3.5">
                        <div className="pb-2 border-b border-neutral-200 flex items-center justify-between gap-2">
                          <div>
                            <h4 className="font-display text-sm font-bold text-[#1c1917]">
                              1. Datos del Cliente (SUNAT / RENIEC)
                            </h4>
                            <p className="text-[11px] text-neutral-500">
                              Ingresa DNI (8 dígitos) o RUC (11 dígitos) y valida en línea
                            </p>
                          </div>
                          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-xl shrink-0">
                            {(['DNI', 'RUC'] as const).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => {
                                  setAdvanceDocType(t);
                                  setAdvanceSunatInfo(null);
                                  if (t === 'DNI' && advanceClientDoc.length > 8) {
                                    setAdvanceClientDoc(advanceClientDoc.slice(0, 8));
                                  }
                                }}
                                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                  advanceDocType === t
                                    ? 'bg-[#2c2825] text-white'
                                    : 'text-neutral-600 hover:text-[#1c1917]'
                                }`}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                          <div className="sm:col-span-6">
                            <label className="block text-xs font-semibold text-neutral-700 mb-1">
                              Número de {advanceDocType} ({expectedDocLen} dígitos) *
                            </label>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={expectedDocLen}
                                required
                                value={advanceClientDoc}
                                onChange={(e) => {
                                  const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                                  setAdvanceClientDoc(digits);
                                  setAdvanceSunatInfo(null);
                                  if (digits.length === 11 && advanceDocType !== 'RUC') {
                                    setAdvanceDocType('RUC');
                                  } else if (digits.length === 8 && advanceDocType !== 'DNI') {
                                    setAdvanceDocType('DNI');
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleAdvanceLookupSunat();
                                  }
                                }}
                                placeholder={
                                  advanceDocType === 'RUC' ? 'Ej. 20601234567' : 'Ej. 71234567'
                                }
                                className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold text-[#1c1917] tracking-wide focus:outline-none focus:border-[#2c2825]"
                              />
                              <button
                                type="button"
                                disabled={advanceLookupLoading}
                                onClick={() => void handleAdvanceLookupSunat()}
                                className="h-10 px-3.5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                              >
                                {advanceLookupLoading ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <UserSearch className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {advanceLookupLoading
                                    ? 'Buscando...'
                                    : advanceDocType === 'RUC'
                                    ? 'SUNAT'
                                    : 'RENIEC'}
                                </span>
                              </button>
                            </div>
                          </div>

                          <div className="sm:col-span-6">
                            <label className="block text-xs font-semibold text-neutral-700 mb-1">
                              {advanceDocType === 'RUC'
                                ? 'Razón Social (SUNAT) *'
                                : 'Nombres y Apellidos *'}
                            </label>
                            <input
                              type="text"
                              required
                              value={advanceClientName}
                              onChange={(e) => setAdvanceClientName(e.target.value)}
                              placeholder={
                                advanceDocType === 'RUC'
                                  ? 'Se completa al consultar RUC...'
                                  : 'Se completa al consultar DNI...'
                              }
                              className="w-full h-10 px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                          </div>
                        </div>

                        {advanceSunatInfo && (
                          <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{advanceSunatInfo}</span>
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                          <div className="sm:col-span-4">
                            <label className="block text-xs font-semibold text-neutral-700 mb-1">
                              Celular / WhatsApp
                            </label>
                            <div className="relative">
                              <Phone className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="tel"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                maxLength={9}
                                value={advanceClientPhone}
                                onKeyDown={(e) => {
                                  if (
                                    e.key.length === 1 &&
                                    !/[0-9]/.test(e.key) &&
                                    !e.ctrlKey &&
                                    !e.metaKey &&
                                    !e.altKey
                                  ) {
                                    e.preventDefault();
                                  }
                                }}
                                onChange={(e) =>
                                  setAdvanceClientPhone(
                                    e.target.value.replace(/\D/g, '').slice(0, 9)
                                  )
                                }
                                placeholder="999888777"
                                className="w-full h-9 pl-9 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num tabular-nums text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                              />
                            </div>
                          </div>
                          <div className="sm:col-span-8">
                            <label className="block text-xs font-semibold text-neutral-700 mb-1">
                              Dirección Fiscal / Domicilio
                            </label>
                            <input
                              type="text"
                              value={advanceClientAddress}
                              onChange={(e) => setAdvanceClientAddress(e.target.value)}
                              placeholder="Dirección SUNAT o domicilio (opcional)"
                              className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Section 2: Productos y Servicios Referenciados */}
                      <div className="space-y-3 pt-1">
                        <div className="pb-2 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-display text-sm font-bold text-[#1c1917]">
                              2. Productos y Servicios del Catálogo (Kardex) *
                            </h4>
                            <p className="text-[11px] text-neutral-500">
                              Selecciona productos o servicios registrados en Kardex para referenciarlos en el recibo provisional
                            </p>
                          </div>
                        </div>

                        {/* Filter + Search Catalog Bar */}
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-xl shrink-0">
                            {(
                              [
                                { id: 'todos', label: 'Todos' },
                                { id: 'productos', label: 'Productos' },
                                { id: 'servicios', label: 'Servicios' },
                              ] as const
                            ).map((tab) => (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => setAdvanceItemFilter(tab.id)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                                  advanceItemFilter === tab.id
                                    ? 'bg-[#2c2825] text-white'
                                    : 'text-neutral-600 hover:text-[#1c1917]'
                                }`}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>
                          <div className="relative flex-1">
                            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={advanceItemSearch}
                              onChange={(e) => setAdvanceItemSearch(e.target.value)}
                              placeholder="Buscar producto o servicio por nombre, SKU, marca o categoría..."
                              className="w-full h-9 pl-8 pr-8 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                            {advanceItemSearch && (
                              <button
                                type="button"
                                onClick={() => setAdvanceItemSearch('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Compact Scrollable Catalog Picker */}
                        <div className="max-h-40 overflow-y-auto rounded-xl border border-neutral-200 divide-y divide-neutral-100 bg-white">
                          {advanceCatalogResults.length === 0 ? (
                            <div className="px-4 py-5 text-center text-xs text-neutral-500">
                              No se encontraron productos ni servicios con ese filtro. Para agregar un nuevo producto o servicio al sistema, regístralo primero desde el módulo <strong>Kardex</strong>.
                            </div>
                          ) : (
                            advanceCatalogResults.map((prod) => {
                              const srv = isServiceProduct(prod);
                              const inSelected = advanceItems.find(
                                (it) => it.cod_prod === prod.cod_prod
                              );
                              return (
                                <div
                                  key={prod.id}
                                  className="px-3 py-2 flex items-center justify-between gap-2.5 hover:bg-[#faf9f7] transition-colors"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      {srv ? (
                                        <Wrench className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                      ) : (
                                        <PackageSearch className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                      )}
                                      <span className="text-xs font-semibold text-[#1c1917] truncate">
                                        {prod.producto}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-neutral-500 font-mono-num truncate mt-0.5">
                                      {srv ? 'Servicio' : `Stock: ${prod.stock_actual}`} ·{' '}
                                      {prod.cod_prod}
                                      {prod.marca ? ` · ${prod.marca}` : ''}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2.5 shrink-0">
                                    <span className="font-mono-num text-xs font-bold text-[#1c1917] tabular-nums">
                                      {formatPEN(prod.precio_venta)}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleAddCatalogItemToAdvance(prod)}
                                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                        inSelected
                                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                          : 'bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200'
                                      }`}
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>{inSelected ? `(${inSelected.cantidad})` : 'Agregar'}</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        {/* Selected Referenced Products & Services List */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-[#1c1917]">
                              Ítems vinculados al recibo ({advanceItems.length})
                            </span>
                            <span className="font-mono-num font-extrabold text-[#1c1917] tabular-nums">
                              Subtotal: {formatPEN(advanceItemsTotal)}
                            </span>
                          </div>

                          {advanceItems.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-neutral-300 bg-[#faf9f7] px-4 py-4 text-center text-xs text-neutral-500">
                              Aún no hay productos ni servicios referenciados. Selecciona uno del catálogo arriba o añade un ítem a pedido.
                            </div>
                          ) : (
                            <div className="max-h-48 overflow-y-auto rounded-xl border border-neutral-200 divide-y divide-neutral-100 bg-[#faf9f7]">
                              {advanceItems.map((it, idx) => (
                                <div
                                  key={`${it.cod_prod}-${idx}`}
                                  className="px-3 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="text-xs font-bold text-[#1c1917] truncate">
                                      {it.producto}
                                    </p>
                                    <p className="text-[10px] text-neutral-500 font-mono-num">
                                      {it.es_servicio ? 'Servicio' : 'Producto'} · {it.cod_prod}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {/* Qty Stepper */}
                                    <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white">
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateAdvanceItemQty(idx, -1)}
                                        className="w-7 h-7 flex items-center justify-center text-neutral-600 hover:bg-neutral-100 rounded-l-lg cursor-pointer"
                                        title="Reducir cantidad"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="w-7 text-center font-mono-num text-xs font-bold text-[#1c1917] tabular-nums">
                                        {it.cantidad}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateAdvanceItemQty(idx, 1)}
                                        className="w-7 h-7 flex items-center justify-center text-neutral-600 hover:bg-neutral-100 rounded-r-lg cursor-pointer"
                                        title="Aumentar cantidad"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                    {/* Editable Unit Price */}
                                    <div className="flex items-center gap-1">
                                      <span className="text-[10px] font-bold text-neutral-400">S/</span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.50"
                                        value={it.precio_unitario}
                                        onChange={(e) =>
                                          handleUpdateAdvanceItemPrice(idx, e.target.value)
                                        }
                                        aria-label={`Precio unitario de ${it.producto}`}
                                        className="w-20 h-7 px-2 rounded-lg border border-neutral-200 bg-white font-mono-num text-xs font-bold text-right text-[#1c1917] tabular-nums focus:outline-none focus:border-[#2c2825]"
                                      />
                                    </div>
                                    {/* Line Subtotal */}
                                    <span className="w-20 text-right font-mono-num text-xs font-extrabold text-[#1c1917] tabular-nums">
                                      {formatPEN(it.cantidad * it.precio_unitario)}
                                    </span>
                                    {/* Remove */}
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveAdvanceItem(idx)}
                                      className="w-7 h-7 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center cursor-pointer transition-colors"
                                      title="Quitar ítem"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* RIGHT COLUMN: 3. Detalle del Adelanto y Cobro */}
                    <div className="lg:col-span-5 space-y-4 lg:border-l lg:border-neutral-200 lg:pl-6">
                      <div className="pb-2 border-b border-neutral-200">
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          3. Detalle del Adelanto y Cobro
                        </h4>
                        <p className="text-[11px] text-neutral-500">
                          Define el pago recibido hoy y el saldo pendiente para la venta final
                        </p>
                      </div>

                      {/* Clean Numeric Breakdown Strip */}
                      <div className="grid grid-cols-3 gap-2 py-3 px-3.5 rounded-xl bg-[#faf9f7] border border-neutral-200 text-xs">
                        <div>
                          <p className="text-[11px] text-neutral-500">Total ítems</p>
                          <p className="font-mono-num font-bold text-[#1c1917] tabular-nums mt-0.5">
                            {formatPEN(effectiveEst)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-neutral-500">Adelanto hoy</p>
                          <p className="font-mono-num font-bold text-emerald-700 tabular-nums mt-0.5">
                            {formatPEN(parsedAmt)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[11px] text-neutral-500">Saldo pendiente</p>
                          <p className="font-mono-num font-bold text-[#1c1917] tabular-nums mt-0.5">
                            {formatPEN(pendingBalance)}
                          </p>
                        </div>
                      </div>

                      {/* Quick Deposit Percentage Buttons */}
                      {effectiveEst > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-neutral-500">
                            Cálculo rápido de adelanto:
                          </span>
                          <div className="flex items-center gap-1.5">
                            {[
                              { label: '30%', ratio: 0.3 },
                              { label: '50%', ratio: 0.5 },
                              { label: '100%', ratio: 1 },
                            ].map((opt) => (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => applyDepositRatio(opt.ratio)}
                                className="h-7 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] hover:bg-[#2c2825] hover:text-white text-[11px] font-mono-num font-bold text-[#1c1917] transition-colors cursor-pointer"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                            Monto del Adelanto (S/) *
                          </label>
                          <input
                            type="number"
                            min="0.50"
                            step="0.50"
                            required
                            value={advanceAmountStr}
                            onChange={(e) => {
                              setAdvanceAmountStr(e.target.value);
                            }}
                            placeholder="0.00"
                            className="w-full h-11 px-3.5 rounded-xl border border-neutral-300 bg-white font-mono-num text-base font-extrabold text-[#1c1917] tabular-nums focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                            Total Estimado (S/)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.50"
                            value={advanceTotalEstStr}
                            onChange={(e) => setAdvanceTotalEstStr(e.target.value)}
                            placeholder={
                              advanceItemsTotal > 0
                                ? advanceItemsTotal.toFixed(2)
                                : 'Igual al adelanto'
                            }
                            className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] tabular-nums focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                            Forma de Pago del Adelanto
                          </label>
                          <select
                            value={advanceMethod}
                            onChange={(e) => {
                              const nextM = e.target.value as PaymentMethod;
                              setAdvanceMethod(nextM);
                            }}
                            className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                          >
                            {PAYMENT_METHODS.map((m) => (
                              <option key={m} value={m}>
                                {m === 'Pago Dual' ? 'Pago Dual / Múltiple' : m}
                              </option>
                            ))}
                          </select>
                        </div>

                        {advanceMethod !== 'Efectivo' && advanceMethod !== 'Pago Dual' && (
                          <div>
                            <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                              N° Operación / Voucher
                            </label>
                            <input
                              type="text"
                              value={advanceTxCode}
                              onChange={(e) => setAdvanceTxCode(e.target.value)}
                              placeholder="Ej. 00458129 (opcional)"
                              className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                            />
                          </div>
                        )}
                      </div>

                      {advanceMethod === 'Pago Dual' && (() => {
                        const advParsedSplits = advanceSplits.map((sp) => {
                          const raw = parseFloat(sp.monto);
                          return {
                            ...sp,
                            amount: Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : 0,
                          };
                        });
                        const advAssigned =
                          Math.round(advParsedSplits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
                        const advRem = Math.round((parsedAmt - advAssigned) * 100) / 100;
                        const advFirstZeroIdx = advParsedSplits.findIndex((s) => s.amount <= 0);
                        const advMissingTargetIdx =
                          parsedAmt > 0 && advRem > 0.005
                            ? advFirstZeroIdx >= 0
                              ? advFirstZeroIdx
                              : advParsedSplits.length - 1
                            : -1;
                        const advLastPositiveIdx = (() => {
                          for (let i = advParsedSplits.length - 1; i >= 0; i -= 1) {
                            if (advParsedSplits[i].amount > 0) return i;
                          }
                          return advParsedSplits.length - 1;
                        })();
                        const advExcessTargetIdx =
                          parsedAmt > 0 && advRem < -0.005 ? advLastPositiveIdx : -1;

                        return (
                          <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200 p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-[#1c1917]">
                                  {advanceSplits.length > 2 ? 'Pago Múltiple' : 'Pago Dual'}
                                </span>
                                {parsedAmt > 0 && advRem <= 0.005 && (
                                  <span
                                    className={`font-mono-num text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                      advRem < -0.005
                                        ? 'bg-red-50 text-red-700 border border-red-200'
                                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    }`}
                                  >
                                    {advRem < -0.005
                                      ? `Excede ${formatPEN(Math.abs(advRem))}`
                                      : '✓ Completo'}
                                  </span>
                                )}
                              </div>
                              {advanceSplits.length < SINGLE_PAYMENT_METHODS.length && (
                                <button
                                  type="button"
                                  onClick={handleAddAdvanceSplit}
                                  className="h-6 px-2 rounded-md bg-white hover:bg-[#2c2825] hover:text-white border border-neutral-300 text-[10px] font-bold text-[#1c1917] inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <Plus className="w-3 h-3" />
                                  Otro
                                </button>
                              )}
                            </div>

                            <div className="space-y-2">
                              {advParsedSplits.map((sp, idx) => {
                                const othersSum = Math.round((advAssigned - sp.amount) * 100) / 100;
                                const targetRow = Math.max(
                                  0,
                                  Math.round((parsedAmt - othersSum) * 100) / 100
                                );
                                const showMissingHere = idx === advMissingTargetIdx;
                                const showExcessHere = idx === advExcessTargetIdx;
                                const isAdvRowFilled =
                                  parsedAmt > 0 && sp.amount > 0 && !showMissingHere && !showExcessHere;
                                return (
                                  <div
                                    key={sp.id}
                                    className={`rounded-lg bg-white border p-2 space-y-1.5 ${
                                      showExcessHere
                                        ? 'border-red-300'
                                        : showMissingHere
                                        ? 'border-amber-300'
                                        : isAdvRowFilled
                                        ? 'border-emerald-200'
                                        : 'border-neutral-200'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-bold text-neutral-500">
                                        Pago {idx + 1}
                                      </span>
                                      <div className="flex items-center gap-1.5">
                                        {showMissingHere && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleUpdateAdvanceSplit(sp.id, {
                                                monto: targetRow.toFixed(2),
                                              })
                                            }
                                            className="px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[10px] font-bold text-amber-800 font-mono-num cursor-pointer"
                                          >
                                            Falta {formatPEN(advRem)}
                                          </button>
                                        )}
                                        {showExcessHere && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleUpdateAdvanceSplit(sp.id, {
                                                monto: targetRow.toFixed(2),
                                              })
                                            }
                                            className="px-1.5 py-0.5 rounded bg-red-50 hover:bg-red-100 border border-red-200 text-[10px] font-bold text-red-700 font-mono-num cursor-pointer"
                                          >
                                            -{formatPEN(Math.abs(advRem))}
                                          </button>
                                        )}
                                        {isAdvRowFilled && (
                                          <span className="text-[10px] font-bold text-emerald-700">
                                            ✓
                                          </span>
                                        )}
                                        {advanceSplits.length > 2 && (
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveAdvanceSplit(sp.id)}
                                            className="p-0.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <select
                                        value={sp.metodo}
                                        onChange={(e) =>
                                          handleUpdateAdvanceSplit(sp.id, {
                                            metodo: e.target.value as SinglePaymentMethod,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] text-xs font-bold"
                                      >
                                        {SINGLE_PAYMENT_METHODS.map((sm) => (
                                          <option key={sm} value={sm}>
                                            {sm}
                                          </option>
                                        ))}
                                      </select>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.50"
                                        value={sp.monto}
                                        onChange={(e) =>
                                          handleUpdateAdvanceSplit(sp.id, { monto: e.target.value })
                                        }
                                        placeholder={advRem > 0.005 ? advRem.toFixed(2) : '0.00'}
                                        className="w-full h-8 px-2.5 rounded-lg border border-neutral-300 bg-white font-mono-num text-xs font-bold text-right tabular-nums"
                                      />
                                    </div>
                                    {sp.metodo !== 'Efectivo' && (
                                      <input
                                        type="text"
                                        value={sp.codigo_operacion}
                                        onChange={(e) =>
                                          handleUpdateAdvanceSplit(sp.id, {
                                            codigo_operacion: e.target.value,
                                          })
                                        }
                                        placeholder="N° Op. (opcional)"
                                        className="w-full h-7 px-2 rounded-md border border-neutral-200 bg-[#faf9f7] font-mono-num text-[11px]"
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}

                      <div>
                        <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                          Concepto / Observaciones del Recibo
                        </label>
                        <textarea
                          rows={3}
                          value={advanceConcept}
                          onChange={(e) => {
                            setAdvanceConceptTouched(true);
                            setAdvanceConcept(e.target.value);
                          }}
                          placeholder="Se completa automáticamente con los productos/servicios referenciados..."
                          className="w-full p-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sticky Footer */}
                <div className="px-6 py-4 border-t border-neutral-200 bg-[#faf9f7] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                  <div className="text-xs text-neutral-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-semibold text-[#1c1917]">
                      {advanceClientName.trim() || 'Cliente pendiente de consulta'}
                    </span>
                    {advanceClientDoc.trim() && (
                      <span className="font-mono-num text-neutral-500">
                        · {advanceDocType}: {advanceClientDoc.trim()}
                      </span>
                    )}
                    <span className="text-neutral-500">
                      ·{' '}
                      <strong className="font-mono-num text-[#1c1917]">
                        {advanceItems.length}
                      </strong>{' '}
                      ítem(s) ({totalReferencedUnits} ud.)
                    </span>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={savingAdvance}
                      onClick={() => setAdvanceModalOpen(false)}
                      className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-semibold text-neutral-700 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingAdvance || advanceItems.length === 0}
                      className="h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {savingAdvance ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Check className="w-4 h-4" />
                      )}
                      <span>Emitir Recibo y Descargar PDF</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>,
            document.body
          );
        })()}

      {/* Modal: Vista Previa de Recibo Provisional */}
      {receiptAdelanto &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setReceiptAdelanto(null);
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    Recibo Provisional · {receiptAdelanto.numero_recibo}
                  </h3>
                  <p className="text-xs text-neutral-500 font-mono-num">
                    {formatDateTime(receiptAdelanto.fecha)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        printProvisionalReceipt(receiptAdelanto, company, logos);
                      } catch (err) {
                        onNotify({
                          type: 'error',
                          title: 'No se pudo iniciar la impresión',
                          message:
                            err instanceof Error
                              ? err.message
                              : 'Error al abrir el diálogo de impresión.',
                        });
                      }
                    }}
                    className="h-9 px-3.5 rounded-full bg-[#18181b] hover:bg-neutral-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Imprimir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportProvisionalReceiptToPdf(receiptAdelanto, company, logos)}
                    className="h-9 px-3.5 rounded-full bg-white border border-neutral-300 hover:bg-neutral-100 text-[#18181b] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptAdelanto(null)}
                    className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cerrar</span>
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-4 text-xs max-h-[80dvh] overflow-y-auto">
                <div className="rounded-2xl border border-neutral-200 p-4 space-y-1.5 bg-[#faf9f7]">
                  <p className="font-bold text-sm text-[#1c1917]">{receiptAdelanto.cliente_nombre}</p>
                  <p className="font-mono-num text-neutral-600">
                    {receiptAdelanto.cliente_tipo_doc || 'DNI'}: {receiptAdelanto.cliente_doc}
                    {receiptAdelanto.cliente_celular ? ` · +51 ${receiptAdelanto.cliente_celular}` : ''}
                  </p>
                  {receiptAdelanto.cliente_direccion && (
                    <p className="text-neutral-600">{receiptAdelanto.cliente_direccion}</p>
                  )}
                  <p className="text-neutral-700 pt-1">
                    <strong>Concepto:</strong> {receiptAdelanto.concepto}
                  </p>
                </div>

                {receiptAdelanto.items && receiptAdelanto.items.length > 0 && (
                  <div className="rounded-2xl border border-neutral-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-[#faf9f7] border-b border-neutral-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                        Productos / Servicios Referenciados ({receiptAdelanto.items.length})
                      </span>
                      <span className="font-mono-num text-xs font-bold text-[#1c1917] tabular-nums">
                        {formatPEN(
                          receiptAdelanto.items.reduce(
                            (sum, it) => sum + it.cantidad * it.precio_unitario,
                            0
                          )
                        )}
                      </span>
                    </div>
                    <div className="divide-y divide-neutral-100">
                      {receiptAdelanto.items.map((it, idx) => (
                        <div
                          key={`${it.cod_prod}-${idx}`}
                          className="px-4 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#1c1917] truncate">
                              <span className="font-mono-num font-bold">{it.cantidad}x</span>{' '}
                              {it.producto}
                            </p>
                            <p className="text-[11px] text-neutral-500 font-mono-num">
                              {it.es_servicio ? 'Servicio' : 'Producto'} · {it.cod_prod} · P. Unit:{' '}
                              {formatPEN(it.precio_unitario)}
                            </p>
                          </div>
                          <span className="font-mono-num font-bold text-[#1c1917] shrink-0 tabular-nums">
                            {formatPEN(it.cantidad * it.precio_unitario)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-2xl border-2 border-[#18181b] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-bold uppercase text-neutral-500">Monto Recibido</p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {receiptAdelanto.metodo_pago === 'Pago Dual' && receiptAdelanto.pago_dual
                          ? formatPagoDualSummary(receiptAdelanto.pago_dual)
                          : receiptAdelanto.metodo_pago}
                      </p>
                    </div>
                    <p className="font-mono-num text-2xl font-extrabold text-[#09090b] tabular-nums">
                      {formatPEN(receiptAdelanto.monto_adelanto)}
                    </p>
                  </div>
                  {(receiptAdelanto.total_estimado ?? 0) > 0 && (
                    <div className="pt-2 border-t border-neutral-200 flex items-center justify-between text-[11px] text-neutral-600">
                      <span>
                        Total referencial:{' '}
                        <strong className="font-mono-num text-[#1c1917] tabular-nums">
                          {formatPEN(receiptAdelanto.total_estimado ?? receiptAdelanto.monto_adelanto)}
                        </strong>
                      </span>
                      <span>
                        Saldo pendiente:{' '}
                        <strong className="font-mono-num text-[#1c1917] tabular-nums">
                          {formatPEN(
                            Math.max(
                              0,
                              (receiptAdelanto.total_estimado ?? receiptAdelanto.monto_adelanto) -
                                receiptAdelanto.monto_adelanto
                            )
                          )}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-neutral-500 leading-relaxed">
                  Documento interno de constancia de pago anticipado (no reemplaza comprobante SUNAT). Preséntelo al momento de cancelar el saldo para emitir su Boleta o Factura final.
                </p>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Selección de Números de Serie (S/N) — Amplio y Ordenado */}
      {activeSerialItem &&
        createPortal(
          (() => {
            const q = serialPickerSearch.trim().toLowerCase();
            const selectedSet = new Set(activeSerialItem.seriales_vendidos);
            const selectedCount = activeSerialItem.seriales_vendidos.length;
            const requiredCount = activeSerialItem.cantidad;
            const totalAvailable = activeSerialItem.availableSerials.length;
            const isComplete = selectedCount === requiredCount;
            const progressPct = Math.min(
              100,
              Math.round((selectedCount / Math.max(1, requiredCount)) * 100)
            );
            const filteredSerials = activeSerialItem.availableSerials.filter((sn) => {
              if (serialPickerFilter === 'selected' && !selectedSet.has(sn)) return false;
              if (serialPickerFilter === 'available' && selectedSet.has(sn)) return false;
              return !q ? true : sn.toLowerCase().includes(q);
            });
            return (
              <div
                onClick={(e) => {
                  if (e.target === e.currentTarget) setSerialPickerCode(null);
                }}
                className="fixed inset-0 z-[120] flex items-center justify-center p-2 sm:p-5 bg-black/55 backdrop-blur-xs"
              >
                <div className="w-full max-w-[95vw] lg:max-w-5xl h-[86dvh] max-h-[88dvh] bg-white rounded-3xl shadow-2xl border border-neutral-200 flex flex-col overflow-hidden">
                  {/* Header with Product Info & Completion Bar */}
                  <div className="px-6 py-5 border-b border-neutral-200 bg-[#faf9f7] shrink-0 space-y-3.5">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-[#1c1917] text-white flex items-center justify-center shrink-0">
                          <Hash className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#1c1917] leading-tight">
                            Seleccionar Números de Serie (S/N)
                          </h3>
                          <p className="text-sm font-semibold text-neutral-700 mt-0.5 truncate">
                            {activeSerialItem.producto}
                          </p>
                          <p className="text-xs text-neutral-500 mt-0.5 flex flex-wrap items-center gap-1.5 font-mono-num">
                            <span className="font-bold text-[#1c1917]">{activeSerialItem.cod_prod}</span>
                            {activeSerialItem.marca && (
                              <>
                                <span className="text-neutral-300">·</span>
                                <span className="font-sans">{activeSerialItem.marca}</span>
                              </>
                            )}
                            {activeSerialItem.modelo && (
                              <>
                                <span className="text-neutral-300">·</span>
                                <span className="font-sans">{activeSerialItem.modelo}</span>
                              </>
                            )}
                            <span className="text-neutral-300">·</span>
                            <span className="font-sans">{totalAvailable} disponibles en Kardex</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right hidden sm:block">
                          <p className="text-[11px] font-semibold text-neutral-500">Progreso</p>
                          <p
                            className={`font-mono-num tabular-nums text-base font-extrabold ${
                              isComplete ? 'text-emerald-700' : 'text-[#1c1917]'
                            }`}
                          >
                            {selectedCount} / {requiredCount}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSerialPickerCode(null)}
                          aria-label="Cerrar selector de series"
                          className="w-9 h-9 rounded-full hover:bg-neutral-200/80 text-neutral-600 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isComplete ? 'bg-emerald-600' : 'bg-[#1c1917]'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Toolbar: Scanner Search + Filter Tabs + Quick Actions */}
                  <div className="px-6 py-4 border-b border-neutral-200 bg-white space-y-3 shrink-0">
                    <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-neutral-400 absolute left-4 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          autoFocus
                          value={serialPickerSearch}
                          onChange={(e) => setSerialPickerSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              const clean = serialPickerSearch.trim().toLowerCase();
                              if (!clean) return;
                              const exact =
                                activeSerialItem.availableSerials.find(
                                  (s) => s.toLowerCase() === clean
                                ) ||
                                (filteredSerials.length === 1 ? filteredSerials[0] : undefined);
                              if (exact) {
                                handleToggleSerial(activeSerialItem.cod_prod, exact, requiredCount);
                                setSerialPickerSearch('');
                              }
                            }
                          }}
                          placeholder="Escanear código de barras o buscar número de serie y presionar Enter..."
                          className="w-full h-11 pl-11 pr-10 rounded-xl bg-[#f7f6f4] focus:bg-white border border-neutral-300 font-mono-num text-sm font-semibold text-[#1c1917] placeholder:font-sans placeholder:font-normal placeholder:text-neutral-400 focus:outline-none focus:border-[#1c1917] transition-colors"
                        />
                        {serialPickerSearch && (
                          <button
                            type="button"
                            onClick={() => setSerialPickerSearch('')}
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="inline-flex items-center p-1 rounded-xl bg-[#f7f6f4] border border-neutral-200">
                          {(
                            [
                              { id: 'all', label: `Todas (${totalAvailable})` },
                              { id: 'selected', label: `Marcadas (${selectedCount})` },
                              {
                                id: 'available',
                                label: `Libres (${Math.max(0, totalAvailable - selectedCount)})`,
                              },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setSerialPickerFilter(tab.id)}
                              className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                serialPickerFilter === tab.id
                                  ? 'bg-white text-[#1c1917] shadow-2xs'
                                  : 'text-neutral-600 hover:text-[#1c1917]'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const autoPicked = activeSerialItem.availableSerials.slice(
                              0,
                              requiredCount
                            );
                            setCart((prev) =>
                              prev.map((it) =>
                                it.cod_prod === activeSerialItem.cod_prod
                                  ? { ...it, seriales_vendidos: autoPicked }
                                  : it
                              )
                            );
                          }}
                          className="h-10 px-3.5 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-xs font-bold text-[#1c1917] cursor-pointer whitespace-nowrap transition-colors"
                        >
                          Auto-seleccionar
                        </button>
                        {selectedCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((it) =>
                                  it.cod_prod === activeSerialItem.cod_prod
                                    ? { ...it, seriales_vendidos: [] }
                                    : it
                                )
                              )
                            }
                            className="h-10 px-3.5 rounded-xl bg-white hover:bg-red-50 border border-neutral-200 text-xs font-semibold text-red-600 cursor-pointer whitespace-nowrap transition-colors"
                          >
                            Limpiar
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Ordered Selected Serials Strip */}
                    {selectedCount > 0 && (
                      <div className="pt-2.5 border-t border-neutral-100 flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold text-neutral-500 mr-1">
                          Seleccionadas:
                        </span>
                        {activeSerialItem.seriales_vendidos.map((sn, idx) => (
                          <button
                            key={sn}
                            type="button"
                            onClick={() =>
                              handleToggleSerial(activeSerialItem.cod_prod, sn, requiredCount)
                            }
                            title="Clic para quitar esta serie"
                            className="h-7 px-2.5 rounded-lg bg-[#1c1917] hover:bg-red-700 text-white font-mono-num text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <span className="text-neutral-400 text-[10px]">#{idx + 1}</span>
                            <span>{sn}</span>
                            <X className="w-3 h-3 text-neutral-300" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Ordered Grid of Serials */}
                  <div className="flex-1 min-h-0 overflow-y-auto p-6 bg-[#faf9f7]/60">
                    {filteredSerials.length === 0 ? (
                      <div className="py-16 text-center">
                        <p className="text-sm font-semibold text-neutral-600">
                          {serialPickerSearch
                            ? `No se encontraron series que coincidan con "${serialPickerSearch}".`
                            : 'No hay series en esta vista.'}
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {filteredSerials.map((sn) => {
                          const picked = selectedSet.has(sn);
                          const orderIdx = activeSerialItem.availableSerials.indexOf(sn) + 1;
                          return (
                            <button
                              key={sn}
                              type="button"
                              onClick={() =>
                                handleToggleSerial(activeSerialItem.cod_prod, sn, requiredCount)
                              }
                              className={`group px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                                picked
                                  ? 'bg-[#1c1917] border-[#1c1917] text-white shadow-xs'
                                  : 'bg-white border-neutral-200/90 text-[#1c1917] hover:border-[#1c1917] hover:shadow-2xs'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`font-mono-num tabular-nums text-[11px] font-bold shrink-0 ${
                                    picked ? 'text-neutral-400' : 'text-neutral-400'
                                  }`}
                                >
                                  {String(orderIdx).padStart(2, '0')}
                                </span>
                                <span className="font-mono-num text-sm font-bold truncate">
                                  {sn}
                                </span>
                              </div>
                              <span
                                className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                                  picked
                                    ? 'bg-emerald-500 text-white'
                                    : 'border border-neutral-300 bg-[#f7f6f4] group-hover:border-[#1c1917]'
                                }`}
                              >
                                {picked && <Check className="w-3.5 h-3.5" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Clean Footer */}
                  <div className="px-6 py-4 border-t border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="flex items-center gap-2 text-sm">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          isComplete ? 'bg-emerald-600' : 'bg-amber-500'
                        }`}
                      />
                      <span
                        className={`font-semibold ${
                          isComplete ? 'text-emerald-800' : 'text-neutral-700'
                        }`}
                      >
                        {isComplete
                          ? `Selección completa (${selectedCount} de ${requiredCount} unidades)`
                          : `Faltan ${Math.max(0, requiredCount - selectedCount)} serie(s) por seleccionar`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSerialPickerCode(null)}
                      className="h-10 px-6 rounded-full bg-[#1c1917] hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer transition-colors"
                    >
                      Confirmar selección
                    </button>
                  </div>
                </div>
              </div>
            );
          })(),
          document.body
        )}

      <GuiaRemisionModal
        isOpen={guiaModalOpen}
        onClose={() => {
          setGuiaModalOpen(false);
          setGuiaModalSale(null);
        }}
        venta={guiaModalSale}
        ventas={ventas}
        garantias={garantias}
        productos={productos}
        clientes={clientes}
        guiasRemision={guiasRemision}
        company={company}
        logos={logos}
        dniRucToken={dniRucToken}
        currentUser={currentUser}
        onSaved={async () => {
          await onGuiasChanged?.();
        }}
        onNotify={onNotify}
      />

    </div>
  );
};
