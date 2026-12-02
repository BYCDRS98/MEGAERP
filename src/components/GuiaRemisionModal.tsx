import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Truck,
  X,
  Search,
  Plus,
  Trash2,
  MapPin,
  Package,
  UserSearch,
  Loader2,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Lock,
  Send,
  Download,
  Printer,
  MessageCircle,
  RotateCcw,
  Building2,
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
  type SunatVerifiedCarrier,
} from '../lib/utils';
import { exportGuiaRemisionDocToPdf, printGuiaRemisionDoc } from '../lib/exporters';
import { RotuloEnvioModal } from './RotuloEnvioModal';

interface CarrierSunatValidation {
  status: 'idle' | 'validating' | 'verified' | 'error';
  ruc?: string;
  estado?: string;
  condicion?: string;
  direccion?: string;
  source?: string;
  message?: string;
}

export interface GuiaRemisionModalProps {
  isOpen: boolean;
  onClose: () => void;
  venta?: VentaDoc | null;
  garantia?: GarantiaDoc | null;
  ventas: VentaDoc[];
  garantias?: GarantiaDoc[];
  productos: ProductoDoc[];
  clientes: ClienteDoc[];
  guiasRemision: GuiaRemisionDoc[];
  company: CompanyInfo;
  logos: CorporateLogos;
  dniRucToken: string;
  currentUser: UsuarioDoc;
  onSaved?: (savedGuia: GuiaRemisionDoc) => Promise<void> | void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildWhatsAppDispatchUrl(guia: GuiaRemisionDoc): string {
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

export const GuiaRemisionModal: React.FC<GuiaRemisionModalProps> = ({
  isOpen,
  onClose,
  venta = null,
  garantia = null,
  ventas,
  garantias = [],
  productos,
  clientes,
  guiasRemision,
  company,
  logos,
  dniRucToken,
  currentUser,
  onSaved,
  onNotify,
}) => {
  const isAdmin = currentUser.rol === 'admin';
  const todayIso = useMemo(() => getTodayIso(), []);

  // --- 1. Comprobante & Traslado (SUNAT) ---
  const [serie, setSerie] = useState('T001');
  const [correlativo, setCorrelativo] = useState('');
  const [correlativoTouched, setCorrelativoTouched] = useState(false);
  const [fechaTraslado, setFechaTraslado] = useState(todayIso);
  const [motivoTraslado, setMotivoTraslado] = useState<string>('01 - Venta');
  const [motivoOtrosDetalle, setMotivoOtrosDetalle] = useState('');
  const [modalidad, setModalidad] = useState<GuiaModalidadTransporte>('01 - Transporte Público');
  const [docRefTipo, setDocRefTipo] = useState<GuiaDocRefTipo>('Sin comprobante');
  const [docRefId, setDocRefId] = useState<string>('');
  const [docRefNumero, setDocRefNumero] = useState<string>('');

  // --- 2. Rutas: Punto de Partida / Llegada ---
  const [puntoPartida, setPuntoPartida] = useState('');
  const [partidaDep, setPartidaDep] = useState('');
  const [partidaProv, setPartidaProv] = useState('');
  const [partidaDist, setPartidaDist] = useState('');
  const [partidaUbigeo, setPartidaUbigeo] = useState('');

  const [puntoLlegada, setPuntoLlegada] = useState('');
  const [llegadaDep, setLlegadaDep] = useState('');
  const [llegadaProv, setLlegadaProv] = useState('');
  const [llegadaDist, setLlegadaDist] = useState('');
  const [llegadaUbigeo, setLlegadaUbigeo] = useState('');

  // --- 3. Destinatario (Catálogo 06 SUNAT) ---
  const [destTipoDoc, setDestTipoDoc] = useState<'DNI' | 'RUC'>('DNI');
  const [destDoc, setDestDoc] = useState('');
  const [destNombre, setDestNombre] = useState('');
  const [destCelular, setDestCelular] = useState('');
  const [destLookupLoading, setDestLookupLoading] = useState(false);

  // --- 4. Transportista (Público SUNAT) / Conductor (Privado) ---
  const [transportistaRuc, setTransportistaRuc] = useState('');
  const [transportistaNombre, setTransportistaNombre] = useState('');
  const [carrierSunat, setCarrierSunat] = useState<CarrierSunatValidation>({ status: 'idle' });

  const [placaVehiculo, setPlacaVehiculo] = useState('');
  const [conductorTipoDoc, setConductorTipoDoc] = useState<'DNI' | 'CE'>('DNI');
  const [conductorDni, setConductorDni] = useState('');
  const [conductorLicencia, setConductorLicencia] = useState('');
  const [conductorNombre, setConductorNombre] = useState('');

  // --- 5. Control Exhaustivo de Peso, Bultos y Bienes ---
  const [unidadPeso, setUnidadPeso] = useState<'KGM' | 'TNE'>('KGM');
  const [pesoBrutoInput, setPesoBrutoInput] = useState('0.000');
  const [pesoManualOverride, setPesoManualOverride] = useState(false);
  const [justificacionPesoManual, setJustificacionPesoManual] = useState('');
  const [bultos, setBultos] = useState('1');
  const [observaciones, setObservaciones] = useState('');
  const [items, setItems] = useState<GuiaRemisionItem[]>([]);
  const [descontarStock, setDescontarStock] = useState(false);

  // --- Buscador de catálogo / ítem manual ---
  const [catalogSearch, setCatalogSearch] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualSku, setManualSku] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualUnit, setManualUnit] = useState('NIU');
  const [manualUnitWeight, setManualUnitWeight] = useState('0.500');
  const [manualSerials, setManualSerials] = useState('');

  // --- Submission & Post-emission state ---
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [emittedGuia, setEmittedGuia] = useState<GuiaRemisionDoc | null>(null);
  const [rotuloModalOpen, setRotuloModalOpen] = useState(false);
  const [formAttempted, setFormAttempted] = useState(false);

  const suggestedCorrelativo = useMemo(
    () => getNextGuiaCorrelativo(guiasRemision, serie),
    [guiasRemision, serie]
  );

  useEffect(() => {
    if (!correlativoTouched) {
      setCorrelativo(suggestedCorrelativo);
    }
  }, [suggestedCorrelativo, correlativoTouched]);

  const confirmedSales = useMemo(
    () => ventas.filter((v) => v.estado !== 'anulada'),
    [ventas]
  );

