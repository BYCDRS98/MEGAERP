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
} from 'lucide-react';
import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  HARDWARE_CATEGORIES,
  PAYMENT_METHODS,
  type CompanyInfo,
  type CorporateLogos,
  type CotizacionDoc,
  type PaymentMethod,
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
  lookupDniOrRuc,
  toDateObj,
} from '../lib/utils';
import { exportSaleToPdf, printSaleReceipt } from '../lib/exporters';

interface CartItem {
  producto_id: string;
  cod_prod: string;
  producto: string;
  marca?: string;
  modelo?: string;
  categoria?: string;
  cantidad: number;
  precio_unitario: number;
  costo_unitario: number;
  seriales_vendidos: string[];
}

interface POSViewProps {
  productos: ProductoDoc[];
  cotizaciones: CotizacionDoc[];
  ventas: VentaDoc[];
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
  onRestockProduct?: (prod: ProductoDoc) => void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

export const POSView: React.FC<POSViewProps> = ({
  productos,
  cotizaciones,
  ventas,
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
  onRestockProduct,
  onNotify,
}) => {
  const [prodSearch, setProdSearch] = useState('');
  const [pickerCategory, setPickerCategory] = useState<string>('ALL');
  const [onlyInStock, setOnlyInStock] = useState(true);
  const [cart, setCart] = useState<CartItem[]>([]);

  // Client Lookup State
  const [docType, setDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [clienteDni, setClienteDni] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteDireccion, setClienteDireccion] = useState('');
  const [comentarios, setComentarios] = useState('');
  const [cotizacionOrigenId, setCotizacionOrigenId] = useState<string | null>(null);
  const [cotizacionOrigenNum, setCotizacionOrigenNum] = useState<string | null>(null);

  // Payment State
  const [metodoPago, setMetodoPago] = useState<PaymentMethod>('Efectivo');
  const [codigoTransaccion, setCodigoTransaccion] = useState('');

  // Glow & Lookup
  const [lookupLoading, setLookupLoading] = useState(false);
  const [glowState, setGlowState] = useState<'idle' | 'success' | 'error'>('idle');

  // Modals & Processing
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteFilter, setQuoteFilter] = useState<'pendiente' | 'todas'>('pendiente');
  const [quoteSearch, setQuoteSearch] = useState('');
  const [detailProduct, setDetailProduct] = useState<ProductoDoc | null>(null);
  const [submittingSale, setSubmittingSale] = useState(false);
  const [receiptSale, setReceiptSale] = useState<VentaDoc | null>(null);

  const requiresTransactionCode = metodoPago !== 'Efectivo';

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

