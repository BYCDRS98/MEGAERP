import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Truck,
  Search,
  Plus,
  Trash2,
  Printer,
  Download,
  Eye,
  X,
  CheckCircle2,
  Ban,
  MapPin,
  Package,
  UserSearch,
  Loader2,
  MessageCircle,
  FileText,
  Lock,
  RotateCcw,
  AlertTriangle,
  History,
  Send,
  ShieldCheck,
  Scale,
  Edit3,
} from 'lucide-react';
import {
  GUIA_MOTIVOS_TRASLADO,
  GUIA_UNIDADES_MEDIDA_SUNAT,
  type ClienteDoc,
  type CompanyInfo,
  type CorporateLogos,
  type GarantiaDoc,
  type GuiaDocRefTipo,
  type GuiaModalidadTransporte,
  type GuiaRemisionDoc,
  type GuiaRemisionItem,
  type ProductoDoc,
  type ToastMessage,
  type UsuarioDoc,
  type VentaDoc,
} from '../types';
import {
  annulGuiaRemisionInSupabase,
  createGuiaRemisionInSupabase,
  getNextGuiaCorrelativo,
} from '../lib/supabaseService';
import { recordSystemAuditEvent } from '../lib/systemAudit';
import {
  SUNAT_VERIFIED_CARRIERS,
  findVerifiedSunatCarrierByRuc,
  formatDateTime,
  formatWeight3,
  getDefaultUnitWeightKg,
  getSaleDocumentMeta,
  isServiceProduct,
  isValidPeruvianRuc,
  lookupDniOrRuc,
  roundWeight3,
} from '../lib/utils';
import { exportGuiaRemisionDocToPdf, printGuiaRemisionDoc } from '../lib/exporters';
import { RotuloEnvioModal } from './RotuloEnvioModal';

