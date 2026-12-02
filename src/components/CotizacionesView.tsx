import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Plus,
  Trash2,
  Send,
  X,
  Loader2,
  FileText,
  UserSearch,
  Sparkles,
  Download,
  Image as ImageIcon,
  MessageCircle,
  Cpu,
  Monitor,
  Gift,
  Laptop,
  Upload,
  Save,
  AlertTriangle,
  Minus,
  PackageSearch,
  Wrench,
  History,
  ArrowRight,
  Ban,
  Check,
  RotateCcw,
  Phone,
  Hash,
  Edit3,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  deleteQuotationInSupabase,
  saveQuotationInSupabase,
  updateQuotationInSupabase,
  upsertClienteRecord,
} from '../lib/supabaseService';
import {
  HARDWARE_CATEGORIES,
  PRODUCT_CATEGORIES,
  SERVICE_CATEGORIES,
  type ClienteDoc,
  type CompanyInfo,
  type CorporateLogos,
  type CotizacionDoc,
  type CotizacionItem,
  type ExpressLineCategory,
  type ExpressQuoteLine,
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
  formatUSD,
  isDateWithinRange,
  isServiceProduct,
  lookupDniOrRuc,
  parseExpressPasteText,
  toDateObj,
} from '../lib/utils';
import {
  exportExpressQuoteToPdf,
  exportExpressQuoteToPng,
  exportQuotationToPdf,
} from '../lib/exporters';

interface CotizacionesViewProps {
  cotizaciones: CotizacionDoc[];
  ventas: VentaDoc[];
  productos: ProductoDoc[];
  clientes?: ClienteDoc[];
  tipoCambio: number;
  roundingRule: RoundingRule;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  company: CompanyInfo;
  logos: CorporateLogos;
  onImportToPos: (cot: CotizacionDoc) => void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
  pendingProduct?: ProductoDoc | null;
  onClearPendingProduct?: () => void;
  targetTab?: 'new' | 'express' | 'historial' | null;
  onClearTargetTab?: () => void;
}

const SAMPLE_ERP_PASTE = `(1) PROCESADOR AMD RYZEN 5 5600 3.5GHZ AM4 - S/ 480
(1) PLACA MADRE ASUS PRIME B550M-A AC WIFI - S/ 420
(2) MEMORIA RAM DDR4 8GB 3200MHZ KINGSTON FURY BEAST - S/ 105
(1) SSD NVME M.2 1TB KINGSTON NV2 PCIE 4.0 - S/ 245
(1) TARJETA DE VIDEO RTX 4060 8GB GDDR6 ASUS DUAL - S/ 1280
(1) FUENTE DE PODER 650W 80 PLUS BRONZE MSI MAG - S/ 235
(1) CASE GAMING VIDRIO TEMPLADO 4 FANS ARGB - S/ 210
(1) MONITOR ASUS TUF GAMING 24" 180HZ IPS - S/ 590
(1) KIT TECLADO Y MOUSE MECANICO RGB - S/ 165
(1) REGALO: ENSAMBLAJE PROFESIONAL + WINDOWS 11 PRO + OFFICE`;