  const activeProducts = useMemo(() => {
    return productos.filter((p) => {
      if (p.estado === 'anulado') return false;
      if (onlyInStock && Number(p.stock_actual) <= 0) return false;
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
  }, [productos, prodSearch, pickerCategory, onlyInStock]);

  const cartQtyByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.cod_prod, item.cantidad);
    }
    return map;
  }, [cart]);

  // Relational Frequent Clients directory derived from Ventas + Cotizaciones
  const knownClients = useMemo(() => {
    const map = new Map<
      string,
      { doc: string; tipo: 'DNI' | 'RUC'; nombre: string; direccion: string; ops: number }
    >();
    const addEntry = (docNum?: string, nombre?: string, direccion?: string) => {
      const cleanDoc = (docNum || '').replace(/\D/g, '');
      const cleanName = (nombre || '').trim();
      if (!cleanName || cleanName.toUpperCase() === 'CLIENTE VARIOS') return;
      const key = cleanDoc && cleanDoc !== '00000000' ? cleanDoc : cleanName.toUpperCase();
      const prev = map.get(key);
      if (prev) {
        prev.ops += 1;
        if (!prev.direccion && direccion) prev.direccion = direccion;
      } else {
        map.set(key, {
          doc: cleanDoc === '00000000' ? '' : cleanDoc,
          tipo: cleanDoc.length === 11 ? 'RUC' : 'DNI',
          nombre: cleanName,
          direccion: (direccion || '').trim(),
          ops: 1,
        });
      }
    };
    for (const v of ventas) {
      if (v.estado !== 'anulada') addEntry(v.cliente_dni, v.cliente_nombre, v.cliente_direccion);
    }
    for (const c of cotizaciones) {
      addEntry(c.cliente_doc, c.cliente_nombre, c.cliente_direccion);
    }
    return Array.from(map.values())
      .sort((a, b) => b.ops - a.ops)
      .slice(0, 25);
  }, [ventas, cotizaciones]);

  const pendingQuotes = useMemo(
    () =>
      cotizaciones
        .filter((c) => c.estado === 'pendiente')
        .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime()),
    [cotizaciones]
  );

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

  // Live stock + available serials validation
  const cartWithStock = useMemo(() => {
    return cart.map((item) => {
      const prod = productByCode.get(item.cod_prod);
      const liveStock = prod && prod.estado !== 'anulado' ? Number(prod.stock_actual) : 0;
      const availableSerials = prod?.seriales || [];
      const missingStock = !prod || prod.estado === 'anulado' || item.cantidad > liveStock;
      return {
        ...item,
        producto_id: prod?.id || item.producto_id,
        liveStock,
        availableSerials,
        missingStock,
      };
    });
  }, [cart, productByCode]);

  const hasStockConflict = cartWithStock.some((i) => i.missingStock);
  const totalUnits = useMemo(() => cart.reduce((acc, i) => acc + i.cantidad, 0), [cart]);
  const cartTotal = useMemo(
    () => cart.reduce((acc, i) => acc + i.cantidad * i.precio_unitario, 0),
    [cart]
  );
  const cartOpGravada = cartTotal / 1.18;
  const cartIgv = cartTotal - cartOpGravada;
  const [totalPenInt, totalPenDec = '00'] = formatPEN(cartTotal).split('.');

  const hasClientData = Boolean(
    clienteDni.trim() || clienteNombre.trim() || clienteDireccion.trim() || comentarios.trim()
  );

  // Keyboard shortcuts: F2 opens Product Picker, Escape closes topmost modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailProduct) {
          setDetailProduct(null);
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
        !productPickerOpen &&
        !quoteModalOpen &&
        !receiptSale &&
        !detailProduct
      ) {
        e.preventDefault();
        setProdSearch('');
        setPickerCategory('ALL');
        setProductPickerOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [productPickerOpen, quoteModalOpen, receiptSale, detailProduct]);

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
    setProductPickerOpen(true);
  };

  const clearClientFields = () => {
    setClienteDni('');
    setClienteNombre('');
    setClienteDireccion('');
    setComentarios('');
  };

  const applyImportedQuote = (cot: CotizacionDoc) => {
    const cleanDoc = (cot.cliente_doc || '').replace(/\D/g, '');
    setDocType(cleanDoc.length === 11 ? 'RUC' : 'DNI');
    setClienteDni(cot.cliente_doc || '');
    setClienteNombre(cot.cliente_nombre || '');
    setClienteDireccion(cot.cliente_direccion || '');
    setComentarios(cot.comentarios || `Importado de ${cot.numero_cotizacion}`);
    setCotizacionOrigenId(cot.id);
    setCotizacionOrigenNum(cot.numero_cotizacion);

    let stockIssues = 0;
    const loadedCart: CartItem[] = (cot.items || []).map((it) => {
      const liveProd = productByCode.get(it.cod_prod);
      const stock = liveProd && liveProd.estado !== 'anulado' ? Number(liveProd.stock_actual) : 0;
      if (it.cantidad > stock) stockIssues++;
      return {
        producto_id: liveProd?.id || it.producto_id || '',
        cod_prod: it.cod_prod,
        producto: it.producto,
        marca: liveProd?.marca || it.marca,
        modelo: liveProd?.modelo || it.modelo,
        categoria: liveProd?.categoria || it.categoria,
        cantidad: it.cantidad,
        precio_unitario: applyRoundingRule(it.precio_unitario, roundingRule),
        costo_unitario: liveProd ? liveProd.costo_compra : it.costo_unitario,
        seriales_vendidos: (liveProd?.seriales || []).slice(0, it.cantidad),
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

  const handleLookupDniRuc = async () => {
    setLookupLoading(true);
    try {
      const res = await lookupDniOrRuc(clienteDni, dniRucToken, docType);
      setClienteDni(res.documento);
      setClienteNombre(res.nombre);
      setClienteDireccion(res.direccion || '');
      triggerGlow('success');
      const statusSuffix =
        res.estado || res.condicion
          ? ` (${[res.estado, res.condicion].filter(Boolean).join(' · ')})`
          : '';
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado (${res.source || 'SUNAT/RENIEC'})`,
        message: `${res.nombre}${statusSuffix}${res.direccion ? ` · ${res.direccion}` : ''}`,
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

  const handleAddToCart = (prod: ProductoDoc) => {
    const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
    setCart((prev) => {
      const existing = prev.find((i) => i.cod_prod === prod.cod_prod);
      if (existing) {
        const nextQty = existing.cantidad + 1;
        return prev.map((i) =>
          i.cod_prod === prod.cod_prod ? { ...i, cantidad: nextQty } : i
        );
      }
      return [
        ...prev,
        {
          producto_id: prod.id,
          cod_prod: prod.cod_prod,
          producto: prod.producto,
          marca: prod.marca,
          modelo: prod.modelo,
          categoria: prod.categoria,
          cantidad: 1,
          precio_unitario: roundedPrice,
          costo_unitario: prod.costo_compra,
          seriales_vendidos: (prod.seriales || []).slice(0, 1),
        },
      ];
    });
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

    setSubmittingSale(true);
    try {
      const ventaItems = cartWithStock.map((i) => ({
        cod_prod: i.cod_prod,
        producto: i.producto,
        cantidad: i.cantidad,
        precio_unitario: applyRoundingRule(i.precio_unitario, roundingRule),
        costo_unitario: i.costo_unitario,
        ...(i.seriales_vendidos.length > 0 ? { seriales_vendidos: i.seriales_vendidos } : {}),
        ...(i.marca ? { marca: i.marca } : {}),
        ...(i.modelo ? { modelo: i.modelo } : {}),
        ...(i.categoria ? { categoria: i.categoria } : {}),
      }));
      const finalTotal =
        Math.round(
          ventaItems.reduce((acc, it) => acc + it.cantidad * it.precio_unitario, 0) * 100
        ) / 100;

      let createdSaleId = '';

      await runTransaction(db, async (transaction) => {
        const prodUpdates: Array<{
          prodRef: ReturnType<typeof doc>;
          newStock: number;
          nextSerials?: string[];
        }> = [];

        for (const item of cartWithStock) {
          if (!item.producto_id) {
            throw new Error(`El producto ${item.cod_prod} no existe en el catálogo activo.`);
          }
          const prodRef = doc(db, 'productos', item.producto_id);
          const snap = await transaction.get(prodRef);
          if (!snap.exists()) {
            throw new Error(`El producto ${item.cod_prod} ya no existe.`);
          }
          const data = snap.data();
          const currentStock = Number(data.stock_actual) || 0;
          if (data.estado === 'anulado') {
            throw new Error(`El producto ${item.producto} se encuentra anulado.`);
          }
          if (currentStock < item.cantidad) {
            throw new Error(
              `Stock insuficiente para "${item.producto}". Disponible: ${currentStock}, requerido: ${item.cantidad}.`
            );
          }

          let nextSerials: string[] | undefined;
          if (Array.isArray(data.seriales) && item.seriales_vendidos.length > 0) {
            const soldSet = new Set(item.seriales_vendidos);
            nextSerials = (data.seriales as string[]).filter((s) => !soldSet.has(s));
          }

          prodUpdates.push({
            prodRef,
            newStock: currentStock - item.cantidad,
            nextSerials,
          });
        }

        let cotRef = null;
        if (cotizacionOrigenId) {
          cotRef = doc(db, 'cotizaciones', cotizacionOrigenId);
          const cotSnap = await transaction.get(cotRef);
          if (cotSnap.exists() && cotSnap.data().estado !== 'pendiente') {
            throw new Error('La cotización importada ya fue facturada o anulada previamente.');
          }
        }

        for (const u of prodUpdates) {
          const payload: Record<string, unknown> = { stock_actual: u.newStock };
          if (u.nextSerials !== undefined) {
            payload.seriales = u.nextSerials;
          }
          transaction.update(u.prodRef, payload);
        }

        const txCodeClean = requiresTransactionCode ? codigoTransaccion.trim() : '';
        const newVentaRef = doc(collection(db, 'venta'));
        createdSaleId = newVentaRef.id;
        transaction.set(newVentaRef, {
          fecha: serverTimestamp(),
          usuario_id: currentUser.uid,
          cliente_tipo_doc: docType,
          cliente_dni: clienteDni.trim() || '00000000',
          cliente_nombre: clienteNombre.trim() || 'CLIENTE VARIOS',
          cliente_direccion: clienteDireccion.trim(),
          comentarios: comentarios.trim(),
          metodo_pago: metodoPago,
          ...(txCodeClean ? { codigo_transaccion: txCodeClean } : {}),
          cotizacion_origen_id: cotizacionOrigenId || null,
          cotizacion_origen_num: cotizacionOrigenNum || null,
          tipo_cambio: tipoCambio,
          items: ventaItems,
          total: finalTotal,
          estado: 'completada',
        });

        if (cotRef) {
          transaction.update(cotRef, { estado: 'facturada' });
        }
      });

      const txCodeFinal = requiresTransactionCode ? codigoTransaccion.trim() : '';
      const receiptSnapshot: VentaDoc = {
        id: createdSaleId,
        fecha: new Date(),
        usuario_id: currentUser.uid,
        cliente_tipo_doc: docType,
        cliente_dni: clienteDni.trim() || '00000000',
        cliente_nombre: clienteNombre.trim() || 'CLIENTE VARIOS',
        cliente_direccion: clienteDireccion.trim(),
        comentarios: comentarios.trim(),
        metodo_pago: metodoPago,
        codigo_transaccion: txCodeFinal || undefined,
        cotizacion_origen_id: cotizacionOrigenId || null,
        cotizacion_origen_num: cotizacionOrigenNum || null,
        tipo_cambio: tipoCambio,
        items: ventaItems,
        total: finalTotal,
        estado: 'completada',
      };

      // Automatically generate & download formal corporate PDF for client delivery
      exportSaleToPdf(receiptSnapshot, company, logos, tipoCambio);

      onNotify({
        type: 'success',
        title: 'Venta cobrada y PDF empresarial generado',
        message: `Stock descontado · ${metodoPago}${txCodeFinal ? ` (Op: ${txCodeFinal})` : ''} · ${formatPEN(finalTotal)}`,
      });

      setCart([]);
      setClienteDni('');
      setClienteNombre('');
      setClienteDireccion('');
      setComentarios('');
      setCodigoTransaccion('');
      setCotizacionOrigenId(null);
      setCotizacionOrigenNum(null);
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
    }
  };

  return (
    <div className="view-enter space-y-4">
      {/* MAIN TERMINAL WORKSPACE */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT WORKSPACE (7 cols): Compact Client Identification + Itemized Hardware Order */}
          <div className="xl:col-span-7 space-y-4">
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
                        setClienteDni(chosen.doc);
                        setClienteNombre(chosen.nombre);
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

              <div className="space-y-2.5">
                {/* Row 1: Compound DNI/RUC Lookup + Client Name */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                  <div className="md:col-span-6 flex items-stretch h-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus-within:border-[#2c2825] focus-within:bg-white transition-colors overflow-hidden">
                    <select
                      aria-label="Tipo de documento"
                      value={docType}
                      onChange={(e) => {
                        const next = e.target.value as 'DNI' | 'RUC';
                        setDocType(next);
                        setClienteDni((prev) => prev.slice(0, next === 'DNI' ? 8 : 11));
                      }}
                      className="pl-3 pr-2 bg-transparent text-xs font-bold text-[#1c1917] border-r border-neutral-200 focus:outline-none cursor-pointer shrink-0"
                    >
                      <option value="DNI">DNI</option>
                      <option value="RUC">RUC</option>
                    </select>
                    <input
                      type="text"
                      value={clienteDni}
                      onChange={(e) =>
                        setClienteDni(
                          e.target.value.replace(/\D/g, '').slice(0, docType === 'DNI' ? 8 : 11)
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLookupDniRuc();
                        }
                      }}
                      placeholder={docType === 'DNI' ? '8 dígitos' : '11 dígitos'}
                      className="flex-1 min-w-0 px-3 bg-transparent font-mono-num text-xs font-semibold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleLookupDniRuc}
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

                  <div className="md:col-span-6">
                    <input
                      type="text"
                      value={clienteNombre}
                      onChange={(e) => setClienteNombre(e.target.value)}
                      placeholder="Nombre completo o Razón Social (opc. Cliente Varios)"
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                    />
                  </div>
                </div>

                {/* Row 2: Fiscal Address + Sale Notes side-by-side */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={clienteDireccion}
                    onChange={(e) => setClienteDireccion(e.target.value)}
                    placeholder="Dirección fiscal (autocompletada con RUC/DNI)"
                    className="w-full h-9 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                  />
                  <input
                    type="text"
                    value={comentarios}
                    onChange={(e) => setComentarios(e.target.value)}
                    placeholder="Glosa / Garantía (ej. Armado y probado en tienda)"
                    className="w-full h-9 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825] transition-colors"
                  />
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
                        ? 'Sin productos agregados'
                        : `${cart.length} ${cart.length === 1 ? 'producto' : 'productos'} · ${totalUnits} unid.`}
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
                    <span>Traer Cotización</span>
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
                    <span>Buscar y Añadir Producto</span>
                  </button>
                </div>
              </div>

              {cartWithStock.length === 0 ? (
                <div className="py-16 px-6 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 text-[#2c2825] flex items-center justify-center mx-auto">
                    <PackageSearch className="w-5 h-5" />
                  </div>
                  <h4 className="font-display text-sm font-bold text-[#1c1917] mt-4">
                    Inicia una nueva venta
                  </h4>
                  <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto leading-relaxed">
                    Busca productos en tu inventario por código, marca o categoría, o carga una cotización ya emitida.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={openProductPicker}
                      className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Buscar y Añadir Producto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuoteModalOpen(true)}
                      className="h-10 px-4 rounded-full bg-white hover:bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Ver Cotizaciones</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  {/* Clean Table Header */}
                  <div className="hidden sm:grid sm:grid-cols-12 gap-3 px-5 py-2.5 bg-[#f9f8f6] border-b border-neutral-100 text-[11px] font-semibold text-neutral-500">
                    <div className="col-span-6">Producto</div>
                    <div className="col-span-3 text-center">Cantidad</div>
                    <div className="col-span-3 text-right">Subtotal</div>
                  </div>

                  {/* Clean Hairline-Divided Line Items */}
                  <div className="divide-y divide-neutral-100 max-h-[460px] overflow-y-auto">
                    {cartWithStock.map((item) => (
                      <div
                        key={item.cod_prod}
                        className={`px-5 py-3.5 transition-colors ${
                          item.missingStock ? 'bg-red-50/55' : 'hover:bg-[#f9f8f6]/75'
                        }`}
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                          {/* Item Info */}
                          <div className="sm:col-span-6 min-w-0">
                            <p className="text-[13px] font-bold text-[#1c1917] leading-snug truncate">
                              {item.producto}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500 font-mono-num">
                              <span>{item.cod_prod}</span>
                              {item.marca && (
                                <>
                                  <span className="text-neutral-300" aria-hidden="true">·</span>
                                  <span className="font-sans">{item.marca}</span>
                                </>
                              )}
                              <span className="text-neutral-300" aria-hidden="true">·</span>
                              <span>{formatPEN(item.precio_unitario)} c/u</span>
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
                            </div>

                            {item.missingStock && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-red-700">
                                <span className="inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  Supera el stock disponible ({item.liveStock})
                                </span>
                                {onRestockProduct && productByCode.get(item.cod_prod) && (
                                  <button
                                    type="button"
                                    onClick={() => onRestockProduct(productByCode.get(item.cod_prod)!)}
                                    className="underline text-[#1c1917] hover:text-emerald-700 cursor-pointer"
                                  >
                                    Ingresar Stock en Kardex →
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Quantity Stepper */}
                          <div className="sm:col-span-3 flex items-center sm:justify-center">
                            <div className="inline-flex items-center bg-[#f7f6f4] border border-neutral-200 rounded-full p-0.5">
                              <button
                                type="button"
                                aria-label={`Reducir cantidad de ${item.producto}`}
                                onClick={() => handleChangeQty(item.cod_prod, -1)}
                                className="w-7 h-7 rounded-full hover:bg-white text-neutral-600 hover:text-[#1c1917] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-8 text-center font-mono-num text-xs font-bold text-[#1c1917]">
                                {item.cantidad}
                              </span>
                              <button
                                type="button"
                                aria-label={`Aumentar cantidad de ${item.producto}`}
                                onClick={() => handleChangeQty(item.cod_prod, 1)}
                                className="w-7 h-7 rounded-full hover:bg-white text-neutral-600 hover:text-[#1c1917] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          {/* Subtotal + Remove */}
                          <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2.5">
                            <div className="sm:text-right">
                              <p className="font-mono-num text-[13px] font-extrabold text-[#1c1917]">
                                {formatPEN(item.cantidad * item.precio_unitario)}
                              </p>
                              <p className="font-mono-num text-[11px] text-emerald-700 font-medium">
                                {formatUSD(item.cantidad * item.precio_unitario, tipoCambio)}
                              </p>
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

                        {/* Factory Serial Number Picker */}
                        {item.availableSerials.length > 0 && (
                          <div className="mt-2.5 pt-2.5 border-t border-neutral-100 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-neutral-500 inline-flex items-center gap-1 mr-1">
                              <Hash className="w-3 h-3 text-emerald-600" />
                              S/N ({item.seriales_vendidos.length}/{item.cantidad}):
                            </span>
                            {item.availableSerials.slice(0, 12).map((sn) => {
                              const picked = item.seriales_vendidos.includes(sn);
                              return (
                                <button
                                  key={sn}
                                  type="button"
                                  onClick={() =>
                                    handleToggleSerial(item.cod_prod, sn, item.cantidad)
                                  }
                                  className={`px-2 py-0.5 rounded-md font-mono-num text-[10px] font-semibold border transition-colors cursor-pointer ${
                                    picked
                                      ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                      : 'bg-white border-neutral-200 text-neutral-600 hover:border-[#2c2825]'
                                  }`}
                                >
                                  {sn}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT WORKSPACE (5 cols): Payflow Signature Checkout Terminal */}
          <aside className="xl:col-span-5 xl:sticky xl:top-0 bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-xs space-y-5">
            {/* Clean Light Total a Cobrar Card */}
            <div className="rounded-[22px] p-5 bg-[#faf9f7] border border-neutral-200/90 text-[#1c1917]">
              <div className="flex items-center justify-between gap-2 text-xs text-neutral-500">
                <span className="font-semibold text-neutral-700">Total a Cobrar</span>
                <span className="font-mono-num text-[11px] font-medium text-neutral-500">
                  {cart.length} {cart.length === 1 ? 'ítem' : 'ítems'} · {totalUnits} unid.
                </span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between gap-3 flex-wrap">
                <div className="font-display text-3xl sm:text-[34px] font-extrabold font-mono-num tracking-tight leading-none text-[#1c1917]">
                  {totalPenInt}
                  <span className="text-neutral-400">.{totalPenDec}</span>
                </div>
                <span className="font-mono-num text-xs font-bold text-neutral-700 bg-white border border-neutral-200/90 px-2.5 py-1 rounded-full">
                  ≈ {formatUSD(cartTotal, tipoCambio)} USD
                </span>
              </div>

              <div className="mt-4 pt-3.5 border-t border-neutral-200/80 grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <span className="block text-neutral-500">Op. Gravada</span>
                  <span className="font-mono-num font-bold text-[#1c1917] mt-0.5 block">
                    {formatPEN(cartOpGravada)}
                  </span>
                </div>
                <div>
                  <span className="block text-neutral-500">IGV (18%)</span>
                  <span className="font-mono-num font-bold text-[#1c1917] mt-0.5 block">
                    {formatPEN(cartIgv)}
                  </span>
                </div>
                <div className="text-right">
                  <span className="block text-neutral-500">T.C. Venta</span>
                  <span className="font-mono-num font-bold text-[#1c1917] mt-0.5 block">
                    S/ {tipoCambio.toFixed(3)}
                  </span>
                </div>
              </div>
            </div>

            {/* Payment Method Selector */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1c1917]">Método de Pago</span>
                <span className="text-[11px] text-neutral-500">{metodoPago}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PAYMENT_METHODS.map((m) => {
                  const active = metodoPago === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMetodoPago(m)}
                      className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#2c2825] border-[#2c2825] text-white shadow-2xs'
                          : 'bg-[#f7f6f4] border-neutral-200/80 text-neutral-700 hover:border-neutral-400 hover:bg-white'
                      }`}
                    >
                      {getPaymentIcon(m)}
                      <span>{m}</span>
                    </button>
                  );
                })}
              </div>

              {/* Transaction Code Input for any non-Cash payment method (Yape, Plin, Transferencia, Tarjeta) */}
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

            {/* Validation Warning Banner */}
            {hasStockConflict && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-center gap-2 text-xs text-red-700 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Ajusta los ítems con stock insuficiente antes de cobrar.</span>
              </div>
            )}

            {/* Primary Checkout Action */}
            <button
              type="button"
              disabled={submittingSale || cart.length === 0 || hasStockConflict}
              onClick={handleConfirmSale}
              className="w-full h-12 rounded-full bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white text-xs sm:text-[13px] font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
            >
              {submittingSale ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Procesando cobro...</span>
                </>
              ) : (
                <>
                  <ShoppingCart className="w-4 h-4" />
                  <span>
                    Confirmar y Cobrar
                    {cartTotal > 0 ? ` · ${formatPEN(cartTotal)}` : ''}
                  </span>
                </>
              )}
            </button>
          </aside>
        </div>

      {/* Modal: Buscar y Añadir Producto (Full Detail Table: Código, Nombre, Modelo, Costo, PV Soles, PV Dólares, Stock) */}
      {productPickerOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setProductPickerOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-6xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                    Buscar y Añadir Producto
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {activeProducts.length} resultados disponibles · TC activo: S/ {tipoCambio.toFixed(3)} · Stock crítico ≤ 2 resaltado
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(false)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 py-3 border-b border-neutral-100 bg-[#f9f8f6] shrink-0">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="Buscar por código, nombre, marca, modelo o categoría..."
                      autoFocus
                      className="w-full h-9 pl-9 pr-3.5 rounded-full bg-white border border-neutral-200 text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <select
                    value={pickerCategory}
                    onChange={(e) => setPickerCategory(e.target.value)}
                    className="h-9 px-3 rounded-full bg-white border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                  >
                    <option value="ALL">Todas las categorías</option>
                    {HARDWARE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setOnlyInStock((prev) => !prev)}
                    className={`h-9 px-3 rounded-full border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      onlyInStock
                        ? 'bg-[#2c2825] border-[#2c2825] text-white'
                        : 'bg-white border-neutral-200 text-neutral-600 hover:border-neutral-400'
                    }`}
                  >
                    Con stock
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-auto">
                {activeProducts.length === 0 ? (
                  <div className="py-14 px-6 text-center text-xs text-neutral-500">
                    No se encontraron productos que coincidan con tu búsqueda.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-[#f9f8f6] border-b border-neutral-200/80 text-[11px] font-semibold text-neutral-500">
                      <tr>
                        <th className="py-2.5 pl-6 pr-3 whitespace-nowrap">Código</th>
                        <th className="py-2.5 pr-3">Nombre</th>
                        <th className="py-2.5 pr-3 whitespace-nowrap">Modelo / Marca</th>
                        <th className="py-2.5 pr-3 text-right whitespace-nowrap">Costo S/</th>
                        <th className="py-2.5 pr-3 text-right whitespace-nowrap">Costo USD</th>
                        <th className="py-2.5 pr-3 text-right whitespace-nowrap">PV Soles</th>
                        <th className="py-2.5 pr-3 text-right whitespace-nowrap">PV Dólares</th>
                        <th className="py-2.5 pr-3 text-center whitespace-nowrap">Stock</th>
                        <th className="py-2.5 pl-2 pr-6 text-right whitespace-nowrap">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {activeProducts.map((prod) => {
                        const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
                        const outOfStock = Number(prod.stock_actual) <= 0;
                        const criticalStock = !outOfStock && Number(prod.stock_actual) <= 2;
                        const inCartQty = cartQtyByCode.get(prod.cod_prod) || 0;
                        return (
                          <tr
                            key={prod.id}
                            className={`transition-colors ${
                              outOfStock
                                ? 'opacity-50 bg-neutral-50/60'
                                : inCartQty > 0
                                ? 'bg-emerald-50/40'
                                : 'hover:bg-[#f9f8f6]'
                            }`}
                          >
                            <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                              <p className="font-mono-num font-bold text-[#1c1917]">{prod.cod_prod}</p>
                              <p className="text-[10px] text-neutral-400">{prod.categoria || 'Otros'}</p>
                            </td>
                            <td className="py-3 pr-3 max-w-[230px]">
                              <p className="font-bold text-[#1c1917] line-clamp-2 leading-snug">
                                {prod.producto}
                              </p>
                              {prod.seriales && prod.seriales.length > 0 && (
                                <span className="text-[10px] font-mono-num text-emerald-700 font-semibold">
                                  {prod.seriales.length} S/N disponibles
                                </span>
                              )}
                            </td>
                            <td className="py-3 pr-3 whitespace-nowrap">
                              <p className="font-semibold text-[#1c1917]">
                                {prod.modelo || '—'}
                              </p>
                              <p className="text-[10px] text-neutral-400">
                                {prod.marca || 'Sin marca'}
                              </p>
                            </td>
                            <td className="py-3 pr-3 text-right font-mono-num text-neutral-600 whitespace-nowrap">
                              {formatPEN(prod.costo_compra)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono-num text-neutral-500 whitespace-nowrap">
                              {formatUSD(prod.costo_compra, tipoCambio)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono-num font-extrabold text-[#1c1917] whitespace-nowrap">
                              {formatPEN(roundedPrice)}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono-num font-bold text-emerald-700 whitespace-nowrap">
                              {formatUSD(roundedPrice, tipoCambio)}
                            </td>
                            <td className="py-3 pr-3 text-center whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-mono-num text-[11px] font-bold ${
                                  outOfStock
                                    ? 'bg-red-50 text-red-600'
                                    : criticalStock
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {criticalStock && <AlertTriangle className="w-3 h-3" />}
                                {prod.stock_actual}
                              </span>
                            </td>
                            <td className="py-3 pl-2 pr-6 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setDetailProduct(prod)}
                                  title="Ver detalle técnico y series"
                                  className="w-8 h-8 rounded-full bg-white border border-neutral-200 hover:border-[#2c2825] text-neutral-600 hover:text-[#1c1917] flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>

                                {inCartQty > 0 ? (
                                  <div className="inline-flex items-center bg-[#2c2825] text-white rounded-full p-0.5 h-8">
                                    <button
                                      type="button"
                                      aria-label={`Restar ${prod.producto}`}
                                      onClick={() => handleChangeQty(prod.cod_prod, -1)}
                                      className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="w-5 text-center font-mono-num text-xs font-bold">
                                      {inCartQty}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Sumar ${prod.producto}`}
                                      disabled={outOfStock}
                                      onClick={() => handleAddToCart(prod)}
                                      className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={outOfStock}
                                    onClick={() => handleAddToCart(prod)}
                                    className="h-8 px-3 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                                  >
                                    <Plus className="w-3 h-3" />
                                    <span>Añadir</span>
                                  </button>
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

              <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-3.5 border-t border-neutral-100 bg-white">
                <p className="text-xs text-neutral-500">
                  En venta:{' '}
                  <strong className="font-mono-num text-[#1c1917]">{totalUnits} unid.</strong> ·{' '}
                  <strong className="font-mono-num text-emerald-700">{formatPEN(cartTotal)}</strong>
                </p>
                <button
                  type="button"
                  onClick={() => setProductPickerOpen(false)}
                  className="h-9 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Detalle Técnico de Producto */}
      {detailProduct &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setDetailProduct(null);
            }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-lg mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-[#2c2825] text-emerald-300 flex items-center justify-center shrink-0">
                    <Cpu className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-mono-num text-[11px] font-semibold text-neutral-500">
                      {detailProduct.cod_prod} · {detailProduct.categoria || 'Hardware'}
                    </p>
                    <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                      {detailProduct.producto}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailProduct(null)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 py-3 border-y border-neutral-100 text-xs">
                <div>
                  <p className="text-[11px] text-neutral-400">Marca</p>
                  <p className="font-bold text-[#1c1917] mt-0.5">{detailProduct.marca || 'Genérico'}</p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-400">Modelo</p>
                  <p className="font-bold text-[#1c1917] mt-0.5">{detailProduct.modelo || '—'}</p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-400">Stock Actual</p>
                  <p className="font-mono-num font-bold text-[#1c1917] mt-0.5">
                    {detailProduct.stock_actual} unid.
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-400">Precio Costo (S/ · USD)</p>
                  <p className="font-mono-num font-bold text-neutral-700 mt-0.5">
                    {formatPEN(detailProduct.costo_compra)}
                  </p>
                  <p className="font-mono-num text-[10px] text-neutral-500">
                    {formatUSD(detailProduct.costo_compra, tipoCambio)} USD
                  </p>
                </div>
                <div className="sm:col-span-2 sm:text-right">
                  <p className="text-[11px] text-neutral-400">Precio Venta (S/ · USD)</p>
                  <p className="font-mono-num font-extrabold text-[#1c1917] mt-0.5">
                    {formatPEN(detailProduct.precio_venta)}
                  </p>
                  <p className="font-mono-num text-[11px] font-bold text-emerald-700">
                    {formatUSD(detailProduct.precio_venta, tipoCambio)} USD
                  </p>
                </div>
              </div>

              {detailProduct.proveedor && (
                <p className="text-xs text-neutral-600">
                  <strong className="text-[#1c1917]">Trazabilidad:</strong> {detailProduct.proveedor}
                  {detailProduct.tipo_comprobante ? ` · ${detailProduct.tipo_comprobante}` : ''}
                  {detailProduct.serie_comprobante ? ` ${detailProduct.serie_comprobante}` : ''}
                </p>
              )}

              {detailProduct.seriales && detailProduct.seriales.length > 0 && (
                <div>
                  <p className="text-xs font-bold text-[#1c1917] mb-1.5">
                    Números de Serie en Almacén ({detailProduct.seriales.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-3 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80">
                    {detailProduct.seriales.map((sn) => (
                      <span
                        key={sn}
                        className="px-2 py-0.5 rounded-md bg-white border border-neutral-200 font-mono-num text-[11px] font-semibold text-[#1c1917]"
                      >
                        {sn}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDetailProduct(null)}
                  className="h-9 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  disabled={detailProduct.stock_actual <= 0}
                  onClick={() => {
                    handleAddToCart(detailProduct);
                    setDetailProduct(null);
                  }}
                  className="h-9 px-5 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Añadir a la Venta</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Lista de Cotizaciones Creadas para Realizar Venta */}
      {quoteModalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setQuoteModalOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-2xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    Cotizaciones Creadas
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Elige una cotización pendiente para cargarla al POS y realizar la venta.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuoteModalOpen(false)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-6 py-3 border-b border-neutral-100 bg-[#f9f8f6] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={quoteSearch}
                    onChange={(e) => setQuoteSearch(e.target.value)}
                    placeholder="Buscar por número, cliente o documento..."
                    className="w-full h-9 pl-9 pr-3.5 rounded-full bg-white border border-neutral-200 text-xs focus:outline-none focus:border-[#2c2825]"
                  />
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-neutral-200/70 rounded-full self-start sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('pendiente')}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all whitespace-nowrap ${
                      quoteFilter === 'pendiente'
                        ? 'bg-white text-[#1c1917] shadow-2xs'
                        : 'text-neutral-600 hover:text-[#1c1917]'
                    }`}
                  >
                    Pendientes ({pendingQuotes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuoteFilter('todas')}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all whitespace-nowrap ${
                      quoteFilter === 'todas'
                        ? 'bg-white text-[#1c1917] shadow-2xs'
                        : 'text-neutral-600 hover:text-[#1c1917]'
                    }`}
                  >
                    Todas ({cotizaciones.length})
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto flex-1 min-h-0 divide-y divide-neutral-100">
                {filteredModalQuotes.length === 0 ? (
                  <div className="py-14 px-6 text-center text-xs text-neutral-500">
                    {quoteFilter === 'pendiente'
                      ? 'No hay cotizaciones pendientes disponibles.'
                      : 'No se encontraron cotizaciones creadas.'}
                  </div>
                ) : (
                  filteredModalQuotes.map((cot) => {
                    const isPending = cot.estado === 'pendiente';
                    return (
                      <div
                        key={cot.id}
                        className={`px-6 py-4 transition-colors flex items-center justify-between gap-4 ${
                          isPending ? 'hover:bg-[#f9f8f6]' : 'opacity-55 bg-neutral-50/50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-mono-num font-bold text-[#1c1917]">
                              {cot.numero_cotizacion}
                            </span>
                            <span className="text-neutral-300" aria-hidden="true">·</span>
                            <span
                              className={`font-semibold capitalize ${
                                cot.estado === 'pendiente'
                                  ? 'text-amber-700'
                                  : cot.estado === 'facturada'
                                  ? 'text-emerald-700'
                                  : 'text-red-600'
                              }`}
                            >
                              {cot.estado}
                            </span>
                            <span className="text-neutral-300" aria-hidden="true">·</span>
                            <span className="font-mono-num text-neutral-400">
                              {formatDateTime(cot.fecha)}
                            </span>
                          </div>
                          <p className="text-[13px] font-bold text-[#1c1917] mt-1 truncate">
                            {cot.cliente_nombre}
                          </p>
                          <p className="text-[11px] text-neutral-500 font-mono-num">
                            Doc: {cot.cliente_doc} · {cot.items?.length || 0} productos
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <p className="font-mono-num text-sm font-extrabold text-[#1c1917]">
                              {formatPEN(cot.total)}
                            </p>
                            <p className="font-mono-num text-[11px] text-emerald-700">
                              {formatUSD(cot.total, tipoCambio)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={!isPending}
                            onClick={() => applyImportedQuote(cot)}
                            className="h-9 px-3.5 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                          >
                            <span>
                              {isPending
                                ? 'Vender'
                                : cot.estado === 'facturada'
                                ? 'Facturada'
                                : 'Anulada'}
                            </span>
                            {isPending && <ArrowRight className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Comprobante de Venta (Enlarged, Classic Everyday Neutral Styling, Native Printer Dialog) */}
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