interface GuiaRemisionModuleProps {
  ventas: VentaDoc[];
  garantias: GarantiaDoc[];
  productos: ProductoDoc[];
  clientes: ClienteDoc[];
  guiasRemision: GuiaRemisionDoc[];
  company: CompanyInfo;
  logos: CorporateLogos;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  preselectedSale?: VentaDoc | null;
  onClearPreselectedSale?: () => void;
  onGuiasChanged?: () => Promise<void> | void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildWhatsAppUrl(guia: GuiaRemisionDoc): string {
  const destino =
    [guia.punto_llegada, guia.llegada_distrito, guia.llegada_departamento]
      .filter(Boolean)
      .join(', ') || 'su destino';
  const transporte = guia.modalidad.includes('Público')
    ? guia.transportista_nombre?.trim() || 'Transporte Público'
    : `Transporte Privado${guia.placa_vehiculo ? ` (Placa ${guia.placa_vehiculo})` : ''}`;
  const pesoText = `${formatWeight3(guia.peso_bruto_kg)} ${guia.unidad_peso || 'KGM'}`;
  const bultosText = `${guia.bultos || 1} ${(guia.bultos || 1) === 1 ? 'bulto' : 'bultos'}`;
  const msg = `Hola ${guia.destinatario_nombre || 'estimado cliente'}, se ha emitido la Guía de Remisión Electrónica ${guia.numero_completo} hacia ${destino} vía ${transporte}. Peso bruto total: ${pesoText} (${bultosText}). Adjuntamos su constancia PDF.`;
  const digits = (guia.destinatario_celular || '').replace(/\D/g, '');
  const phone = digits.length === 9 ? `51${digits}` : digits;
  return phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
    : `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

export const GuiaRemisionModule: React.FC<GuiaRemisionModuleProps> = ({
  ventas,
  garantias,
  productos,
  clientes,
  guiasRemision,
  company,
  logos,
  dniRucToken,
  currentUser,
  preselectedSale,
  onClearPreselectedSale,
  onGuiasChanged,
  onNotify,
}) => {
  const isAdmin = currentUser.rol === 'admin';
  const todayIso = useMemo(() => getTodayIso(), []);
  const [viewMode, setViewMode] = useState<'form' | 'history'>('form');

  // --- Form State ---
  const [serie, setSerie] = useState('T001');
  const [correlativo, setCorrelativo] = useState(() => getNextGuiaCorrelativo(guiasRemision, 'T001'));
  const [correlativoTouched, setCorrelativoTouched] = useState(false);
  const [fechaTraslado, setFechaTraslado] = useState(todayIso);
  const [motivoTraslado, setMotivoTraslado] = useState<string>('01 - Venta');
  const [motivoOtrosDetalle, setMotivoOtrosDetalle] = useState('');
  const [modalidad, setModalidad] = useState<GuiaModalidadTransporte>('01 - Transporte Público');

  // Reference doc
  const [docRefTipo, setDocRefTipo] = useState<GuiaDocRefTipo>('Venta');
  const [docRefId, setDocRefId] = useState<string>('');
  const [docRefNumero, setDocRefNumero] = useState<string>('');

  // Routes (Punto de Partida / Llegada)
  const [puntoPartida, setPuntoPartida] = useState(() => (company.direccion || '').trim());
  const [partidaDep, setPartidaDep] = useState('');
  const [partidaProv, setPartidaProv] = useState('');
  const [partidaDist, setPartidaDist] = useState('');
  const [partidaUbigeo, setPartidaUbigeo] = useState('');

  const [puntoLlegada, setPuntoLlegada] = useState('');
  const [llegadaDep, setLlegadaDep] = useState('');
  const [llegadaProv, setLlegadaProv] = useState('');
  const [llegadaDist, setLlegadaDist] = useState('');
  const [llegadaUbigeo, setLlegadaUbigeo] = useState('');

  // Recipient
  const [destTipoDoc, setDestTipoDoc] = useState<'DNI' | 'RUC'>('DNI');
  const [destDoc, setDestDoc] = useState('');
  const [destNombre, setDestNombre] = useState('');
  const [destCelular, setDestCelular] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);

  // Carrier / Private Vehicle
  const [transportistaRuc, setTransportistaRuc] = useState('');
  const [transportistaNombre, setTransportistaNombre] = useState('');
  const [carrierLookupLoading, setCarrierLookupLoading] = useState(false);
  const [carrierSunatBadge, setCarrierSunatBadge] = useState<{
    ruc: string;
    estado: string;
    condicion: string;
  } | null>(null);
  const [placaVehiculo, setPlacaVehiculo] = useState('');
  const [conductorTipoDoc, setConductorTipoDoc] = useState<'DNI' | 'CE'>('DNI');
  const [conductorDni, setConductorDni] = useState('');
  const [conductorLicencia, setConductorLicencia] = useState('');
  const [conductorNombre, setConductorNombre] = useState('');

  // Cargo, Weights & Items
  const [unidadPeso, setUnidadPeso] = useState<'KGM' | 'TNE'>('KGM');
  const [pesoBrutoInput, setPesoBrutoInput] = useState('0.000');
  const [pesoManualOverride, setPesoManualOverride] = useState(false);
  const [justificacionPesoManual, setJustificacionPesoManual] = useState('');
  const [bultos, setBultos] = useState('1');
  const [observaciones, setObservaciones] = useState('');
  const [items, setItems] = useState<GuiaRemisionItem[]>([]);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [descontarStock, setDescontarStock] = useState(false);

  // Submission & Modals
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [detailGuia, setDetailGuia] = useState<GuiaRemisionDoc | null>(null);
  const [rotuloTargetGuia, setRotuloTargetGuia] = useState<GuiaRemisionDoc | null>(null);
  const [annullingId, setAnnullingId] = useState<string | null>(null);

  // History filters
  const [historySearch, setHistorySearch] = useState('');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'Emitida' | 'Anulada'>('ALL');

  const confirmedVentas = useMemo(
    () => ventas.filter((v) => v.estado !== 'anulada'),
    [ventas]
  );

  // Auto-sum per-item weights Σ(Cantidad * Peso Unitario) in KG
  const autoSumWeightKg = useMemo(() => {
    const total = items.reduce((acc, it) => {
      const qty = Math.max(0, Number(it.cantidad) || 0);
      const unitKg = Math.max(0, Number(it.peso_unitario_kg) || 0);
      const subKg =
        it.peso_total_kg !== undefined && it.peso_total_kg !== null
          ? Math.max(0, Number(it.peso_total_kg) || 0)
          : roundWeight3(qty * unitKg);
      return acc + subKg;
    }, 0);
    return roundWeight3(total);
  }, [items]);

  const autoGrossInSelectedUnit = useMemo(() => {
    return unidadPeso === 'TNE' ? roundWeight3(autoSumWeightKg / 1000) : autoSumWeightKg;
  }, [autoSumWeightKg, unidadPeso]);

  useEffect(() => {
    if (!pesoManualOverride) {
      setPesoBrutoInput(formatWeight3(autoGrossInSelectedUnit));
    }
  }, [autoGrossInSelectedUnit, pesoManualOverride]);

  useEffect(() => {
    if (!correlativoTouched) {
      setCorrelativo(getNextGuiaCorrelativo(guiasRemision, serie));
    }
  }, [guiasRemision, serie, correlativoTouched]);

  useEffect(() => {
    if (!puntoPartida && company.direccion) {
      setPuntoPartida(company.direccion.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.direccion]);

  const lookupCatalogWeight = (
    productoId?: string,
    codProd?: string,
    categoria?: string,
    esServicio?: boolean
  ): number => {
    const found = productos.find(
      (p) => (productoId && p.id === productoId) || (codProd && p.cod_prod === codProd)
    );
    if (found && Number(found.peso_unitario_kg) > 0) {
      return roundWeight3(Number(found.peso_unitario_kg));
    }
    return getDefaultUnitWeightKg(found?.categoria || categoria, Boolean(esServicio));
  };

  const applySaleToForm = (venta: VentaDoc) => {
    const meta = getSaleDocumentMeta(venta, company);
    const inferredType: 'DNI' | 'RUC' =
      venta.cliente_tipo_doc ||
      ((venta.cliente_dni || '').replace(/\D/g, '').length === 11 ? 'RUC' : 'DNI');
    const mappedRefTipo: GuiaDocRefTipo =
      meta.docType === 'Factura'
        ? '01 - Factura'
        : meta.docType === 'Boleta'
        ? '03 - Boleta'
        : 'Venta';

    setDocRefTipo(mappedRefTipo);
    setDocRefId(venta.id);
    setDocRefNumero(meta.docCode);
    setMotivoTraslado('01 - Venta');
    setMotivoOtrosDetalle('');
    setDescontarStock(false);
    setPuntoPartida((venta.empresa_direccion || company.direccion || '').trim());
    setPuntoLlegada((venta.cliente_direccion || '').trim());
    setDestTipoDoc(inferredType);
    setDestDoc((venta.cliente_dni || '').trim());
    setDestNombre((venta.cliente_nombre || 'CLIENTE VARIOS').trim());
    setDestCelular((venta.cliente_celular || '').trim());
    setObservaciones((venta.comentarios || '').trim());
    setPesoManualOverride(false);
    setJustificacionPesoManual('');
    setItems(
      (venta.items || []).map((it) => {
        const qty = Math.max(1, Number(it.cantidad) || 1);
        const unitKg = lookupCatalogWeight(it.producto_id, it.cod_prod, it.categoria, it.es_servicio);
        return {
          producto_id: it.producto_id,
          cod_prod: it.cod_prod || 'ITEM',
          producto: it.producto || 'Producto',
          unidad_medida: it.es_servicio ? 'ZZ' : 'NIU',
          cantidad: qty,
          peso_unitario_kg: unitKg,
          peso_total_kg: roundWeight3(qty * unitKg),
          marca: it.marca,
          modelo: it.modelo,
          seriales: Array.isArray(it.seriales_vendidos) ? [...it.seriales_vendidos] : [],
          es_servicio: Boolean(it.es_servicio),
          es_regalo: Boolean(it.es_regalo),
          es_manual: false,
        };
      })
    );
    setViewMode('form');
  };

  const applyWarrantyToForm = (gar: GarantiaDoc) => {
    const cleanDoc = (gar.cliente_doc || '').replace(/\D/g, '');
    const unitKg = getDefaultUnitWeightKg(gar.equipo_tipo, false);
    setDocRefTipo('Garantía');
    setDocRefId(gar.id);
    setDocRefNumero(gar.codigo || gar.id.slice(0, 8).toUpperCase());
    setMotivoTraslado('13 - Otros');
    setMotivoOtrosDetalle('Devolución / Traslado de equipo por garantía');
    setDescontarStock(false);
    setPuntoPartida((company.direccion || '').trim());
    setDestTipoDoc(gar.cliente_tipo_doc || (cleanDoc.length === 11 ? 'RUC' : 'DNI'));
    setDestDoc(cleanDoc);
    setDestNombre((gar.cliente_nombre || '').trim());
    setDestCelular((gar.cliente_celular || '').trim());
    setObservaciones(`Garantía ${gar.codigo || ''} · ${gar.falla_reportada || ''}`.trim());
    setPesoManualOverride(false);
    setJustificacionPesoManual('');
    setItems([
      {
        cod_prod: gar.equipo_cod_prod || 'GAR-EQ',
        producto:
          gar.equipo_nombre ||
          `${gar.equipo_marca || ''} ${gar.equipo_modelo || ''}`.trim() ||
          'Equipo en garantía',
        unidad_medida: 'NIU',
        cantidad: 1,
        peso_unitario_kg: unitKg,
        peso_total_kg: unitKg,
        marca: gar.equipo_marca,
        modelo: gar.equipo_modelo,
        seriales: gar.equipo_serie ? [gar.equipo_serie] : [],
        es_manual: true,
      },
    ]);
    setViewMode('form');
  };

  useEffect(() => {
    if (!preselectedSale) return;
    applySaleToForm(preselectedSale);
    onClearPreselectedSale?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedSale]);

  const handleResetForm = () => {
    setSerie('T001');
    setCorrelativoTouched(false);
    setCorrelativo(getNextGuiaCorrelativo(guiasRemision, 'T001'));
    setFechaTraslado(getTodayIso());
    setMotivoTraslado('01 - Venta');
    setMotivoOtrosDetalle('');
    setModalidad('01 - Transporte Público');
    setDocRefTipo('Sin comprobante');
    setDocRefId('');
    setDocRefNumero('');
    setPuntoPartida((company.direccion || '').trim());
    setPartidaDep('');
    setPartidaProv('');
    setPartidaDist('');
    setPartidaUbigeo('');
    setPuntoLlegada('');
    setLlegadaDep('');
    setLlegadaProv('');
    setLlegadaDist('');
    setLlegadaUbigeo('');
    setDestTipoDoc('DNI');
    setDestDoc('');
    setDestNombre('');
    setDestCelular('');
    setTransportistaRuc('');
    setTransportistaNombre('');
    setCarrierSunatBadge(null);
    setPlacaVehiculo('');
    setConductorTipoDoc('DNI');
    setConductorDni('');
    setConductorLicencia('');
    setConductorNombre('');
    setUnidadPeso('KGM');
    setPesoBrutoInput('0.000');
    setPesoManualOverride(false);
    setJustificacionPesoManual('');
    setBultos('1');
    setObservaciones('');
    setItems([]);
    setDescontarStock(false);
    setSaveError(null);
  };

  const handleLookupDestinatario = async () => {
    const clean = destDoc.replace(/\D/g, '');
    const expectedLen = destTipoDoc === 'RUC' ? 11 : 8;
    if (clean.length !== expectedLen) {
      onNotify({
        type: 'warning',
        title: `${destTipoDoc} inválido`,
        message: `Ingresa ${expectedLen} dígitos para buscar el ${destTipoDoc}.`,
      });
      return;
    }

    const localMatch = clientes.find((c) => (c.num_doc || '').replace(/\D/g, '') === clean);
    if (localMatch) {
      setDestNombre(localMatch.nombre || '');
      if (localMatch.telefono && !destCelular) setDestCelular(localMatch.telefono.replace(/\D/g, '').slice(0, 9));
      if (localMatch.direccion && !puntoLlegada) setPuntoLlegada(localMatch.direccion);
      onNotify({
        type: 'success',
        title: 'Cliente encontrado',
        message: `${localMatch.nombre} autocompletado desde tu cartera de clientes.`,
      });
      return;
    }

    setLookupLoading(true);
    try {
      const res = await lookupDniOrRuc(clean, dniRucToken, destTipoDoc);
      if (res.nombre) {
        setDestNombre(res.nombre);
        if (res.direccion && !puntoLlegada) setPuntoLlegada(res.direccion);
        onNotify({
          type: 'success',
          title: `${destTipoDoc} validado`,
          message: `${res.nombre} cargado correctamente.`,
        });
      } else {
        onNotify({
          type: 'info',
          title: 'Sin resultados automáticos',
          message: 'Completa manualmente la razón social o nombre del destinatario.',
        });
      }
    } catch {
      onNotify({
        type: 'warning',
        title: 'Búsqueda no disponible',
        message: 'Ingresa manualmente los datos del destinatario.',
      });
    } finally {
      setLookupLoading(false);
    }
  };

  const catalogMatches = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return [];
    return productos
      .filter((p) => p.estado !== 'anulado')
      .filter((p) => {
        const name = (p.producto || '').toLowerCase();
        const code = (p.cod_prod || '').toLowerCase();
        const brand = (p.marca || '').toLowerCase();
        return name.includes(q) || code.includes(q) || brand.includes(q);
      })
      .slice(0, 6);
  }, [productos, catalogSearch]);

  const handleAddCatalogProduct = (prod: ProductoDoc) => {
    const isSrv = isServiceProduct(prod);
    const defaultUnitKg =
      Number(prod.peso_unitario_kg) > 0
        ? roundWeight3(Number(prod.peso_unitario_kg))
        : getDefaultUnitWeightKg(prod.categoria, isSrv);

    setItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.cod_prod === prod.cod_prod && !i.es_manual);
      if (existingIdx >= 0) {
        return prev.map((it, i) => {
          if (i !== existingIdx) return it;
          const nextQty = it.cantidad + 1;
          const unitKg = Number(it.peso_unitario_kg) || defaultUnitKg;
          return {
            ...it,
            cantidad: nextQty,
            peso_unitario_kg: unitKg,
            peso_total_kg: roundWeight3(nextQty * unitKg),
          };
        });
      }
      return [
        ...prev,
        {
          producto_id: prod.id,
          cod_prod: prod.cod_prod,
          producto: prod.producto,
          unidad_medida: isSrv ? 'ZZ' : 'NIU',
          cantidad: 1,
          peso_unitario_kg: defaultUnitKg,
          peso_total_kg: defaultUnitKg,
          marca: prod.marca,
          modelo: prod.modelo,
          seriales: [],
          es_servicio: isSrv,
          es_manual: false,
        },
      ];
    });
    setCatalogSearch('');
  };

  const handleAddManualItem = () => {
    setItems((prev) => [
      ...prev,
      {
        cod_prod: `MAN-${String(prev.length + 1).padStart(3, '0')}`,
        producto: '',
        unidad_medida: 'NIU',
        cantidad: 1,
        peso_unitario_kg: 0.5,
        peso_total_kg: 0.5,
        seriales: [],
        es_manual: true,
      },
    ]);
  };

  const updateItemRow = (idx: number, patch: Partial<GuiaRemisionItem>) => {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const merged = { ...row, ...patch };
        const qty = Math.max(1, Number(merged.cantidad) || 1);
        const unitKg = Math.max(0, roundWeight3(Number(merged.peso_unitario_kg) || 0));
        return {
          ...merged,
          cantidad: qty,
          peso_unitario_kg: unitKg,
          peso_total_kg: roundWeight3(qty * unitKg),
        };
      })
    );
  };

  const isLinkedSaleDoc =
    Boolean(docRefId) &&
    (docRefTipo === 'Venta' || docRefTipo === '01 - Factura' || docRefTipo === '03 - Boleta');

  const canOfferStockDeduction =
    !isLinkedSaleDoc &&
    (motivoTraslado.startsWith('01') ||
      motivoTraslado.startsWith('04') ||
      motivoTraslado.startsWith('18')) &&
    items.some((i) => Boolean(i.producto_id) && !i.es_manual && !i.es_servicio);

  const handleSaveGuia = async () => {
    if (!fechaTraslado || fechaTraslado < todayIso) {
      onNotify({
        type: 'warning',
        title: 'Fecha de traslado inválida',
        message: `La fecha de inicio del traslado debe ser igual o posterior a hoy (${todayIso}).`,
      });
      return;
    }
    if (motivoTraslado.startsWith('13') && !motivoOtrosDetalle.trim()) {
      onNotify({
        type: 'warning',
        title: 'Especifica el motivo',
        message: 'Al elegir "13 - Otros" debes especificar el motivo del traslado.',
      });
      return;
    }

    const cleanDoc = destDoc.replace(/\D/g, '');
    const requiredDocLen = destTipoDoc === 'RUC' ? 11 : 8;
    if (cleanDoc.length !== requiredDocLen) {
      onNotify({
        type: 'warning',
        title: `${destTipoDoc} obligatorio`,
        message: `El ${destTipoDoc} del destinatario debe tener exactamente ${requiredDocLen} dígitos.`,
      });
      return;
    }
    if (!destNombre.trim()) {
      onNotify({
        type: 'warning',
        title: 'Falta destinatario',
        message: 'Ingresa el nombre o razón social del destinatario.',
      });
      return;
    }
    if (!puntoPartida.trim()) {
      onNotify({
        type: 'warning',
        title: 'Falta punto de partida',
        message: 'Ingresa la dirección completa del punto de partida.',
      });
      return;
    }
    if (partidaUbigeo.length > 0 && partidaUbigeo.length !== 6) {
      onNotify({
        type: 'warning',
        title: 'Ubigeo de partida inválido',
        message: 'El Ubigeo SUNAT debe contener exactamente 6 dígitos.',
      });
      return;
    }
    if (!puntoLlegada.trim()) {
      onNotify({
        type: 'warning',
        title: 'Falta punto de llegada',
        message: 'Ingresa la dirección completa de destino o agencia.',
      });
      return;
    }
    if (llegadaUbigeo.length > 0 && llegadaUbigeo.length !== 6) {
      onNotify({
        type: 'warning',
        title: 'Ubigeo de llegada inválido',
        message: 'El Ubigeo SUNAT debe contener exactamente 6 dígitos.',
      });
      return;
    }

    if (modalidad === '01 - Transporte Público') {
      const cleanTrRuc = transportistaRuc.replace(/\D/g, '');
      if (cleanTrRuc.length !== 11 || !isValidPeruvianRuc(cleanTrRuc) || !transportistaNombre.trim()) {
        onNotify({
          type: 'warning',
          title: 'Transportista no validado ante SUNAT',
          message:
            'Para Transporte Público ingresa un RUC válido de 11 dígitos (Módulo 11 SUNAT) y Razón Social, o usa Shalom, Olva Courier o Marvisur.',
        });
        return;
      }
    } else {
      if (!placaVehiculo.trim() || !conductorNombre.trim() || !conductorDni.trim() || !conductorLicencia.trim()) {
        onNotify({
          type: 'warning',
          title: 'Datos de transporte privado incompletos',
          message: 'Ingresa Placa del vehículo, Nombre, DNI/CE y Licencia de conducir del chofer.',
        });
        return;
      }
    }

    const parsedPeso = parseFloat(pesoBrutoInput);
    if (!Number.isFinite(parsedPeso) || parsedPeso <= 0) {
      onNotify({
        type: 'warning',
        title: 'Peso bruto inválido',
        message: `El peso bruto total (${unidadPeso}) debe ser mayor a cero.`,
      });
      return;
    }
    if (pesoManualOverride && !justificacionPesoManual.trim()) {
      onNotify({
        type: 'warning',
        title: 'Justificación requerida',
        message: 'Indica el motivo del ajuste manual de peso (ej. embalaje extra, pallets).',
      });
      return;
    }

    const parsedBultos = parseInt(bultos, 10);
    if (!Number.isFinite(parsedBultos) || parsedBultos < 1) {
      onNotify({
        type: 'warning',
        title: 'Bultos inválidos',
        message: 'El número total de bultos o paquetes debe ser mínimo 1.',
      });
      return;
    }

    const validItems = items
      .map((it) => {
        const qty = Math.max(0, Number(it.cantidad) || 0);
        const unitKg = Math.max(0, roundWeight3(Number(it.peso_unitario_kg) || 0));
        return {
          ...it,
          cod_prod: (it.cod_prod || 'ITEM').trim(),
          producto: (it.producto || '').trim(),
          unidad_medida: (it.unidad_medida || 'NIU').trim().toUpperCase(),
          cantidad: qty,
          peso_unitario_kg: unitKg,
          peso_total_kg: roundWeight3(qty * unitKg),
          seriales: (it.seriales || []).map((s) => s.trim()).filter(Boolean),
        };
      })
      .filter((it) => it.producto && it.cantidad > 0);

    if (validItems.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin bienes listados',
        message: 'Agrega al menos un producto o bien con descripción y cantidad mayor a cero.',
      });
      return;
    }

    setSaveError(null);
    setSaving(true);
    try {
      const saved = await createGuiaRemisionInSupabase({
        serie: serie.trim().toUpperCase() || 'T001',
        correlativo: isAdmin && correlativoTouched ? correlativo : undefined,
        fecha_traslado: fechaTraslado,
        motivo_traslado: motivoTraslado,
        motivo_otros_detalle: motivoTraslado.startsWith('13') ? motivoOtrosDetalle.trim() : '',
        modalidad,
        doc_ref_tipo: docRefTipo,
        doc_ref_id: docRefId || null,
        doc_ref_numero: docRefNumero,
        punto_partida: puntoPartida,
        partida_departamento: partidaDep,
        partida_provincia: partidaProv,
        partida_distrito: partidaDist,
        partida_ubigeo: partidaUbigeo,
        punto_llegada: puntoLlegada,
        llegada_departamento: llegadaDep,
        llegada_provincia: llegadaProv,
        llegada_distrito: llegadaDist,
        llegada_ubigeo: llegadaUbigeo,
        destinatario_tipo_doc: destTipoDoc,
        destinatario_doc: cleanDoc,
        destinatario_nombre: destNombre,
        destinatario_celular: destCelular,
        transportista_ruc: modalidad === '01 - Transporte Público' ? transportistaRuc.replace(/\D/g, '') : '',
        transportista_nombre: modalidad === '01 - Transporte Público' ? transportistaNombre : '',
        placa_vehiculo: modalidad === '02 - Transporte Privado' ? placaVehiculo : '',
        conductor_tipo_doc: modalidad === '02 - Transporte Privado' ? conductorTipoDoc : 'DNI',
        conductor_dni: modalidad === '02 - Transporte Privado' ? conductorDni : '',
        conductor_licencia: modalidad === '02 - Transporte Privado' ? conductorLicencia : '',
        conductor_nombre: modalidad === '02 - Transporte Privado' ? conductorNombre : '',
        peso_bruto_kg: roundWeight3(parsedPeso),
        peso_calculado_kg: autoSumWeightKg,
        peso_editado_manual: pesoManualOverride,
        justificacion_peso_manual: pesoManualOverride ? justificacionPesoManual.trim() : '',
        unidad_peso: unidadPeso,
        bultos: parsedBultos,
        items: validItems,
        observaciones,
        descontar_stock: canOfferStockDeduction && descontarStock,
        usuario_id: currentUser.uid,
        usuario_nombre: currentUser.nombre,
      });

      void recordSystemAuditEvent({
        categoria: 'configuracion',
        accion: 'EMITIR_GUIA_REMISION',
        severidad: 'info',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Ventas / Guías',
        entidad_id: saved.id,
        entidad_ref: saved.numero_completo,
        resumen: `GRE ${saved.numero_completo} emitida para ${saved.destinatario_nombre} (${formatWeight3(saved.peso_bruto_kg)} ${saved.unidad_peso}, ${saved.bultos} bultos)`,
      });

      await onGuiasChanged?.();
      setSaveError(null);
      setDetailGuia(saved);
      setCorrelativoTouched(false);
      onNotify({
        type: 'success',
        title: `Guía ${saved.numero_completo} emitida`,
        message: saved.desconto_stock
          ? 'Guardada en Supabase y stock descontado en Kardex automáticamente.'
          : 'Guardada en Supabase. Lista para descargar PDF oficial, generar Rótulo o imprimir.',
      });
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la Guía de Remisión en Supabase.';
      setSaveError(errMsg);
      onNotify({
        type: 'error',
        title: 'Error al emitir guía en Supabase',
        message: `${errMsg} Tus datos se conservan para reintentar.`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAnnulGuia = async (guia: GuiaRemisionDoc) => {
    setAnnullingId(guia.id);
    try {
      await annulGuiaRemisionInSupabase(guia, {
        uid: currentUser.uid,
        nombre: currentUser.nombre,
      });
      await onGuiasChanged?.();
      if (detailGuia?.id === guia.id) {
        setDetailGuia({ ...guia, estado: 'Anulada' });
      }
      onNotify({
        type: 'info',
        title: `Guía ${guia.numero_completo} anulada`,
        message: guia.desconto_stock
          ? 'La guía fue anulada y el stock fue restaurado en el Kardex.'
          : 'El estado se actualizó a Anulada en la base de datos.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo anular',
        message: err instanceof Error ? err.message : 'Error al anular la guía.',
      });
    } finally {
      setAnnullingId(null);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return guiasRemision.filter((g) => {
      if (historyStatusFilter !== 'ALL' && g.estado !== historyStatusFilter) return false;
      if (!q) return true;
      return (
        g.numero_completo.toLowerCase().includes(q) ||
        g.destinatario_nombre.toLowerCase().includes(q) ||
        g.destinatario_doc.toLowerCase().includes(q) ||
        (g.transportista_nombre || '').toLowerCase().includes(q) ||
        (g.punto_llegada || '').toLowerCase().includes(q)
      );
    });
  }, [guiasRemision, historySearch, historyStatusFilter]);

  const totalUnitsDraft = items.reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);
  const parsedPesoDraft = parseFloat(pesoBrutoInput);
  const pesoDraftValid = Number.isFinite(parsedPesoDraft) && parsedPesoDraft > 0;

  return (
    <div className="space-y-4">
      {/* Top Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl p-3 border border-neutral-200/80 shadow-2xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode('form')}
            className={`h-9 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'form'
                ? 'bg-[#1c1917] text-white'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Emitir Guía de Remisión (GRE)</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('history')}
            className={`h-9 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'history'
                ? 'bg-[#1c1917] text-white'
                : 'bg-[#f7f6f4] text-[#1c1917] hover:bg-neutral-200/70'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Historial de Guías</span>
            <span
              className={`px-1.5 py-0.5 rounded-full font-mono-num text-[10px] font-extrabold ${
                viewMode === 'history'
                  ? 'bg-white/20 text-white'
                  : 'bg-white border border-neutral-200 text-[#1c1917]'
              }`}
            >
              {guiasRemision.length}
            </span>
          </button>
        </div>

        {viewMode === 'form' && (
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-[#f7f6f4] border border-neutral-200 font-mono-num text-xs font-extrabold text-[#1c1917]">
              {(serie || 'T001').toUpperCase()}-
              {String(correlativo || '1').replace(/\D/g, '').padStart(8, '0')}
            </span>
            <button
              type="button"
              onClick={handleResetForm}
              className="h-9 px-3 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-200 text-xs font-semibold text-neutral-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
          </div>
        )}
      </div>

      {/* VIEW 1: FORMULARIO COMPLETO DE EMISIÓN SUNAT */}
      {viewMode === 'form' && (
        <div className="bg-white rounded-[24px] border border-neutral-200/80 shadow-sm overflow-hidden">
          <div className="p-5 sm:p-6 space-y-5 text-xs">
            {/* BLOQUE 1: DATOS GENERALES DEL COMPROBANTE */}
            <div className="rounded-2xl border border-neutral-200 bg-[#faf9f7] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-neutral-600" />
                  <span>1. Datos Generales del Comprobante (SUNAT)</span>
                </p>
                <span className="text-[11px] text-neutral-500 font-mono-num">
                  Emisión: {formatDateTime(new Date())}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Serie {!isAdmin && <Lock className="w-3 h-3 inline text-neutral-400" />}
                  </label>
                  <input
                    type="text"
                    value={serie}
                    readOnly={!isAdmin}
                    onChange={(e) =>
                      setSerie(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))
                    }
                    className={`w-full h-9 px-3 rounded-xl border font-mono-num font-bold text-[#1c1917] focus:outline-none ${
                      isAdmin
                        ? 'border-neutral-200 bg-white focus:border-[#1c1917]'
                        : 'border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed'
                    }`}
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Correlativo (8 díg.) {!isAdmin && <Lock className="w-3 h-3 inline text-neutral-400" />}
                  </label>
                  <input
                    type="text"
                    value={correlativo}
                    readOnly={!isAdmin}
                    onChange={(e) => {
                      setCorrelativoTouched(true);
                      setCorrelativo(e.target.value.replace(/\D/g, '').slice(0, 8));
                    }}
                    className={`w-full h-9 px-3 rounded-xl border font-mono-num font-bold text-[#1c1917] focus:outline-none ${
                      isAdmin
                        ? 'border-neutral-200 bg-white focus:border-[#1c1917]'
                        : 'border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed'
                    }`}
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Inicio de Traslado *
                  </label>
                  <input
                    type="date"
                    min={todayIso}
                    value={fechaTraslado}
                    onChange={(e) => setFechaTraslado(e.target.value)}
                    className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Modalidad (Cat. 18 SUNAT) *
                  </label>
                  <select
                    value={modalidad}
                    onChange={(e) => setModalidad(e.target.value as GuiaModalidadTransporte)}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-white font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917] cursor-pointer"
                  >
                    <option value="01 - Transporte Público">01 - Transporte Público</option>
                    <option value="02 - Transporte Privado">02 - Transporte Privado</option>
                  </select>
                </div>

                <div className="col-span-2 sm:col-span-6">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Motivo del Traslado (Catálogo 20 SUNAT) *
                  </label>
                  <select
                    value={motivoTraslado}
                    onChange={(e) => setMotivoTraslado(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917] cursor-pointer"
                  >
                    {GUIA_MOTIVOS_TRASLADO.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-span-2 sm:col-span-6">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Documento de Referencia (precarga datos y pesos)
                  </label>
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      value={docRefTipo}
                      onChange={(e) => {
                        const next = e.target.value as GuiaDocRefTipo;
                        setDocRefTipo(next);
                        setDocRefId('');
                        setDocRefNumero('');
                      }}
                      className="col-span-5 h-9 px-2 rounded-xl border border-neutral-200 bg-white font-semibold text-[#1c1917] focus:outline-none cursor-pointer"
                    >
                      <option value="Venta">Boleta / Factura (Todas)</option>
                      <option value="03 - Boleta">03 - Boleta Electrónica</option>
                      <option value="01 - Factura">01 - Factura Electrónica</option>
                      <option value="Garantía">Orden Garantía</option>
                      <option value="Sin comprobante">Sin comprobante</option>
                    </select>

                    {docRefTipo === 'Venta' ||
                    docRefTipo === '01 - Factura' ||
                    docRefTipo === '03 - Boleta' ? (
                      <select
                        value={docRefId}
                        onChange={(e) => {
                          const v = confirmedVentas.find((item) => item.id === e.target.value);
                          if (v) applySaleToForm(v);
                          else {
                            setDocRefId('');
                            setDocRefNumero('');
                          }
                        }}
                        className="col-span-7 h-9 px-2.5 rounded-xl border border-neutral-200 bg-white font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
                      >
                        <option value="">Seleccionar venta confirmada...</option>
                        {confirmedVentas
                          .filter((v) => {
                            if (docRefTipo === '01 - Factura') {
                              return getSaleDocumentMeta(v, company).docType === 'Factura';
                            }
                            if (docRefTipo === '03 - Boleta') {
                              return getSaleDocumentMeta(v, company).docType === 'Boleta';
                            }
                            return true;
                          })
                          .slice(0, 60)
                          .map((v) => {
                            const meta = getSaleDocumentMeta(v, company);
                            return (
                              <option key={v.id} value={v.id}>
                                {meta.docCode} · {v.cliente_nombre}
                              </option>
                            );
                          })}
                      </select>
                    ) : docRefTipo === 'Garantía' ? (
                      <select
                        value={docRefId}
                        onChange={(e) => {
                          const g = garantias.find((item) => item.id === e.target.value);
                          if (g) applyWarrantyToForm(g);
                          else {
                            setDocRefId('');
                            setDocRefNumero('');
                          }
                        }}
                        className="col-span-7 h-9 px-2.5 rounded-xl border border-neutral-200 bg-white font-mono-num text-[#1c1917] focus:outline-none cursor-pointer"
                      >
                        <option value="">Seleccionar orden de garantía...</option>
                        {garantias.slice(0, 50).map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.codigo || g.id.slice(0, 8)} · {g.cliente_nombre}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={docRefNumero}
                        onChange={(e) => setDocRefNumero(e.target.value)}
                        placeholder="Referencia opcional (ej. O/C 0045)"
                        className="col-span-7 h-9 px-3 rounded-xl border border-neutral-200 bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    )}
                  </div>
                </div>

                {motivoTraslado.startsWith('13') && (
                  <div className="col-span-2 sm:col-span-12">
                    <label className="block text-[11px] font-semibold text-amber-800 mb-1">
                      Especificar Motivo (13 - Otros) *
                    </label>
                    <input
                      type="text"
                      value={motivoOtrosDetalle}
                      onChange={(e) => setMotivoOtrosDetalle(e.target.value)}
                      placeholder="Ej. Envío a servicio técnico / Préstamo demostrativo / Devolución"
                      className="w-full h-9 px-3 rounded-xl border border-amber-300 bg-amber-50/40 focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* BLOQUE 2: PUNTOS DE PARTIDA Y LLEGADA */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-neutral-500" />
                    <span>2. Punto de Partida *</span>
                  </p>
                  {company.direccion && (
                    <button
                      type="button"
                      onClick={() => setPuntoPartida(company.direccion || '')}
                      className="text-[11px] font-semibold text-neutral-500 hover:text-[#1c1917] underline cursor-pointer"
                    >
                      Dirección fiscal
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Dirección exacta de origen *
                  </label>
                  <input
                    type="text"
                    value={puntoPartida}
                    onChange={(e) => setPuntoPartida(e.target.value)}
                    placeholder="Dirección del local / almacén principal"
                    className="w-full h-9 px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={partidaDep}
                    onChange={(e) => setPartidaDep(e.target.value)}
                    placeholder="Departamento"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={partidaProv}
                    onChange={(e) => setPartidaProv(e.target.value)}
                    placeholder="Provincia"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={partidaDist}
                    onChange={(e) => setPartidaDist(e.target.value)}
                    placeholder="Distrito"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={partidaUbigeo}
                    onChange={(e) => setPartidaUbigeo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Ubigeo (6 díg.)"
                    className={`h-8 px-2.5 rounded-lg border font-mono-num text-[11px] focus:outline-none ${
                      partidaUbigeo.length > 0 && partidaUbigeo.length !== 6
                        ? 'border-red-400 bg-red-50/40 text-red-700'
                        : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[#1c1917]'
                    }`}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-2.5">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  <span>3. Punto de Llegada / Destino *</span>
                </p>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Dirección de entrega o agencia destino *
                  </label>
                  <input
                    type="text"
                    value={puntoLlegada}
                    onChange={(e) => setPuntoLlegada(e.target.value)}
                    placeholder="Ej. Agencia Shalom Trujillo / Dirección completa del cliente"
                    className="w-full h-9 px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    value={llegadaDep}
                    onChange={(e) => setLlegadaDep(e.target.value)}
                    placeholder="Departamento"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={llegadaProv}
                    onChange={(e) => setLlegadaProv(e.target.value)}
                    placeholder="Provincia"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={llegadaDist}
                    onChange={(e) => setLlegadaDist(e.target.value)}
                    placeholder="Distrito"
                    className="h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] text-[#1c1917] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={llegadaUbigeo}
                    onChange={(e) => setLlegadaUbigeo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Ubigeo (6 díg.)"
                    className={`h-8 px-2.5 rounded-lg border font-mono-num text-[11px] focus:outline-none ${
                      llegadaUbigeo.length > 0 && llegadaUbigeo.length !== 6
                        ? 'border-red-400 bg-red-50/40 text-red-700'
                        : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[#1c1917]'
                    }`}
                  />
                </div>
              </div>
            </div>

            {/* BLOQUE 3: DATOS DEL DESTINATARIO (CATÁLOGO 06 SUNAT) */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-3">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917]">
                4. Datos del Destinatario (Catálogo 06 SUNAT)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Tipo Doc *
                  </label>
                  <select
                    value={destTipoDoc}
                    onChange={(e) => setDestTipoDoc(e.target.value as 'DNI' | 'RUC')}
                    className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-bold text-[#1c1917] cursor-pointer"
                  >
                    <option value="DNI">1 - DNI</option>
                    <option value="RUC">6 - RUC</option>
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Número {destTipoDoc} *
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={destDoc}
                      onChange={(e) =>
                        setDestDoc(
                          e.target.value.replace(/\D/g, '').slice(0, destTipoDoc === 'RUC' ? 11 : 8)
                        )
                      }
                      placeholder={destTipoDoc === 'RUC' ? '20XXXXXXXXX' : '8 dígitos'}
                      className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                    <button
                      type="button"
                      disabled={lookupLoading}
                      onClick={handleLookupDestinatario}
                      title="Buscar en clientes o consultar SUNAT/RENIEC"
                      className="h-9 px-3 rounded-xl bg-[#1c1917] hover:bg-neutral-800 text-white inline-flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {lookupLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <UserSearch className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Nombre / Razón Social *
                  </label>
                  <input
                    type="text"
                    value={destNombre}
                    onChange={(e) => setDestNombre(e.target.value)}
                    placeholder="Nombre completo o Razón Social"
                    className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Celular
                  </label>
                  <input
                    type="text"
                    value={destCelular}
                    onChange={(e) => setDestCelular(e.target.value.replace(/\D/g, '').slice(0, 9))}
                    placeholder="999999999"
                    className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                </div>
              </div>
            </div>

            {/* BLOQUE 4: DATOS DEL TRANSPORTISTA / CONDUCTOR */}
            <div className="rounded-2xl border border-neutral-200 bg-[#faf9f7] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-neutral-600" />
                  <span>
                    5.{' '}
                    {modalidad === '01 - Transporte Público'
                      ? 'Datos del Transportista / Agencia (Transporte Público)'
                      : 'Datos del Vehículo y Conductor (Transporte Privado)'}
                  </span>
                </p>

                {modalidad === '01 - Transporte Público' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-neutral-500">Agencias SUNAT:</span>
                    {SUNAT_VERIFIED_CARRIERS.map((c) => {
                      const active = transportistaRuc === c.ruc;
                      return (
                        <button
                          key={c.ruc}
                          type="button"
                          onClick={() => {
                            setTransportistaRuc(c.ruc);
                            setTransportistaNombre(c.razonSocial);
                            setCarrierSunatBadge({
                              ruc: c.ruc,
                              estado: c.estadoSunat,
                              condicion: c.condicionSunat,
                            });
                          }}
                          className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            active
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-neutral-300 text-[#1c1917] hover:bg-neutral-100'
                          }`}
                        >
                          <ShieldCheck className="w-3 h-3" />
                          <span>{c.label}</span>
                          <span className="font-mono-num text-[10px] opacity-80">{c.ruc}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {modalidad === '01 - Transporte Público' ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        RUC Transportista (Validado SUNAT) *
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={transportistaRuc}
                          onChange={(e) => {
                            const clean = e.target.value.replace(/\D/g, '').slice(0, 11);
                            setTransportistaRuc(clean);
                            const known = findVerifiedSunatCarrierByRuc(clean);
                            if (known) {
                              setTransportistaNombre(known.razonSocial);
                              setCarrierSunatBadge({
                                ruc: known.ruc,
                                estado: known.estadoSunat,
                                condicion: known.condicionSunat,
                              });
                            } else {
                              setCarrierSunatBadge(null);
                            }
                          }}
                          placeholder="11 dígitos (ej. 20512528458)"
                          className={`flex-1 h-9 px-3 rounded-xl border bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none ${
                            transportistaRuc.length === 11 && !isValidPeruvianRuc(transportistaRuc)
                              ? 'border-red-400 bg-red-50/40'
                              : carrierSunatBadge?.ruc === transportistaRuc
                              ? 'border-emerald-400 bg-emerald-50/30'
                              : 'border-neutral-200 focus:border-[#1c1917]'
                          }`}
                        />
                        <button
                          type="button"
                          disabled={carrierLookupLoading || transportistaRuc.length !== 11}
                          onClick={async () => {
                            const clean = transportistaRuc.replace(/\D/g, '');
                            if (!isValidPeruvianRuc(clean)) {
                              onNotify({
                                type: 'error',
                                title: 'RUC inválido ante SUNAT',
                                message: `El RUC ${clean} no cumple el dígito verificador Módulo 11 de SUNAT.`,
                              });
                              return;
                            }
                            const known = findVerifiedSunatCarrierByRuc(clean);
                            setCarrierLookupLoading(true);
                            try {
                              const res = await lookupDniOrRuc(clean, dniRucToken, 'RUC');
                              setTransportistaNombre(res.nombre);
                              setCarrierSunatBadge({
                                ruc: clean,
                                estado: (res.estado || 'ACTIVO').toUpperCase(),
                                condicion: (res.condicion || 'HABIDO').toUpperCase(),
                              });
                              onNotify({
                                type: 'success',
                                title: 'Transportista validado en SUNAT',
                                message: `${res.nombre} (${res.estado || 'ACTIVO'} / ${res.condicion || 'HABIDO'})`,
                              });
                            } catch (err) {
                              if (known) {
                                setTransportistaNombre(known.razonSocial);
                                setCarrierSunatBadge({
                                  ruc: known.ruc,
                                  estado: known.estadoSunat,
                                  condicion: known.condicionSunat,
                                });
                              } else {
                                onNotify({
                                  type: 'warning',
                                  title: 'No se pudo consultar SUNAT',
                                  message:
                                    err instanceof Error
                                      ? err.message
                                      : 'Verifica el RUC o ingresa la razón social manualmente.',
                                });
                              }
                            } finally {
                              setCarrierLookupLoading(false);
                            }
                          }}
                          className="h-9 px-3 rounded-xl bg-[#1c1917] hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {carrierLookupLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          )}
                          <span>Validar SUNAT</span>
                        </button>
                      </div>
                    </div>
                    <div className="sm:col-span-7">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Razón Social de la Empresa de Transporte *
                      </label>
                      <input
                        type="text"
                        value={transportistaNombre}
                        onChange={(e) => setTransportistaNombre(e.target.value)}
                        placeholder="Ej. SHALOM EMPRESARIAL S.A.C."
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    </div>
                  </div>
                  {carrierSunatBadge && carrierSunatBadge.ruc === transportistaRuc && (
                    <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>
                        RUC {carrierSunatBadge.ruc} Validado SUNAT · {carrierSunatBadge.estado} /{' '}
                        {carrierSunatBadge.condicion}
                      </span>
                    </div>
                  )}
                  {transportistaRuc.length === 11 && !isValidPeruvianRuc(transportistaRuc) && (
                    <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] font-semibold text-red-700 inline-flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>RUC inválido según dígito verificador Módulo 11 de SUNAT.</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Placa Vehículo *
                    </label>
                    <input
                      type="text"
                      value={placaVehiculo}
                      onChange={(e) =>
                        setPlacaVehiculo(
                          e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10)
                        )
                      }
                      placeholder="ABC-123"
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Doc. Chofer
                    </label>
                    <select
                      value={conductorTipoDoc}
                      onChange={(e) => {
                        setConductorTipoDoc(e.target.value as 'DNI' | 'CE');
                        setConductorDni('');
                      }}
                      className="w-full h-9 px-2 rounded-xl border border-neutral-200 bg-white font-bold text-[#1c1917] cursor-pointer"
                    >
                      <option value="DNI">DNI</option>
                      <option value="CE">CE</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      N° {conductorTipoDoc} *
                    </label>
                    <input
                      type="text"
                      value={conductorDni}
                      onChange={(e) =>
                        setConductorDni(
                          conductorTipoDoc === 'DNI'
                            ? e.target.value.replace(/\D/g, '').slice(0, 8)
                            : e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
                        )
                      }
                      placeholder={conductorTipoDoc === 'DNI' ? '8 dígitos' : 'N° CE'}
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Licencia / Brevete *
                    </label>
                    <input
                      type="text"
                      value={conductorLicencia}
                      onChange={(e) =>
                        setConductorLicencia(e.target.value.toUpperCase().slice(0, 14))
                      }
                      placeholder="Ej. Q45678912"
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Nombre del Conductor *
                    </label>
                    <input
                      type="text"
                      value={conductorNombre}
                      onChange={(e) => setConductorNombre(e.target.value)}
                      placeholder="Nombres y apellidos"
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* BLOQUE 5: CARGA, PESOS Y BIENES TRASLADADOS */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-neutral-600" />
                  <span>
                    6. Detalle de Bienes y Control de Pesos ({items.length} ítems · {totalUnitsDraft}{' '}
                    und. · Σ {formatWeight3(autoSumWeightKg)} KG)
                  </span>
                </p>
              </div>

              {/* Catalog Search + Manual Item Button */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Buscar producto del catálogo por nombre, código/SKU o marca para añadir..."
                    className="w-full h-9 pl-9 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                  />
                  {catalogMatches.length > 0 && (
                    <div className="absolute left-0 right-0 top-10 z-30 bg-white border border-neutral-200 rounded-xl shadow-lg divide-y divide-neutral-100 max-h-56 overflow-y-auto">
                      {catalogMatches.map((prod) => {
                        const estKg =
                          Number(prod.peso_unitario_kg) > 0
                            ? roundWeight3(Number(prod.peso_unitario_kg))
                            : getDefaultUnitWeightKg(prod.categoria, isServiceProduct(prod));
                        return (
                          <button
                            key={prod.id}
                            type="button"
                            onClick={() => handleAddCatalogProduct(prod)}
                            className="w-full px-3 py-2 text-left hover:bg-[#f7f6f4] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#1c1917] truncate">{prod.producto}</p>
                              <p className="text-[10px] font-mono-num text-neutral-500">
                                {prod.cod_prod} · Stock: {prod.stock_actual} · Peso ref:{' '}
                                {formatWeight3(estKg)} KG
                              </p>
                            </div>
                            <span className="px-2 py-0.5 rounded-lg bg-[#1c1917] text-white text-[10px] font-bold shrink-0">
                              + Añadir
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleAddManualItem}
                  className="h-9 px-3.5 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-[#1c1917] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ítem manual</span>
                </button>
              </div>

              {/* Dynamic 7-Column SUNAT Items Table */}
              {items.length === 0 ? (
                <div className="py-7 text-center rounded-xl border border-dashed border-neutral-200 bg-[#faf9f7] text-neutral-500">
                  Agrega productos desde el buscador superior, vincula una venta confirmada o añade un ítem manual.
                </div>
              ) : (
                <div className="overflow-x-auto border border-neutral-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#f7f6f4] border-b border-neutral-200 text-[10px] uppercase text-neutral-600 font-bold">
                        <th className="py-2 px-2 text-center w-9">Ítem</th>
                        <th className="py-2 px-2 w-24">Código/SKU</th>
                        <th className="py-2 px-2">Descripción & Series (S/N)</th>
                        <th className="py-2 px-2 w-20">Und.</th>
                        <th className="py-2 px-2 w-16 text-center">Cant.</th>
                        <th className="py-2 px-2 w-24 text-right">Peso Unit. (KG)</th>
                        <th className="py-2 px-2 w-24 text-right">Peso Total (KG)</th>
                        <th className="py-2 px-1.5 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {items.map((it, idx) => {
                        const unitKg = Number(it.peso_unitario_kg) || 0;
                        const subKg =
                          it.peso_total_kg !== undefined
                            ? Number(it.peso_total_kg)
                            : roundWeight3((Number(it.cantidad) || 0) * unitKg);
                        return (
                          <tr key={`${it.cod_prod}-${idx}`} className="bg-white">
                            <td className="py-2 px-2 text-center font-mono-num text-neutral-500">
                              {String(idx + 1).padStart(2, '0')}
                            </td>
                            <td className="py-2 px-2">
                              <input
                                type="text"
                                value={it.cod_prod}
                                onChange={(e) => updateItemRow(idx, { cod_prod: e.target.value })}
                                className="w-full h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-[11px] font-bold text-[#1c1917]"
                              />
                            </td>
                            <td className="py-2 px-2 space-y-1 min-w-[200px]">
                              <input
                                type="text"
                                value={it.producto}
                                placeholder="Descripción del equipo o bien"
                                onChange={(e) => updateItemRow(idx, { producto: e.target.value })}
                                className="w-full h-8 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-semibold text-[#1c1917]"
                              />
                              <input
                                type="text"
                                value={(it.seriales || []).join(', ')}
                                placeholder="S/N separados por coma (opcional)"
                                onChange={(e) =>
                                  updateItemRow(idx, {
                                    seriales: e.target.value
                                      .split(',')
                                      .map((s) => s.trim().toUpperCase())
                                      .filter(Boolean),
                                  })
                                }
                                className="w-full h-7 px-2 rounded-lg border border-neutral-100 bg-[#faf9f7] focus:bg-white font-mono-num text-[10px] text-[#1c1917]"
                              />
                            </td>
                            <td className="py-2 px-2">
                              <select
                                value={it.unidad_medida || 'NIU'}
                                onChange={(e) => updateItemRow(idx, { unidad_medida: e.target.value })}
                                className="h-8 px-1.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] font-mono-num font-semibold text-[#1c1917] cursor-pointer"
                              >
                                {GUIA_UNIDADES_MEDIDA_SUNAT.map((u) => (
                                  <option key={u.code} value={u.code}>
                                    {u.code}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-2 text-center">
                              <input
                                type="number"
                                min="1"
                                value={it.cantidad}
                                onChange={(e) =>
                                  updateItemRow(idx, {
                                    cantidad: Math.max(1, parseInt(e.target.value, 10) || 1),
                                  })
                                }
                                className="w-16 h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold text-center text-[#1c1917]"
                              />
                            </td>
                            <td className="py-2 px-2 text-right">
                              <input
                                type="number"
                                min="0"
                                step="0.001"
                                value={unitKg}
                                onChange={(e) =>
                                  updateItemRow(idx, {
                                    peso_unitario_kg: Math.max(0, parseFloat(e.target.value) || 0),
                                  })
                                }
                                className="w-20 h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-semibold text-right text-[#1c1917]"
                              />
                            </td>
                            <td className="py-2 px-2 text-right font-mono-num font-extrabold text-[#1c1917] whitespace-nowrap">
                              {formatWeight3(subKg)}
                            </td>
                            <td className="py-2 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                                className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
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

              {/* Control de Peso Bruto Total + KGM/TNE + Ajuste Manual Justificado */}
              <div className="rounded-xl bg-[#faf9f7] border border-neutral-200 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#1c1917]">
                    <Scale className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Peso Bruto Total de la Carga (SUNAT)</span>
                    <span className="font-mono-num text-neutral-500 font-semibold">
                      (Suma automática: {formatWeight3(autoSumWeightKg)} KG)
                    </span>
                  </div>
                  {pesoManualOverride ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPesoManualOverride(false);
                        setJustificacionPesoManual('');
                        setPesoBrutoInput(formatWeight3(autoGrossInSelectedUnit));
                      }}
                      className="h-7 px-2.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-300 text-[10px] font-bold text-[#1c1917] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Recalcular automático</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPesoManualOverride(true)}
                      className="h-7 px-2.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-300 text-[10px] font-bold text-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Editar peso manual (embalaje/pallets)</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Peso Bruto Total *
                    </label>
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      readOnly={!pesoManualOverride}
                      value={pesoBrutoInput}
                      onChange={(e) => setPesoBrutoInput(e.target.value)}
                      className={`w-full h-9 px-3 rounded-xl border font-mono-num font-extrabold text-[#1c1917] focus:outline-none ${
                        !pesoDraftValid
                          ? 'border-red-400 bg-red-50/50 text-red-700'
                          : pesoManualOverride
                          ? 'border-amber-400 bg-white'
                          : 'border-neutral-200 bg-neutral-100'
                      }`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Unidad
                    </label>
                    <select
                      value={unidadPeso}
                      onChange={(e) => setUnidadPeso(e.target.value as 'KGM' | 'TNE')}
                      className="w-full h-9 px-2 rounded-xl border border-neutral-200 bg-white font-mono-num font-bold text-[#1c1917] cursor-pointer"
                    >
                      <option value="KGM">KGM (Kg)</option>
                      <option value="TNE">TNE (Ton)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      N° Bultos *
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={bultos}
                      onChange={(e) => setBultos(e.target.value.replace(/\D/g, ''))}
                      className="w-full h-9 px-2 rounded-xl border border-neutral-200 bg-white font-mono-num font-bold text-center text-[#1c1917] focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-5">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Observaciones / Referencias de despacho
                    </label>
                    <input
                      type="text"
                      value={observaciones}
                      onChange={(e) => setObservaciones(e.target.value)}
                      placeholder="Ej. Producto frágil, clave de recojo, horario de entrega..."
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                </div>

                {pesoManualOverride && (
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-800 mb-1">
                      Justificación de edición manual de peso (embalaje / pallets / cajas) *
                    </label>
                    <input
                      type="text"
                      value={justificacionPesoManual}
                      onChange={(e) => setJustificacionPesoManual(e.target.value)}
                      placeholder="Ej. Caja reforzada con espuma protectora (+0.500 KG)"
                      className="w-full h-8 px-3 rounded-lg border border-amber-300 bg-white text-[11px] text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                )}
              </div>

              {canOfferStockDeduction && (
                <label className="w-full flex items-center gap-2.5 p-2.5 rounded-xl border border-amber-200 bg-amber-50/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={descontarStock}
                    onChange={(e) => setDescontarStock(e.target.checked)}
                    className="w-4 h-4 accent-[#1c1917] rounded cursor-pointer"
                  />
                  <span className="text-[11px] font-semibold text-amber-950 leading-tight">
                    Descontar stock en Kardex automáticamente{' '}
                    <span className="font-mono-num text-[10px] text-amber-800">
                      (SALIDA POR GUÍA DE REMISIÓN)
                    </span>
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Save & Emit Bar */}
          <div className="px-5 sm:px-6 py-4 bg-[#faf9f7] border-t border-neutral-200 space-y-3">
            {saveError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs text-red-900">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-extrabold">
                      Error al guardar en Supabase (el rótulo requiere registro confirmado en BD)
                    </p>
                    <p className="text-[11px] text-red-800 break-words mt-0.5">
                      {saveError} · Ningún dato del formulario se perdió; puedes reintentar ahora.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveGuia}
                  className="h-9 px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reintentar guardado</span>
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-neutral-400" />
                <span>Valida normativa SUNAT (peso, RUC y fechas) y guarda en Supabase.</span>
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveGuia}
                className="h-11 px-6 rounded-xl bg-[#1c1917] hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-sm transition-colors disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Registrando Guía...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>Emitir y Guardar Guía de Remisión</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: LISTADO HISTÓRICO DE GUÍAS EMITIDAS */}
      {viewMode === 'history' && (
        <div className="bg-white rounded-[24px] p-5 border border-neutral-200/80 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Buscar N° guía, destinatario, DNI/RUC, agencia o destino..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {(['ALL', 'Emitida', 'Anulada'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setHistoryStatusFilter(st)}
                  className={`h-8 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    historyStatusFilter === st
                      ? 'bg-[#1c1917] text-white'
                      : 'bg-[#f7f6f4] text-neutral-600 hover:bg-neutral-200/70'
                  }`}
                >
                  {st === 'ALL' ? 'Todas' : st}
                </button>
              ))}
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="py-12 text-center rounded-2xl border border-dashed border-neutral-200 bg-[#faf9f7]">
              <Truck className="w-9 h-9 text-neutral-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-neutral-700">No hay guías de remisión registradas</p>
              <p className="text-xs text-neutral-500 mt-1">
                Emite tu primera guía desde la pestaña "Emitir Guía de Remisión (GRE)".
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 text-[11px] uppercase text-neutral-500">
                    <th className="py-2.5 pr-3">Fecha</th>
                    <th className="py-2.5 pr-3">N° Guía</th>
                    <th className="py-2.5 pr-3">Destinatario</th>
                    <th className="py-2.5 pr-3">Agencia / Modalidad</th>
                    <th className="py-2.5 pr-3 text-center">Peso / Bultos</th>
                    <th className="py-2.5 pr-3 text-center">Estado</th>
                    <th className="py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {filteredHistory.map((g) => (
                    <tr key={g.id} className="hover:bg-[#faf9f7] transition-colors">
                      <td className="py-3 pr-3 whitespace-nowrap font-mono-num text-neutral-600">
                        <div>{formatDateTime(g.fecha_emision).split(',')[0]}</div>
                        <div className="text-[10px] text-neutral-400">Trasl: {g.fecha_traslado}</div>
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <p className="font-mono-num font-extrabold text-[#1c1917]">{g.numero_completo}</p>
                        {g.doc_ref_numero && (
                          <p className="text-[10px] text-neutral-500 font-mono-num">
                            Ref: {g.doc_ref_numero}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-3 max-w-[220px]">
                        <p className="font-bold text-[#1c1917] truncate">{g.destinatario_nombre}</p>
                        <p className="text-[10px] text-neutral-500 font-mono-num truncate">
                          {g.destinatario_tipo_doc}: {g.destinatario_doc} · {g.punto_llegada}
                        </p>
                      </td>
                      <td className="py-3 pr-3 max-w-[180px]">
                        <p className="font-semibold text-neutral-800 truncate">
                          {g.modalidad.includes('Público')
                            ? g.transportista_nombre || 'Transporte Público'
                            : `Privado · ${g.placa_vehiculo || '-'}`}
                        </p>
                        <p className="text-[10px] text-neutral-500 truncate">{g.motivo_traslado}</p>
                      </td>
                      <td className="py-3 pr-3 text-center font-mono-num whitespace-nowrap">
                        <span className="font-bold text-[#1c1917]">
                          {formatWeight3(g.peso_bruto_kg)} {g.unidad_peso || 'KGM'}
                        </span>
                        <span className="block text-[10px] text-neutral-500">
                          {g.bultos} bulto(s)
                        </span>
                      </td>
                      <td className="py-3 pr-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            g.estado === 'Emitida'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          {g.estado === 'Emitida' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Ban className="w-3 h-3" />
                          )}
                          {g.estado}
                        </span>
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setRotuloTargetGuia(g)}
                            title="Generar Rótulo de Envío PDF (dimensiones editables)"
                            className="h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <span>🏷️ Rótulo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailGuia(g)}
                            title="Ver detalle"
                            className="h-8 px-2.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-200 text-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                printGuiaRemisionDoc(g, company, logos);
                              } catch (err) {
                                onNotify({
                                  type: 'error',
                                  title: 'No se pudo imprimir la guía',
                                  message:
                                    err instanceof Error
                                      ? err.message
                                      : 'Error al abrir el diálogo de impresión.',
                                });
                              }
                            }}
                            title="Imprimir Guía (elegir impresora)"
                            className="h-8 px-2.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const file = exportGuiaRemisionDocToPdf(g, company, logos);
                              onNotify({
                                type: 'success',
                                title: 'PDF oficial descargado',
                                message: `Se descargó ${file} con fondos claros y QR SUNAT.`,
                              });
                            }}
                            title={`Descargar ${g.numero_completo}.pdf`}
                            className="h-8 px-2.5 rounded-lg bg-[#1c1917] hover:bg-neutral-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                          <a
                            href={buildWhatsAppUrl(g)}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Enviar aviso de despacho por WhatsApp"
                            className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          {g.estado === 'Emitida' && (
                            <button
                              type="button"
                              disabled={annullingId === g.id}
                              onClick={() => handleAnnulGuia(g)}
                              title="Anular Guía"
                              className="h-8 px-2 rounded-lg bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-500 hover:text-red-600 inline-flex items-center cursor-pointer disabled:opacity-40"
                            >
                              {annullingId === g.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Ban className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* DETAIL / POST-EMISSION MODAL */}
      {detailGuia &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setDetailGuia(null);
            }}
            className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-2xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[90dvh] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-extrabold text-[#1c1917] flex items-center gap-2">
                    <span>Guía de Remisión {detailGuia.numero_completo}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        detailGuia.estado === 'Emitida'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {detailGuia.estado}
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500">
                    {detailGuia.destinatario_nombre} ·{' '}
                    {detailGuia.destinatario_tipo_doc === 'RUC' ? 'RUC (6)' : 'DNI (1)'}:{' '}
                    {detailGuia.destinatario_doc}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRotuloTargetGuia(detailGuia)}
                    className="h-9 px-3.5 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <span>🏷️ Rótulo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        printGuiaRemisionDoc(detailGuia, company, logos);
                      } catch (err) {
                        onNotify({
                          type: 'error',
                          title: 'No se pudo imprimir la guía',
                          message:
                            err instanceof Error
                              ? err.message
                              : 'Error al abrir el diálogo de impresión.',
                        });
                      }
                    }}
                    className="h-9 px-3.5 rounded-full bg-[#18181b] hover:bg-neutral-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Imprimir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const file = exportGuiaRemisionDocToPdf(detailGuia, company, logos);
                      onNotify({
                        type: 'success',
                        title: 'PDF Oficial SUNAT descargado',
                        message: `Se descargó ${file} con fondos claros y QR.`,
                      });
                    }}
                    className="h-9 px-3.5 rounded-full bg-white hover:bg-neutral-100 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Descargar Guía PDF ({detailGuia.numero_completo}.pdf)</span>
                  </button>
                  <a
                    href={buildWhatsAppUrl(detailGuia)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setDetailGuia(null)}
                    aria-label="Cerrar detalle"
                    className="w-9 h-9 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-2xl bg-[#faf9f7] border border-neutral-200">
                  <div>
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Traslado</p>
                    <p className="font-mono-num font-bold text-[#1c1917]">{detailGuia.fecha_traslado}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Motivo</p>
                    <p className="font-bold text-[#1c1917] truncate">
                      {detailGuia.motivo_traslado}
                      {detailGuia.motivo_otros_detalle ? `: ${detailGuia.motivo_otros_detalle}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Peso / Bultos</p>
                    <p className="font-mono-num font-bold text-[#1c1917]">
                      {formatWeight3(detailGuia.peso_bruto_kg)} {detailGuia.unidad_peso || 'KGM'} ·{' '}
                      {detailGuia.bultos} bulto(s)
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Doc. Ref.</p>
                    <p className="font-mono-num font-bold text-[#1c1917] truncate">
                      {detailGuia.doc_ref_numero || 'Sin comprobante'}
                    </p>
                  </div>
                </div>

                {detailGuia.peso_editado_manual && detailGuia.justificacion_peso_manual && (
                  <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <strong>Ajuste manual de peso:</strong> {detailGuia.justificacion_peso_manual} (Suma neta ítems:{' '}
                    {formatWeight3(detailGuia.peso_calculado_kg)} KG)
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-2xl border border-neutral-200 bg-white">
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Punto de Partida</p>
                    <p className="font-semibold text-[#1c1917] mt-0.5">{detailGuia.punto_partida}</p>
                    {(detailGuia.partida_distrito || detailGuia.partida_departamento) && (
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {[
                          detailGuia.partida_departamento,
                          detailGuia.partida_provincia,
                          detailGuia.partida_distrito,
                        ]
                          .filter(Boolean)
                          .join(' / ')}
                        {detailGuia.partida_ubigeo ? ` · Ubigeo ${detailGuia.partida_ubigeo}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="p-3 rounded-2xl border border-neutral-200 bg-white">
                    <p className="text-[10px] font-bold text-neutral-500 uppercase">Punto de Llegada</p>
                    <p className="font-semibold text-[#1c1917] mt-0.5">{detailGuia.punto_llegada}</p>
                    {(detailGuia.llegada_distrito || detailGuia.llegada_departamento) && (
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {[
                          detailGuia.llegada_departamento,
                          detailGuia.llegada_provincia,
                          detailGuia.llegada_distrito,
                        ]
                          .filter(Boolean)
                          .join(' / ')}
                        {detailGuia.llegada_ubigeo ? ` · Ubigeo ${detailGuia.llegada_ubigeo}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="p-3 rounded-2xl border border-neutral-200 bg-white">
                  <p className="text-[10px] font-bold text-neutral-500 uppercase">{detailGuia.modalidad}</p>
                  {detailGuia.modalidad.includes('Público') ? (
                    <p className="font-semibold text-[#1c1917] mt-0.5">
                      {detailGuia.transportista_nombre} · RUC:{' '}
                      <span className="font-mono-num">{detailGuia.transportista_ruc}</span>
                    </p>
                  ) : (
                    <p className="font-semibold text-[#1c1917] mt-0.5">
                      Placa: <span className="font-mono-num">{detailGuia.placa_vehiculo}</span> · Chofer:{' '}
                      {detailGuia.conductor_nombre} ({detailGuia.conductor_tipo_doc || 'DNI'}{' '}
                      {detailGuia.conductor_dni} / Lic. {detailGuia.conductor_licencia})
                    </p>
                  )}
                </div>

                <div className="rounded-2xl border border-neutral-200 overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#f7f6f4] border-b border-neutral-200 font-bold text-[#1c1917]">
                    Bienes Trasladados ({detailGuia.items.length})
                  </div>
                  <div className="divide-y divide-neutral-100">
                    {detailGuia.items.map((it, idx) => (
                      <div key={`${it.cod_prod}-${idx}`} className="px-3.5 py-2 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1c1917]">{it.producto}</p>
                          <p className="text-[11px] font-mono-num text-neutral-500">
                            {it.cod_prod} · {it.unidad_medida} · {formatWeight3(it.peso_unitario_kg)} KG/u
                            {it.seriales && it.seriales.length > 0 ? ` · S/N: ${it.seriales.join(', ')}` : ''}
                          </p>
                        </div>
                        <div className="text-right font-mono-num shrink-0">
                          <p className="font-extrabold text-[#1c1917]">
                            {it.cantidad} {it.unidad_medida}
                          </p>
                          <p className="text-[11px] text-neutral-600">
                            {formatWeight3(it.peso_total_kg)} KG
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      <RotuloEnvioModal
        isOpen={Boolean(rotuloTargetGuia)}
        guiaId={rotuloTargetGuia?.id || null}
        fallbackGuiaNumero={rotuloTargetGuia?.numero_completo}
        company={company}
        onClose={() => setRotuloTargetGuia(null)}
        onNotify={onNotify}
      />
    </div>
  );
};
