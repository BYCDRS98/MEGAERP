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
} from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  HARDWARE_CATEGORIES,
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
  formatPEN,
  formatUSD,
  lookupDniOrRuc,
  parseExpressPasteText,
} from '../lib/utils';
import {
  exportExpressQuoteToPdf,
  exportExpressQuoteToPng,
} from '../lib/exporters';

interface CotizacionesViewProps {
  cotizaciones: CotizacionDoc[];
  ventas: VentaDoc[];
  productos: ProductoDoc[];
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
}) => {
  const [subTab, setSubTab] = useState<'new' | 'express'>('new');

  // Classical POS-style Quotation Form State
  const [docType, setDocType] = useState<'DNI' | 'RUC'>('DNI');
  const [clienteDoc, setClienteDoc] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteDireccion, setClienteDireccion] = useState('');
  const [comentarios, setComentarios] = useState('');
  const [moneda, setMoneda] = useState<'PEN' | 'USD'>('PEN');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [glowState, setGlowState] = useState<'idle' | 'success' | 'error'>('idle');
  const [prodSearch, setProdSearch] = useState('');
  const [pickerCategory, setPickerCategory] = useState<string>('ALL');
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [items, setItems] = useState<CotizacionItem[]>([]);
  const [saving, setSaving] = useState(false);

  // Express Quote (Pegado Rápido) State
  const [expressRaw, setExpressRaw] = useState('');
  const [expressTipo, setExpressTipo] = useState<'PC / Componentes' | 'Laptop / Equipo'>('PC / Componentes');
  const [expressCliente, setExpressCliente] = useState('');
  const [expressTelefono, setExpressTelefono] = useState('');
  const [mostrarFotoCase, setMostrarFotoCase] = useState(true);
  const [customCaseImage, setCustomCaseImage] = useState('');
  const [expressLines, setExpressLines] = useState<ExpressQuoteLine[]>([]);
  const [expressTotalOverride, setExpressTotalOverride] = useState('');
  const [exportingPng, setExportingPng] = useState(false);
  const [savingExpress, setSavingExpress] = useState(false);

  const productByCode = useMemo(() => {
    const map = new Map<string, ProductoDoc>();
    for (const p of productos) map.set(p.cod_prod, p);
    return map;
  }, [productos]);

  // Frequent clients derived from Ventas + Cotizaciones
  const frequentClients = useMemo(() => {
    const map = new Map<
      string,
      { doc: string; tipo: 'DNI' | 'RUC'; nombre: string; direccion: string; count: number }
    >();
    const addRecord = (docNum: string, nombre: string, direccion = '') => {
      const cleanDoc = (docNum || '').replace(/\D/g, '');
      const cleanName = (nombre || '').trim();
      if (!cleanName || cleanName.toUpperCase() === 'CLIENTE VARIOS') return;
      const key = cleanDoc.length >= 8 ? cleanDoc : cleanName.toUpperCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.direccion && direccion) existing.direccion = direccion;
      } else {
        map.set(key, {
          doc: cleanDoc,
          tipo: cleanDoc.length === 11 ? 'RUC' : 'DNI',
          nombre: cleanName,
          direccion: direccion || '',
          count: 1,
        });
      }
    };
    for (const v of ventas) addRecord(v.cliente_dni, v.cliente_nombre, v.cliente_direccion);
    for (const c of cotizaciones) addRecord(c.cliente_doc, c.cliente_nombre, c.cliente_direccion);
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
      }),
    [productos, prodSearch, pickerCategory, onlyInStock]
  );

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

  const whatsappUrl = useMemo(() => {
    const phone = expressTelefono.replace(/\D/g, '');
    const fullPhone = phone.length === 9 ? `51${phone}` : phone;
    const linesText: string[] = [
      `Hola ${expressCliente.trim() || 'estimado(a)'}, le enviamos su cotización de *${expressTipo}* preparada por *${company.nombre}*:`,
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
      linesText.push('*REGALOS INCLUIDOS:*');
      expressGroups.regalos.forEach((l) => linesText.push(`• (${l.cantidad}) ${l.descripcion}`));
      linesText.push('');
    }
    linesText.push(`*TOTAL:* ${formatPEN(expressComputedTotal)} (≈ ${formatUSD(expressComputedTotal, tipoCambio)} USD)`);
    linesText.push(`TC Ref: S/ ${tipoCambio.toFixed(3)} · Garantía y soporte técnico oficial.`);

    const encoded = encodeURIComponent(linesText.join('\n'));
    return fullPhone ? `https://wa.me/${fullPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }, [expressTelefono, expressCliente, expressTipo, company.nombre, expressGroups, expressComputedTotal, tipoCambio]);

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
      const res = await lookupDniOrRuc(clienteDoc, dniRucToken, docType);
      setClienteDoc(res.documento);
      setClienteNombre(res.nombre);
      setClienteDireccion(res.direccion || '');
      triggerGlow('success');
      const statusBadge = [res.estado, res.condicion].filter(Boolean).join(' · ');
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado (${res.source || 'RENIEC/SUNAT'})`,
        message: `${res.nombre}${statusBadge ? ` · ${statusBadge}` : ''}${
          res.direccion ? ` — ${res.direccion}` : ''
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

  const handleAddProduct = (prod: ProductoDoc) => {
    const roundedPrice = applyRoundingRule(prod.precio_venta, roundingRule);
    setItems((prev) => {
      const existing = prev.find((i) => i.cod_prod === prod.cod_prod);
      if (existing) {
        return prev.map((i) =>
          i.cod_prod === prod.cod_prod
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
          producto_id: prod.id,
          cod_prod: prod.cod_prod,
          producto: prod.producto,
          marca: prod.marca,
          modelo: prod.modelo,
          categoria: prod.categoria,
          cantidad: 1,
          precio_unitario: roundedPrice,
          costo_unitario: prod.costo_compra,
          subtotal: roundedPrice,
        },
      ];
    });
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
            }
          : i
      )
    );
  };

  const handleUpdatePrice = (cod: string, pricePEN: number) => {
    const safePrice = Math.max(0, pricePEN);
    setItems((prev) =>
      prev.map((i) =>
        i.cod_prod === cod
          ? {
              ...i,
              precio_unitario: safePrice,
              subtotal: Math.round(i.cantidad * safePrice * 100) / 100,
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
      const nextNum = `COT-${String(cotizaciones.length + 1).padStart(5, '0')}`;
      const cleanItems = items.map((i) => {
        const pu = applyRoundingRule(i.precio_unitario, roundingRule);
        return {
          cod_prod: i.cod_prod,
          producto: i.producto,
          cantidad: i.cantidad,
          precio_unitario: pu,
          costo_unitario: i.costo_unitario,
          subtotal: Math.round(i.cantidad * pu * 100) / 100,
        };
      });
      const finalTotal = Math.round(cleanItems.reduce((a, b) => a + b.subtotal, 0) * 100) / 100;

      const docPayload = {
        numero_cotizacion: nextNum,
        fecha: serverTimestamp(),
        usuario_id: currentUser.uid,
        cliente_tipo_doc: docType,
        cliente_doc: clienteDoc.trim() || '00000000',
        cliente_nombre: clienteNombre.trim(),
        cliente_direccion: clienteDireccion.trim(),
        comentarios: comentarios.trim(),
        moneda,
        tipo_cambio: tipoCambio,
        items: cleanItems,
        total: finalTotal,
        estado: 'pendiente' as const,
      };

      const docRef = await addDoc(collection(db, 'cotizaciones'), docPayload);

      setClienteDoc('');
      setClienteNombre('');
      setClienteDireccion('');
      setComentarios('');
      setItems([]);

      if (sendToPosAfter) {
        onNotify({
          type: 'success',
          title: `${nextNum} guardada y enviada al POS`,
          message: `Lista para facturación por ${formatPEN(finalTotal)}.`,
        });
        onImportToPos({
          id: docRef.id,
          ...docPayload,
          fecha: new Date(),
        });
      } else {
        onNotify({
          type: 'success',
          title: `Cotización ${nextNum} emitida`,
          message: `Guardada en Kardex & Stock -> Historial de Cotizaciones por ${formatPEN(finalTotal)}.`,
        });
      }
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al emitir cotización',
        message: err instanceof Error ? err.message : 'Verifica Firestore.',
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
          cod_prod: matched?.cod_prod || `EXP-${String(idx + 1).padStart(3, '0')}`,
          producto: line.descripcion,
          cantidad: line.cantidad,
          precio_unitario: unitPrice,
          costo_unitario: matched?.costo_compra || 0,
          subtotal: Math.round(line.cantidad * unitPrice * 100) / 100,
        };
      });

      await addDoc(collection(db, 'cotizaciones'), {
        numero_cotizacion: nextNum,
        fecha: serverTimestamp(),
        usuario_id: currentUser.uid,
        cliente_tipo_doc: 'DNI',
        cliente_doc: '00000000',
        cliente_nombre: expressCliente.trim() || 'CLIENTE EXPRESS',
        cliente_direccion: expressTelefono.trim() ? `WhatsApp: ${expressTelefono.trim()}` : '',
        comentarios: `Cotizador Express (${expressTipo})`,
        moneda: 'PEN',
        tipo_cambio: tipoCambio,
        items: mappedItems,
        total: Math.round(expressComputedTotal * 100) / 100,
        estado: 'pendiente',
      });

      onNotify({
        type: 'success',
        title: `${nextNum} guardada en el ERP`,
        message: 'Disponible en Kardex & Stock -> Historial de Cotizaciones y lista para traer a Nueva Venta.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al guardar cotización express',
        message: err instanceof Error ? err.message : 'Verifica Firestore.',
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
          clienteNombre: expressCliente,
          clienteTelefono: expressTelefono,
          mostrarFotoCase,
          customCaseImage: customCaseImage || undefined,
          lines: expressLines,
          totalPEN: expressComputedTotal,
        },
        company,
        logos,
        tipoCambio
      );
      onNotify({ type: 'success', title: 'Tarjeta PNG descargada' });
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
        clienteNombre: expressCliente,
        clienteTelefono: expressTelefono,
        mostrarFotoCase,
        customCaseImage: customCaseImage || undefined,
        lines: expressLines,
        totalPEN: expressComputedTotal,
      },
      company,
      logos,
      tipoCambio
    );
    onNotify({ type: 'success', title: 'Cotización Express PDF descargada' });
  };

  return (
    <div className="view-enter space-y-5">
      {/* Top 2-Way Switcher: Nueva Cotización | Cotizador Express (Historial lives in Kardex & Stock) */}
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
          <span className="text-xs text-neutral-500">
            Historial ({cotizaciones.length}) en <strong className="text-[#1c1917]">Kardex & Stock</strong>
          </span>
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
                    setClienteDireccion(chosen.direccion);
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
              <div className="md:col-span-4 flex gap-2">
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
                  onChange={(e) =>
                    setClienteDoc(
                      e.target.value.replace(/\D/g, '').slice(0, docType === 'DNI' ? 8 : 11)
                    )
                  }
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
              <div className="md:col-span-4">
                <input
                  type="text"
                  value={clienteDireccion}
                  onChange={(e) => setClienteDireccion(e.target.value)}
                  placeholder="Dirección Fiscal"
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="md:col-span-12">
                <input
                  type="text"
                  value={comentarios}
                  onChange={(e) => setComentarios(e.target.value)}
                  placeholder="Comentarios / Condiciones comerciales (ej. Validez 7 días, incluye ensamblaje y pruebas de estrés)"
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
                  <div className="w-12 h-12 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 text-[#2c2825] flex items-center justify-center mx-auto">
                    <PackageSearch className="w-5 h-5" />
                  </div>
                  <h4 className="font-display text-sm font-bold text-[#1c1917] mt-4">
                    Agrega productos a tu cotización
                  </h4>
                  <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
                    Abre el buscador para revisar modelo, costo, precios en soles/dólares y existencias en vivo.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setProdSearch('');
                      setPickerCategory('ALL');
                      setProductPickerOpen(true);
                    }}
                    className="mt-4 h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Buscar y Añadir Producto</span>
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[440px] overflow-y-auto px-5 py-3">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-neutral-100 text-[11px] text-neutral-400">
                        <th className="pb-2.5">Producto</th>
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
                        const liveStock = liveProd ? Number(liveProd.stock_actual) : null;
                        const stockExceeds = liveStock !== null && it.cantidad > liveStock;
                        return (
                          <tr key={it.cod_prod}>
                            <td className="py-3 pr-2">
                              <p className="font-semibold text-[#1c1917] line-clamp-1">{it.producto}</p>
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
                              <input
                                type="number"
                                min="0.01"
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
                            </td>
                            <td className="py-3 text-right font-mono-num font-bold text-[#1c1917] whitespace-nowrap">
                              {moneda === 'USD'
                                ? formatUSD(it.subtotal, tipoCambio)
                                : formatPEN(it.subtotal)}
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

            <aside className="xl:col-span-5 xl:sticky xl:top-0 bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-100">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Resumen de Cotización
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    {items.length} {items.length === 1 ? 'ítem' : 'ítems'} · TC S/ {tipoCambio.toFixed(3)}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-[#f7f6f4] border border-neutral-200/80 text-[11px] font-mono-num font-semibold text-neutral-700">
                  {moneda === 'USD' ? 'USD ($)' : 'PEN (S/)'}
                </span>
              </div>

              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-4 space-y-3">
                <div className="flex items-baseline justify-between gap-2 flex-wrap">
                  <div>
                    <p className="text-[11px] font-medium text-neutral-500">Total Proforma (Inc. IGV)</p>
                    <p className="font-display text-3xl font-extrabold text-[#1c1917] font-mono-num leading-tight mt-0.5">
                      {formatPEN(totalQuote)}
                    </p>
                  </div>
                  <p className="text-xs font-mono-num text-emerald-700 font-bold">
                    ≈ {formatUSD(totalQuote, tipoCambio)} USD
                  </p>
                </div>

                <div className="pt-3 border-t border-neutral-200/80 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="block text-[11px] text-neutral-500">Op. Gravada</span>
                    <span className="font-mono-num font-bold text-[#1c1917]">
                      {formatPEN(totalQuote / 1.18)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[11px] text-neutral-500">IGV (18%)</span>
                    <span className="font-mono-num font-bold text-[#1c1917]">
                      {formatPEN(totalQuote - totalQuote / 1.18)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={saving || items.length === 0}
                  onClick={() => handleSaveQuotation(true)}
                  className="w-full h-11 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40 shadow-2xs"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>Guardar y Pasar a Nueva Venta</span>
                </button>
                <button
                  type="button"
                  disabled={saving || items.length === 0}
                  onClick={() => handleSaveQuotation(false)}
                  className="w-full h-10 px-5 rounded-full bg-white hover:bg-[#f7f6f4] border border-neutral-300 text-[#1c1917] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                  <span>Guardar como Proforma Pendiente</span>
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* Modal: Buscar y Añadir Producto para Cotización (Full Detail Table matching Nueva Venta) */}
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
                    Buscar y Añadir Producto a Cotización
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {activeProducts.length} productos disponibles · TC activo: S/ {tipoCambio.toFixed(3)}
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
                    Solo con stock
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
                        const inQuoteQty = quoteQtyByCode.get(prod.cod_prod) || 0;
                        return (
                          <tr
                            key={prod.id}
                            className={`transition-colors ${
                              inQuoteQty > 0 ? 'bg-emerald-50/40' : 'hover:bg-[#f9f8f6]'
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
                            </td>
                            <td className="py-3 pr-3 whitespace-nowrap">
                              <p className="font-semibold text-[#1c1917]">{prod.modelo || '—'}</p>
                              <p className="text-[10px] text-neutral-400">{prod.marca || 'Sin marca'}</p>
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
                              {inQuoteQty > 0 ? (
                                <div className="inline-flex items-center bg-[#2c2825] text-white rounded-full p-0.5 h-8">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateQty(prod.cod_prod, inQuoteQty - 1)}
                                    className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-5 text-center font-mono-num text-xs font-bold">
                                    {inQuoteQty}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleAddProduct(prod)}
                                    className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddProduct(prod)}
                                  className="h-8 px-3 rounded-full bg-[#2c2825] hover:bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Añadir</span>
                                </button>
                              )}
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
                  En proforma:{' '}
                  <strong className="font-mono-num text-[#1c1917]">{items.length} ítems</strong> ·{' '}
                  <strong className="font-mono-num text-emerald-700">{formatPEN(totalQuote)}</strong>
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
                <button
                  type="button"
                  onClick={() => {
                    setExpressRaw(SAMPLE_ERP_PASTE);
                    handleParseExpress(SAMPLE_ERP_PASTE);
                  }}
                  className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs sm:text-sm font-bold cursor-pointer transition-colors"
                >
                  Cargar ejemplo
                </button>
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

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Cliente
                  </label>
                  <input
                    type="text"
                    value={expressCliente}
                    onChange={(e) => setExpressCliente(e.target.value)}
                    placeholder="Nombre del cliente"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs sm:text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825] transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Celular WhatsApp (Perú)
                  </label>
                  <input
                    type="tel"
                    value={expressTelefono}
                    onChange={(e) => setExpressTelefono(e.target.value.replace(/[^\d+]/g, ''))}
                    placeholder="987654321"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs sm:text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825] transition-colors"
                  />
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

              {/* Client Strip */}
              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 px-4 py-2.5 flex items-center justify-between text-xs">
                <span className="text-neutral-500">Preparada para:</span>
                <span className="font-bold text-[#1c1917] truncate ml-2">
                  {expressCliente.trim() || 'CLIENTE ESPECIAL'}
                </span>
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

                {/* Optional Case Preview Graphic (Subtle Neutral Warm Palette) */}
                {mostrarFotoCase && (
                  <div className="sm:col-span-4 rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3 flex flex-col items-center justify-center">
                    {customCaseImage ? (
                      <img
                        src={customCaseImage}
                        alt="Case seleccionado"
                        className="w-full h-44 object-contain rounded-xl"
                      />
                    ) : (
                      <svg viewBox="0 0 140 180" className="w-full h-44" aria-label="Case Gaming">
                        <rect x="12" y="8" width="116" height="164" rx="14" fill="#2c2825" stroke="#4a433d" strokeWidth="2" />
                        <rect x="22" y="18" width="96" height="114" rx="8" fill="#1c1917" />
                        <circle cx="96" cy="44" r="13" fill="none" stroke="#a8a29e" strokeWidth="2.5" />
                        <circle cx="96" cy="76" r="13" fill="none" stroke="#a8a29e" strokeWidth="2.5" />
                        <circle cx="96" cy="108" r="13" fill="none" stroke="#10b981" strokeWidth="2.5" />
                        <rect x="30" y="34" width="38" height="30" rx="6" fill="#2c2825" stroke="#78716c" strokeWidth="1.5" />
                        <rect x="28" y="80" width="54" height="16" rx="4" fill="#3a3531" />
                        <rect x="32" y="86" width="36" height="3.5" rx="2" fill="#d6d3d1" />
                        <rect x="22" y="140" width="96" height="22" rx="5" fill="#24201d" />
                        <text x="70" y="154" textAnchor="middle" fill="#a8a29e" fontSize="8" fontWeight="700">
                          MEGA BUILD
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
    </div>
  );
};