  const catalogMatches = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return [];
    return productos
      .filter((p) => p.estado !== 'anulado')
      .filter(
        (p) =>
          (p.producto || '').toLowerCase().includes(q) ||
          (p.cod_prod || '').toLowerCase().includes(q) ||
          (p.marca || '').toLowerCase().includes(q) ||
          (p.modelo || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [productos, catalogSearch]);

  // Automatic weight sum Σ(Cantidad * Peso Unitario) in KG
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

  // Keep pesoBrutoInput auto-synced with Σ(Subtotal Peso) unless manually overridden
  useEffect(() => {
    if (!pesoManualOverride) {
      setPesoBrutoInput(formatWeight3(autoGrossInSelectedUnit));
    }
  }, [autoGrossInSelectedUnit, pesoManualOverride]);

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

  const applySaleData = (v: VentaDoc) => {
    const meta = getSaleDocumentMeta(v, company);
    const cleanDoc = (v.cliente_dni || '').replace(/\D/g, '');
    const mappedRefTipo: GuiaDocRefTipo =
      meta.docType === 'Factura'
        ? '01 - Factura'
        : meta.docType === 'Boleta'
        ? '03 - Boleta'
        : 'Venta';

    setDocRefTipo(mappedRefTipo);
    setDocRefId(v.id);
    setDocRefNumero(meta.docCode);
    setMotivoTraslado('01 - Venta');
    setMotivoOtrosDetalle('');
    setDescontarStock(false);
    setPuntoPartida((v.empresa_direccion || company.direccion || '').trim());
    setPuntoLlegada((v.cliente_direccion || '').trim());
    setDestTipoDoc(v.cliente_tipo_doc || (cleanDoc.length === 11 ? 'RUC' : 'DNI'));
    setDestDoc(cleanDoc);
    setDestNombre((v.cliente_nombre || '').trim());
    setDestCelular((v.cliente_celular || '').replace(/\D/g, '').slice(0, 9));
    setObservaciones((v.comentarios || '').trim());
    setPesoManualOverride(false);
    setJustificacionPesoManual('');

    const mappedItems: GuiaRemisionItem[] = (v.items || []).map((it) => {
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
    });
    setItems(mappedItems);
  };

  const applyWarrantyData = (gar: GarantiaDoc) => {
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
    setDestCelular((gar.cliente_celular || '').replace(/\D/g, '').slice(0, 9));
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
  };

  const resetAllFields = () => {
    setSerie('T001');
    setCorrelativoTouched(false);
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
    setCarrierSunat({ status: 'idle' });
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
    setCatalogSearch('');
    setShowManualForm(false);
    setFormAttempted(false);
    setSaveError(null);
    setEmittedGuia(null);
    setRotuloModalOpen(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    resetAllFields();
    if (venta) {
      applySaleData(venta);
    } else if (garantia) {
      applyWarrantyData(garantia);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, venta?.id, garantia?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, saving, onClose]);

  const isLinkedSaleDoc =
    Boolean(docRefId) &&
    (docRefTipo === 'Venta' || docRefTipo === '01 - Factura' || docRefTipo === '03 - Boleta');

  const canOfferStockDeduction = useMemo(() => {
    const isStockMotive =
      motivoTraslado.startsWith('01') ||
      motivoTraslado.startsWith('04') ||
      motivoTraslado.startsWith('18');
    const hasCatalogPhysicalItems = items.some(
      (it) => !it.es_manual && !it.es_servicio && Boolean(it.producto_id)
    );
    return !isLinkedSaleDoc && isStockMotive && hasCatalogPhysicalItems;
  }, [isLinkedSaleDoc, motivoTraslado, items]);

  useEffect(() => {
    if (!canOfferStockDeduction && descontarStock) {
      setDescontarStock(false);
    }
  }, [canOfferStockDeduction, descontarStock]);

  // Real-time SUNAT validations
  const parsedPeso = parseFloat(pesoBrutoInput);
  const pesoValid = Number.isFinite(parsedPeso) && parsedPeso > 0;
  const parsedBultos = parseInt(bultos, 10);
  const bultosValid = Number.isFinite(parsedBultos) && parsedBultos >= 1;
  const fechaTrasladoValid = Boolean(fechaTraslado) && fechaTraslado >= todayIso;
  const cleanCarrierRuc = transportistaRuc.replace(/\D/g, '');
  const carrierRucChecksumOk = cleanCarrierRuc.length === 11 && isValidPeruvianRuc(cleanCarrierRuc);
  const isCarrierSunatVerified =
    carrierSunat.status === 'verified' && carrierSunat.ruc === cleanCarrierRuc;
  const partidaUbigeoInvalid = partidaUbigeo.length > 0 && partidaUbigeo.length !== 6;
  const llegadaUbigeoInvalid = llegadaUbigeo.length > 0 && llegadaUbigeo.length !== 6;

  const handleSelectQuickCarrier = (carrier: SunatVerifiedCarrier) => {
    setTransportistaRuc(carrier.ruc);
    setTransportistaNombre(carrier.razonSocial);
    setCarrierSunat({
      status: 'verified',
      ruc: carrier.ruc,
      estado: carrier.estadoSunat,
      condicion: carrier.condicionSunat,
      direccion: carrier.domicilioFiscal,
      source: 'Padrón SUNAT Verificado',
      message: `${carrier.estadoSunat} · ${carrier.condicionSunat}`,
    });
  };

  const handleValidateCarrierSunat = async (silent = false): Promise<boolean> => {
    const clean = transportistaRuc.replace(/\D/g, '');
    if (clean.length !== 11) {
      setCarrierSunat({
        status: 'error',
        ruc: clean,
        message: 'El RUC del transportista debe tener exactamente 11 dígitos.',
      });
      if (!silent) {
        onNotify({
          type: 'warning',
          title: 'RUC incompleto',
          message: 'Ingresa los 11 dígitos del RUC de la empresa de transporte.',
        });
      }
      return false;
    }

    if (!isValidPeruvianRuc(clean)) {
      setCarrierSunat({
        status: 'error',
        ruc: clean,
        message: 'RUC inválido según dígito verificador SUNAT (Módulo 11).',
      });
      if (!silent) {
        onNotify({
          type: 'error',
          title: 'RUC no válido ante SUNAT',
          message: `El RUC ${clean} no cumple el algoritmo oficial Módulo 11 de SUNAT.`,
        });
      }
      return false;
    }

    const knownCarrier = findVerifiedSunatCarrierByRuc(clean);
    setCarrierSunat({ status: 'validating', ruc: clean });

    try {
      const res = await lookupDniOrRuc(clean, dniRucToken, 'RUC');
      const estado = (res.estado || knownCarrier?.estadoSunat || 'ACTIVO').toUpperCase();
      const condicion = (res.condicion || knownCarrier?.condicionSunat || 'HABIDO').toUpperCase();

      if (estado.includes('BAJA') || estado.includes('SUSPENSION')) {
        setCarrierSunat({
          status: 'error',
          ruc: clean,
          estado,
          condicion,
          message: `Transportista no habilitado en SUNAT (${estado} / ${condicion}).`,
        });
        if (!silent) {
          onNotify({
            type: 'error',
            title: 'Transportista inactivo en SUNAT',
            message: `${res.nombre} figura como ${estado} (${condicion}).`,
          });
        }
        return false;
      }

      setTransportistaNombre(res.nombre);
      setCarrierSunat({
        status: 'verified',
        ruc: clean,
        estado,
        condicion,
        direccion: res.direccion || knownCarrier?.domicilioFiscal,
        source: res.source || 'SUNAT Oficial',
        message: `${estado} · ${condicion}`,
      });
      if (!silent) {
        onNotify({
          type: 'success',
          title: 'Transportista validado en SUNAT',
          message: `${res.nombre} (${estado} / ${condicion}).`,
        });
      }
      return true;
    } catch (err) {
      if (knownCarrier) {
        setTransportistaNombre(knownCarrier.razonSocial);
        setCarrierSunat({
          status: 'verified',
          ruc: knownCarrier.ruc,
          estado: knownCarrier.estadoSunat,
          condicion: knownCarrier.condicionSunat,
          direccion: knownCarrier.domicilioFiscal,
          source: 'Padrón SUNAT Verificado',
          message: `${knownCarrier.estadoSunat} · ${knownCarrier.condicionSunat}`,
        });
        return true;
      }
      const errMsg =
        err instanceof Error
          ? err.message
          : 'No se pudo consultar el RUC del transportista en SUNAT.';
      setCarrierSunat({ status: 'error', ruc: clean, message: errMsg });
      if (!silent) {
        onNotify({
          type: 'warning',
          title: 'Validación SUNAT pendiente',
          message: errMsg,
        });
      }
      return false;
    }
  };

  const handleLookupDestinatario = async () => {
    const clean = destDoc.replace(/\D/g, '');
    const expected = destTipoDoc === 'RUC' ? 11 : 8;
    if (clean.length !== expected) {
      onNotify({
        type: 'warning',
        title: `${destTipoDoc} inválido`,
        message: `Ingresa exactamente ${expected} dígitos para consultar ${destTipoDoc}.`,
      });
      return;
    }

    if (destTipoDoc === 'RUC' && !isValidPeruvianRuc(clean)) {
      onNotify({
        type: 'warning',
        title: 'RUC inválido',
        message: 'El RUC del destinatario no pasa la validación Módulo 11 de SUNAT.',
      });
      return;
    }

    const localClient = clientes.find((c) => (c.num_doc || '').replace(/\D/g, '') === clean);
    if (localClient) {
      setDestNombre(localClient.nombre);
      if (localClient.telefono) setDestCelular(localClient.telefono.replace(/\D/g, '').slice(0, 9));
      if (localClient.direccion && !puntoLlegada.trim()) setPuntoLlegada(localClient.direccion);
      onNotify({
        type: 'success',
        title: 'Destinatario encontrado',
        message: `Datos cargados desde tu directorio: ${localClient.nombre}`,
      });
      return;
    }

    setDestLookupLoading(true);
    try {
      const res = await lookupDniOrRuc(clean, dniRucToken, destTipoDoc);
      setDestNombre(res.nombre);
      if (res.direccion && !puntoLlegada.trim()) setPuntoLlegada(res.direccion);
      onNotify({
        type: 'success',
        title: `${destTipoDoc} validado (${res.source})`,
        message: res.nombre,
      });
    } catch (err) {
      onNotify({
        type: 'warning',
        title: 'No se encontró en consulta automática',
        message:
          err instanceof Error
            ? err.message
            : 'Puedes escribir el nombre o razón social manualmente.',
      });
    } finally {
      setDestLookupLoading(false);
    }
  };

  const handleAddCatalogProduct = (prod: ProductoDoc) => {
    const isSrv = isServiceProduct(prod);
    const defaultUnitKg =
      Number(prod.peso_unitario_kg) > 0
        ? roundWeight3(Number(prod.peso_unitario_kg))
        : getDefaultUnitWeightKg(prod.categoria, isSrv);

    setItems((prev) => {
      const idx = prev.findIndex((it) => it.producto_id === prod.id && !it.es_manual);
      if (idx >= 0) {
        return prev.map((it, i) => {
          if (i !== idx) return it;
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
    const desc = manualDesc.trim();
    if (!desc) {
      onNotify({
        type: 'warning',
        title: 'Descripción requerida',
        message: 'Ingresa el nombre o descripción del bien a trasladar.',
      });
      return;
    }
    const qty = Math.max(1, parseInt(manualQty, 10) || 1);
    const unitKg = Math.max(0, roundWeight3(parseFloat(manualUnitWeight) || 0));
    const serials = manualSerials
      .split(/[\n,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    setItems((prev) => [
      ...prev,
      {
        cod_prod: manualSku.trim().toUpperCase() || `MAN-${prev.length + 1}`,
        producto: desc,
        unidad_medida: manualUnit || 'NIU',
        cantidad: qty,
        peso_unitario_kg: unitKg,
        peso_total_kg: roundWeight3(qty * unitKg),
        seriales: serials,
        es_manual: true,
      },
    ]);
    setManualSku('');
    setManualDesc('');
    setManualQty('1');
    setManualUnit('NIU');
    setManualUnitWeight('0.500');
    setManualSerials('');
    setShowManualForm(false);
  };

  const handleUpdateItem = (index: number, patch: Partial<GuiaRemisionItem>) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const merged = { ...it, ...patch };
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

  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormAttempted(true);

    const warn = (title: string, message: string) => {
      onNotify({ type: 'warning', title, message });
    };

    if (!serie.trim()) return warn('Serie requerida', 'Ingresa una serie oficial (ej. T001).');
    if (!fechaTrasladoValid) {
      return warn(
        'Fecha de traslado inválida',
        `La fecha de inicio de traslado debe ser igual o posterior a hoy (${todayIso}).`
      );
    }
    if (!motivoTraslado) return warn('Motivo requerido', 'Selecciona un motivo de traslado SUNAT (Catálogo 20).');
    if (motivoTraslado.startsWith('13') && !motivoOtrosDetalle.trim()) {
      return warn(
        'Especifica el motivo',
        'Al seleccionar "13 - Otros" debes detallar el motivo específico del traslado.'
      );
    }
    if (!puntoPartida.trim()) return warn('Punto de partida requerido', 'Ingresa la dirección de origen.');
    if (partidaUbigeoInvalid) return warn('Ubigeo partida incompleto', 'El Ubigeo SUNAT debe tener exactamente 6 dígitos.');
    if (!puntoLlegada.trim()) return warn('Punto de llegada requerido', 'Ingresa la dirección de destino o agencia.');
    if (llegadaUbigeoInvalid) return warn('Ubigeo llegada incompleto', 'El Ubigeo SUNAT debe tener exactamente 6 dígitos.');

    const cleanDestDoc = destDoc.replace(/\D/g, '');
    const expectedDestLen = destTipoDoc === 'RUC' ? 11 : 8;
    if (cleanDestDoc.length !== expectedDestLen) {
      return warn(
        `${destTipoDoc} del destinatario incompleto`,
        `Debe tener exactamente ${expectedDestLen} dígitos.`
      );
    }
    if (destTipoDoc === 'RUC' && !isValidPeruvianRuc(cleanDestDoc)) {
      return warn('RUC destinatario inválido', 'El RUC del destinatario no cumple la validación SUNAT.');
    }
    if (!destNombre.trim()) {
      return warn('Destinatario requerido', 'Ingresa el nombre o razón social del destinatario.');
    }

    if (modalidad === '01 - Transporte Público') {
      if (cleanCarrierRuc.length !== 11 || !isValidPeruvianRuc(cleanCarrierRuc)) {
        return warn(
          'RUC de transportista inválido ante SUNAT',
          'Ingresa un RUC válido de 11 dígitos (Módulo 11 SUNAT) o selecciona Shalom, Olva Courier o Marvisur.'
        );
      }
      if (!isCarrierSunatVerified) {
        const verified = await handleValidateCarrierSunat(true);
        if (!verified && !transportistaNombre.trim()) {
          return warn(
            'Valida el transportista en SUNAT',
            'Presiona "Validar SUNAT" para verificar el RUC y razón social de la empresa de transporte.'
          );
        }
      }
      if (!transportistaNombre.trim()) {
        return warn(
          'Razón social del transportista requerida',
          'Valida el RUC en SUNAT o selecciona una agencia verificada.'
        );
      }
    } else {
      if (!placaVehiculo.trim()) {
        return warn('Placa requerida', 'En Transporte Privado debes ingresar la placa principal del vehículo.');
      }
      const cleanCondDoc =
        conductorTipoDoc === 'DNI'
          ? conductorDni.replace(/\D/g, '')
          : conductorDni.trim().toUpperCase();
      if (conductorTipoDoc === 'DNI' && cleanCondDoc.length !== 8) {
        return warn('DNI del chofer requerido', 'El DNI del conductor debe tener exactamente 8 dígitos.');
      }
      if (conductorTipoDoc === 'CE' && cleanCondDoc.length < 6) {
        return warn('CE del chofer requerido', 'Ingresa el número de Carnet de Extranjería del conductor.');
      }
      if (!conductorLicencia.trim()) {
        return warn('Licencia requerida', 'Ingresa el número de licencia de conducir (Brevete).');
      }
      if (!conductorNombre.trim()) {
        return warn('Conductor requerido', 'Ingresa el nombre completo del chofer.');
      }
    }

    const validItems = items.filter((it) => it.producto.trim() && it.cantidad > 0);
    if (validItems.length === 0) {
      return warn('Sin bienes a trasladar', 'Agrega al menos un producto o ítem a la Guía de Remisión.');
    }

    if (!pesoValid) {
      return warn(
        'Peso bruto total inválido',
        `El Peso Bruto Total (${unidadPeso}) es obligatorio para SUNAT y debe ser mayor a 0.`
      );
    }
    if (pesoManualOverride && !justificacionPesoManual.trim()) {
      return warn(
        'Justifica el peso manual',
        'Ingresa el motivo del ajuste manual de peso (ej. embalaje extra, cajas o pallets).'
      );
    }
    if (!bultosValid) {
      return warn(
        'Número de bultos inválido',
        'El número total de bultos o paquetes debe ser un entero mayor o igual a 1.'
      );
    }

    setSaveError(null);
    setSaving(true);
    try {
      const saved = await createGuiaRemisionInSupabase({
        serie: serie.trim().toUpperCase(),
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
        destinatario_doc: cleanDestDoc,
        destinatario_nombre: destNombre.trim(),
        destinatario_celular: destCelular.replace(/\D/g, '').slice(0, 9),
        transportista_ruc: modalidad === '01 - Transporte Público' ? cleanCarrierRuc : '',
        transportista_nombre:
          modalidad === '01 - Transporte Público' ? transportistaNombre.trim() : '',
        placa_vehiculo: modalidad === '02 - Transporte Privado' ? placaVehiculo.trim().toUpperCase() : '',
        conductor_tipo_doc: modalidad === '02 - Transporte Privado' ? conductorTipoDoc : 'DNI',
        conductor_dni:
          modalidad === '02 - Transporte Privado'
            ? conductorTipoDoc === 'DNI'
              ? conductorDni.replace(/\D/g, '').slice(0, 8)
              : conductorDni.trim().toUpperCase().slice(0, 12)
            : '',
        conductor_licencia:
          modalidad === '02 - Transporte Privado' ? conductorLicencia.trim().toUpperCase() : '',
        conductor_nombre: modalidad === '02 - Transporte Privado' ? conductorNombre.trim() : '',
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

      await onSaved?.(saved);
      setSaveError(null);
      setEmittedGuia(saved);
      onNotify({
        type: 'success',
        title: `Guía ${saved.numero_completo} emitida`,
        message: saved.desconto_stock
          ? 'Guardada en Supabase con descuento atómico de stock en Kardex.'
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
        title: 'Error al registrar guía en Supabase',
        message: `${errMsg} Tus datos ingresados se conservan para reintentar.`,
      });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  const previewNumero = `${(serie || 'T001').toUpperCase()}-${(correlativo || suggestedCorrelativo).padStart(8, '0')}`;
  const totalUnits = items.reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-[9999] bg-black/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-white w-full max-w-5xl max-h-[94vh] rounded-[24px] shadow-2xl border border-neutral-200 flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 bg-[#1c1917] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display text-sm sm:text-base font-extrabold leading-tight truncate">
                  Guía de Remisión Remitente Electrónica (GRE)
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono-num text-[11px] font-bold text-emerald-300">
                  {emittedGuia ? emittedGuia.numero_completo : previewNumero}
                </span>
              </div>
              <p className="text-[11px] text-neutral-300 truncate">
                Formato Oficial SUNAT Perú · Control Exacto de Pesos (KGM/TNE) · Catálogo 20 / 18 / 06 / 03
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Cerrar modal"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* POST-EMISSION SUCCESS VIEW */}
        {emittedGuia ? (
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 bg-[#faf9f7]">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-emerald-950">
                    Guía {emittedGuia.numero_completo} emitida y registrada en Supabase
                  </p>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    {emittedGuia.desconto_stock
                      ? 'Salida atómica registrada en Kardex (SALIDA POR GUÍA DE REMISIÓN).'
                      : 'Formato oficial A4 SUNAT (fondos claros, 7 columnas con peso y QR) listo para descargar o imprimir.'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold">
                Emitida
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Destinatario & Comprobante
                </p>
                <p className="text-sm font-extrabold text-[#1c1917]">{emittedGuia.destinatario_nombre}</p>
                <p className="text-neutral-600 font-mono-num">
                  {emittedGuia.destinatario_tipo_doc === 'RUC' ? 'RUC (6)' : 'DNI (1)'}: {emittedGuia.destinatario_doc}
                  {emittedGuia.destinatario_celular ? ` · Cel: ${emittedGuia.destinatario_celular}` : ''}
                </p>
                <p className="text-neutral-600">
                  <strong>Motivo:</strong> {emittedGuia.motivo_traslado}
                  {emittedGuia.motivo_otros_detalle ? ` (${emittedGuia.motivo_otros_detalle})` : ''} ·{' '}
                  <strong>Traslado:</strong> {emittedGuia.fecha_traslado}
                </p>
                {emittedGuia.doc_ref_numero && (
                  <p className="text-neutral-600">
                    <strong>Doc. Ref.:</strong> {emittedGuia.doc_ref_tipo} {emittedGuia.doc_ref_numero}
                  </p>
                )}
              </div>

              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Transporte & Peso Total
                </p>
                <p className="font-bold text-[#1c1917]">{emittedGuia.modalidad}</p>
                {emittedGuia.modalidad.includes('Público') ? (
                  <p className="text-neutral-700">
                    <strong>{emittedGuia.transportista_nombre}</strong> · RUC{' '}
                    <span className="font-mono-num">{emittedGuia.transportista_ruc}</span>
                  </p>
                ) : (
                  <p className="text-neutral-700">
                    Placa <strong className="font-mono-num">{emittedGuia.placa_vehiculo}</strong> · Chofer:{' '}
                    {emittedGuia.conductor_nombre} ({emittedGuia.conductor_tipo_doc || 'DNI'}{' '}
                    {emittedGuia.conductor_dni} / Lic. {emittedGuia.conductor_licencia})
                  </p>
                )}
                <p className="text-neutral-800 font-mono-num font-bold">
                  Peso Bruto: {formatWeight3(emittedGuia.peso_bruto_kg)} {emittedGuia.unidad_peso} ·{' '}
                  {emittedGuia.bultos} bulto(s)
                </p>
                {emittedGuia.peso_editado_manual && emittedGuia.justificacion_peso_manual && (
                  <p className="text-[11px] text-amber-800 italic">
                    Ajuste manual: {emittedGuia.justificacion_peso_manual}
                  </p>
                )}
                <p className="text-neutral-600 truncate">
                  <strong>Ruta:</strong> {emittedGuia.punto_partida} → {emittedGuia.punto_llegada}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-neutral-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-[#f7f6f4] border-b border-neutral-200 flex items-center justify-between text-xs font-bold text-[#1c1917]">
                <span>Detalle de Bienes Trasladados ({emittedGuia.items.length})</span>
                <span className="font-mono-num">{formatDateTime(emittedGuia.fecha_emision)}</span>
              </div>
              <div className="divide-y divide-neutral-100 max-h-48 overflow-y-auto text-xs">
                {emittedGuia.items.map((it, idx) => (
                  <div key={`${it.cod_prod}-${idx}`} className="px-4 py-2 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-[#1c1917]">{it.producto}</p>
                      <p className="text-[11px] text-neutral-500 font-mono-num">
                        {it.cod_prod} · {it.unidad_medida} · {formatWeight3(it.peso_unitario_kg)} KG/u
                        {it.seriales && it.seriales.length > 0 ? ` · S/N: ${it.seriales.join(', ')}` : ''}
                      </p>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <p className="font-extrabold text-[#1c1917]">x{it.cantidad}</p>
                      <p className="text-[11px] text-neutral-600">
                        {formatWeight3(it.peso_total_kg)} KG
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Post-emission Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => resetAllFields()}
                className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-neutral-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Emitir otra Guía</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRotuloModalOpen(true)}
                  className="h-10 px-4 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-xs font-extrabold text-amber-950 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>🏷️ Rótulo</span>
                </button>
                <a
                  href={buildWhatsAppDispatchUrl(emittedGuia)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar por WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      printGuiaRemisionDoc(emittedGuia, company, logos);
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
                  className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-[#1c1917] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir Guía</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const file = exportGuiaRemisionDocToPdf(emittedGuia, company, logos);
                    onNotify({
                      type: 'success',
                      title: 'PDF Oficial SUNAT descargado',
                      message: `Se descargó ${file} con fondos claros y código QR SUNAT.`,
                    });
                  }}
                  className="h-10 px-5 rounded-xl bg-[#1c1917] hover:bg-[#2c2825] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Descargar Guía PDF ({emittedGuia.numero_completo}.pdf)</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* EMISSION FORM */
          <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-[#faf9f7] text-xs">
              {/* BLOQUE 1: Datos Generales del Comprobante (SUNAT) */}
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917]">
                    1. Datos Generales del Comprobante (SUNAT)
                  </p>
                  <span className="text-[11px] text-neutral-500 font-mono-num">
                    Emisión: {new Date().toLocaleDateString('es-PE')}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Serie {!isAdmin && <Lock className="w-3 h-3 inline text-neutral-400" />}
                    </label>
                    <input
                      type="text"
                      value={serie}
                      readOnly={!isAdmin}
                      onChange={(e) => {
                        setSerie(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4));
                        setCorrelativoTouched(false);
                      }}
                      className={`w-full h-9 px-2.5 rounded-xl border font-mono-num font-bold uppercase focus:outline-none ${
                        isAdmin
                          ? 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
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
                        setCorrelativo(e.target.value.replace(/\D/g, '').slice(0, 8));
                        setCorrelativoTouched(true);
                      }}
                      className={`w-full h-9 px-2.5 rounded-xl border font-mono-num font-bold focus:outline-none ${
                        isAdmin
                          ? 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                          : 'border-neutral-200 bg-neutral-100 text-neutral-600 cursor-not-allowed'
                      }`}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Inicio Traslado *
                    </label>
                    <input
                      type="date"
                      min={todayIso}
                      value={fechaTraslado}
                      onChange={(e) => setFechaTraslado(e.target.value)}
                      className={`w-full h-9 px-2.5 rounded-xl border font-mono-num font-semibold text-[#1c1917] focus:outline-none ${
                        !fechaTrasladoValid
                          ? 'border-red-400 bg-red-50/40'
                          : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                      }`}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Modalidad (Cat. 18 SUNAT) *
                    </label>
                    <select
                      value={modalidad}
                      onChange={(e) => setModalidad(e.target.value as GuiaModalidadTransporte)}
                      className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917] cursor-pointer"
                    >
                      <option value="01 - Transporte Público">01 - Transporte Público (Agencia)</option>
                      <option value="02 - Transporte Privado">02 - Transporte Privado (Propio)</option>
                    </select>
                  </div>

                  <div className="col-span-2 sm:col-span-6">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Motivo del Traslado (Catálogo 20 SUNAT) *
                    </label>
                    <select
                      value={motivoTraslado}
                      onChange={(e) => setMotivoTraslado(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917] cursor-pointer"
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
                      Documento de Referencia
                    </label>
                    <div className="grid grid-cols-12 gap-1.5">
                      <select
                        value={docRefTipo}
                        onChange={(e) => {
                          const next = e.target.value as GuiaDocRefTipo;
                          setDocRefTipo(next);
                          setDocRefId('');
                          setDocRefNumero('');
                        }}
                        className="col-span-5 h-9 px-2 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-semibold text-[#1c1917] cursor-pointer"
                      >
                        <option value="Sin comprobante">Sin comprobante</option>
                        <option value="03 - Boleta">03 - Boleta Electrónica</option>
                        <option value="01 - Factura">01 - Factura Electrónica</option>
                        <option value="Venta">Venta registrada</option>
                        <option value="Garantía">Orden Garantía</option>
                      </select>

                      {docRefTipo === 'Venta' ||
                      docRefTipo === '01 - Factura' ||
                      docRefTipo === '03 - Boleta' ? (
                        <div className="col-span-7 flex gap-1">
                          <select
                            value={docRefId}
                            onChange={(e) => {
                              const found = confirmedSales.find((s) => s.id === e.target.value);
                              if (found) applySaleData(found);
                              else {
                                setDocRefId('');
                                setDocRefNumero('');
                              }
                            }}
                            className="flex-1 min-w-0 h-9 px-2 rounded-xl border border-neutral-200 bg-white font-mono-num text-[#1c1917] cursor-pointer"
                          >
                            <option value="">Vincular venta...</option>
                            {confirmedSales
                              .filter((s) => {
                                if (docRefTipo === '01 - Factura') {
                                  return getSaleDocumentMeta(s, company).docType === 'Factura';
                                }
                                if (docRefTipo === '03 - Boleta') {
                                  return getSaleDocumentMeta(s, company).docType === 'Boleta';
                                }
                                return true;
                              })
                              .slice(0, 60)
                              .map((s) => {
                                const m = getSaleDocumentMeta(s, company);
                                return (
                                  <option key={s.id} value={s.id}>
                                    {m.docCode} · {s.cliente_nombre}
                                  </option>
                                );
                              })}
                          </select>
                          {!docRefId && (
                            <input
                              type="text"
                              value={docRefNumero}
                              onChange={(e) => setDocRefNumero(e.target.value.toUpperCase())}
                              placeholder={docRefTipo === '01 - Factura' ? 'F001-0001' : 'B001-0001'}
                              className="w-28 h-9 px-2 rounded-xl border border-neutral-200 bg-white font-mono-num text-[11px] text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                            />
                          )}
                        </div>
                      ) : docRefTipo === 'Garantía' ? (
                        <select
                          value={docRefId}
                          onChange={(e) => {
                            const g = garantias.find((item) => item.id === e.target.value);
                            if (g) applyWarrantyData(g);
                            else {
                              setDocRefId('');
                              setDocRefNumero('');
                            }
                          }}
                          className="col-span-7 h-9 px-2 rounded-xl border border-neutral-200 bg-white font-mono-num text-[#1c1917] cursor-pointer"
                        >
                          <option value="">Seleccionar garantía...</option>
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
                          placeholder="Referencia opcional (O/C, pedido)"
                          className="col-span-7 h-9 px-2.5 rounded-xl border border-neutral-200 bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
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
                        placeholder="Ej. Envío a servicio técnico autorizado / Préstamo demostrativo / Devolución"
                        className={`w-full h-9 px-3 rounded-xl border bg-amber-50/40 focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917] ${
                          formAttempted && !motivoOtrosDetalle.trim()
                            ? 'border-red-400'
                            : 'border-amber-300'
                        }`}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* BLOQUE 2: Puntos de Partida y Llegada (con Ubigeo 6 dígitos) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-neutral-500" />
                      <span>2A. Punto de Partida *</span>
                    </p>
                    {company.direccion && (
                      <button
                        type="button"
                        onClick={() => setPuntoPartida(company.direccion)}
                        className="text-[10px] font-bold text-neutral-500 hover:text-[#1c1917] underline cursor-pointer"
                      >
                        Dirección fiscal
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={puntoPartida}
                    onChange={(e) => setPuntoPartida(e.target.value)}
                    placeholder="Dirección fiscal / almacén principal"
                    className={`w-full h-9 px-3 rounded-xl border bg-[#f7f6f4] focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917] ${
                      formAttempted && !puntoPartida.trim() ? 'border-red-400 bg-red-50/40' : 'border-neutral-200'
                    }`}
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    <input
                      type="text"
                      value={partidaDep}
                      onChange={(e) => setPartidaDep(e.target.value)}
                      placeholder="Depto."
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={partidaProv}
                      onChange={(e) => setPartidaProv(e.target.value)}
                      placeholder="Prov."
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={partidaDist}
                      onChange={(e) => setPartidaDist(e.target.value)}
                      placeholder="Distrito"
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={partidaUbigeo}
                      onChange={(e) => setPartidaUbigeo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Ubigeo 6d"
                      className={`h-8 px-2 rounded-lg border font-mono-num text-[11px] focus:outline-none ${
                        partidaUbigeoInvalid
                          ? 'border-red-400 bg-red-50/40 text-red-700'
                          : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                      }`}
                    />
                  </div>
                </div>

                <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-2.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                    <span>2B. Punto de Llegada / Agencia *</span>
                  </p>
                  <input
                    type="text"
                    value={puntoLlegada}
                    onChange={(e) => setPuntoLlegada(e.target.value)}
                    placeholder="Dirección de destino o agencia (Ej. Agencia Shalom Trujillo)"
                    className={`w-full h-9 px-3 rounded-xl border bg-[#f7f6f4] focus:bg-white text-[#1c1917] focus:outline-none focus:border-[#1c1917] ${
                      formAttempted && !puntoLlegada.trim() ? 'border-red-400 bg-red-50/40' : 'border-neutral-200'
                    }`}
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    <input
                      type="text"
                      value={llegadaDep}
                      onChange={(e) => setLlegadaDep(e.target.value)}
                      placeholder="Depto."
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={llegadaProv}
                      onChange={(e) => setLlegadaProv(e.target.value)}
                      placeholder="Prov."
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={llegadaDist}
                      onChange={(e) => setLlegadaDist(e.target.value)}
                      placeholder="Distrito"
                      className="h-8 px-2 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-[11px] focus:outline-none focus:border-[#1c1917]"
                    />
                    <input
                      type="text"
                      value={llegadaUbigeo}
                      onChange={(e) => setLlegadaUbigeo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Ubigeo 6d"
                      className={`h-8 px-2 rounded-lg border font-mono-num text-[11px] focus:outline-none ${
                        llegadaUbigeoInvalid
                          ? 'border-red-400 bg-red-50/40 text-red-700'
                          : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* BLOQUE 3: Datos del Destinatario (Catálogo 06 SUNAT) */}
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-2.5">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917]">
                  3. Datos del Destinatario (Catálogo 06 SUNAT) *
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">Tipo Doc.</label>
                    <select
                      value={destTipoDoc}
                      onChange={(e) => {
                        const next = e.target.value as 'DNI' | 'RUC';
                        setDestTipoDoc(next);
                        setDestDoc((prev) => prev.replace(/\D/g, '').slice(0, next === 'RUC' ? 11 : 8));
                      }}
                      className="w-full h-9 px-2 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-bold text-[#1c1917] cursor-pointer"
                    >
                      <option value="DNI">1 - DNI</option>
                      <option value="RUC">6 - RUC</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Número *
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={destDoc}
                        onChange={(e) =>
                          setDestDoc(
                            e.target.value.replace(/\D/g, '').slice(0, destTipoDoc === 'RUC' ? 11 : 8)
                          )
                        }
                        placeholder={destTipoDoc === 'RUC' ? '11 dígitos' : '8 dígitos'}
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleLookupDestinatario()}
                        disabled={destLookupLoading}
                        title="Consultar DNI/RUC"
                        className="h-9 w-9 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {destLookupLoading ? (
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
                      placeholder="Nombre completo o razón social"
                      className={`w-full h-9 px-3 rounded-xl border bg-[#f7f6f4] focus:bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917] ${
                        formAttempted && !destNombre.trim() ? 'border-red-400 bg-red-50/40' : 'border-neutral-200'
                      }`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                      Celular
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      value={destCelular}
                      onChange={(e) => setDestCelular(e.target.value.replace(/\D/g, '').slice(0, 9))}
                      placeholder="999888777"
                      className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                  </div>
                </div>
              </div>

              {/* BLOQUE 4: Datos del Transportista VALIDADO POR SUNAT / Conductor */}
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>
                      {modalidad === '01 - Transporte Público'
                        ? '4. Empresa de Transporte (Validado SUNAT con RUC) *'
                        : '4. Vehículo y Conductor (02 - Transporte Privado) *'}
                    </span>
                  </p>

                  {modalidad === '01 - Transporte Público' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold text-neutral-500">
                        Agencias verificadas SUNAT:
                      </span>
                      {SUNAT_VERIFIED_CARRIERS.map((ag) => {
                        const isSelected = cleanCarrierRuc === ag.ruc;
                        return (
                          <button
                            key={ag.id}
                            type="button"
                            onClick={() => handleSelectQuickCarrier(ag)}
                            className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'bg-[#f7f6f4] hover:bg-[#1c1917] hover:text-white border-neutral-300 text-[#1c1917]'
                            }`}
                          >
                            <ShieldCheck className="w-3 h-3" />
                            <span>{ag.label}</span>
                            <span className="font-mono-num text-[10px] opacity-80">{ag.ruc}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {modalidad === '01 - Transporte Público' ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                          RUC Transportista (11 dígitos SUNAT) *
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={transportistaRuc}
                            onChange={(e) => {
                              const nextRuc = e.target.value.replace(/\D/g, '').slice(0, 11);
                              setTransportistaRuc(nextRuc);
                              const known = findVerifiedSunatCarrierByRuc(nextRuc);
                              if (known) {
                                handleSelectQuickCarrier(known);
                              } else {
                                setCarrierSunat({ status: 'idle' });
                              }
                            }}
                            placeholder="Ej. 20512528458"
                            className={`flex-1 h-9 px-3 rounded-xl border font-mono-num font-bold text-[#1c1917] focus:outline-none ${
                              cleanCarrierRuc.length === 11 && !carrierRucChecksumOk
                                ? 'border-red-400 bg-red-50/50'
                                : isCarrierSunatVerified
                                ? 'border-emerald-400 bg-emerald-50/40'
                                : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => void handleValidateCarrierSunat(false)}
                            disabled={carrierSunat.status === 'validating' || cleanCarrierRuc.length !== 11}
                            className="h-9 px-3 rounded-xl bg-[#1c1917] hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                          >
                            {carrierSunat.status === 'validating' ? (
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
                          Razón Social Oficial SUNAT *
                        </label>
                        <input
                          type="text"
                          value={transportistaNombre}
                          onChange={(e) => setTransportistaNombre(e.target.value)}
                          placeholder="Se autocompleta al validar RUC en SUNAT"
                          className={`w-full h-9 px-3 rounded-xl border font-semibold text-[#1c1917] focus:outline-none ${
                            isCarrierSunatVerified
                              ? 'border-emerald-300 bg-emerald-50/30'
                              : 'border-neutral-200 bg-[#f7f6f4] focus:bg-white focus:border-[#1c1917]'
                          }`}
                        />
                      </div>
                    </div>

                    {isCarrierSunatVerified && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-900">
                        <div className="flex items-center gap-1.5 font-bold">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>RUC {cleanCarrierRuc} Validado ante SUNAT</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px]">
                            {carrierSunat.estado || 'ACTIVO'} · {carrierSunat.condicion || 'HABIDO'}
                          </span>
                        </div>
                        {carrierSunat.direccion && (
                          <span className="text-emerald-800 truncate max-w-md">
                            {carrierSunat.direccion}
                          </span>
                        )}
                      </div>
                    )}

                    {cleanCarrierRuc.length === 11 && !carrierRucChecksumOk && (
                      <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 flex items-center gap-2 text-[11px] text-red-700 font-semibold">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          El RUC ingresado ({cleanCarrierRuc}) no es válido según el dígito verificador Módulo 11 de SUNAT.
                        </span>
                      </div>
                    )}

                    {carrierSunat.status === 'error' && carrierRucChecksumOk && (
                      <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-center gap-2 text-[11px] text-amber-800 font-semibold">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{carrierSunat.message}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Placa Principal *
                      </label>
                      <input
                        type="text"
                        value={placaVehiculo}
                        onChange={(e) => setPlacaVehiculo(e.target.value.toUpperCase().slice(0, 10))}
                        placeholder="ABC-123"
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold uppercase text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Doc. Chofer
                      </label>
                      <select
                        value={conductorTipoDoc}
                        onChange={(e) => {
                          const next = e.target.value as 'DNI' | 'CE';
                          setConductorTipoDoc(next);
                          setConductorDni('');
                        }}
                        className="w-full h-9 px-2 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-bold text-[#1c1917] cursor-pointer"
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
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Licencia (Brevete) *
                      </label>
                      <input
                        type="text"
                        value={conductorLicencia}
                        onChange={(e) => setConductorLicencia(e.target.value.toUpperCase().slice(0, 14))}
                        placeholder="Ej. Q45678912"
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-bold uppercase text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Nombre Completo *
                      </label>
                      <input
                        type="text"
                        value={conductorNombre}
                        onChange={(e) => setConductorNombre(e.target.value)}
                        placeholder="Nombres y apellidos"
                        className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-semibold text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* BLOQUE 5: Detalle de Bienes Trasladados (7 Columnas con Control de Pesos) */}
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-neutral-600" />
                    <span>5. Detalle de Bienes y Control de Pesos (SUNAT) *</span>
                  </p>
                  <span className="font-mono-num text-[11px] font-bold text-neutral-600">
                    {items.length} ítem(s) · {totalUnits} und. · Σ {formatWeight3(autoSumWeightKg)} KG
                  </span>
                </div>

                {/* Buscador de productos del catálogo + Botón ingreso manual */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder="Buscar producto del catálogo por SKU, marca o nombre..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#1c1917]"
                    />
                    {catalogMatches.length > 0 && (
                      <div className="absolute left-0 right-0 top-10 z-20 bg-white border border-neutral-200 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-neutral-100">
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
                                <p className="font-bold text-[#1c1917] truncate">{prod.producto}</p>
                                <p className="text-[10px] text-neutral-500 font-mono-num">
                                  {prod.cod_prod} · Stock: {prod.stock_actual} · Peso ref: {formatWeight3(estKg)} KG
                                </p>
                              </div>
                              <Plus className="w-4 h-4 text-emerald-600 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowManualForm((prev) => !prev)}
                    className="h-9 px-3 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[11px] font-bold text-[#1c1917] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ítem manual</span>
                  </button>
                </div>

                {showManualForm && (
                  <div className="rounded-xl bg-[#faf9f7] border border-neutral-200 p-3 grid grid-cols-2 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={manualSku}
                      onChange={(e) => setManualSku(e.target.value)}
                      placeholder="SKU"
                      className="sm:col-span-2 h-8 px-2.5 rounded-lg border border-neutral-200 bg-white font-mono-num text-[11px]"
                    />
                    <input
                      type="text"
                      value={manualDesc}
                      onChange={(e) => setManualDesc(e.target.value)}
                      placeholder="Descripción del bien *"
                      className="col-span-2 sm:col-span-3 h-8 px-2.5 rounded-lg border border-neutral-200 bg-white text-[11px]"
                    />
                    <select
                      value={manualUnit}
                      onChange={(e) => setManualUnit(e.target.value)}
                      className="sm:col-span-1 h-8 px-1 rounded-lg border border-neutral-200 bg-white font-mono-num text-[11px]"
                    >
                      {GUIA_UNIDADES_MEDIDA_SUNAT.map((u) => (
                        <option key={u.code} value={u.code}>
                          {u.code}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="1"
                      value={manualQty}
                      onChange={(e) => setManualQty(e.target.value)}
                      placeholder="Cant."
                      className="sm:col-span-1 h-8 px-1.5 rounded-lg border border-neutral-200 bg-white font-mono-num text-[11px] text-center"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      value={manualUnitWeight}
                      onChange={(e) => setManualUnitWeight(e.target.value)}
                      placeholder="Peso u. KG"
                      title="Peso unitario en KG"
                      className="sm:col-span-2 h-8 px-2 rounded-lg border border-neutral-200 bg-white font-mono-num text-[11px] text-right"
                    />
                    <input
                      type="text"
                      value={manualSerials}
                      onChange={(e) => setManualSerials(e.target.value)}
                      placeholder="S/N (coma)"
                      className="sm:col-span-2 h-8 px-2 rounded-lg border border-neutral-200 bg-white font-mono-num text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleAddManualItem}
                      className="col-span-2 sm:col-span-1 h-8 rounded-lg bg-[#1c1917] text-white font-bold text-[11px] cursor-pointer"
                    >
                      Añadir
                    </button>
                  </div>
                )}

                {/* Tabla Dinámica de 7 Columnas SUNAT con Peso Unitario y Peso Total */}
                {items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-neutral-300 bg-[#faf9f7] py-6 text-center text-neutral-500">
                    Agrega productos desde el catálogo o selecciona una boleta/factura para calcular el peso automáticamente.
                  </div>
                ) : (
                  <div className="rounded-xl border border-neutral-200 overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#f7f6f4] border-b border-neutral-200 text-[10px] font-bold uppercase text-neutral-500">
                          <th className="py-2 px-2 w-8 text-center">Ítem</th>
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
                              <td className="py-2 px-2 font-mono-num text-[11px] font-semibold text-neutral-600">
                                {it.cod_prod}
                              </td>
                              <td className="py-2 px-2 space-y-1 min-w-[200px]">
                                <input
                                  type="text"
                                  value={it.producto}
                                  onChange={(e) =>
                                    handleUpdateItem(idx, { producto: e.target.value })
                                  }
                                  className="w-full h-7 px-2 rounded-lg border border-neutral-200 font-semibold text-[#1c1917]"
                                />
                                <input
                                  type="text"
                                  value={(it.seriales || []).join(', ')}
                                  onChange={(e) =>
                                    handleUpdateItem(idx, {
                                      seriales: e.target.value
                                        .split(/[,;\n]+/)
                                        .map((s) => s.trim().toUpperCase())
                                        .filter(Boolean),
                                    })
                                  }
                                  placeholder="S/N opcional (separar con coma)"
                                  className="w-full h-6 px-2 rounded-md border border-neutral-100 bg-[#faf9f7] font-mono-num text-[10px] text-neutral-700"
                                />
                              </td>
                              <td className="py-2 px-2">
                                <select
                                  value={it.unidad_medida || 'NIU'}
                                  onChange={(e) =>
                                    handleUpdateItem(idx, { unidad_medida: e.target.value })
                                  }
                                  className="h-7 px-1 rounded-lg border border-neutral-200 font-mono-num text-[11px]"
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
                                    handleUpdateItem(idx, {
                                      cantidad: Math.max(1, parseInt(e.target.value, 10) || 1),
                                    })
                                  }
                                  className="w-14 h-7 px-1.5 rounded-lg border border-neutral-200 font-mono-num font-bold text-center"
                                />
                              </td>
                              <td className="py-2 px-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.001"
                                  value={unitKg}
                                  onChange={(e) =>
                                    handleUpdateItem(idx, {
                                      peso_unitario_kg: Math.max(0, parseFloat(e.target.value) || 0),
                                    })
                                  }
                                  className="w-20 h-7 px-1.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num font-semibold text-right text-[#1c1917]"
                                />
                              </td>
                              <td className="py-2 px-2 text-right font-mono-num font-extrabold text-[#1c1917] whitespace-nowrap">
                                {formatWeight3(subKg)}
                              </td>
                              <td className="py-2 px-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveItem(idx)}
                                  className="p-1 rounded text-neutral-400 hover:text-red-600 cursor-pointer"
                                  title="Quitar ítem"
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

                {/* Panel de Control Exacto de Peso Bruto Total (SUNAT) */}
                <div className="rounded-xl bg-[#faf9f7] border border-neutral-200 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#1c1917]">
                      <Scale className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Control de Peso Bruto Total de la Carga</span>
                      <span className="font-mono-num text-neutral-500 font-semibold">
                        (Suma automática ítems: {formatWeight3(autoSumWeightKg)} KG)
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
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
                          <span>Ajuste manual (embalaje/pallets)</span>
                        </button>
                      )}
                    </div>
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
                          !pesoValid
                            ? 'border-red-400 bg-red-50/50 text-red-700'
                            : pesoManualOverride
                            ? 'border-amber-400 bg-white focus:border-[#1c1917]'
                            : 'border-neutral-200 bg-neutral-100 text-[#1c1917]'
                        }`}
                      />
                      {!pesoValid && (
                        <p className="text-[10px] font-bold text-red-600 mt-0.5">
                          Debe ser mayor a 0 {unidadPeso}
                        </p>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Unidad Peso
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
                        onChange={(e) => setBultos(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        className={`w-full h-9 px-2.5 rounded-xl border font-mono-num font-bold text-center text-[#1c1917] focus:outline-none ${
                          !bultosValid
                            ? 'border-red-400 bg-red-50/50 text-red-700'
                            : 'border-neutral-200 bg-white focus:border-[#1c1917]'
                        }`}
                      />
                    </div>

                    <div className="col-span-2 sm:col-span-5">
                      <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                        Observaciones de Despacho
                      </label>
                      <input
                        type="text"
                        value={observaciones}
                        onChange={(e) => setObservaciones(e.target.value)}
                        placeholder="Ej. Frágil · Entregar con DNI · Pago destino"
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
                        placeholder="Ej. Embalaje con caja reforzada y tecnopor (+0.450 KG)"
                        className={`w-full h-8 px-3 rounded-lg border bg-white text-[11px] text-[#1c1917] focus:outline-none ${
                          formAttempted && !justificacionPesoManual.trim()
                            ? 'border-red-400'
                            : 'border-amber-300 focus:border-[#1c1917]'
                        }`}
                      />
                    </div>
                  )}
                </div>

                {/* Control de Descuento Atómico en Kardex */}
                {isLinkedSaleDoc ? (
                  <div className="rounded-xl bg-neutral-100 border border-neutral-200 px-3 py-2 text-[11px] text-neutral-600 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Vinculada a comprobante de venta ({docRefNumero}): el stock ya fue descontado al emitir la venta (no se duplicará salida en Kardex).
                    </span>
                  </div>
                ) : (
                  canOfferStockDeduction && (
                    <label className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={descontarStock}
                        onChange={(e) => setDescontarStock(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-[#1c1917] cursor-pointer"
                      />
                      <span className="text-[11px] text-amber-950 leading-snug">
                        <strong>Descontar stock automáticamente en Kardex</strong> al emitir esta Guía de Remisión (registrará asiento <code>SALIDA POR GUÍA DE REMISIÓN</code> en Supabase).
                      </span>
                    </label>
                  )
                )}
              </div>
            </div>

            {/* Sticky Modal Footer */}
            <div className="px-5 py-3.5 bg-white border-t border-neutral-200 space-y-2.5 shrink-0">
              {saveError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-red-900">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-extrabold">
                        No se pudo guardar la guía en Supabase (el rótulo requiere registro confirmado)
                      </p>
                      <p className="text-[11px] text-red-800 break-words">
                        {saveError} · Tus datos siguen intactos para reintentar.
                      </p>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reintentar guardado</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-neutral-700 cursor-pointer disabled:opacity-50"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-6 rounded-xl bg-[#1c1917] hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer shadow-sm transition-colors disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Registrando en Supabase...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Emitir Guía SUNAT ({previewNumero})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      <RotuloEnvioModal
        isOpen={rotuloModalOpen && Boolean(emittedGuia?.id)}
        guiaId={emittedGuia?.id || null}
        fallbackGuiaNumero={emittedGuia?.numero_completo}
        company={company}
        onClose={() => setRotuloModalOpen(false)}
        onNotify={onNotify}
      />
    </div>,
    document.body
  );
};