export const CotizacionesView: React.FC<CotizacionesViewProps> = ({
  cotizaciones,
  ventas,
  productos,
  clientes = [],
  tipoCambio,
  roundingRule,
  dniRucToken,
  currentUser,
  company,
  logos,
  onImportToPos,
  onNotify,
  pendingProduct,
  onClearPendingProduct,
  targetTab,
  onClearTargetTab,
}) => {
  const [subTab, setSubTab] = useState<'new' | 'express' | 'historial'>('new');

  // Classical POS-style Quotation Form State
  const [docType, setDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [clienteDoc, setClienteDoc] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteCelular, setClienteCelular] = useState('');
  const [clienteDireccion, setClienteDireccion] = useState('');
  const [addressSource, setAddressSource] = useState<'idle' | 'sunat' | 'manual'>('idle');
  const [comentarios, setComentarios] = useState('');
  const [moneda, setMoneda] = useState<'PEN' | 'USD'>('PEN');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [glowState, setGlowState] = useState<'idle' | 'success' | 'error'>('idle');
  const [prodSearch, setProdSearch] = useState('');
  const [pickerCategory, setPickerCategory] = useState<string>('ALL');
  const [pickerType, setPickerType] = useState<'all' | 'producto' | 'servicio' | 'regalo'>('all');
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [serialPickerCode, setSerialPickerCode] = useState<string | null>(null);
  const [serialPickerSearch, setSerialPickerSearch] = useState('');
  const [serialPickerFilter, setSerialPickerFilter] = useState<'all' | 'selected' | 'available'>('all');
  const [marginDrafts, setMarginDrafts] = useState<Record<string, string>>({});
  const [items, setItems] = useState<CotizacionItem[]>([]);
  const [saving, setSaving] = useState(false);

  // Historial de Cotizaciones State
  const [quotesSearch, setQuotesSearch] = useState('');
  const [quotesDateFrom, setQuotesDateFrom] = useState('');
  const [quotesDateTo, setQuotesDateTo] = useState('');
  const [quotesStatusFilter, setQuotesStatusFilter] = useState<'ALL' | 'pendiente' | 'facturada' | 'anulada'>('ALL');
  const [voidingQuoteId, setVoidingQuoteId] = useState<string | null>(null);
  const [deletingQuoteId, setDeletingQuoteId] = useState<string | null>(null);
  const [editingQuote, setEditingQuote] = useState<{ id: string; numero_cotizacion: string } | null>(
    null
  );

  // Express Quote (Pegado Rápido) State
  const [expressRaw, setExpressRaw] = useState('');
  const [expressTipo, setExpressTipo] = useState<'PC / Componentes' | 'Laptop / Equipo'>('PC / Componentes');
  const [expressDocType, setExpressDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [expressDoc, setExpressDoc] = useState('');
  const [expressCliente, setExpressCliente] = useState('');
  const [expressDireccion, setExpressDireccion] = useState('');
  const [expressAddressSource, setExpressAddressSource] = useState<'idle' | 'sunat' | 'manual'>('idle');
  const [expressLookupLoading, setExpressLookupLoading] = useState(false);
  const [expressGlowState, setExpressGlowState] = useState<'idle' | 'success' | 'error'>('idle');
  const [expressTelefono, setExpressTelefono] = useState('');
  const [mostrarFotoCase, setMostrarFotoCase] = useState(true);
  const [customCaseImage, setCustomCaseImage] = useState('');
  const [expressLines, setExpressLines] = useState<ExpressQuoteLine[]>([]);
  const [expressTotalOverride, setExpressTotalOverride] = useState('');
  const [exportingPng, setExportingPng] = useState(false);
  const [savingExpress, setSavingExpress] = useState(false);

  const handleClearExpressQuote = () => {
    setExpressRaw('');
    setExpressLines([]);
    setExpressTotalOverride('');
    setExpressDoc('');
    setExpressCliente('');
    setExpressDireccion('');
    setExpressTelefono('');
    setExpressAddressSource('idle');
    setExpressGlowState('idle');
    setCustomCaseImage('');
    setExpressTipo('PC / Componentes');
    setExpressDocType('DNI');
    setMostrarFotoCase(true);
    onNotify({
      type: 'info',
      title: 'Cotizador Express limpio',
      message: 'Se reiniciaron todos los campos y líneas del cotizador express.',
    });
  };

  useEffect(() => {
    if (!targetTab) return;
    setSubTab(targetTab);
    onClearTargetTab?.();
  }, [targetTab, onClearTargetTab]);

  const productByCode = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) map.set(p.cod_prod, p);
    return map;
  }, [productos]);

  // Frequent clients derived from Ventas + Cotizaciones
  const frequentClients = useMemo(() => {
    const map = new Map<
      string,
      { doc: string; tipo: 'DNI' | 'RUC'; nombre: string; celular: string; direccion: string; count: number }
    >();
    const addRecord = (docNum: string, nombre: string, direccion = '', celular = '') => {
      const cleanDoc = (docNum || '').replace(/\D/g, '');
      const cleanName = (nombre || '').trim();
      const cleanPhone = (celular || '').replace(/\D/g, '').slice(0, 9);
      if (!cleanName || cleanName.toUpperCase() === 'CLIENTE VARIOS') return;
      const key = cleanDoc.length >= 8 ? cleanDoc : cleanName.toUpperCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.direccion && direccion) existing.direccion = direccion;
        if (!existing.celular && cleanPhone) existing.celular = cleanPhone;
      } else {
        map.set(key, {
          doc: cleanDoc,
          tipo: cleanDoc.length === 11 ? 'RUC' : 'DNI',
          nombre: cleanName,
          celular: cleanPhone,
          direccion: direccion || '',
          count: 1,
        });
      }
    };
    for (const v of ventas) addRecord(v.cliente_dni, v.cliente_nombre, v.cliente_direccion, v.cliente_celular);
    for (const c of cotizaciones) addRecord(c.cliente_doc, c.cliente_nombre, c.cliente_direccion, c.cliente_celular);
    return Array.from(map.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
  }, [ventas, cotizaciones]);

  // Receive pending product sent from Kardex
  useEffect(() => {
    if (!pendingProduct) return;
    setSubTab('new');
    const roundedPrice = applyRoundingRule(pendingProduct.precio_venta, roundingRule);
    setItems((prev) => {
      const existing = prev.find((i) => i.cod_prod === pendingProduct.cod_prod);
      if (existing) {
        return prev.map((i) =>
          i.cod_prod === pendingProduct.cod_prod
            ? {
                ...i,
                cantidad: i.cantidad + 1,
                subtotal: Math.round((i.cantidad + 1) * i.precio_unitario * 100) / 100,
              }
            : i
        );
      }
      return [
        ...prev,
        {
          producto_id: pendingProduct.id,
          cod_prod: pendingProduct.cod_prod,
          producto: pendingProduct.producto,
          es_servicio: isServiceProduct(pendingProduct),
          marca: pendingProduct.marca,
          categoria: pendingProduct.categoria,
          cantidad: 1,
          precio_unitario: roundedPrice,
          costo_unitario: pendingProduct.costo_compra,
          subtotal: roundedPrice,
        },
      ];
    });
    onClearPendingProduct?.();
  }, [pendingProduct, roundingRule, onClearPendingProduct]);

  const activeProducts = useMemo(
    () =>
      productos.filter((p) => {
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
      }),
    [productos, prodSearch, pickerCategory, pickerType, onlyInStock]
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

  useEffect(() => {
    if (pickerCategory !== 'ALL' && !availablePickerCategories.includes(pickerCategory)) {
      setPickerCategory('ALL');
    }
  }, [pickerCategory, availablePickerCategories]);

  const filteredCotizaciones = useMemo(() => {
    return cotizaciones
      .filter((c) => (quotesStatusFilter === 'ALL' ? true : c.estado === quotesStatusFilter))
      .filter((c) => isDateWithinRange(c.fecha, quotesDateFrom, quotesDateTo))
      .filter((c) => {
        if (!quotesSearch.trim()) return true;
        const q = quotesSearch.trim().toLowerCase();
        const qDigits = q.replace(/\D/g, '');
        const clientDocClean = (c.cliente_doc || '').replace(/\D/g, '');
        return (
          (c.numero_cotizacion || '').toLowerCase().includes(q) ||
          (c.cliente_nombre || '').toLowerCase().includes(q) ||
          (c.cliente_doc || '').toLowerCase().includes(q) ||
          (qDigits.length > 0 && clientDocClean.includes(qDigits)) ||
          (c.cliente_direccion || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime());
  }, [cotizaciones, quotesSearch, quotesDateFrom, quotesDateTo, quotesStatusFilter]);

  const quoteQtyByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) map.set(it.cod_prod, it.cantidad);
    return map;
  }, [items]);

  const totalQuote = useMemo(
    () => items.reduce((acc, it) => acc + it.subtotal, 0),
    [items]
  );

  // Express computed groups & total
  const expressComputedTotal = useMemo(() => {
    const sum = expressLines.reduce(
      (acc, l) => acc + (l.grupo === 'regalos' ? 0 : l.cantidad * l.precio_unitario),
      0
    );
    const manual = parseFloat(expressTotalOverride);
    if (expressTotalOverride.trim() !== '' && Number.isFinite(manual) && manual >= 0) {
      return manual;
    }
    return applyRoundingRule(sum, roundingRule);
  }, [expressLines, expressTotalOverride, roundingRule]);

  const expressGroups = useMemo(
    () => ({
      hardware: expressLines.filter((l) => l.grupo === 'hardware'),
      perifericos: expressLines.filter((l) => l.grupo === 'perifericos'),
      regalos: expressLines.filter((l) => l.grupo === 'regalos'),
    }),
    [expressLines]
  );

  const expressComprobante: 'Boleta' | 'Factura' =
    expressDocType === 'RUC' ? 'Factura' : 'Boleta';

  const whatsappUrl = useMemo(() => {
    const phone = expressTelefono.replace(/\D/g, '');
    const fullPhone = phone.length === 9 ? `51${phone}` : phone;
    const linesText: string[] = [
      `Hola ${expressCliente.trim() || 'estimado(a)'}, le enviamos su cotización de *${expressTipo}* (${expressComprobante}) preparada por *${company.nombre}*:`,
      ...(expressDoc.trim() ? [`*${expressDocType}:* ${expressDoc.trim()}`] : []),
      ...(expressDireccion.trim() ? [`*Dirección:* ${expressDireccion.trim()}`] : []),
      '',
    ];
    if (expressGroups.hardware.length > 0) {
      linesText.push('*HARDWARE PRINCIPAL:*');
      expressGroups.hardware.forEach((l) => linesText.push(`• (${l.cantidad}) ${l.descripcion}`));
      linesText.push('');
    }
    if (expressGroups.perifericos.length > 0) {
      linesText.push('*PERIFÉRICOS Y ACCESORIOS:*');
      expressGroups.perifericos.forEach((l) => linesText.push(`• (${l.cantidad}) ${l.descripcion}`));
      linesText.push('');
    }
    if (expressGroups.regalos.length > 0) {
      linesText.push('*CORTESÍAS INCLUIDAS:*');
      expressGroups.regalos.forEach((l) => linesText.push(`• (${l.cantidad}) ${l.descripcion}`));
      linesText.push('');
    }
    linesText.push(`*TOTAL:* ${formatPEN(expressComputedTotal)} (≈ ${formatUSD(expressComputedTotal, tipoCambio)} USD)`);
    linesText.push(`TC Ref: S/ ${tipoCambio.toFixed(3)} · Garantía y soporte técnico oficial.`);

    const encoded = encodeURIComponent(linesText.join('\n'));
    return fullPhone ? `https://wa.me/${fullPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }, [
    expressTelefono,
    expressCliente,
    expressTipo,
    expressComprobante,
    expressDoc,
    expressDocType,
    expressDireccion,
    company.nombre,
    expressGroups,
    expressComputedTotal,
    tipoCambio,
  ]);

  const triggerExpressGlow = (type: 'success' | 'error') => {
    setExpressGlowState('idle');
    requestAnimationFrame(() => {
      setExpressGlowState(type);
      setTimeout(() => setExpressGlowState('idle'), 1250);
    });
  };

  const handleLookupExpressDoc = async () => {
    setExpressLookupLoading(true);
    try {
      const cleanDigits = expressDoc.replace(/\D/g, '');
      const inferredType: 'DNI' | 'RUC' = cleanDigits.length === 11 ? 'RUC' : expressDocType;
      if (inferredType !== expressDocType) setExpressDocType(inferredType);
      const res = await lookupDniOrRuc(cleanDigits, dniRucToken, inferredType);
      const fetchedAddress = (res.direccion || '').trim();
      setExpressDoc(res.documento);
      setExpressCliente(res.nombre);
      setExpressDireccion(fetchedAddress);
      setExpressAddressSource(fetchedAddress ? 'sunat' : 'manual');
      triggerExpressGlow('success');
      const statusBadge = [res.estado, res.condicion].filter(Boolean).join(' · ');
      onNotify({
        type: 'success',
        title: `${res.tipo} validado (${res.source || 'RENIEC/SUNAT'})`,
        message: `${res.nombre}${statusBadge ? ` · ${statusBadge}` : ''}${
          fetchedAddress ? ` — ${fetchedAddress}` : ''
        }`,
      });
    } catch (err) {
      triggerExpressGlow('error');
      onNotify({
        type: 'error',
        title: 'No se encontró documento',
        message: err instanceof Error ? err.message : 'Verifica los dígitos ingresados.',
      });
    } finally {
      setExpressLookupLoading(false);
    }
  };

  const triggerGlow = (type: 'success' | 'error') => {
    setGlowState('idle');
    requestAnimationFrame(() => {
      setGlowState(type);
      setTimeout(() => setGlowState('idle'), 1250);
    });
  };

  const handleLookupDoc = async () => {
    setLookupLoading(true);
    try {
      const cleanDigits = clienteDoc.replace(/\D/g, '');
      const inferredType: 'DNI' | 'RUC' = cleanDigits.length === 11 ? 'RUC' : docType;
      if (inferredType !== docType) setDocType(inferredType);

      const cached = clientes.find((c) => c.num_doc.replace(/\D/g, '') === cleanDigits);
      if (cached) {
        setClienteDoc(cached.num_doc);
        setClienteNombre(cached.nombre);
        const savedAddr = (cached.direccion || '').trim();
        setClienteDireccion(savedAddr);
        setAddressSource(savedAddr ? 'sunat' : 'manual');
        if (cached.telefono) {
          setClienteCelular(cached.telefono.replace(/\D/g, '').slice(0, 9));
        }
        triggerGlow('success');
        onNotify({
          type: 'success',
          title: `Cliente autocompletado desde Supabase (${inferredType})`,
          message: `${cached.nombre}${savedAddr ? ` — ${savedAddr}` : ''}`,
        });
        setLookupLoading(false);
        return;
      }

      const res = await lookupDniOrRuc(cleanDigits, dniRucToken, inferredType);
      const fetchedAddress = (res.direccion || '').trim();
      setClienteDoc(res.documento);
      setClienteNombre(res.nombre);
      setClienteDireccion(fetchedAddress);
      setAddressSource(fetchedAddress ? 'sunat' : 'manual');
      void upsertClienteRecord({
        tipo_doc: res.tipo,
        num_doc: res.documento,
        nombre: res.nombre,
        direccion: fetchedAddress,
      });
      triggerGlow('success');
      const statusBadge = [res.estado, res.condicion].filter(Boolean).join(' · ');
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado (${res.source || 'RENIEC/SUNAT'})`,
        message: `${res.nombre}${statusBadge ? ` · ${statusBadge}` : ''}${
          fetchedAddress ? ` — ${fetchedAddress}` : ' (sin dirección fiscal registrada; puedes ingresarla manualmente)'
        }`,
      });
    } catch (err) {
      triggerGlow('error');
      onNotify({
        type: 'error',
        title: 'No se encontró documento',
        message: err instanceof Error ? err.message : 'Verifica los dígitos ingresados.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  const handleVoidQuotation = async (cot: CotizacionDoc) => {
    if (currentUser.rol !== 'admin' || cot.estado === 'anulada') return;
    setVoidingQuoteId(cot.id);
    try {
      const { error } = await supabase
        .from('cotizaciones')
        .update({ estado: 'anulada' })
        .eq('id', cot.id);
      if (error) throw error;
      if (editingQuote?.id === cot.id) setEditingQuote(null);
      onNotify({
        type: 'warning',
        title: `Cotización ${cot.numero_cotizacion} anulada`,
        message: 'La proforma fue marcada como anulada en el historial.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al anular cotización',
        message: err instanceof Error ? err.message : 'Verifica tu conexión con Supabase.',
      });
    } finally {
      setVoidingQuoteId(null);
    }
  };

  const handleStartEditQuotation = (cot: CotizacionDoc) => {
    if (cot.estado !== 'pendiente') return;
    setEditingQuote({ id: cot.id, numero_cotizacion: cot.numero_cotizacion });
    setDocType(cot.cliente_tipo_doc || ((cot.cliente_doc || '').length === 11 ? 'RUC' : 'DNI'));
    setClienteDoc(cot.cliente_doc === '00000000' ? '' : cot.cliente_doc || '');
    setClienteNombre(cot.cliente_nombre || '');
    setClienteCelular((cot.cliente_celular || '').replace(/\D/g, '').slice(0, 9));
    setClienteDireccion(cot.cliente_direccion || '');
    setAddressSource(cot.cliente_direccion ? 'manual' : 'idle');
    setComentarios(cot.comentarios || '');
    setMoneda(cot.moneda || 'PEN');
    setItems((cot.items || []).map((it) => ({ ...it })));
    setSubTab('new');
    onNotify({
      type: 'info',
      title: `Editando ${cot.numero_cotizacion}`,
      message: 'Modifica cliente, ítems o precios y guarda para actualizar en Supabase.',
    });
  };

  const handleCancelEditQuotation = () => {
    setEditingQuote(null);
    setClienteDoc('');
    setClienteNombre('');
    setClienteCelular('');
    setClienteDireccion('');
    setAddressSource('idle');
    setComentarios('');
    setItems([]);
  };

  const handleDeleteQuotation = async (cot: CotizacionDoc) => {
    if (currentUser.rol !== 'admin' || cot.estado === 'facturada') return;
    setDeletingQuoteId(cot.id);
    try {
      await deleteQuotationInSupabase(cot.id);
      if (editingQuote?.id === cot.id) handleCancelEditQuotation();
      onNotify({
        type: 'success',
        title: `Cotización ${cot.numero_cotizacion} eliminada`,
        message: 'El registro y sus detalles fueron eliminados de Supabase sin afectar el stock.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al eliminar cotización',
        message: err instanceof Error ? err.message : 'Verifica tu conexión con Supabase.',
      });
    } finally {
      setDeletingQuoteId(null);
    }
  };

  const handleAddProduct = (prod: ProductoDoc, asGift = false) => {
    const isSrv = isServiceProduct(prod);
    const isGift = !isSrv && (asGift || prod.categoria === 'Regalos' || Boolean(prod.es_regalo));
    const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
    const unitPrice = isGift ? 0 : roundedPrice;
    setItems((prev) => {
      const existing = prev.find((i) => i.cod_prod === prod.cod_prod);
      if (existing) {
        const nextQty = existing.cantidad + 1;
        const nextIsGift = asGift ? true : Boolean(existing.es_regalo);
        const nextPrice = nextIsGift ? 0 : existing.precio_unitario;
        return prev.map((i) =>
          i.cod_prod === prod.cod_prod
            ? {
                ...i,
                cantidad: nextQty,
                es_regalo: nextIsGift,
                precio_original: i.precio_original ?? roundedPrice,
                precio_unitario: nextPrice,
                subtotal: Math.round(nextQty * nextPrice * 100) / 100,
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
          precio_original: roundedPrice,
          marca: prod.marca,
          modelo: prod.modelo,
          categoria: prod.categoria,
          cantidad: 1,
          precio_unitario: unitPrice,
          costo_unitario: prod.costo_compra,
          subtotal: unitPrice,
          seriales_seleccionados: [],
        },
      ];
    });
  };

  const handleToggleQuoteGift = (cod: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.cod_prod !== cod || item.es_servicio) return item;
        const nextGift = !item.es_regalo;
        const liveProd = productByCode.get(cod);
        const regularPrice =
          item.precio_original && item.precio_original > 0
            ? item.precio_original
            : item.precio_unitario > 0
            ? item.precio_unitario
            : liveProd
            ? applyRoundingRule(liveProd.precio_venta, roundingRule)
            : 0;
        const nextUnit = nextGift ? 0 : regularPrice;
        return {
          ...item,
          es_regalo: nextGift,
          precio_original: regularPrice,
          precio_unitario: nextUnit,
          subtotal: Math.round(item.cantidad * nextUnit * 100) / 100,
        };
      })
    );
  };

  const handleToggleQuoteSerial = (cod: string, serial: string, maxQty: number) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.cod_prod !== cod) return item;
        const current = item.seriales_seleccionados || [];
        const exists = current.includes(serial);
        if (exists) {
          return {
            ...item,
            seriales_seleccionados: current.filter((s) => s !== serial),
          };
        }
        if (current.length >= maxQty) {
          return {
            ...item,
            seriales_seleccionados: [...current.slice(1), serial],
          };
        }
        return {
          ...item,
          seriales_seleccionados: [...current, serial],
        };
      })
    );
  };

  const handleUpdateQty = (cod: string, qty: number) => {
    if (qty <= 0) {
      setItems((prev) => prev.filter((i) => i.cod_prod !== cod));
      return;
    }
    setItems((prev) =>
      prev.map((i) =>
        i.cod_prod === cod
          ? {
              ...i,
              cantidad: qty,
              subtotal: Math.round(qty * i.precio_unitario * 100) / 100,
              seriales_seleccionados: (i.seriales_seleccionados || []).slice(0, qty),
            }
          : i
      )
    );
  };

  const handleUpdatePrice = (cod: string, pricePEN: number) => {
    const safePrice = Math.max(0, pricePEN);
    setMarginDrafts((prev) => {
      if (!(cod in prev)) return prev;
      const next = { ...prev };
      delete next[cod];
      return next;
    });
    setItems((prev) =>
      prev.map((i) =>
        i.cod_prod === cod
          ? {
              ...i,
              es_regalo: safePrice > 0 ? false : i.es_regalo,
              precio_unitario: safePrice,
              subtotal: Math.round(i.cantidad * safePrice * 100) / 100,
            }
          : i
      )
    );
  };

  const getQuoteItemMarginPct = (precioUnitario: number, baseCost: number): number => {
    if (!baseCost || baseCost <= 0) return 0;
    return Math.round(((precioUnitario - baseCost) / baseCost) * 1000) / 10;
  };

  const handleUpdateMargin = (cod: string, rawPctStr: string, baseCost: number) => {
    setMarginDrafts((prev) => ({ ...prev, [cod]: rawPctStr }));
    const parsedPct = parseFloat(rawPctStr);
    if (!Number.isFinite(parsedPct) || parsedPct < -99 || baseCost <= 0) return;
    const rawUnit = Math.max(0, baseCost * (1 + parsedPct / 100));
    const nextUnit = applyRoundingRule(rawUnit, roundingRule);
    setItems((prev) =>
      prev.map((i) =>
        i.cod_prod === cod
          ? {
              ...i,
              precio_unitario: nextUnit,
              precio_original: nextUnit,
              subtotal: Math.round(i.cantidad * nextUnit * 100) / 100,
            }
          : i
      )
    );
  };

  const handleSaveQuotation = async (sendToPosAfter = false) => {
    if (!clienteNombre.trim()) {
      onNotify({ type: 'error', title: 'Falta cliente', message: 'Ingresa el nombre o razón social del cliente.' });
      return;
    }
    if (items.length === 0) {
      onNotify({ type: 'error', title: 'Sin productos', message: 'Agrega al menos un producto a la cotización.' });
      return;
    }

    setSaving(true);
    try {
      const nextNum = editingQuote
        ? editingQuote.numero_cotizacion
        : `COT-${String(cotizaciones.length + 1).padStart(5, '0')}`;
      const cleanPhone = clienteCelular.replace(/\D/g, '').slice(0, 9);
      const cleanItems: CotizacionItem[] = items.map((i) => {
        const pu = i.es_regalo ? 0 : applyRoundingRule(i.precio_unitario, roundingRule);
        return {
          ...(i.producto_id ? { producto_id: i.producto_id } : {}),
          cod_prod: i.cod_prod,
          producto: i.producto,
          ...(i.es_servicio ? { es_servicio: true } : {}),
          ...(i.es_regalo ? { es_regalo: true } : {}),
          ...(i.es_regalo && i.precio_original ? { precio_original: i.precio_original } : {}),
          ...(i.seriales_seleccionados && i.seriales_seleccionados.length > 0
            ? { seriales_seleccionados: i.seriales_seleccionados }
            : {}),
          ...(i.marca ? { marca: i.marca } : {}),
          ...(i.modelo ? { modelo: i.modelo } : {}),
          ...(i.categoria ? { categoria: i.categoria } : {}),
          cantidad: i.cantidad,
          precio_unitario: pu,
          costo_unitario: i.costo_unitario,
          subtotal: Math.round(i.cantidad * pu * 100) / 100,
        };
      });
      const finalTotal = Math.round(cleanItems.reduce((a, b) => a + b.subtotal, 0) * 100) / 100;

      let savedCotId = '';
      if (editingQuote) {
        await updateQuotationInSupabase(editingQuote.id, {
          cliente_tipo_doc: docType,
          cliente_doc: clienteDoc.trim() || '00000000',
          cliente_nombre: clienteNombre.trim(),
          cliente_celular: cleanPhone || undefined,
          cliente_direccion: clienteDireccion.trim(),
          comentarios: comentarios.trim(),
          moneda,
          tipo_cambio: tipoCambio,
          items: cleanItems,
          total: finalTotal,
        });
        savedCotId = editingQuote.id;
      } else {
        const { id: createdCotId } = await saveQuotationInSupabase({
          numero_cotizacion: nextNum,
          usuario_id: currentUser.uid,
          cliente_tipo_doc: docType,
          cliente_doc: clienteDoc.trim() || '00000000',
          cliente_nombre: clienteNombre.trim(),
          cliente_celular: cleanPhone || undefined,
          cliente_direccion: clienteDireccion.trim(),
          comentarios: comentarios.trim(),
          moneda,
          tipo_cambio: tipoCambio,
          items: cleanItems,
          total: finalTotal,
        });
        savedCotId = createdCotId;
      }

      const savedCot: CotizacionDoc = {
        id: savedCotId,
        numero_cotizacion: nextNum,
        fecha: new Date(),
        usuario_id: currentUser.uid,
        cliente_tipo_doc: docType,
        cliente_doc: clienteDoc.trim() || '00000000',
        cliente_nombre: clienteNombre.trim(),
        ...(cleanPhone ? { cliente_celular: cleanPhone } : {}),
        cliente_direccion: clienteDireccion.trim(),
        comentarios: comentarios.trim(),
        moneda,
        tipo_cambio: tipoCambio,
        items: cleanItems,
        total: finalTotal,
        estado: 'pendiente',
      };

      const wasEditing = Boolean(editingQuote);
      setEditingQuote(null);
      setClienteDoc('');
      setClienteNombre('');
      setClienteCelular('');
      setClienteDireccion('');
      setAddressSource('idle');
      setComentarios('');
      setItems([]);

      if (sendToPosAfter) {
        onNotify({
          type: 'success',
          title: `${nextNum} ${wasEditing ? 'actualizada' : 'guardada'} y enviada al POS`,
          message: `Lista para facturación por ${formatPEN(finalTotal)}.`,
        });
        onImportToPos(savedCot);
      } else {
        onNotify({
          type: 'success',
          title: wasEditing ? `Cotización ${nextNum} actualizada` : `Cotización ${nextNum} emitida`,
          message: `Guardada en Supabase sin alterar stock físico (${formatPEN(finalTotal)}).`,
        });
      }
    } catch (err) {
      onNotify({
        type: 'error',
        title: editingQuote ? 'Error al actualizar cotización' : 'Error al emitir cotización',
        message: err instanceof Error ? err.message : 'Verifica Supabase.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveExpressToQuotes = async () => {
    if (expressLines.length === 0) {
      onNotify({ type: 'warning', title: 'Sin componentes', message: 'Analiza o añade líneas primero.' });
      return;
    }
    setSavingExpress(true);
    try {
      const nextNum = `COT-${String(cotizaciones.length + 1).padStart(5, '0')}`;
      const mappedItems: CotizacionItem[] = expressLines.map((line, idx) => {
        const descLower = line.descripcion.toLowerCase();
        const matched = productos.find(
          (p) =>
            p.estado !== 'anulado' &&
            (p.producto.toLowerCase().includes(descLower.slice(0, 18)) ||
              descLower.includes(p.producto.toLowerCase().slice(0, 18)))
        );
        const unitPrice = line.grupo === 'regalos' ? 0 : Number(line.precio_unitario) || 0;
        return {
          ...(matched?.id ? { producto_id: matched.id } : {}),
          cod_prod: matched?.cod_prod || `EXP-${String(idx + 1).padStart(3, '0')}`,
          producto: line.descripcion,
          cantidad: line.cantidad,
          precio_unitario: unitPrice,
          costo_unitario: matched?.costo_compra || 0,
          subtotal: Math.round(line.cantidad * unitPrice * 100) / 100,
        };
      });

      const combinedAddress = [
        expressDireccion.trim(),
        expressTelefono.trim() ? `Tel: ${expressTelefono.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      await saveQuotationInSupabase({
        numero_cotizacion: nextNum,
        usuario_id: currentUser.uid,
        cliente_tipo_doc: expressDocType,
        cliente_doc: expressDoc.trim() || '00000000',
        cliente_nombre: expressCliente.trim() || 'CLIENTE EXPRESS',
        cliente_celular: expressTelefono.replace(/\D/g, '').slice(0, 9),
        cliente_direccion: combinedAddress,
        comentarios: `Cotizador Express (${expressTipo} · ${expressComprobante})`,
        moneda: 'PEN',
        tipo_cambio: tipoCambio,
        items: mappedItems,
        total: Math.round(expressComputedTotal * 100) / 100,
      });

      onNotify({
        type: 'success',
        title: `${nextNum} guardada en Supabase`,
        message: 'Disponible en Historial y lista para cargar en Nueva Venta sin afectar stock.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al guardar cotización express',
        message: err instanceof Error ? err.message : 'Verifica Supabase.',
      });
    } finally {
      setSavingExpress(false);
    }
  };

  // Express Quote Handlers
  const handleParseExpress = (sourceText?: string) => {
    const txt = sourceText !== undefined ? sourceText : expressRaw;
    if (!txt.trim()) {
      onNotify({
        type: 'warning',
        title: 'Texto vacío',
        message: 'Pega las líneas de tu sistema interno ERP para analizarlas.',
      });
      return;
    }
    const parsed = parseExpressPasteText(txt, productos, tipoCambio);
    setExpressLines(parsed);
    setExpressTotalOverride('');
    onNotify({
      type: 'success',
      title: `${parsed.length} líneas analizadas y clasificadas`,
      message: 'Revisa los grupos Hardware, Periféricos y Regalos antes de exportar.',
    });
  };

  const handleUploadCasePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCustomCaseImage(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleDownloadExpressPng = async () => {
    if (expressLines.length === 0) {
      onNotify({ type: 'warning', title: 'Sin componentes', message: 'Analiza o añade líneas primero.' });
      return;
    }
    setExportingPng(true);
    try {
      await exportExpressQuoteToPng(
        {
          tipoEquipo: expressTipo,
          clienteTipoDoc: expressDocType,
          clienteDoc: expressDoc.trim(),
          clienteNombre: expressCliente,
          clienteDireccion: expressDireccion.trim(),
          clienteTelefono: expressTelefono,
          tipoComprobante: expressComprobante,
          mostrarFotoCase,
          customCaseImage: customCaseImage || undefined,
          lines: expressLines,
          totalPEN: expressComputedTotal,
        },
        company,
        logos,
        tipoCambio
      );
      onNotify({ type: 'success', title: 'Cotización PNG descargada (fondo blanco)' });
    } finally {
      setExportingPng(false);
    }
  };

  const handleDownloadExpressPdf = () => {
    if (expressLines.length === 0) {
      onNotify({ type: 'warning', title: 'Sin componentes', message: 'Analiza o añade líneas primero.' });
      return;
    }
    exportExpressQuoteToPdf(
      {
        tipoEquipo: expressTipo,
        clienteTipoDoc: expressDocType,
        clienteDoc: expressDoc.trim(),
        clienteNombre: expressCliente,
        clienteDireccion: expressDireccion.trim(),
        clienteTelefono: expressTelefono,
        tipoComprobante: expressComprobante,
        mostrarFotoCase,
        customCaseImage: customCaseImage || undefined,
        lines: expressLines,
        totalPEN: expressComputedTotal,
      },
      company,
      logos,
      tipoCambio
    );
    onNotify({ type: 'success', title: 'Cotización PDF descargada (fondo blanco)' });
  };

  return (
    <div className="view-enter space-y-5">
      {/* Top 3-Way Switcher: Nueva Cotización | Cotizador Express | Historial */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-white border border-neutral-200/90 rounded-2xl shadow-2xs">
          <button
            type="button"
            onClick={() => setSubTab('new')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'new'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <Plus className="w-4 h-4" />
            Nueva Cotización
          </button>
          <button
            type="button"
            onClick={() => setSubTab('express')}
            className={`h-10 px-5 rounded-xl text-xs sm:text-sm font-bold transition-all flex items-center gap-2 cursor-pointer ${
              subTab === 'express'
                ? 'bg-[#2c2825] text-white shadow-xs'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Cotizador Express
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
                  ? 'bg-white/20 text-white'
                  : 'bg-white border border-neutral-200 text-[#1c1917]'
              }`}
            >
              {cotizaciones.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subTab === 'new' && (
            <div className="flex items-center gap-1 p-1 bg-white border border-neutral-200/80 rounded-full text-xs shadow-2xs">
              <span className="px-2.5 text-neutral-500 font-medium">Moneda:</span>
              {(['PEN', 'USD'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMoneda(m)}
                  className={`px-3.5 py-1.5 rounded-full font-semibold transition-colors cursor-pointer ${
                    moneda === m
                      ? 'bg-[#2c2825] text-white'
                      : 'text-neutral-600 hover:text-[#1c1917]'
                  }`}
                >
                  {m === 'PEN' ? 'Soles (S/)' : 'Dólares ($)'}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: NUEVA COTIZACIÓN (LAYOUT POS-STYLE) */}
      {subTab === 'new' && (
        <div className="space-y-5">
          {/* Top Client Lookup Block (identical to POS) */}
          <div
            className={`bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-sm transition-all ${
              glowState === 'success'
                ? 'input-success-glow'
                : glowState === 'error'
                ? 'input-error-glow'
                : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <p className="text-xs font-bold text-[#1c1917]">
                Datos del Cliente (Consulta RENIEC / SUNAT en vivo)
              </p>
              {frequentClients.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const chosen = frequentClients[Number(e.target.value)];
                    if (!chosen) return;
                    setDocType(chosen.tipo);
                    setClienteDoc(chosen.doc);
                    setClienteNombre(chosen.nombre);
                    setClienteCelular(chosen.celular || '');
                    setClienteDireccion(chosen.direccion);
                    setAddressSource(chosen.direccion ? 'manual' : 'idle');
                    e.target.value = '';
                  }}
                  className="h-8 px-3 rounded-full border border-neutral-200 bg-[#f7f6f4] text-[11px] font-semibold text-neutral-700 cursor-pointer max-w-[240px]"
                >
                  <option value="">Clientes frecuentes ({frequentClients.length})...</option>
                  {frequentClients.map((cl, idx) => (
                    <option key={`${cl.doc}-${cl.nombre}`} value={idx}>
                      {cl.nombre} {cl.doc ? `(${cl.doc})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5 flex gap-2">
                <select
                  value={docType}
                  onChange={(e) => {
                    const next = e.target.value as 'DNI' | 'RUC';
                    setDocType(next);
                    setClienteDoc((prev) => prev.slice(0, next === 'DNI' ? 8 : 11));
                  }}
                  className="h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-bold text-[#1c1917] cursor-pointer"
                >
                  <option value="DNI">DNI (8)</option>
                  <option value="RUC">RUC (11)</option>
                </select>
                <input
                  type="text"
                  value={clienteDoc}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                    if (digits.length > 8 && docType === 'DNI') {
                      setDocType('RUC');
                      setClienteDoc(digits);
                    } else {
                      setClienteDoc(digits.slice(0, docType === 'DNI' ? 8 : 11));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleLookupDoc();
                    }
                  }}
                  placeholder={docType === 'DNI' ? '8 dígitos (Enter)' : '11 dígitos (Enter)'}
                  className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-semibold focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleLookupDoc}
                  disabled={lookupLoading}
                  className="h-10 px-3.5 rounded-xl bg-[#1c1917] hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                >
                  {lookupLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserSearch className="w-3.5 h-3.5" />
                  )}
                  Buscar
                </button>
              </div>
              <div className="md:col-span-4">
                <input
                  type="text"
                  value={clienteNombre}
                  onChange={(e) => setClienteNombre(e.target.value)}
                  placeholder="Nombre completo o Razón Social"
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="md:col-span-3">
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
                    placeholder="Celular (9 dígitos)"
                    className="flex-1 min-w-0 px-3 bg-transparent font-mono-num tabular-nums text-xs font-bold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none"
                  />
                </div>
              </div>
              <div className="md:col-span-6">
                <input
                  type="text"
                  value={clienteDireccion}
                  onChange={(e) => {
                    setClienteDireccion(e.target.value);
                    setAddressSource('manual');
                  }}
                  placeholder="Dirección Fiscal (automática desde SUNAT o manual)"
                  className="w-full h-9 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs focus:outline-none focus:border-emerald-500"
                />
                {addressSource === 'sunat' && clienteDireccion && (
                  <p className="text-[11px] font-semibold text-emerald-700 mt-1">
                    Dirección fiscal traída desde SUNAT
                  </p>
                )}
                {addressSource === 'manual' && !clienteDireccion && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    SUNAT no devolvió dirección · Ingreso manual habilitado
                  </p>
                )}
              </div>
              <div className="md:col-span-6">
                <input
                  type="text"
                  value={comentarios}
                  onChange={(e) => setComentarios(e.target.value)}
                  placeholder="Comentario (opcional)"
                  className="w-full h-9 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs text-neutral-700 focus:outline-none focus:border-[#1c1917]"
                />
              </div>
            </div>
          </div>

          {/* 2-Column Workspace Matching Nueva Venta: Left Items + Product Search Modal Button | Right Summary */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-7 bg-white rounded-[28px] border border-neutral-200/80 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-neutral-100 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Productos en la Cotización ({items.length})
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Busca en el catálogo para ver código, modelo, costo, PV Soles/USD y stock.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setItems([])}
                      className="h-9 px-3.5 rounded-full bg-white hover:bg-neutral-100 border border-neutral-200 text-xs font-semibold text-neutral-600 hover:text-red-600 transition-colors cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setProdSearch('');
                      setPickerCategory('ALL');
                      setProductPickerOpen(true);
                    }}
                    className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Buscar y Añadir Producto</span>
                  </button>
                </div>
              </div>

              {items.length === 0 ? (
                <div className="py-14 px-6 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 text-neutral-500 flex items-center justify-center mx-auto">
                    <PackageSearch className="w-5 h-5" />
                  </div>
                  <h4 className="font-display text-sm font-bold text-[#1c1917] mt-3.5">
                    Aún no hay productos en la cotización
                  </h4>
                  <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto leading-relaxed">
                    Utiliza el botón superior para abrir el catálogo y seleccionar equipos o servicios.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[440px] overflow-y-auto px-5 py-3">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-neutral-100 text-[11px] text-neutral-400">
                        <th className="pb-2.5">Producto</th>
                        <th className="pb-2.5 w-16 text-center">Margen %</th>
                        <th className="pb-2.5 w-16 text-center">Cant.</th>
                        <th className="pb-2.5 w-24 text-right">
                          P.U. ({moneda === 'USD' ? '$' : 'S/'})
                        </th>
                        <th className="pb-2.5 text-right">Subtotal</th>
                        <th className="pb-2.5 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {items.map((it) => {
                        const displayPU =
                          moneda === 'USD'
                            ? Number((it.precio_unitario / tipoCambio).toFixed(2))
                            : it.precio_unitario;
                        const liveProd = productByCode.get(it.cod_prod);
                        const isSrv = Boolean(it.es_servicio || isServiceProduct(liveProd));
                        const liveStock = liveProd && !isSrv ? Number(liveProd.stock_actual) : null;
                        const stockExceeds = liveStock !== null && it.cantidad > liveStock;
                        const availableSerials = isSrv ? [] : liveProd?.seriales || [];
                        const selectedSerials = it.seriales_seleccionados || [];
                        const baseCost =
                          it.costo_unitario > 0 ? it.costo_unitario : liveProd?.costo_compra || 0;
                        const canEditMargin = !isSrv && !it.es_regalo && baseCost > 0;
                        const computedMarginPct = getQuoteItemMarginPct(
                          it.precio_unitario,
                          baseCost
                        );
                        const isGiftEligible =
                          !isSrv &&
                          ((liveProd?.categoria || '').trim().toLowerCase() === 'regalos' ||
                            Boolean(liveProd?.es_regalo) ||
                            Boolean(it.es_regalo));
                        return (
                          <tr key={it.cod_prod}>
                            <td className="py-3 pr-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="font-semibold text-[#1c1917] line-clamp-1">{it.producto}</p>
                                {it.es_regalo && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-md shrink-0">
                                    <Gift className="w-2.5 h-2.5" />
                                    Regalo
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono-num text-neutral-400 mt-0.5">
                                <span>{it.cod_prod}</span>
                                {(it.modelo || liveProd?.modelo) && (
                                  <>
                                    <span>·</span>
                                    <span className="font-sans text-neutral-500">
                                      {it.modelo || liveProd?.modelo}
                                    </span>
                                  </>
                                )}
                                {liveStock !== null && (
                                  <>
                                    <span>·</span>
                                    <span
                                      className={`inline-flex items-center gap-0.5 font-semibold ${
                                        stockExceeds ? 'text-amber-700' : 'text-emerald-700'
                                      }`}
                                    >
                                      {stockExceeds && <AlertTriangle className="w-2.5 h-2.5" />}
                                      Stock: {liveStock}
                                    </span>
                                  </>
                                )}
                              </div>
                              {!isSrv && (availableSerials.length > 0 || isGiftEligible) && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  {availableSerials.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSerialPickerSearch('');
                                        setSerialPickerFilter('all');
                                        setSerialPickerCode(it.cod_prod);
                                      }}
                                      className={`h-6 px-2 rounded-md border text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                        selectedSerials.length === it.cantidad
                                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                          : 'bg-[#f7f6f4] border-neutral-300 text-[#1c1917] hover:border-[#2c2825]'
                                      }`}
                                    >
                                      <Hash className="w-2.5 h-2.5" />
                                      <span>
                                        {selectedSerials.length > 0
                                          ? `Series (${selectedSerials.length}/${it.cantidad})`
                                          : `Seleccionar Serie (0/${it.cantidad})`}
                                      </span>
                                    </button>
                                  )}
                                  {isGiftEligible && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleQuoteGift(it.cod_prod)}
                                      className={`h-6 px-2 rounded-md border text-[10px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                                        it.es_regalo
                                          ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                          : 'bg-white border-neutral-200 text-neutral-600 hover:border-[#2c2825]'
                                      }`}
                                    >
                                      <Gift className="w-2.5 h-2.5" />
                                      <span>{it.es_regalo ? 'Quitar regalo' : 'Regalo'}</span>
                                    </button>
                                  )}
                                  {selectedSerials.length > 0 && (
                                    <span
                                      title={selectedSerials.join(', ')}
                                      className="font-mono-num text-[10px] text-neutral-500 truncate max-w-[150px]"
                                    >
                                      S/N: {selectedSerials[0]}
                                      {selectedSerials.length > 1
                                        ? ` (+${selectedSerials.length - 1})`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 text-center">
                              {canEditMargin ? (
                                <label
                                  title={`Margen sobre costo (${formatPEN(baseCost)}). Cambia el % para recalcular el precio.`}
                                  className="inline-flex items-center gap-0.5 px-1.5 h-8 rounded-lg bg-[#f7f6f4] border border-neutral-200 focus-within:border-[#1c1917] focus-within:bg-white transition-colors"
                                >
                                  <input
                                    type="number"
                                    step="1"
                                    aria-label={`Porcentaje de margen de ${it.producto}`}
                                    value={
                                      marginDrafts[it.cod_prod] !== undefined
                                        ? marginDrafts[it.cod_prod]
                                        : String(computedMarginPct)
                                    }
                                    onChange={(e) =>
                                      handleUpdateMargin(it.cod_prod, e.target.value, baseCost)
                                    }
                                    onBlur={() =>
                                      setMarginDrafts((prev) => {
                                        const next = { ...prev };
                                        delete next[it.cod_prod];
                                        return next;
                                      })
                                    }
                                    className="w-11 bg-transparent font-mono-num tabular-nums text-xs font-bold text-[#1c1917] text-right focus:outline-none"
                                  />
                                  <span className="text-[10px] font-bold text-neutral-400">%</span>
                                </label>
                              ) : (
                                <span className="font-mono-num text-xs text-neutral-300">—</span>
                              )}
                            </td>
                            <td className="py-3">
                              <input
                                type="number"
                                min="1"
                                value={it.cantidad}
                                onChange={(e) => handleUpdateQty(it.cod_prod, Number(e.target.value))}
                                className="w-14 mx-auto block h-8 px-1.5 text-center rounded-lg border border-neutral-200 font-mono-num font-semibold"
                              />
                            </td>
                            <td className="py-3">
                              {it.es_regalo ? (
                                <span className="block text-right font-mono-num text-xs font-bold text-amber-800 pr-1">
                                  0.00
                                </span>
                              ) : (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={displayPU}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    handleUpdatePrice(
                                      it.cod_prod,
                                      moneda === 'USD' ? v * tipoCambio : v
                                    );
                                  }}
                                  className="w-22 ml-auto block h-8 px-2 text-right rounded-lg border border-neutral-200 font-mono-num font-semibold"
                                />
                              )}
                            </td>
                            <td className="py-3 text-right font-mono-num font-bold text-[#1c1917] whitespace-nowrap">
                              {it.es_regalo ? (
                                <span className="text-amber-800">S/ 0.00</span>
                              ) : moneda === 'USD' ? (
                                formatUSD(it.subtotal, tipoCambio)
                              ) : (
                                formatPEN(it.subtotal)
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleUpdateQty(it.cod_prod, 0)}
                                className="p-1 rounded-full hover:bg-red-50 text-neutral-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

            <aside className="xl:col-span-5 xl:sticky xl:top-0 bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-xs space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Resumen de Cotización
                  </h3>
                  <p className="font-mono-num tabular-nums text-[11px] text-neutral-500 mt-0.5">
                    {items.length} {items.length === 1 ? 'ítem' : 'ítems'} ·{' '}
                    {items.reduce((s, it) => s + it.cantidad, 0)} unid.
                  </p>
                </div>
                <div className="inline-flex items-center p-0.5 rounded-xl bg-[#f7f6f4] border border-neutral-200">
                  {(['PEN', 'USD'] as const).map((curr) => (
                    <button
                      key={curr}
                      type="button"
                      onClick={() => setMoneda(curr)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        moneda === curr
                          ? 'bg-[#1c1917] text-white shadow-2xs'
                          : 'text-neutral-600 hover:text-[#1c1917]'
                      }`}
                    >
                      {curr === 'PEN' ? 'S/ PEN' : '$ USD'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-[20px] bg-[#faf9f7] border border-neutral-200/80 p-4 space-y-3">
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-500">Op. Gravada</span>
                    <span className="font-mono-num tabular-nums font-semibold text-neutral-700">
                      {moneda === 'USD'
                        ? formatUSD(totalQuote / 1.18, tipoCambio)
                        : formatPEN(totalQuote / 1.18)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-neutral-500">IGV (18%)</span>
                    <span className="font-mono-num tabular-nums font-semibold text-neutral-700">
                      {moneda === 'USD'
                        ? formatUSD(totalQuote - totalQuote / 1.18, tipoCambio)
                        : formatPEN(totalQuote - totalQuote / 1.18)}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-neutral-200/80 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-[#1c1917]">Total Proforma</p>
                    <p className="font-mono-num tabular-nums text-[11px] text-neutral-400 mt-0.5">
                      TC S/ {tipoCambio.toFixed(3)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-display text-2xl sm:text-[30px] font-extrabold font-mono-num tabular-nums tracking-tight leading-none text-[#1c1917]">
                      {moneda === 'USD'
                        ? formatUSD(totalQuote, tipoCambio)
                        : formatPEN(totalQuote)}
                    </p>
                    <p className="font-mono-num tabular-nums text-xs font-semibold text-neutral-500 mt-1">
                      {moneda === 'USD'
                        ? `${formatPEN(totalQuote)} PEN`
                        : `${formatUSD(totalQuote, tipoCambio)} USD`}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                {editingQuote && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900">
                    <span className="font-semibold truncate">
                      Editando <strong>{editingQuote.numero_cotizacion}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelEditQuotation}
                      className="text-[11px] font-bold text-amber-800 hover:underline shrink-0 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  disabled={saving || items.length === 0}
                  onClick={() => handleSaveQuotation(true)}
                  className="w-full h-11 px-5 rounded-full bg-[#1c1917] hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40 shadow-2xs"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>
                    {editingQuote ? 'Actualizar y Pasar a Nueva Venta' : 'Guardar y Pasar a Nueva Venta'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={saving || items.length === 0}
                  onClick={() => handleSaveQuotation(false)}
                  className="w-full h-10 px-5 rounded-full bg-white hover:bg-[#f7f6f4] border border-neutral-300 text-[#1c1917] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                  <span>
                    {editingQuote ? `Guardar Cambios de ${editingQuote.numero_cotizacion}` : 'Guardar como Proforma Pendiente'}
                  </span>
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Modal: Buscar y Añadir Producto/Servicio para Cotización (Enlarged & Legible) */}
      {productPickerOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setProductPickerOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-[96vw] xl:max-w-7xl h-[90dvh] mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-white">
                <div className="min-w-0">
                  <h3 className="font-display text-lg sm:text-xl font-extrabold text-[#1c1917] truncate">
                    Buscar y Añadir Productos y Servicios a Cotización
                  </h3>
                  <p className="text-sm text-neutral-600 mt-0.5">
                    {activeProducts.length} registros visibles · TC activo: S/ {tipoCambio.toFixed(3)} · Los ítems agregados quedan sombreados
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(false)}
                  className="w-10 h-10 rounded-full hover:bg-neutral-100 text-neutral-600 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-6 py-3.5 border-b border-neutral-200 bg-[#f9f8f6] shrink-0 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'all', label: 'Todos' },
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
                      className={`h-10 px-4 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                        pickerType === tab.id
                          ? 'bg-[#2c2825] text-white shadow-xs'
                          : 'bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      {tab.id === 'servicio' && <Wrench className="w-4 h-4" />}
                      {tab.id === 'regalo' && <Gift className="w-4 h-4" />}
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-neutral-400 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="Buscar por código, nombre, marca, modelo o categoría..."
                      autoFocus
                      className="w-full h-11 pl-11 pr-4 rounded-xl bg-white border border-neutral-300 text-sm sm:text-[15px] text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <select
                    value={pickerCategory}
                    onChange={(e) => setPickerCategory(e.target.value)}
                    className="h-11 px-4 rounded-xl bg-white border border-neutral-300 text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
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
                    className={`h-11 px-4 rounded-xl border text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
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
                  <div className="py-16 px-6 text-center text-sm text-neutral-500">
                    No se encontraron productos ni servicios que coincidan con tu búsqueda.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="sticky top-0 z-10 bg-[#f9f8f6] border-b border-neutral-200 text-xs font-bold uppercase tracking-wide text-neutral-600">
                      <tr>
                        <th className="py-3.5 pl-6 pr-3 whitespace-nowrap">Código</th>
                        <th className="py-3.5 pr-3">Nombre del Producto / Servicio</th>
                        <th className="py-3.5 pr-3 whitespace-nowrap">Modelo / Marca</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">Costo S/</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">PV Soles</th>
                        <th className="py-3.5 pr-3 text-right whitespace-nowrap">PV Dólares</th>
                        <th className="py-3.5 pr-3 text-center whitespace-nowrap">Stock</th>
                        <th className="py-3.5 pl-2 pr-6 text-right whitespace-nowrap">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/80">
                      {activeProducts.map((prod) => {
                        const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
                        const isSrv = isServiceProduct(prod);
                        const isGiftEligible =
                          !isSrv &&
                          ((prod.categoria || '').trim().toLowerCase() === 'regalos' ||
                            Boolean(prod.es_regalo));
                        const outOfStock = !isSrv && Number(prod.stock_actual) <= 0;
                        const criticalStock = !isSrv && !outOfStock && Number(prod.stock_actual) <= 2;
                        const inQuoteItem = items.find((i) => i.cod_prod === prod.cod_prod);
                        const inQuoteQty = quoteQtyByCode.get(prod.cod_prod) || 0;
                        const isInList = inQuoteQty > 0;
                        return (
                          <tr
                            key={prod.id}
                            className={`transition-colors ${
                              isInList
                                ? 'bg-amber-50/90 hover:bg-amber-100/70'
                                : 'bg-white hover:bg-[#f9f8f6]'
                            }`}
                          >
                            <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                              <p className="font-mono-num text-sm font-bold text-[#1c1917]">{prod.cod_prod}</p>
                              <p className="text-xs text-neutral-500">
                                {isSrv ? 'Servicios Técnicos' : prod.categoria || 'Otros'}
                              </p>
                            </td>
                            <td className="py-3.5 pr-3 max-w-[320px]">
                              <div className="flex items-start gap-2">
                                <div className="min-w-0">
                                  <p className="text-[15px] font-bold text-[#1c1917] leading-snug">
                                    {prod.producto}
                                  </p>
                                  {isInList && (
                                    <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full bg-[#2c2825] text-white text-[11px] font-bold">
                                      <Check className="w-3 h-3" />
                                      En lista (x{inQuoteQty})
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 pr-3 whitespace-nowrap">
                              <p className="text-sm font-semibold text-[#1c1917]">
                                {isSrv ? 'Servicio Técnico' : prod.modelo || '—'}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {isSrv ? 'Sin control de stock' : prod.marca || 'Sin marca'}
                              </p>
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-sm text-neutral-600 whitespace-nowrap">
                              {formatPEN(prod.costo_compra)}
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-[15px] font-extrabold text-[#1c1917] whitespace-nowrap">
                              {formatPEN(roundedPrice)}
                            </td>
                            <td className="py-3.5 pr-3 text-right font-mono-num text-sm font-bold text-emerald-700 whitespace-nowrap">
                              {formatUSD(roundedPrice, tipoCambio)}
                            </td>
                            <td className="py-3.5 pr-3 text-center whitespace-nowrap">
                              {isSrv ? (
                                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-bold">
                                  <Wrench className="w-3.5 h-3.5" />
                                  Servicio
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full font-mono-num text-xs font-bold ${
                                    outOfStock
                                      ? 'bg-red-50 text-red-700 border border-red-200'
                                      : criticalStock
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  }`}
                                >
                                  {criticalStock && <AlertTriangle className="w-3.5 h-3.5" />}
                                  {prod.stock_actual}
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 pl-2 pr-6 text-right whitespace-nowrap">
                              {isInList ? (
                                <div className="inline-flex items-center gap-1.5">
                                  {(isGiftEligible || inQuoteItem?.es_regalo) && (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleQuoteGift(prod.cod_prod)}
                                      className={`h-9 px-2.5 rounded-full border text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                                        inQuoteItem?.es_regalo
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
                                      onClick={() => handleUpdateQty(prod.cod_prod, inQuoteQty - 1)}
                                      className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="w-6 text-center font-mono-num text-sm font-bold">
                                      {inQuoteQty}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleAddProduct(prod)}
                                      className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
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
                                      onClick={() => handleAddProduct(prod, true)}
                                      title="Agregar este producto de Regalos como cortesía (S/ 0.00)"
                                      className="h-9 px-3 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                    >
                                      <Gift className="w-3.5 h-3.5" />
                                      <span>+ Regalo</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleAddProduct(prod)}
                                    className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>Añadir</span>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-neutral-200 bg-white">
                <p className="text-sm text-neutral-600">
                  En proforma:{' '}
                  <strong className="font-mono-num text-[#1c1917]">{items.length} ítems</strong> ·{' '}
                  <strong className="font-mono-num text-emerald-700">{formatPEN(totalQuote)}</strong>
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

      {/* TAB 3: COTIZADOR EXPRESS (PEGADO RÁPIDO — PALETA PAYFLOW WARM SOBRIA Y CLARA) */}
      {subTab === 'express' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT: Paste Box, Settings & Smart Classified Editor */}
          <div className="xl:col-span-6 space-y-5">
            <div className="bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Pegado Rápido desde Sistema Interno
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Detecta automáticamente cantidades, hardware, periféricos y cortesías
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClearExpressQuote}
                    disabled={
                      !expressRaw &&
                      expressLines.length === 0 &&
                      !expressTotalOverride &&
                      !expressDoc &&
                      !expressCliente &&
                      !expressDireccion &&
                      !expressTelefono &&
                      !customCaseImage
                    }
                    title="Limpiar todos los campos, ítems, precios y datos del cliente del Cotizador Express"
                    className="h-10 px-4 rounded-xl bg-white hover:bg-red-50 border border-neutral-300 hover:border-red-200 text-neutral-700 hover:text-red-700 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Limpiar datos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpressRaw(SAMPLE_ERP_PASTE);
                      handleParseExpress(SAMPLE_ERP_PASTE);
                    }}
                    className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    Cargar ejemplo
                  </button>
                </div>
              </div>

              <textarea
                rows={5}
                value={expressRaw}
                onChange={(e) => setExpressRaw(e.target.value)}
                placeholder="(1) PROCESADOR AMD RYZEN 5 5600&#10;(2) MEMORIA RAM DDR4 8GB 3200MHZ KINGSTON&#10;(1) MONITOR ASUS 24 PULGADAS&#10;(1) REGALO: WINDOWS 11 PRO + OFFICE"
                className="w-full p-3.5 rounded-2xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs sm:text-[13px] text-[#1c1917] focus:outline-none focus:border-[#2c2825] transition-colors"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Tipo de Equipo
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#f4f3f1] border border-neutral-200/80 rounded-xl">
                    {(['PC / Componentes', 'Laptop / Equipo'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setExpressTipo(t)}
                        className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          expressTipo === t
                            ? 'bg-white text-[#1c1917] shadow-xs border border-neutral-300'
                            : 'text-neutral-600 hover:text-[#1c1917] hover:bg-white/60'
                        }`}
                      >
                        {t.startsWith('PC') ? <Cpu className="w-4 h-4" /> : <Laptop className="w-4 h-4" />}
                        {t.startsWith('PC') ? 'PC / Comp.' : 'Laptop'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Imagen Referencial
                  </label>
                  <div className="flex items-center gap-2 h-[44px]">
                    <label className="flex items-center gap-2 text-xs sm:text-sm font-medium text-neutral-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={mostrarFotoCase}
                        onChange={(e) => setMostrarFotoCase(e.target.checked)}
                        className="w-4 h-4 rounded accent-[#2c2825]"
                      />
                      Mostrar Case
                    </label>
                    {mostrarFotoCase && (
                      <label className="ml-auto h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-xs font-bold text-[#1c1917] flex items-center gap-1.5 cursor-pointer transition-colors">
                        <Upload className="w-4 h-4" />
                        Subir foto
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleUploadCasePhoto}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Formal Client Validation via RENIEC / SUNAT (DNI Boleta / RUC Factura) */}
                <div
                  className={`sm:col-span-2 rounded-2xl bg-[#faf9f7] border border-neutral-200/90 p-3.5 space-y-3 transition-all ${
                    expressGlowState === 'success'
                      ? 'input-success-glow'
                      : expressGlowState === 'error'
                      ? 'input-error-glow'
                      : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#1c1917]">
                      Datos del Cliente · Validación RENIEC / SUNAT
                    </span>
                    <span className="text-[11px] font-semibold text-neutral-500">
                      Comprobante: <strong className="text-[#1c1917]">{expressComprobante}</strong>
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <select
                      value={expressDocType}
                      onChange={(e) => {
                        const next = e.target.value as 'DNI' | 'RUC';
                        setExpressDocType(next);
                        setExpressDoc((prev) => prev.slice(0, next === 'DNI' ? 8 : 11));
                      }}
                      className="h-10 px-3 rounded-xl border border-neutral-200 bg-white text-xs font-bold text-[#1c1917] cursor-pointer shrink-0"
                    >
                      <option value="DNI">DNI · Boleta</option>
                      <option value="RUC">RUC · Factura</option>
                    </select>
                    <input
                      type="text"
                      value={expressDoc}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                        if (digits.length > 8 && expressDocType === 'DNI') {
                          setExpressDocType('RUC');
                          setExpressDoc(digits);
                        } else {
                          setExpressDoc(digits.slice(0, expressDocType === 'DNI' ? 8 : 11));
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLookupExpressDoc();
                        }
                      }}
                      placeholder={
                        expressDocType === 'DNI'
                          ? 'Ingresa DNI (8 dígitos)'
                          : 'Ingresa RUC (11 dígitos)'
                      }
                      className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-neutral-200 bg-white font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                    <button
                      type="button"
                      onClick={handleLookupExpressDoc}
                      disabled={expressLookupLoading}
                      className="h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 transition-colors"
                    >
                      {expressLookupLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <UserSearch className="w-3.5 h-3.5" />
                      )}
                      <span>Validar</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Nombre Completo o Razón Social
                      </label>
                      <input
                        type="text"
                        value={expressCliente}
                        onChange={(e) => setExpressCliente(e.target.value)}
                        placeholder="Validado por SUNAT o ingreso manual"
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Celular WhatsApp (Perú)
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={9}
                        value={expressTelefono}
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
                          setExpressTelefono(e.target.value.replace(/\D/g, '').slice(0, 9))
                        }
                        placeholder="987654321"
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num tabular-nums text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Dirección Fiscal
                      </label>
                      <input
                        type="text"
                        value={expressDireccion}
                        onChange={(e) => {
                          setExpressDireccion(e.target.value);
                          setExpressAddressSource('manual');
                        }}
                        placeholder="Se completa desde SUNAT al consultar RUC (o manual)"
                        className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                      {expressAddressSource === 'sunat' && expressDireccion && (
                        <p className="text-[11px] font-semibold text-emerald-700 mt-1">
                          Dirección fiscal obtenida desde SUNAT
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleParseExpress()}
                  className="flex-1 h-12 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                >
                  <Sparkles className="w-4 h-4" />
                  Analizar y Clasificar Líneas
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExpressLines((prev) => [
                      ...prev,
                      {
                        id: `manual-${Date.now()}`,
                        cantidad: 1,
                        descripcion: 'COMPONENTE ADICIONAL',
                        precio_unitario: 0,
                        grupo: 'hardware',
                      },
                    ])
                  }
                  className="h-12 px-5 rounded-xl bg-white hover:bg-[#f7f6f4] border-2 border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Agregar Línea
                </button>
              </div>
            </div>

            {/* Editable Classified Lines */}
            {expressLines.length > 0 && (
              <div className="bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-display text-xs font-bold text-[#1c1917]">
                    Líneas Clasificadas ({expressLines.length})
                  </h4>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-neutral-500">Total Manual S/:</span>
                    <input
                      type="number"
                      step="0.01"
                      value={expressTotalOverride}
                      onChange={(e) => setExpressTotalOverride(e.target.value)}
                      placeholder={expressComputedTotal.toFixed(2)}
                      className="w-24 h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-bold text-right text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                </div>

                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {expressLines.map((line) => (
                    <div
                      key={line.id}
                      className="flex items-center gap-2 p-2 rounded-xl bg-[#f7f6f4] border border-neutral-200/70 text-xs"
                    >
                      <input
                        type="number"
                        min="1"
                        value={line.cantidad}
                        onChange={(e) =>
                          setExpressLines((prev) =>
                            prev.map((x) =>
                              x.id === line.id ? { ...x, cantidad: Math.max(1, Number(e.target.value)) } : x
                            )
                          )
                        }
                        className="w-11 h-8 text-center rounded-lg border border-neutral-200 bg-white font-mono-num font-bold text-[#1c1917]"
                      />
                      <input
                        type="text"
                        value={line.descripcion}
                        onChange={(e) =>
                          setExpressLines((prev) =>
                            prev.map((x) => (x.id === line.id ? { ...x, descripcion: e.target.value } : x))
                          )
                        }
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-neutral-200 bg-white text-[11px] font-medium text-[#1c1917]"
                      />
                      <select
                        value={line.grupo}
                        onChange={(e) =>
                          setExpressLines((prev) =>
                            prev.map((x) =>
                              x.id === line.id ? { ...x, grupo: e.target.value as ExpressLineCategory } : x
                            )
                          )
                        }
                        className="h-8 px-2 rounded-lg border border-neutral-200 bg-white text-[11px] font-semibold text-[#1c1917] cursor-pointer"
                      >
                        <option value="hardware">Hardware</option>
                        <option value="perifericos">Periférico</option>
                        <option value="regalos">Regalo</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.precio_unitario}
                        onChange={(e) =>
                          setExpressLines((prev) =>
                            prev.map((x) =>
                              x.id === line.id ? { ...x, precio_unitario: Math.max(0, Number(e.target.value)) } : x
                            )
                          )
                        }
                        className="w-20 h-8 px-2 text-right rounded-lg border border-neutral-200 bg-white font-mono-num font-semibold text-[#1c1917]"
                      />
                      <button
                        type="button"
                        onClick={() => setExpressLines((prev) => prev.filter((x) => x.id !== line.id))}
                        className="p-1 text-neutral-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Clean Light Summary Preview + Restrained Action Buttons */}
          <div className="xl:col-span-6 space-y-4">
            <div className="bg-white text-[#1c1917] rounded-[28px] p-6 shadow-xs border border-neutral-200/80 space-y-4">
              {/* Card Header */}
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-neutral-100">
                <div className="flex items-center gap-3 min-w-0">
                  {logos.horizontalLight ? (
                    <img
                      src={logos.horizontalLight}
                      alt={company.nombre}
                      className="h-9 max-w-[150px] object-contain"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-[#2c2825] text-white font-display font-extrabold text-sm flex items-center justify-center shrink-0">
                      ME
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-display text-sm font-bold text-[#1c1917] truncate">
                      {company.nombre}
                    </p>
                    <p className="text-[11px] text-neutral-500 truncate">
                      RUC {company.ruc} · {company.telefono}
                    </p>
                  </div>
                </div>
                <span className="px-3 py-1 rounded-full bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] text-[11px] font-semibold shrink-0">
                  {expressTipo}
                </span>
              </div>

              {/* Formal Client Strip (Pure White Preview Matching PNG & PDF) */}
              <div className="rounded-2xl bg-[#fafafa] border border-neutral-200/80 px-4 py-3 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-neutral-500">Cliente / Razón Social:</span>
                  <span className="font-bold text-[#1c1917] truncate">
                    {expressCliente.trim() || 'CLIENTE GENERAL'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-600">
                  <span>
                    {expressDocType}:{' '}
                    <strong className="font-mono-num text-[#1c1917]">
                      {expressDoc.trim() || '—'}
                    </strong>
                  </span>
                  <span>
                    Comprobante:{' '}
                    <strong className="text-[#1c1917]">{expressComprobante}</strong>
                  </span>
                </div>
                {expressDireccion.trim() && (
                  <p className="text-[11px] text-neutral-500 truncate pt-0.5 border-t border-neutral-200/60">
                    Dirección: <span className="text-neutral-700">{expressDireccion.trim()}</span>
                  </p>
                )}
              </div>

              {/* Body: Categorized List + Optional Case Visual */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                <div className={mostrarFotoCase ? 'sm:col-span-8 space-y-4' : 'sm:col-span-12 space-y-4'}>
                  {expressLines.length === 0 ? (
                    <div className="py-10 px-4 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 bg-[#faf9f7] rounded-2xl">
                      Pega tu configuración de componentes en el panel izquierdo para ver el resumen en vivo.
                    </div>
                  ) : (
                    <>
                      {expressGroups.hardware.length > 0 && (
                        <div>
                          <p className="text-[11px] font-bold text-[#1c1917] uppercase tracking-wide flex items-center gap-1.5 mb-2">
                            <Cpu className="w-3.5 h-3.5 text-neutral-500" />
                            Hardware Principal
                          </p>
                          <ul className="space-y-1.5 text-xs">
                            {expressGroups.hardware.map((l) => (
                              <li key={l.id} className="flex items-start gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-[#f4f3f1] border border-neutral-200/80 text-[#1c1917] font-mono-num text-[10px] font-bold shrink-0">
                                  {l.cantidad}x
                                </span>
                                <span className="text-neutral-700 leading-snug">{l.descripcion}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {expressGroups.perifericos.length > 0 && (
                        <div className="pt-2 border-t border-neutral-100">
                          <p className="text-[11px] font-bold text-[#1c1917] uppercase tracking-wide flex items-center gap-1.5 mb-2">
                            <Monitor className="w-3.5 h-3.5 text-neutral-500" />
                            Periféricos y Monitor
                          </p>
                          <ul className="space-y-1.5 text-xs">
                            {expressGroups.perifericos.map((l) => (
                              <li key={l.id} className="flex items-start gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-[#f4f3f1] border border-neutral-200/80 text-[#1c1917] font-mono-num text-[10px] font-bold shrink-0">
                                  {l.cantidad}x
                                </span>
                                <span className="text-neutral-700 leading-snug">{l.descripcion}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {expressGroups.regalos.length > 0 && (
                        <div className="pt-2 border-t border-neutral-100">
                          <p className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5 mb-2">
                            <Gift className="w-3.5 h-3.5" />
                            Cortesías Incluidas
                          </p>
                          <ul className="space-y-1.5 text-xs">
                            {expressGroups.regalos.map((l) => (
                              <li key={l.id} className="flex items-start gap-2">
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200/70 text-emerald-800 font-mono-num text-[10px] font-bold shrink-0">
                                  {l.cantidad}x
                                </span>
                                <span className="text-neutral-700 leading-snug">{l.descripcion}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Optional Case Preview Graphic (Clean White Minimal Palette) */}
                {mostrarFotoCase && (
                  <div className="sm:col-span-4 rounded-2xl bg-[#fafafa] border border-neutral-200/80 p-3 flex flex-col items-center justify-center">
                    {customCaseImage ? (
                      <img
                        src={customCaseImage}
                        alt="Case seleccionado"
                        className="w-full h-44 object-contain rounded-xl bg-white p-1"
                      />
                    ) : (
                      <svg viewBox="0 0 140 180" className="w-full h-44" aria-label="Referencia de Equipo">
                        <rect x="12" y="8" width="116" height="164" rx="12" fill="#ffffff" stroke="#d4d4d8" strokeWidth="1.75" />
                        <rect x="22" y="18" width="96" height="114" rx="8" fill="#fafafa" stroke="#e4e4e7" strokeWidth="1.25" />
                        <circle cx="96" cy="44" r="12" fill="none" stroke="#a1a1aa" strokeWidth="2" />
                        <circle cx="96" cy="76" r="12" fill="none" stroke="#a1a1aa" strokeWidth="2" />
                        <circle cx="96" cy="108" r="12" fill="none" stroke="#a1a1aa" strokeWidth="2" />
                        <rect x="30" y="34" width="38" height="30" rx="6" fill="#f4f4f5" stroke="#a1a1aa" strokeWidth="1.25" />
                        <rect x="28" y="80" width="54" height="14" rx="4" fill="#e4e4e7" />
                        <rect x="32" y="85" width="34" height="3.5" rx="2" fill="#52525b" />
                        <rect x="22" y="140" width="96" height="22" rx="5" fill="#f4f4f5" stroke="#e4e4e7" />
                        <text x="70" y="154" textAnchor="middle" fill="#71717a" fontSize="7.5" fontWeight="700">
                          EQUIPO REFERENCIAL
                        </text>
                      </svg>
                    )}
                    <span className="text-[10px] text-neutral-500 mt-1.5 font-medium">
                      Imagen referencial
                    </span>
                  </div>
                )}
              </div>

              {/* Card Footer Total Bar (Clean Light Summary Inset) */}
              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/90 p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                    Resumen Total (Inc. IGV)
                  </p>
                  <p className="text-[11px] text-neutral-500">
                    TC Ref. S/ {tipoCambio.toFixed(3)} · Garantía oficial
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-display text-2xl font-extrabold font-mono-num text-[#1c1917] leading-none">
                    {formatPEN(expressComputedTotal)}
                  </p>
                  <p className="font-mono-num text-xs font-bold text-emerald-700 mt-1">
                    ≈ {formatUSD(expressComputedTotal, tipoCambio)} USD
                  </p>
                </div>
              </div>
            </div>

            {/* Express Action Buttons: Larger, Clear, High-Contrast Light Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-12 px-4 rounded-xl bg-white hover:bg-[#f7f6f4] border-2 border-[#1c1917] text-[#1c1917] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors shadow-2xs"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Enviar por WhatsApp</span>
              </a>

              <button
                type="button"
                disabled={savingExpress || expressLines.length === 0}
                onClick={handleSaveExpressToQuotes}
                className="h-12 px-4 rounded-xl bg-white hover:bg-[#f7f6f4] border-2 border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45 shadow-2xs"
              >
                {savingExpress ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>Guardar en ERP</span>
              </button>

              <button
                type="button"
                disabled={exportingPng || expressLines.length === 0}
                onClick={handleDownloadExpressPng}
                className="h-12 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45"
              >
                {exportingPng ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
                <span>Descargar Imagen PNG</span>
              </button>

              <button
                type="button"
                disabled={expressLines.length === 0}
                onClick={handleDownloadExpressPdf}
                className="h-12 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-45"
              >
                <Download className="w-4 h-4" />
                <span>Descargar PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: HISTORIAL DE COTIZACIONES */}
      {subTab === 'historial' && (
        <div className="bg-white rounded-[28px] p-5 md:p-6 border border-neutral-200/80 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#1c1917]">
                Historial de Cotizaciones Emitidas
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                {filteredCotizaciones.length} cotizaciones · Descarga el PDF o carga una cotización pendiente directo a Nueva Venta.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] sm:flex-initial">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={quotesSearch}
                  onChange={(e) => setQuotesSearch(e.target.value)}
                  placeholder="Buscar por DNI, RUC, nombre o N° cotización..."
                  className="h-10 w-full sm:w-64 pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:bg-white focus:border-[#2c2825] transition-colors"
                />
              </div>
              <div className="flex items-center gap-1.5 bg-[#f7f6f4] border border-neutral-200 rounded-full px-3 h-10">
                <span className="text-[11px] font-semibold text-neutral-500">De</span>
                <input
                  type="date"
                  aria-label="Fecha desde"
                  value={quotesDateFrom}
                  onChange={(e) => setQuotesDateFrom(e.target.value)}
                  className="bg-transparent text-xs font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
                />
                <span className="text-[11px] font-semibold text-neutral-400">a</span>
                <input
                  type="date"
                  aria-label="Fecha hasta"
                  value={quotesDateTo}
                  onChange={(e) => setQuotesDateTo(e.target.value)}
                  className="bg-transparent text-xs font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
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
              {(quotesSearch || quotesDateFrom || quotesDateTo || quotesStatusFilter !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setQuotesSearch('');
                    setQuotesDateFrom('');
                    setQuotesDateTo('');
                    setQuotesStatusFilter('ALL');
                  }}
                  className="h-10 px-3 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              )}
            </div>
          </div>

          {filteredCotizaciones.length === 0 ? (
            <div className="py-14 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-neutral-200/70">
              No se encontraron cotizaciones con el filtro actual.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-[#f9f8f6] border-b border-neutral-200/70 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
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
                          <p className="text-[11px] font-mono-num text-neutral-500">
                            {formatDateTime(cot.fecha)}
                          </p>
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-semibold text-[#1c1917] truncate max-w-[240px]">
                            {cot.cliente_nombre}
                          </p>
                          <p className="text-[11px] font-mono-num text-neutral-500">
                            Doc: {cot.cliente_doc}
                            {cot.cliente_celular ? ` · Cel: ${cot.cliente_celular}` : ''}
                          </p>
                        </td>
                        <td className="py-3 pr-3 text-center font-mono-num font-semibold text-neutral-700">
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
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                : 'bg-red-50 text-red-700 border border-red-200/70'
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
                              className="h-8 px-3 rounded-lg bg-[#f7f6f4] hover:bg-neutral-200/80 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            {isPending && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleStartEditQuotation(cot)}
                                  title="Editar cliente, productos o precios de esta cotización"
                                  className="h-8 px-2.5 rounded-lg bg-white hover:bg-neutral-100 text-neutral-700 hover:text-[#1c1917] border border-neutral-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Editar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onImportToPos(cot)}
                                  title="Cargar esta cotización a Nueva Venta para cobrarla"
                                  className="h-8 px-3 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <span>Cargar a Venta</span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {isPending && currentUser.rol === 'admin' && (
                              <button
                                type="button"
                                disabled={voidingQuoteId === cot.id}
                                onClick={() => handleVoidQuotation(cot)}
                                title="Anular esta cotización (Solo Admin)"
                                className="h-8 px-2.5 rounded-lg bg-red-50/80 hover:bg-red-100 border border-red-200/80 text-red-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {voidingQuoteId === cot.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Ban className="w-3.5 h-3.5" />
                                )}
                                <span>Anular</span>
                              </button>
                            )}
                            {cot.estado !== 'facturada' && currentUser.rol === 'admin' && (
                              <button
                                type="button"
                                disabled={deletingQuoteId === cot.id}
                                onClick={() => handleDeleteQuotation(cot)}
                                title="Eliminar cotización permanentemente de Supabase (Solo Admin)"
                                className="h-8 px-2.5 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-600 hover:text-red-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {deletingQuoteId === cot.id ? (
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

      {/* Modal: Selección de Números de Serie (S/N) en Cotización — Amplio y Ordenado */}
      {serialPickerCode &&
        (() => {
          const targetItem = items.find((i) => i.cod_prod === serialPickerCode);
          const liveProd = targetItem ? productByCode.get(targetItem.cod_prod) : undefined;
          const availableSerials = liveProd?.seriales || [];
          if (!targetItem || availableSerials.length === 0) return null;
          const q = serialPickerSearch.trim().toLowerCase();
          const selectedSerials = targetItem.seriales_seleccionados || [];
          const selectedSet = new Set(selectedSerials);
          const selectedCount = selectedSerials.length;
          const requiredCount = targetItem.cantidad;
          const totalAvailable = availableSerials.length;
          const isComplete = selectedCount === requiredCount;
          const progressPct = Math.min(
            100,
            Math.round((selectedCount / Math.max(1, requiredCount)) * 100)
          );
          const filteredSerials = availableSerials.filter((sn) => {
            if (serialPickerFilter === 'selected' && !selectedSet.has(sn)) return false;
            if (serialPickerFilter === 'available' && selectedSet.has(sn)) return false;
            return !q ? true : sn.toLowerCase().includes(q);
          });
          return createPortal(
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
                          {targetItem.producto}
                        </p>
                        <p className="text-xs text-neutral-500 mt-0.5 flex flex-wrap items-center gap-1.5 font-mono-num">
                          <span className="font-bold text-[#1c1917]">{targetItem.cod_prod}</span>
                          {liveProd?.marca && (
                            <>
                              <span className="text-neutral-300">·</span>
                              <span className="font-sans">{liveProd.marca}</span>
                            </>
                          )}
                          {(targetItem.modelo || liveProd?.modelo) && (
                            <>
                              <span className="text-neutral-300">·</span>
                              <span className="font-sans">
                                {targetItem.modelo || liveProd?.modelo}
                              </span>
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
                              availableSerials.find((s) => s.toLowerCase() === clean) ||
                              (filteredSerials.length === 1 ? filteredSerials[0] : undefined);
                            if (exact) {
                              handleToggleQuoteSerial(targetItem.cod_prod, exact, requiredCount);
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
                          const autoPicked = availableSerials.slice(0, requiredCount);
                          setItems((prev) =>
                            prev.map((it) =>
                              it.cod_prod === targetItem.cod_prod
                                ? { ...it, seriales_seleccionados: autoPicked }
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
                            setItems((prev) =>
                              prev.map((it) =>
                                it.cod_prod === targetItem.cod_prod
                                  ? { ...it, seriales_seleccionados: [] }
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
                      {selectedSerials.map((sn, idx) => (
                        <button
                          key={sn}
                          type="button"
                          onClick={() =>
                            handleToggleQuoteSerial(targetItem.cod_prod, sn, requiredCount)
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
                        const orderIdx = availableSerials.indexOf(sn) + 1;
                        return (
                          <button
                            key={sn}
                            type="button"
                            onClick={() =>
                              handleToggleQuoteSerial(targetItem.cod_prod, sn, requiredCount)
                            }
                            className={`group px-4 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                              picked
                                ? 'bg-[#1c1917] border-[#1c1917] text-white shadow-xs'
                                : 'bg-white border-neutral-200/90 text-[#1c1917] hover:border-[#1c1917] hover:shadow-2xs'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-mono-num tabular-nums text-[11px] font-bold text-neutral-400 shrink-0">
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
                  <p className="text-xs sm:text-sm text-neutral-600">
                    Las series seleccionadas se transferirán automáticamente al pasar la cotización a Nueva Venta.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSerialPickerCode(null)}
                    className="h-10 px-6 rounded-full bg-[#1c1917] hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer transition-colors shrink-0"
                  >
                    Confirmar selección
                  </button>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}
    </div>
  );
};
