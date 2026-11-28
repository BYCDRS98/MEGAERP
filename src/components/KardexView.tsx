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
  ShoppingCart,
  FileText,
  PackagePlus,
  Trash2,
  Building2,
  Receipt,
  CheckCircle2,
  Printer,
  ArrowRight,
  Package,
  ClipboardList,
} from 'lucide-react';
import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  COMPROBANTE_TYPES,
  HARDWARE_CATEGORIES,
  PAYMENT_METHODS,
  type CompanyInfo,
  type CompraDoc,
  type CompraItem,
  type CorporateLogos,
  type CotizacionDoc,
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
  lookupDniOrRuc,
  parseSerialNumbers,
  toDateObj,
} from '../lib/utils';
import { exportQuotationToPdf, exportSaleToPdf, printSaleReceipt } from '../lib/exporters';

interface KardexViewProps {
  productos: ProductoDoc[];
  ventas: VentaDoc[];
  compras: CompraDoc[];
  cotizaciones: CotizacionDoc[];
  tipoCambio: number;
  roundingRule: RoundingRule;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  company: CompanyInfo;
  logos: CorporateLogos;
  pendingRestockProduct?: ProductoDoc | null;
  onClearPendingRestock?: () => void;
  targetTab?: 'stock' | 'ingresos' | 'ventas' | 'cotizaciones' | null;
  onClearTargetTab?: () => void;
  onSellInPos?: (prod: ProductoDoc) => void;
  onQuoteProduct?: (prod: ProductoDoc) => void;
  onImportToPos?: (cot: CotizacionDoc) => void;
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

export const KardexView: React.FC<KardexViewProps> = ({
  productos,
  ventas,
  compras,
  cotizaciones,
  tipoCambio,
  roundingRule,
  dniRucToken,
  currentUser,
  company,
  logos,
  pendingRestockProduct,
  onClearPendingRestock,
  targetTab,
  onClearTargetTab,
  onSellInPos,
  onQuoteProduct,
  onImportToPos,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'stock' | 'ingresos' | 'ventas' | 'cotizaciones'>('stock');
  const [search, setSearch] = useState('');
  const [ingresosSearch, setIngresosSearch] = useState('');
  const [salesSearch, setSalesSearch] = useState('');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('ALL');
  const [quotesSearch, setQuotesSearch] = useState('');
  const [quotesStatusFilter, setQuotesStatusFilter] = useState<'ALL' | 'pendiente' | 'facturada' | 'anulada'>('ALL');
  const [filter, setFilter] = useState<'all' | 'activo' | 'low' | 'anulado'>('activo');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  // Modals
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductoDoc | null>(null);
  const [kardexProduct, setKardexProduct] = useState<ProductoDoc | null>(null);
  const [receiptSale, setReceiptSale] = useState<VentaDoc | null>(null);
  const [saving, setSaving] = useState(false);
  const [voidingCompraId, setVoidingCompraId] = useState<string | null>(null);
  const [voidingVentaId, setVoidingVentaId] = useState<string | null>(null);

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

  const activeProducts = useMemo(
    () =>
      productos
        .filter((p) => p.estado !== 'anulado')
        .sort((a, b) => (a.cod_prod || '').localeCompare(b.cod_prod || '')),
    [productos]
  );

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
    setEntryModalOpen(true);
  };

  // Sync external targetTab from App (e.g. clicking purchase in Dashboard)
  useEffect(() => {
    if (!targetTab) return;
    setSubTab(targetTab);
    onClearTargetTab?.();
  }, [targetTab, onClearTargetTab]);

  // Sync external restock trigger from Dashboard or POS
  useEffect(() => {
    if (!pendingRestockProduct) return;
    setSubTab('stock');
    openSupplierEntryModal(pendingRestockProduct);
    onClearPendingRestock?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingRestockProduct]);

  const filteredProducts = useMemo(() => {
    return productos
      .filter((p) => {
        if (filter === 'activo') return p.estado !== 'anulado';
        if (filter === 'anulado') return p.estado === 'anulado';
        if (filter === 'low') return p.estado !== 'anulado' && Number(p.stock_actual) <= 5;
        return true;
      })
      .filter((p) => {
        if (categoryFilter === 'ALL') return true;
        return (p.categoria || 'Otros') === categoryFilter;
      })
      .filter((p) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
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
  }, [productos, filter, categoryFilter, search]);

  const filteredCompras = useMemo(() => {
    return compras
      .filter((c) => {
        if (!ingresosSearch.trim()) return true;
        const q = ingresosSearch.toLowerCase();
        return (
          (c.proveedor || '').toLowerCase().includes(q) ||
          (c.proveedor_ruc || '').toLowerCase().includes(q) ||
          (c.serie_comprobante || '').toLowerCase().includes(q) ||
          (c.tipo_comprobante || '').toLowerCase().includes(q) ||
          (c.items || []).some(
            (it) =>
              (it.cod_prod || '').toLowerCase().includes(q) ||
              (it.producto || '').toLowerCase().includes(q) ||
              (it.seriales_ingresados || []).some((sn) => sn.toLowerCase().includes(q))
          )
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [compras, ingresosSearch]);

  const stats = useMemo(() => {
    const active = productos.filter((p) => p.estado !== 'anulado');
    const critical2 = active.filter((p) => Number(p.stock_actual) <= 2).length;
    const lowStock = active.filter((p) => Number(p.stock_actual) <= 5).length;
    const totalUnits = active.reduce((acc, p) => acc + (Number(p.stock_actual) || 0), 0);
    const valuation = active.reduce(
      (acc, p) => acc + (Number(p.stock_actual) || 0) * (Number(p.costo_compra) || 0),
      0
    );
    return { activeCount: active.length, critical2, lowStock, totalUnits, valuation };
  }, [productos]);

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

  const productByCode = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) map.set(p.cod_prod, p);
    return map;
  }, [productos]);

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
        if (!salesSearch.trim()) return true;
        const q = salesSearch.toLowerCase();
        return (
          (v.cliente_nombre || '').toLowerCase().includes(q) ||
          (v.cliente_dni || '').toLowerCase().includes(q) ||
          (v.metodo_pago || '').toLowerCase().includes(q) ||
          (v.codigo_transaccion || '').toLowerCase().includes(q) ||
          v.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [ventas, salesSearch, salesPaymentFilter]);

  const filteredSalesTotal = useMemo(
    () =>
      filteredSales
        .filter((v) => v.estado !== 'anulada')
        .reduce((acc, v) => acc + (Number(v.total) || 0), 0),
    [filteredSales]
  );

  const filteredCotizaciones = useMemo(() => {
    return cotizaciones
      .filter((c) => (quotesStatusFilter === 'ALL' ? true : c.estado === quotesStatusFilter))
      .filter((c) => {
        if (!quotesSearch.trim()) return true;
        const q = quotesSearch.toLowerCase();
        return (
          (c.numero_cotizacion || '').toLowerCase().includes(q) ||
          (c.cliente_nombre || '').toLowerCase().includes(q) ||
          (c.cliente_doc || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [cotizaciones, quotesSearch, quotesStatusFilter]);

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
      const serials = parseSerialNumbers(line.serialesTexto);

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
      if (!Number.isFinite(finalPrecio) || finalPrecio <= 0) {
        onNotify({
          type: 'error',
          title: `Precio de venta inválido en ${cleanCode}`,
          message: 'Ingresa un Costo Base USD o un Precio Venta S/ válido.',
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
        line,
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

    setSaving(true);
    try {
      await runTransaction(db, async (tx) => {
        // Phase 1: Read all existing matched products first
        const existingSnapshots = new Map<
          string,
          { ref: ReturnType<typeof doc>; data: ProductoDoc }
        >();
        for (const item of preparedLines) {
          if (item.matchedProduct && !existingSnapshots.has(item.matchedProduct.id)) {
            const prodRef = doc(db, 'productos', item.matchedProduct.id);
            const snap = await tx.get(prodRef);
            if (snap.exists()) {
              existingSnapshots.set(item.matchedProduct.id, {
                ref: prodRef,
                data: { id: snap.id, ...(snap.data() as Omit<ProductoDoc, 'id'>) },
              });
            }
          }
        }

        // Track cumulative updates if the same existing product appears twice in the voucher
        const workingState = new Map<string, ProductoDoc>();
        existingSnapshots.forEach((v, k) => workingState.set(k, { ...v.data }));

        const compraItems: CompraItem[] = [];
        let totalVoucherPen = 0;

        // Phase 2: Perform writes (update existing or create new)
        for (const item of preparedLines) {
          let productIdFinal = '';

          if (item.matchedProduct && existingSnapshots.has(item.matchedProduct.id)) {
            const snapEntry = existingSnapshots.get(item.matchedProduct.id)!;
            const current = workingState.get(item.matchedProduct.id)!;
            const prevStock = Number(current.stock_actual) || 0;
            const prevCost = Number(current.costo_compra) || 0;
            const newStock = prevStock + item.qty;

            // Weighted average cost if new cost > 0
            const weightedCost =
              item.costoPen > 0
                ? Math.round(
                    ((prevStock * prevCost + item.qty * item.costoPen) / Math.max(1, newStock)) *
                      100
                  ) / 100
                : prevCost;

            const mergedSerials = Array.from(
              new Set([...(current.seriales || []), ...item.serials])
            );

            const updatedPayload: Omit<ProductoDoc, 'id'> = {
              cod_prod: current.cod_prod,
              producto: item.cleanName,
              categoria: item.line.categoria || current.categoria || 'Otros',
              marca: item.line.marca.trim() || current.marca || '',
              modelo: item.line.modelo.trim() || current.modelo || '',
              stock_actual: newStock,
              costo_compra: weightedCost,
              costo_usd_base: item.usdBase > 0 ? item.usdBase : current.costo_usd_base || 0,
              margen_ref: item.margin,
              precio_venta: item.finalPrecio,
              estado: 'activo',
              proveedor: cleanProveedor,
              tipo_comprobante: tipoComprobante,
              serie_comprobante: cleanSerie,
              fecha_compra: fechaCompra,
              seriales: mergedSerials,
              especificaciones: current.especificaciones || '',
            };

            tx.update(snapEntry.ref, updatedPayload);
            workingState.set(item.matchedProduct.id, { id: item.matchedProduct.id, ...updatedPayload });
            productIdFinal = item.matchedProduct.id;
          } else {
            const newProdRef = doc(collection(db, 'productos'));
            const newPayload: Omit<ProductoDoc, 'id'> = {
              cod_prod: item.cleanCode,
              producto: item.cleanName,
              categoria: item.line.categoria || 'Otros',
              marca: item.line.marca.trim(),
              modelo: item.line.modelo.trim(),
              stock_actual: item.qty,
              costo_compra: item.costoPen,
              costo_usd_base: item.usdBase,
              margen_ref: item.margin,
              precio_venta: item.finalPrecio,
              estado: 'activo',
              proveedor: cleanProveedor,
              tipo_comprobante: tipoComprobante,
              serie_comprobante: cleanSerie,
              fecha_compra: fechaCompra,
              seriales: item.serials,
            };
            tx.set(newProdRef, newPayload);
            productIdFinal = newProdRef.id;
          }

          totalVoucherPen += item.costoPen * item.qty;
          compraItems.push({
            cod_prod: item.cleanCode,
            producto: item.cleanName,
            cantidad: item.qty,
            costo_unitario: item.costoPen,
            producto_id: productIdFinal,
            seriales_ingresados: item.serials,
          });
        }

        // Record supplier voucher in `compras` collection for full Kardex & Dashboard traceability
        const roundedTotal = Math.round(totalVoucherPen * 100) / 100;
        const baseImponible = entrySummary.baseImponible;
        const igvMonto = entrySummary.igvMonto;

        const compraRef = doc(collection(db, 'compras'));
        tx.set(compraRef, {
          fecha: serverTimestamp(),
          proveedor: cleanProveedor,
          proveedor_ruc: cleanRuc,
          tipo_comprobante: tipoComprobante,
          serie_comprobante: cleanSerie,
          fecha_comprobante: fechaCompra,
          incluye_igv: igvMonto > 0,
          base_imponible: baseImponible,
          igv_monto: igvMonto,
          usuario_id: currentUser.uid,
          tipo_cambio: tipoCambio,
          items: compraItems,
          total: roundedTotal,
          estado: 'completada',
        });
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
        message: err instanceof Error ? err.message : 'Verifica permisos de Firestore.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Void a supplier purchase voucher (Admin only) with atomic stock/serial reversal
  const handleVoidCompra = async (compra: CompraDoc) => {
    if (currentUser.rol !== 'admin' || compra.estado === 'anulada') return;
    setVoidingCompraId(compra.id);
    try {
      await runTransaction(db, async (tx) => {
        const compraRef = doc(db, 'compras', compra.id);
        const compraSnap = await tx.get(compraRef);
        if (!compraSnap.exists()) throw new Error('Registro de ingreso no encontrado.');
        if ((compraSnap.data() as CompraDoc).estado === 'anulada') {
          throw new Error('Este ingreso ya fue anulado.');
        }

        const prodSnaps = new Map<string, { ref: ReturnType<typeof doc>; data: ProductoDoc }>();
        for (const it of compra.items || []) {
          const match =
            (it.producto_id && productos.find((p) => p.id === it.producto_id)) ||
            productos.find((p) => p.cod_prod === it.cod_prod);
          if (match && !prodSnaps.has(match.id)) {
            const pRef = doc(db, 'productos', match.id);
            const pSnap = await tx.get(pRef);
            if (pSnap.exists()) {
              prodSnaps.set(match.id, {
                ref: pRef,
                data: { id: pSnap.id, ...(pSnap.data() as Omit<ProductoDoc, 'id'>) },
              });
            }
          }
        }

        for (const it of compra.items || []) {
          const match =
            (it.producto_id && productos.find((p) => p.id === it.producto_id)) ||
            productos.find((p) => p.cod_prod === it.cod_prod);
          if (!match) continue;
          const entry = prodSnaps.get(match.id);
          if (!entry) continue;
          const nextStock = Math.max(0, (Number(entry.data.stock_actual) || 0) - (Number(it.cantidad) || 0));
          const removeSet = new Set(it.seriales_ingresados || []);
          const nextSerials = (entry.data.seriales || []).filter((sn) => !removeSet.has(sn));
          entry.data.stock_actual = nextStock;
          entry.data.seriales = nextSerials;
          tx.update(entry.ref, {
            stock_actual: nextStock,
            seriales: nextSerials,
          });
        }

        tx.update(compraRef, { estado: 'anulada' });
      });

      onNotify({
        type: 'warning',
        title: 'Ingreso anulado',
        message: `Se revirtió el stock del comprobante ${compra.serie_comprobante || compra.proveedor}.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo anular el ingreso',
        message: err instanceof Error ? err.message : 'Error en Firestore.',
      });
    } finally {
      setVoidingCompraId(null);
    }
  };

  // Void a sale (Admin only) with atomic stock/serial reversal & linked quotation reopening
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
      await runTransaction(db, async (transaction) => {
        const ventaRef = doc(db, 'venta', venta.id);
        const ventaSnap = await transaction.get(ventaRef);
        if (!ventaSnap.exists()) throw new Error('Venta no encontrada.');
        if (ventaSnap.data().estado === 'anulada') {
          throw new Error('Esta venta ya estaba anulada.');
        }

        const restockUpdates: Array<{
          ref: ReturnType<typeof doc>;
          nextStock: number;
          nextSerials?: string[];
        }> = [];
        for (const item of venta.items || []) {
          const prod = productByCode.get(item.cod_prod);
          if (prod) {
            const pRef = doc(db, 'productos', prod.id);
            const pSnap = await transaction.get(pRef);
            if (pSnap.exists()) {
              const pData = pSnap.data();
              const curr = Number(pData.stock_actual) || 0;
              const existingSerials: string[] = Array.isArray(pData.seriales)
                ? pData.seriales
                : [];
              const restoredSerials = item.seriales_vendidos?.length
                ? Array.from(new Set([...existingSerials, ...item.seriales_vendidos]))
                : undefined;
              restockUpdates.push({
                ref: pRef,
                nextStock: curr + (Number(item.cantidad) || 0),
                nextSerials: restoredSerials,
              });
            }
          }
        }

        transaction.update(ventaRef, { estado: 'anulada' });
        for (const u of restockUpdates) {
          const patch: Record<string, unknown> = { stock_actual: u.nextStock };
          if (u.nextSerials) patch.seriales = u.nextSerials;
          transaction.update(u.ref, patch);
        }

        const linkedCotId = ventaSnap.data().cotizacion_origen_id;
        if (linkedCotId) {
          const linkedCotRef = doc(db, 'cotizaciones', String(linkedCotId));
          const linkedCotSnap = await transaction.get(linkedCotRef);
          if (linkedCotSnap.exists() && linkedCotSnap.data().estado === 'facturada') {
            transaction.update(linkedCotRef, { estado: 'pendiente' });
          }
        }
      });

      onNotify({
        type: 'warning',
        title: 'Venta anulada correctamente',
        message: venta.cotizacion_origen_id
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
    setEditModalOpen(true);
  };

  const handleSaveEditedProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    const cleanCode = editCodProd.trim().toUpperCase();
    const cleanName = editNombreProd.trim();
    const stock = Number(editStockActual);
    const costoPen = Math.round(editCostCalc.costoTotalPen * 100) / 100;
    const rawPrecio = parseFloat(editPrecioVenta) || editCostCalc.precioReferencialPen;

    if (!cleanCode || !cleanName) {
      onNotify({ type: 'error', title: 'Datos incompletos', message: 'Código/SKU y nombre son obligatorios.' });
      return;
    }
    if (!Number.isFinite(stock) || stock < 0 || !Number.isFinite(rawPrecio) || rawPrecio <= 0) {
      onNotify({ type: 'error', title: 'Valores inválidos', message: 'Verifica stock y precio de venta.' });
      return;
    }

    const finalPrecio = applyRoundingRule(rawPrecio, roundingRule);

    setSaving(true);
    try {
      await updateDoc(doc(db, 'productos', editingProduct.id), {
        cod_prod: cleanCode,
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
        seriales: editParsedSerials,
      });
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
        message: err instanceof Error ? err.message : 'Verifica permisos de Firestore.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEstado = async (prod: ProductoDoc) => {
    const nuevoEstado = prod.estado === 'anulado' ? 'activo' : 'anulado';
    try {
      await updateDoc(doc(db, 'productos', prod.id), { estado: nuevoEstado });
      onNotify({
        type: nuevoEstado === 'anulado' ? 'warning' : 'success',
        title: nuevoEstado === 'anulado' ? 'Producto anulado' : 'Producto reactivado',
        message: `${prod.cod_prod} · ${prod.producto}`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al actualizar estado',
        message: err instanceof Error ? err.message : 'Error en Firestore.',
      });
    }
  };

  const kardexMovements = useMemo(() => {
    if (!kardexProduct) return [];
    const code = kardexProduct.cod_prod;
    const rows: Array<{
      id: string;
      tipo: 'ENTRADA (PROVEEDOR)' | 'SALIDA (VENTA)';
      entidad: string;
      comprobante?: string;
      cantidad: number;
      unitario: number;
      seriales?: string[];
      estado: string;
      fecha: VentaDoc['fecha'];
      ms: number;
    }> = [];

    for (const c of compras) {
      for (const item of c.items || []) {
        if (item.cod_prod === code) {
          rows.push({
            id: `c-${c.id}-${item.cod_prod}`,
            tipo: 'ENTRADA (PROVEEDOR)',
            entidad: c.proveedor || 'Proveedor',
            comprobante: [c.tipo_comprobante, c.serie_comprobante].filter(Boolean).join(' '),
            cantidad: item.cantidad,
            unitario: item.costo_unitario,
            seriales: item.seriales_ingresados,
            estado: c.estado,
            fecha: c.fecha,
            ms: toDateObj(c.fecha).getTime(),
          });
        }
      }
    }

    for (const v of ventas) {
      for (const item of v.items || []) {
        if (item.cod_prod === code) {
          rows.push({
            id: `v-${v.id}-${item.cod_prod}`,
            tipo: 'SALIDA (VENTA)',
            entidad: v.cliente_nombre || 'Cliente',
            cantidad: item.cantidad,
            unitario: item.precio_unitario,
            seriales: item.seriales_vendidos,
            estado: v.estado,
            fecha: v.fecha,
            ms: toDateObj(v.fecha).getTime(),
          });
        }
      }
    }

    return rows.sort((a, b) => b.ms - a.ms);
  }, [kardexProduct, compras, ventas]);

  const roundingLabel =
    roundingRule === 'ceil'
      ? 'Entero superior'
      : roundingRule === 'multiple5'
      ? 'Múltiplo de 5'
      : 'Sin redondeo (2 dec.)';

  return (
    <div className="view-enter space-y-5">
      {/* Top KPI Strip (All Clean Light Cards) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-neutral-500">Valorizado de Stock Total</p>
            <span className="text-[11px] font-mono-num font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70">
              TC S/ {tipoCambio.toFixed(3)}
            </span>
          </div>
          <p className="font-display text-2xl font-extrabold text-[#1c1917] font-mono-num mt-1.5">
            {formatPEN(stats.valuation)}
          </p>
          <p className="text-xs text-emerald-700 font-semibold font-mono-num mt-1">
            ≈ {formatUSD(stats.valuation, tipoCambio)} USD en inventario valorizado
          </p>
        </div>

        <div className="bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-sm">
          <p className="text-xs font-semibold text-neutral-500">Productos Activos en Catálogo</p>
          <p className="font-display text-2xl font-extrabold text-[#1c1917] font-mono-num mt-1.5">
            {stats.activeCount}
          </p>
          <p className="text-xs text-neutral-500 mt-1">
            {stats.totalUnits.toLocaleString('es-PE')} unidades físicas totales disponibles
          </p>
        </div>

        <div
          className={`rounded-[26px] p-5 border shadow-sm transition-colors ${
            stats.lowStock > 0
              ? 'bg-amber-50/70 border-amber-200'
              : 'bg-emerald-50/60 border-emerald-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <p
              className={`text-xs font-bold ${
                stats.lowStock > 0 ? 'text-amber-800' : 'text-emerald-800'
              }`}
            >
              Alerta de Stock Crítico
            </p>
            <AlertTriangle
              className={`w-4 h-4 ${
                stats.lowStock > 0 ? 'text-amber-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <p
            className={`font-display text-2xl font-extrabold font-mono-num mt-1.5 ${
              stats.lowStock > 0 ? 'text-amber-900' : 'text-emerald-800'
            }`}
          >
            {stats.lowStock}{' '}
            <span className="text-xs font-medium">
              ({stats.critical2} con stock ≤ 2)
            </span>
          </p>
          <button
            type="button"
            onClick={() => {
              setSubTab('stock');
              setFilter('low');
            }}
            className={`text-xs font-semibold underline mt-1 cursor-pointer ${
              stats.lowStock > 0 ? 'text-amber-800' : 'text-emerald-700'
            }`}
          >
            Filtrar productos críticos →
          </button>
        </div>
      </div>

      {/* Main Unified Kardex, Proveedores, Ventas & Cotizaciones Card */}
      <div className="bg-white rounded-[28px] p-5 md:p-6 border border-neutral-200/80 shadow-sm">
        {/* Top Sub-Tab Buttons (Clean Light Surface) & Primary Action */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-4 mb-5 border-b border-neutral-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('stock')}
              title="Ver todos los productos activos, stock actual, precios y series"
              className={`h-10 px-4 rounded-2xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                subTab === 'stock'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 shadow-2xs'
                  : 'bg-[#f7f6f4] border-neutral-200/80 text-neutral-700 hover:bg-white hover:border-neutral-300'
              }`}
            >
              <Package className="w-4 h-4 text-emerald-700" />
              <span>Catálogo & Stock</span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-neutral-200/80 font-mono-num text-[11px] font-extrabold text-[#1c1917]">
                {stats.activeCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('ingresos')}
              title="Ver comprobantes y compras ingresadas de proveedores"
              className={`h-10 px-4 rounded-2xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                subTab === 'ingresos'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 shadow-2xs'
                  : 'bg-[#f7f6f4] border-neutral-200/80 text-neutral-700 hover:bg-white hover:border-neutral-300'
              }`}
            >
              <Building2 className="w-4 h-4 text-amber-700" />
              <span>Ingresos de Proveedores</span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-neutral-200/80 font-mono-num text-[11px] font-extrabold text-[#1c1917]">
                {compras.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('ventas')}
              title="Consultar historial de ventas realizadas, PDFs, tickets y anulaciones"
              className={`h-10 px-4 rounded-2xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                subTab === 'ventas'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 shadow-2xs'
                  : 'bg-[#f7f6f4] border-neutral-200/80 text-neutral-700 hover:bg-white hover:border-neutral-300'
              }`}
            >
              <Receipt className="w-4 h-4 text-emerald-700" />
              <span>Historial de Ventas</span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-neutral-200/80 font-mono-num text-[11px] font-extrabold text-[#1c1917]">
                {ventas.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('cotizaciones')}
              title="Consultar historial de cotizaciones emitidas y jalar a Nueva Venta"
              className={`h-10 px-4 rounded-2xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                subTab === 'cotizaciones'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 shadow-2xs'
                  : 'bg-[#f7f6f4] border-neutral-200/80 text-neutral-700 hover:bg-white hover:border-neutral-300'
              }`}
            >
              <ClipboardList className="w-4 h-4 text-neutral-700" />
              <span>Historial de Cotizaciones</span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-neutral-200/80 font-mono-num text-[11px] font-extrabold text-[#1c1917]">
                {cotizaciones.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => openSupplierEntryModal(null)}
            className="h-10 px-5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm self-start xl:self-auto"
          >
            <PackagePlus className="w-4 h-4" />
            Ingresar Productos / Compra
          </button>
        </div>

        {subTab === 'stock' && (
          <>
            {/* Search & Filters */}
            <div className="flex flex-wrap items-center gap-2 mb-5">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar SKU, nombre, marca, modelo, proveedor o S/N..."
                  className="h-10 w-full pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-10 px-3.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value="ALL">Todas las categorías</option>
                {HARDWARE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-full">
                {(
                  [
                    { id: 'activo', label: 'Activos' },
                    { id: 'low', label: 'Crítico ≤ 5' },
                    { id: 'anulado', label: 'Anulados' },
                    { id: 'all', label: 'Todos' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFilter(t.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      filter === t.id
                        ? 'bg-white text-[#1c1917] shadow-xs'
                        : 'text-neutral-500 hover:text-[#1c1917]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="py-14 text-center">
                <p className="text-sm font-semibold text-neutral-700">
                  No se encontraron productos en esta vista
                </p>
                <p className="text-xs text-neutral-500 mt-1 mb-4">
                  Registra uno o varios productos comprados de un proveedor con trazabilidad completa y números de serie (S/N).
                </p>
                <button
                  type="button"
                  onClick={() => openSupplierEntryModal(null)}
                  className="px-4 py-2 rounded-full bg-[#1c1917] text-white text-xs font-semibold cursor-pointer"
                >
                  Ingresar primer producto
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] font-semibold text-neutral-400">
                      <th className="pb-3 pr-3">SKU / Categoría</th>
                      <th className="pb-3 pr-3">Producto / Marca / Modelo</th>
                      <th className="pb-3 pr-3 text-right">Stock</th>
                      <th className="pb-3 pr-3 text-center">Series S/N</th>
                      <th className="pb-3 pr-3 text-right">Costo S/</th>
                      <th className="pb-3 pr-3 text-right">Venta S/</th>
                      <th className="pb-3 pr-3 text-right hidden md:table-cell">Ref. USD</th>
                      <th className="pb-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {filteredProducts.map((prod) => {
                      const isCrit = prod.estado !== 'anulado' && Number(prod.stock_actual) <= 2;
                      const isLow = prod.estado !== 'anulado' && Number(prod.stock_actual) <= 5;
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
                          className={`hover:bg-neutral-50/90 transition-colors ${
                            isAnulado ? 'opacity-55' : ''
                          }`}
                        >
                          <td className="py-3.5 pr-3 whitespace-nowrap">
                            <p className="font-mono-num font-bold text-[#1c1917]">{prod.cod_prod}</p>
                            <p className="text-[10px] text-neutral-400">{prod.categoria || 'Otros'}</p>
                          </td>
                          <td className="py-3.5 pr-3">
                            <p className="font-semibold text-[#1c1917] max-w-[280px] truncate">
                              {prod.producto}
                            </p>
                            <p className="text-[11px] text-neutral-400 truncate max-w-[280px]">
                              {prod.marca || 'Sin marca'}
                              {prod.modelo ? ` · Mod. ${prod.modelo}` : ''}
                              {prod.proveedor ? ` · ${prod.proveedor}` : ''}
                              {soldUnits > 0 ? ` · ${soldUnits} vend.` : ''}
                            </p>
                          </td>
                          <td className="py-3.5 pr-3 text-right whitespace-nowrap">
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span
                                className={`inline-flex items-center gap-1 font-mono-num font-bold px-2.5 py-0.5 rounded-full ${
                                  isAnulado
                                    ? 'bg-neutral-100 text-neutral-500'
                                    : isCrit
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : isLow
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {isLow && !isAnulado && <AlertTriangle className="w-3 h-3" />}
                                {prod.stock_actual}
                              </span>
                              {quotedPending > 0 && !isAnulado && (
                                <span
                                  title={`${quotedPending} u. en cotizaciones pendientes`}
                                  className="text-[10px] font-mono-num font-semibold text-amber-700"
                                >
                                  {quotedPending} cotiz.
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 pr-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setKardexProduct(prod)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono-num text-[11px] font-semibold cursor-pointer ${
                                serialCount > 0
                                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'bg-neutral-100 text-neutral-400 hover:text-neutral-700'
                              }`}
                            >
                              <Hash className="w-3 h-3" />
                              {serialCount}
                            </button>
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono-num text-neutral-600 whitespace-nowrap">
                            {formatPEN(prod.costo_compra)}
                          </td>
                          <td className="py-3.5 pr-3 text-right whitespace-nowrap">
                            <p className="font-mono-num font-bold text-[#1c1917]">
                              {formatPEN(prod.precio_venta)}
                            </p>
                            {prod.costo_compra > 0 && (
                              <p className="text-[10px] font-mono-num text-emerald-700">
                                +{realMargin.toFixed(0)}%
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono-num text-emerald-700 font-semibold whitespace-nowrap hidden md:table-cell">
                            {formatUSD(prod.precio_venta, tipoCambio)}
                          </td>
                          <td className="py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {!isAnulado && onSellInPos && (
                                <button
                                  type="button"
                                  disabled={Number(prod.stock_actual) <= 0}
                                  onClick={() => onSellInPos(prod)}
                                  title="Enviar este producto directamente al carrito de Nueva Venta"
                                  className="h-7 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-200/80 hover:border-emerald-600 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  <ShoppingCart className="w-3 h-3" />
                                  <span>Vender</span>
                                </button>
                              )}
                              {!isAnulado && onQuoteProduct && (
                                <button
                                  type="button"
                                  onClick={() => onQuoteProduct(prod)}
                                  title="Agregar este producto a una nueva Cotización"
                                  className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>Cotizar</span>
                                </button>
                              )}
                              {!isAnulado && (
                                <button
                                  type="button"
                                  onClick={() => openSupplierEntryModal(prod)}
                                  title="Registrar nuevo ingreso de stock o compra de proveedor para este producto"
                                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    isLow
                                      ? 'bg-amber-100 border-amber-300 text-amber-900 hover:bg-amber-200'
                                      : 'bg-amber-50/70 border-amber-200/80 text-amber-800 hover:bg-amber-100'
                                  }`}
                                >
                                  <PackagePlus className="w-3 h-3" />
                                  <span>Ingresar</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setKardexProduct(prod)}
                                title="Ver Kardex completo: entradas, salidas y números de serie S/N"
                                className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <History className="w-3 h-3" />
                                <span>Kardex</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(prod)}
                                title="Editar datos, costos, precio de venta o series del producto"
                                className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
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
                                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                    isAnulado
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                                      : 'bg-red-50/70 border-red-200/80 text-red-700 hover:bg-red-100'
                                  }`}
                                >
                                  {isAnulado ? (
                                    <>
                                      <RotateCcw className="w-3 h-3" />
                                      <span>Activar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Ban className="w-3 h-3" />
                                      <span>Anular</span>
                                    </>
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
          </>
        )}

        {/* TAB 2: INGRESOS DE PROVEEDORES (MULTI-PRODUCT VOUCHER HISTORY) */}
        {subTab === 'ingresos' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ingresosSearch}
                  onChange={(e) => setIngresosSearch(e.target.value)}
                  placeholder="Buscar proveedor, RUC, comprobante, producto o S/N..."
                  className="h-10 w-full pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <p className="text-xs text-neutral-500">
                Cada comprobante puede agrupar múltiples productos del mismo proveedor.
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
                          ? 'bg-neutral-50 border-neutral-200 opacity-60'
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
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {isAnulada ? 'Anulado' : 'Ingresado'}
                            </span>
                          </div>
                          <p className="text-[11px] text-neutral-500 mt-1">
                            {c.tipo_comprobante || 'Comprobante'}
                            {c.serie_comprobante ? ` · ${c.serie_comprobante}` : ''}
                            {c.fecha_comprobante ? ` · Emisión: ${c.fecha_comprobante}` : ''}
                            {' · '}Registrado: {formatDateTime(c.fecha)}
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p className="font-mono-num text-sm font-extrabold text-[#1c1917]">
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
                              onClick={() => handleVoidCompra(c)}
                              title="Anular ingreso y revertir stock"
                              className="h-8 px-3 rounded-full bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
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

        {/* TAB 3: HISTORIAL DE VENTAS (MOVED FROM POSVIEW) */}
        {subTab === 'ventas' && (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#1c1917]">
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

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={salesSearch}
                    onChange={(e) => setSalesSearch(e.target.value)}
                    placeholder="Buscar cliente, DNI/RUC o N° operación..."
                    className="h-10 w-full sm:w-64 pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-emerald-500 transition-colors"
                  />
                </div>
                <select
                  aria-label="Filtrar por método de pago"
                  value={salesPaymentFilter}
                  onChange={(e) => setSalesPaymentFilter(e.target.value)}
                  className="h-10 px-3.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500 cursor-pointer"
                >
                  <option value="ALL">Todos los métodos de pago</option>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredSales.length === 0 ? (
              <div className="py-14 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-neutral-200/70">
                No se encontraron ventas que coincidan con el filtro actual.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f9f8f6] border-b border-neutral-200/70 text-[11px] font-semibold text-neutral-500">
                      <th className="py-3 pl-4 pr-3">Fecha</th>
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
                      return (
                        <tr
                          key={v.id}
                          className={`hover:bg-[#f9f8f6]/80 transition-colors ${
                            isVoid ? 'opacity-55' : ''
                          }`}
                        >
                          <td className="py-3 pl-4 pr-3 font-mono-num text-[11px] text-neutral-500 whitespace-nowrap">
                            {formatDateTime(v.fecha)}
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-[#1c1917] truncate max-w-[230px]">
                              {v.cliente_nombre}
                            </p>
                            <p className="text-[11px] font-mono-num text-neutral-400">
                              {v.cliente_dni} · {v.items?.length || 0} ítems
                              {(v.cotizacion_origen_num ||
                                (v.cotizacion_origen_id && quoteNumberById.get(v.cotizacion_origen_id))) && (
                                <span className="text-emerald-700 font-semibold">
                                  {' '}
                                  · {v.cotizacion_origen_num || quoteNumberById.get(v.cotizacion_origen_id!)}
                                </span>
                              )}
                            </p>
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span className="font-semibold text-[#1c1917]">
                              {v.metodo_pago || 'Efectivo'}
                            </span>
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
                                className="h-7 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-200 hover:border-emerald-600 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setReceiptSale(v)}
                                title="Ver detalle e imprimir ticket de venta"
                                className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <Receipt className="w-3 h-3" />
                                <span>Ticket</span>
                              </button>
                              {!isVoid && currentUser.rol === 'admin' && (
                                <button
                                  type="button"
                                  disabled={voidingVentaId === v.id}
                                  onClick={() => handleVoidSale(v)}
                                  title="Anular venta y devolver stock al inventario (Solo Admin)"
                                  className="h-7 px-2.5 rounded-lg bg-red-50/70 hover:bg-red-100 border border-red-200/80 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  {voidingVentaId === v.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Ban className="w-3 h-3" />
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

        {/* TAB 4: HISTORIAL DE COTIZACIONES */}
        {subTab === 'cotizaciones' && (
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#1c1917]">
                  Historial de Cotizaciones Emitidas
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {filteredCotizaciones.length} cotizaciones · Puedes descargar el PDF o jalar una cotización pendiente directo a Nueva Venta.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={quotesSearch}
                    onChange={(e) => setQuotesSearch(e.target.value)}
                    placeholder="Buscar N° cotización, cliente o DNI/RUC..."
                    className="h-10 w-full sm:w-64 pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-emerald-500 transition-colors"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-full">
                  {(
                    [
                      { id: 'ALL', label: 'Todas' },
                      { id: 'pendiente', label: 'Pendientes' },
                      { id: 'facturada', label: 'Facturadas' },
                      { id: 'anulada', label: 'Anuladas' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setQuotesStatusFilter(st.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        quotesStatusFilter === st.id
                          ? 'bg-white text-[#1c1917] shadow-xs'
                          : 'text-neutral-500 hover:text-[#1c1917]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredCotizaciones.length === 0 ? (
              <div className="py-14 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-neutral-200/70">
                No se encontraron cotizaciones con el filtro actual.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#f9f8f6] border-b border-neutral-200/70 text-[11px] font-semibold text-neutral-500">
                      <th className="py-3 pl-4 pr-3">N° Proforma / Fecha</th>
                      <th className="py-3 pr-3">Cliente</th>
                      <th className="py-3 pr-3 text-center">Ítems</th>
                      <th className="py-3 pr-3 text-right">Total S/</th>
                      <th className="py-3 pr-3 text-right hidden sm:table-cell">USD</th>
                      <th className="py-3 pr-3">Estado</th>
                      <th className="py-3 pl-3 pr-4 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredCotizaciones.map((cot) => {
                      const isPending = cot.estado === 'pendiente';
                      return (
                        <tr
                          key={cot.id}
                          className={`hover:bg-[#f9f8f6]/80 transition-colors ${
                            cot.estado === 'anulada' ? 'opacity-55' : ''
                          }`}
                        >
                          <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                            <p className="font-mono-num font-bold text-[#1c1917]">
                              {cot.numero_cotizacion}
                            </p>
                            <p className="text-[11px] font-mono-num text-neutral-400">
                              {formatDateTime(cot.fecha)}
                            </p>
                          </td>
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-[#1c1917] truncate max-w-[230px]">
                              {cot.cliente_nombre}
                            </p>
                            <p className="text-[11px] font-mono-num text-neutral-400">
                              Doc: {cot.cliente_doc}
                            </p>
                          </td>
                          <td className="py-3 pr-3 text-center font-mono-num font-semibold text-neutral-600">
                            {cot.items?.length || 0}
                          </td>
                          <td className="py-3 pr-3 text-right font-mono-num font-bold text-[#1c1917] whitespace-nowrap">
                            {formatPEN(cot.total)}
                          </td>
                          <td className="py-3 pr-3 text-right font-mono-num font-semibold text-emerald-700 whitespace-nowrap hidden sm:table-cell">
                            {formatUSD(cot.total, cot.tipo_cambio || tipoCambio)}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                                cot.estado === 'pendiente'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200/80'
                                  : cot.estado === 'facturada'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {cot.estado}
                            </span>
                          </td>
                          <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => exportQuotationToPdf(cot, company, logos, tipoCambio)}
                                title="Descargar Cotización / Proforma en PDF"
                                className="h-7 px-2.5 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <FileText className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                              {onImportToPos && isPending && (
                                <button
                                  type="button"
                                  onClick={() => onImportToPos(cot)}
                                  title="Jalar esta cotización a Nueva Venta para cobrarla"
                                  className="h-7 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-200 hover:border-emerald-600 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <span>Jalar a Venta</span>
                                  <ArrowRight className="w-3 h-3" />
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
      </div>

      {/* MODAL 1: ENLARGED LIGHT MULTI-PRODUCT SUPPLIER ENTRY / COMPRA MODAL */}
      {entryModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-xs overflow-y-auto">
            <div className="w-full max-w-7xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">
              {/* Light Executive Header */}
              <div className="px-6 sm:px-7 py-4 bg-white border-b border-neutral-200 flex items-center justify-between gap-4 shrink-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#1c1917] truncate">
                      Ingreso de Productos y Compra a Proveedor
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono-num text-xs font-bold">
                      TC: S/ {tipoCambio.toFixed(3)}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#f7f6f4] border border-neutral-200 text-neutral-700 text-xs font-semibold">
                      Redondeo: {roundingLabel}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-500 mt-0.5">
                    Registra uno o varios productos del mismo proveedor con IGV configurable, precios en S/ y USD y series S/N.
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

              <form onSubmit={handleSubmitSupplierEntry} className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-7 py-5 space-y-6 bg-[#faf9f7]">
                  {/* SECTION 1: DATOS DE COMPRA Y TRAZABILIDAD DEL PROVEEDOR */}
                  <div className="rounded-2xl bg-white border border-neutral-200/90 p-5 shadow-2xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-800 text-xs font-extrabold flex items-center justify-center shrink-0">
                          1
                        </span>
                        <h4 className="font-display text-sm sm:text-base font-bold text-[#1c1917]">
                          Datos de Compra y Trazabilidad del Proveedor
                        </h4>
                      </div>
                      {frequentSuppliers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-neutral-400 mr-1">Frecuentes:</span>
                          {frequentSuppliers.slice(0, 4).map((sup) => (
                            <button
                              key={sup.nombre}
                              type="button"
                              onClick={() => {
                                setProveedorNombre(sup.nombre);
                                if (sup.ruc) setProveedorRuc(sup.ruc);
                              }}
                              className="px-3 py-1 rounded-full bg-[#f7f6f4] hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 border border-neutral-200 text-xs font-semibold text-neutral-700 transition-colors cursor-pointer"
                            >
                              {sup.nombre}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                      <div className="sm:col-span-3">
                        <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                          RUC Proveedor (Opcional)
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            maxLength={11}
                            value={proveedorRuc}
                            onChange={(e) => setProveedorRuc(e.target.value.replace(/\D/g, ''))}
                            placeholder="20100123456"
                            className="flex-1 min-w-0 h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                          />
                          <button
                            type="button"
                            disabled={lookingUpRuc}
                            onClick={handleLookupSupplierRuc}
                            title="Consultar RUC en SUNAT"
                            className="h-11 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer shrink-0 disabled:opacity-50 transition-colors"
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
                        <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                          Proveedor / Razón Social
                        </label>
                        <input
                          type="text"
                          value={proveedorNombre}
                          onChange={(e) => setProveedorNombre(e.target.value)}
                          placeholder="Deltron, Intcomex, Maxima, Grupo Deltron..."
                          className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                          Tipo Comprobante
                        </label>
                        <select
                          value={tipoComprobante}
                          onChange={(e) => setTipoComprobante(e.target.value)}
                          className="w-full h-11 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500 cursor-pointer"
                        >
                          {COMPROBANTE_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3 grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                            Serie y N°
                          </label>
                          <input
                            type="text"
                            value={serieComprobante}
                            onChange={(e) => setSerieComprobante(e.target.value)}
                            placeholder="F001-4521"
                            className="w-full h-11 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                            Fecha Compra
                          </label>
                          <input
                            type="date"
                            value={fechaCompra}
                            onChange={(e) => setFechaCompra(e.target.value)}
                            className="w-full h-11 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs sm:text-sm text-[#1c1917] focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SECTION 2: LISTA DE PRODUCTOS COMPRADOS DE ESTE PROVEEDOR (SINGLE TOP ADD BUTTON) */}
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                          2
                        </span>
                        <h4 className="font-display text-sm sm:text-base font-bold text-[#1c1917]">
                          Productos Comprados de este Proveedor ({entryLines.length})
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={handleAddEntryLine}
                        title="Añadir una nueva fila de producto en esta misma compra de proveedor"
                        className="h-10 px-4 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-xs transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Agregar otro producto</span>
                      </button>
                    </div>

                    <div className="space-y-4">
                      {entryLines.map((line, idx) => {
                        const calc = computeLinePricing(
                          line.costoUsdBase,
                          line.margenPct,
                          line.igvPct
                        );
                        const qty = Math.max(0, parseInt(line.cantidad, 10) || 0);
                        const serials = parseSerialNumbers(line.serialesTexto);
                        const lineSubtotalPen = calc.costoTotalPen * qty;
                        const activePvPen =
                          parseFloat(line.precioVenta) || calc.precioReferencialPen;

                        return (
                          <div
                            key={line.key}
                            className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-2xs space-y-4"
                          >
                            {/* Line Header: Index + Mode Switch + Existing Selector + Delete */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-100">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 font-mono-num text-xs font-extrabold text-emerald-900">
                                  Producto #{idx + 1}
                                </span>
                                <div className="flex items-center gap-1 p-1 bg-[#f7f6f4] border border-neutral-200/80 rounded-full">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        mode: 'new',
                                        existingProductId: '',
                                        precioManual: false,
                                      })
                                    }
                                    className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                                      line.mode === 'new'
                                        ? 'bg-white text-[#1c1917] shadow-2xs'
                                        : 'text-neutral-500 hover:text-[#1c1917]'
                                    }`}
                                  >
                                    Producto Nuevo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        mode: 'existing',
                                      })
                                    }
                                    className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer transition-colors ${
                                      line.mode === 'existing'
                                        ? 'bg-white text-[#1c1917] shadow-2xs'
                                        : 'text-neutral-500 hover:text-[#1c1917]'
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
                                    className="h-9 max-w-[340px] px-3 rounded-full border border-amber-300 bg-amber-50/70 text-xs font-semibold text-[#1c1917] focus:outline-none cursor-pointer"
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
                                  className="h-8 px-3 rounded-full bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  title="Quitar este producto de la compra"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Quitar</span>
                                </button>
                              )}
                            </div>

                            {/* Row 1: Código, Categoría, Marca, Serie/Modelo (+ Auto-generar) */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                              <div className="sm:col-span-3">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Código / SKU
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
                                    className="flex-1 min-w-0 h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-emerald-500 read-only:opacity-75"
                                  />
                                  {line.mode === 'new' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEntryLine(line.key, {
                                          cod_prod: generateSku(line.categoria, idx),
                                        })
                                      }
                                      title="Generar código SKU automático"
                                      className="h-11 px-3 rounded-xl bg-[#f7f6f4] hover:bg-emerald-50 border border-neutral-200 hover:border-emerald-400 text-neutral-700 hover:text-emerald-800 cursor-pointer shrink-0 transition-colors"
                                    >
                                      <Wand2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Categoría
                                </label>
                                <select
                                  value={line.categoria}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { categoria: e.target.value })
                                  }
                                  className="w-full h-11 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500 cursor-pointer"
                                >
                                  {HARDWARE_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Marca
                                </label>
                                <input
                                  type="text"
                                  value={line.marca}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { marca: e.target.value })
                                  }
                                  placeholder="AMD, ASUS, Kingston..."
                                  className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Serie / Modelo
                                </label>
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    value={line.modelo}
                                    onChange={(e) =>
                                      updateEntryLine(line.key, { modelo: e.target.value })
                                    }
                                    placeholder="Ej. 100-100000927BOX"
                                    className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        modelo: generateAutoSeries(line.cod_prod, line.marca),
                                      })
                                    }
                                    title="Generar serie automática si el producto no cuenta con serie"
                                    className="h-11 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-600 border border-emerald-200 hover:border-emerald-600 text-emerald-800 hover:text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                                  >
                                    <Wand2 className="w-3.5 h-3.5" />
                                    <span className="hidden xl:inline">Auto</span>
                                  </button>
                                </div>
                              </div>

                              {/* Full Product Name */}
                              <div className="sm:col-span-12">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Nombre Completo del Producto
                                </label>
                                <input
                                  type="text"
                                  value={line.producto}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { producto: e.target.value })
                                  }
                                  placeholder="Ej. PROCESADOR AMD RYZEN 5 5600 3.5GHZ AM4 35MB 65W"
                                  required
                                  className="w-full h-11 px-4 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>

                              {/* Row 2: Costo Base USD, IGV %, Margen %, PV Soles, Cantidad */}
                              <div className="sm:col-span-3">
                                <div className="flex items-center justify-between mb-1.5">
                                  <label className="text-xs sm:text-[13px] font-semibold text-neutral-700">
                                    Costo Base USD
                                  </label>
                                  <span className="text-[11px] font-mono-num font-bold text-neutral-500">
                                    ≈ {formatPEN(calc.costoBasePen)}
                                  </span>
                                </div>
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
                                  className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm sm:text-base font-extrabold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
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
                                  className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm sm:text-base font-bold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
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
                                  className="w-full h-11 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm sm:text-base font-bold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <div className="flex items-center justify-between mb-1.5">
                                  <label className="text-xs sm:text-[13px] font-semibold text-neutral-700">
                                    Precio Venta S/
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
                                      className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                                    >
                                      Auto: {formatPEN(calc.precioReferencialPen)}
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
                                  className="w-full h-11 px-3.5 rounded-xl border border-emerald-300 bg-emerald-50/40 focus:bg-white font-mono-num text-sm sm:text-base font-extrabold text-[#1c1917] focus:outline-none focus:border-emerald-600"
                                />
                              </div>

                              <div className="sm:col-span-2">
                                <label className="block text-xs sm:text-[13px] font-semibold text-neutral-700 mb-1.5">
                                  Cantidad
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={line.cantidad}
                                  onChange={(e) =>
                                    updateEntryLine(line.key, { cantidad: e.target.value })
                                  }
                                  required
                                  className="w-full h-11 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm sm:text-base font-extrabold text-center text-[#1c1917] focus:outline-none focus:border-emerald-500"
                                />
                              </div>
                            </div>

                            {/* Live Light Cost & Sale Pricing Breakdown Strip (Large & Readable) */}
                            <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/90 p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                              <div className="bg-white rounded-xl px-3 py-2 border border-neutral-200/70">
                                <p className="text-[11px] font-semibold text-neutral-500">
                                  Costo Base S/
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-[#1c1917] mt-0.5">
                                  {formatPEN(calc.costoBasePen)}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl px-3 py-2 border border-neutral-200/70">
                                <p className="text-[11px] font-semibold text-neutral-500">
                                  Costo + IGV ({calc.igvPct}%) USD
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-[#1c1917] mt-0.5">
                                  {formatRawUSD(calc.usdConIgv)}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl px-3 py-2 border border-amber-200/80">
                                <p className="text-[11px] font-semibold text-amber-800">
                                  Costo + IGV S/
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-amber-900 mt-0.5">
                                  {formatPEN(calc.costoTotalPen)}
                                </p>
                              </div>

                              <div className="bg-emerald-50/70 rounded-xl px-3 py-2 border border-emerald-200">
                                <p className="text-[11px] font-semibold text-emerald-800">
                                  Precio Venta S/
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-emerald-900 mt-0.5">
                                  {formatPEN(activePvPen)}
                                </p>
                              </div>

                              <div className="bg-emerald-50/70 rounded-xl px-3 py-2 border border-emerald-200">
                                <p className="text-[11px] font-semibold text-emerald-800">
                                  Precio Venta USD
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-emerald-700 mt-0.5">
                                  {formatUSD(activePvPen, tipoCambio)}
                                </p>
                              </div>

                              <div className="bg-white rounded-xl px-3 py-2 border border-neutral-200/70">
                                <p className="text-[11px] font-semibold text-neutral-500">
                                  Subtotal Costo ({qty} u.)
                                </p>
                                <p className="font-mono-num text-sm sm:text-base font-extrabold text-[#1c1917] mt-0.5">
                                  {formatPEN(lineSubtotalPen)}
                                </p>
                              </div>
                            </div>

                            {/* Factory Serial Numbers (S/N) + Auto-Generate S/N Button */}
                            <div>
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                                <label className="text-xs sm:text-[13px] font-semibold text-neutral-700">
                                  Números de Serie Reales de Fábrica (S/N — uno por línea o separados por coma)
                                </label>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateEntryLine(line.key, {
                                        serialesTexto: generateFactorySerials(
                                          line.cod_prod,
                                          Math.max(1, qty)
                                        ),
                                      })
                                    }
                                    title="Generar números de serie S/N automáticos para la cantidad ingresada"
                                    className="h-7 px-3 rounded-full bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-200 hover:border-emerald-600 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <Wand2 className="w-3 h-3" />
                                    <span>Generar {Math.max(1, qty)} S/N auto</span>
                                  </button>
                                  <span
                                    className={`text-xs font-mono-num font-bold px-2.5 py-0.5 rounded-full ${
                                      serials.length > 0 && serials.length === qty
                                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                        : serials.length > 0
                                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                        : 'bg-neutral-100 text-neutral-500'
                                    }`}
                                  >
                                    {serials.length} S/N {qty > 0 ? `/ ${qty} u.` : ''}
                                  </span>
                                  {serials.length > 0 && serials.length !== qty && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEntryLine(line.key, {
                                          cantidad: String(serials.length),
                                        })
                                      }
                                      className="text-xs font-bold text-[#1c1917] underline cursor-pointer"
                                    >
                                      Usar {serials.length} como cant.
                                    </button>
                                  )}
                                </div>
                              </div>
                              <textarea
                                rows={2}
                                value={line.serialesTexto}
                                onChange={(e) =>
                                  updateEntryLine(line.key, { serialesTexto: e.target.value })
                                }
                                placeholder="Ej. SN-RYZ5600-001, SN-RYZ5600-002 (o usa 'Generar S/N auto' si el producto no trae serie de fábrica)"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs sm:text-sm text-[#1c1917] focus:outline-none focus:border-emerald-500 resize-none"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Sticky Footer Summary + Submit */}
                <div className="px-6 sm:px-7 py-4 border-t border-neutral-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">Ítems / Unidades</p>
                      <p className="font-mono-num text-sm font-bold text-[#1c1917]">
                        {entrySummary.lineCount} prod. · {entrySummary.totalUnits} u.
                        {entrySummary.totalSerials > 0 ? ` · ${entrySummary.totalSerials} S/N` : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">Base + IGV</p>
                      <p className="font-mono-num text-sm font-semibold text-neutral-700">
                        {formatPEN(entrySummary.baseImponible)} + {formatPEN(entrySummary.igvMonto)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-500">Total Comprobante</p>
                      <p className="font-mono-num text-base sm:text-lg font-extrabold text-emerald-700">
                        {formatPEN(entrySummary.totalPen)}{' '}
                        <span className="text-xs sm:text-sm font-semibold text-neutral-500">
                          ({formatUSD(entrySummary.totalPen, tipoCambio)})
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEntryModalOpen(false)}
                      className="h-11 px-5 rounded-full bg-[#f7f6f4] border border-neutral-200 hover:bg-neutral-200 text-xs sm:text-sm font-semibold text-neutral-700 cursor-pointer transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="h-11 px-6 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm transition-colors"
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
                        Modelo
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
                        min="0.01"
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
                    <div className="sm:col-span-12">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-neutral-700">
                          Números de Serie en Stock (S/N)
                        </label>
                        <span className="text-[10px] font-mono-num font-bold text-emerald-700">
                          {editParsedSerials.length} S/N activos
                        </span>
                      </div>
                      <textarea
                        rows={3}
                        value={editSerialesTexto}
                        onChange={(e) => setEditSerialesTexto(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs resize-none"
                      />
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
                    disabled={saving}
                    className="h-9 px-5 rounded-full bg-[#1c1917] hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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

      {/* MODAL 3: KARDEX MOVEMENTS & SERIALS TRACEABILITY MODAL */}
      {kardexProduct &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto">
            <div className="w-full max-w-3xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 bg-white border-b border-neutral-200 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <p className="text-xs font-mono-num font-bold text-emerald-700">
                    {kardexProduct.cod_prod} · {kardexProduct.categoria || 'Hardware'}
                    {kardexProduct.marca ? ` · ${kardexProduct.marca}` : ''}
                    {kardexProduct.modelo ? ` · Mod. ${kardexProduct.modelo}` : ''}
                  </p>
                  <h3 className="font-display text-base sm:text-lg font-extrabold text-[#1c1917] truncate">
                    {kardexProduct.producto}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setKardexProduct(null)}
                  className="p-2 rounded-full bg-[#f7f6f4] hover:bg-neutral-200 text-neutral-600 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
                {/* Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-[#f7f6f4] p-3">
                    <p className="text-[10px] text-neutral-500">Stock Actual</p>
                    <p className="font-mono-num text-lg font-extrabold text-[#1c1917]">
                      {kardexProduct.stock_actual} u.
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] p-3">
                    <p className="text-[10px] text-neutral-500">Costo Promedio</p>
                    <p className="font-mono-num text-sm font-bold text-[#1c1917]">
                      {formatPEN(kardexProduct.costo_compra)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] p-3">
                    <p className="text-[10px] text-neutral-500">Precio Venta</p>
                    <p className="font-mono-num text-sm font-extrabold text-emerald-700">
                      {formatPEN(kardexProduct.precio_venta)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] p-3">
                    <p className="text-[10px] text-neutral-500">Último Proveedor</p>
                    <p className="text-xs font-bold text-[#1c1917] truncate">
                      {kardexProduct.proveedor || '—'}
                    </p>
                    {kardexProduct.serie_comprobante && (
                      <p className="text-[10px] font-mono-num text-neutral-500 truncate">
                        {kardexProduct.serie_comprobante}
                      </p>
                    )}
                  </div>
                </div>

                {/* Available Serials */}
                <div className="rounded-2xl border border-neutral-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-[#1c1917] flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-emerald-600" />
                      Series S/N Disponibles en Almacén ({kardexProduct.seriales?.length || 0})
                    </h4>
                  </div>
                  {!kardexProduct.seriales || kardexProduct.seriales.length === 0 ? (
                    <p className="text-xs text-neutral-400">
                      No hay números de serie registrados actualmente en stock.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {kardexProduct.seriales.map((sn) => (
                        <span
                          key={sn}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 font-mono-num text-[11px] font-bold text-emerald-800"
                        >
                          {sn}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Movements Timeline */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-[#1c1917] flex items-center gap-1.5">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-neutral-600" />
                    Historial de Movimientos ({kardexMovements.length})
                  </h4>
                  {kardexMovements.length === 0 ? (
                    <p className="text-xs text-neutral-400 py-4 text-center bg-[#f7f6f4] rounded-2xl">
                      Sin movimientos de compras ni ventas registrados para este SKU.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {kardexMovements.map((m) => {
                        const isEntry = m.tipo === 'ENTRADA (PROVEEDOR)';
                        const isVoid = m.estado === 'anulada';
                        return (
                          <div
                            key={m.id}
                            className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
                              isVoid
                                ? 'bg-neutral-50 border-neutral-200 opacity-55'
                                : 'bg-white border-neutral-200/80'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    isEntry
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {m.tipo}
                                </span>
                                <span className="font-semibold text-[#1c1917] truncate">
                                  {m.entidad}
                                </span>
                                {m.comprobante && (
                                  <span className="font-mono-num text-[10px] text-neutral-500">
                                    · {m.comprobante}
                                  </span>
                                )}
                                {isVoid && (
                                  <span className="text-[10px] font-bold text-red-600">ANULADA</span>
                                )}
                              </div>
                              <p className="text-[10px] text-neutral-400 mt-1 font-mono-num">
                                {formatDateTime(m.fecha)}
                                {m.seriales && m.seriales.length > 0
                                  ? ` · S/N: ${m.seriales.join(', ')}`
                                  : ''}
                              </p>
                            </div>
                            <div className="text-right font-mono-num">
                              <p
                                className={`font-bold ${
                                  isEntry ? 'text-emerald-700' : 'text-[#1c1917]'
                                }`}
                              >
                                {isEntry ? '+' : '-'}
                                {m.cantidad} u.
                              </p>
                              <p className="text-[10px] text-neutral-500">
                                {formatPEN(m.unitario)} c/u
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Actions Footer */}
              <div className="px-6 py-3.5 border-t border-neutral-100 bg-[#faf9f7] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  {kardexProduct.estado !== 'anulado' && onSellInPos && (
                    <button
                      type="button"
                      disabled={Number(kardexProduct.stock_actual) <= 0}
                      onClick={() => {
                        const target = kardexProduct;
                        setKardexProduct(null);
                        onSellInPos(target);
                      }}
                      className="h-9 px-4 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      Vender
                    </button>
                  )}
                  {kardexProduct.estado !== 'anulado' && onQuoteProduct && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = kardexProduct;
                        setKardexProduct(null);
                        onQuoteProduct(target);
                      }}
                      className="h-9 px-4 rounded-full bg-white border border-neutral-200 hover:bg-neutral-100 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Cotizar
                    </button>
                  )}
                  {kardexProduct.estado !== 'anulado' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = kardexProduct;
                        setKardexProduct(null);
                        openSupplierEntryModal(target);
                      }}
                      className="h-9 px-4 rounded-full bg-amber-500 hover:bg-amber-400 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <PackagePlus className="w-3.5 h-3.5" />
                      Ingresar Stock
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setKardexProduct(null)}
                  className="h-9 px-4 rounded-full bg-neutral-200 hover:bg-neutral-300 text-xs font-semibold text-[#1c1917] cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 4: SALE RECEIPT / COMPROBANTE PREVIEW (ENLARGED, CLASSIC NEUTRAL, NATIVE PRINTER DIALOG) */}
      {receiptSale &&
        createPortal(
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
                    Comprobante de Venta
                  </h3>
                  <p className="text-xs text-neutral-500 font-mono-num">
                    N° V-{receiptSale.id.slice(0, 8).toUpperCase()} · {formatDateTime(receiptSale.fecha)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printSaleReceipt(receiptSale, company, logos, tipoCambio)}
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
                    <span>Descargar PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptSale(null)}
                    aria-label="Cerrar comprobante"
                    className="w-9 h-9 rounded-full hover:bg-neutral-200/70 text-neutral-600 inline-flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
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
                          alt={company.nombre}
                          referrerPolicy="no-referrer"
                          className="h-10 max-w-[190px] object-contain mb-1.5"
                        />
                      )}
                      <p className="font-display font-extrabold text-base sm:text-lg text-[#09090b] uppercase leading-tight">
                        {company.nombre}
                      </p>
                      <p className="text-xs text-neutral-600">{company.direccion}</p>
                      {company.telefono && (
                        <p className="text-xs text-neutral-600">Tel / WhatsApp: {company.telefono}</p>
                      )}
                    </div>

                    <div className="sm:w-56 shrink-0 border-2 border-[#18181b] rounded-xl text-center overflow-hidden">
                      <p className="py-1.5 px-3 text-xs font-bold text-[#18181b] border-b border-neutral-300">
                        R.U.C. {company.ruc}
                      </p>
                      <p className="py-1.5 px-3 bg-neutral-100 text-xs font-extrabold tracking-wide text-[#09090b] border-b border-neutral-300">
                        COMPROBANTE DE VENTA
                      </p>
                      <p className="pt-2 pb-0.5 px-3 font-mono-num font-extrabold text-base text-[#09090b]">
                        V-{receiptSale.id.slice(0, 8).toUpperCase()}
                      </p>
                      <p className="pb-2 px-3 text-[11px] text-neutral-500">
                        {formatDateTime(receiptSale.fecha)}
                      </p>
                    </div>
                  </div>

                  {/* Client & Payment Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl bg-neutral-50 border border-neutral-200 p-4 text-xs sm:text-[13px]">
                    <div className="space-y-1">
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
                      </p>
                      {receiptSale.cliente_direccion && (
                        <p className="text-neutral-700">
                          <span className="text-neutral-500">Dirección: </span>
                          {receiptSale.cliente_direccion}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1 sm:border-l sm:border-neutral-200 sm:pl-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">
                        Detalle de Operación
                      </p>
                      <p className="text-neutral-700">
                        <span className="text-neutral-500">Forma de Pago: </span>
                        <strong className="text-[#09090b]">
                          {receiptSale.metodo_pago || 'Efectivo'}
                        </strong>
                      </p>
                      {receiptSale.codigo_transaccion && (
                        <p className="text-neutral-700">
                          <span className="text-neutral-500">N° Operación: </span>
                          <strong className="font-mono-num text-[#09090b]">
                            {receiptSale.codigo_transaccion}
                          </strong>
                        </p>
                      )}
                      <p className="text-neutral-700">
                        <span className="text-neutral-500">Moneda / T.C.: </span>
                        <span className="font-mono-num font-medium text-[#18181b]">
                          PEN · S/ {(receiptSale.tipo_cambio || tipoCambio).toFixed(3)}
                        </span>
                      </p>
                    </div>
                  </div>

                  {receiptSale.comentarios && (
                    <div className="rounded-xl bg-neutral-50 border border-neutral-200 border-l-4 border-l-neutral-700 px-4 py-2.5 text-xs text-neutral-800">
                      <strong>Observaciones / Glosa:</strong> {receiptSale.comentarios}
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

                  {/* Classic Totals Box (Zero Green) */}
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
                      <div className="flex items-center justify-between text-xs text-neutral-600 pt-0.5">
                        <span>
                          Ref. USD (TC {(receiptSale.tipo_cambio || tipoCambio).toFixed(3)})
                        </span>
                        <span className="font-mono-num font-bold text-[#18181b]">
                          {formatUSD(receiptSale.total, receiptSale.tipo_cambio || tipoCambio)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
