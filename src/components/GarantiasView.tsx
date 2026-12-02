import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ShieldCheck,
  Plus,
  Search,
  Clock,
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  FileText,
  Printer,
  Eye,
  X,
  Wrench,
  UserSearch,
  Loader2,
  Receipt,
  Check,
  Calendar,
  Hash,
  Lock,
  ClipboardList,
  Send,
  Laptop,
  Trash2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { supabase } from '../lib/supabase';
import { deleteGarantiaInSupabase, upsertClienteRecord } from '../lib/supabaseService';
import {
  COMMON_WARRANTY_ACCESSORIES,
  WARRANTY_STATUSES,
  type CompanyInfo,
  type CorporateLogos,
  type GarantiaDoc,
  type ToastMessage,
  type UsuarioDoc,
  type VentaDoc,
  type VentaItem,
  type WarrantyEquipmentType,
  type WarrantyNoteEntry,
  type WarrantyStatus,
} from '../types';
import {
  formatDateTime,
  formatPEN,
  getSaleDocumentMeta,
  lookupDniOrRuc,
  toDateObj,
} from '../lib/utils';
import { exportWarrantyOrderToPdf, printWarrantyOrder } from '../lib/exporters';

interface GarantiasViewProps {
  garantias: GarantiaDoc[];
  ventas: VentaDoc[];
  usuarios: UsuarioDoc[];
  currentUser: UsuarioDoc;
  company: CompanyInfo;
  logos: CorporateLogos;
  dniRucToken: string;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

const PERU_PHONE_REGEX = /^9\d{8}$/;

function isClosedStatus(estado: WarrantyStatus): boolean {
  return estado === 'Entregado al cliente';
}

export function computeWarrantyDays(garantia: GarantiaDoc, nowMs: number): number {
  const startMs = toDateObj(garantia.fecha_ingreso).getTime();
  const endMs =
    isClosedStatus(garantia.estado) && garantia.fecha_entrega
      ? toDateObj(garantia.fecha_entrega).getTime()
      : nowMs;
  const diff = Math.floor((endMs - startMs) / (1000 * 60 * 60 * 24));
  return Math.max(0, Number.isFinite(diff) ? diff : 0);
}

function getSlaBadgeMeta(garantia: GarantiaDoc, days: number): {
  label: string;
  sublabel: string;
  textClass: string;
  subClass: string;
} {
  if (isClosedStatus(garantia.estado)) {
    return {
      label: `Cerrado · ${days} ${days === 1 ? 'día' : 'días'}`,
      sublabel: 'Entregado al cliente',
      textClass: 'text-neutral-700',
      subClass: 'text-neutral-400',
    };
  }
  if (days <= 2) {
    return {
      label: `${days} ${days === 1 ? 'día' : 'días'}`,
      sublabel: 'En plazo',
      textClass: 'text-emerald-700',
      subClass: 'text-emerald-600/80',
    };
  }
  if (days <= 5) {
    return {
      label: `${days} días`,
      sublabel: 'En proceso',
      textClass: 'text-amber-700',
      subClass: 'text-amber-700/80',
    };
  }
  return {
    label: `${days} días`,
    sublabel: 'Urgente (>5d)',
    textClass: 'text-red-700',
    subClass: 'text-red-600 font-semibold',
  };
}

function getStatusBadgeClass(estado: WarrantyStatus): string {
  switch (estado) {
    case 'Ingresado / Pendiente de revisión':
      return 'bg-neutral-100 border-neutral-300 text-neutral-800';
    case 'En diagnóstico':
      return 'bg-sky-50 border-sky-200 text-sky-800';
    case 'En espera de repuesto / Envío a CAS (Centro Autorizado)':
      return 'bg-amber-50 border-amber-200 text-amber-900';
    case 'Reparado / Listo para entrega':
      return 'bg-emerald-50 border-emerald-200 text-emerald-800';
    case 'Rechazado / Sin solución':
      return 'bg-red-50 border-red-200 text-red-700';
    case 'Entregado al cliente':
      return 'bg-[#2c2825] border-[#2c2825] text-white';
  }
}

function buildWhatsAppMessage(
  garantia: GarantiaDoc,
  overrideStatus?: WarrantyStatus
): string {
  const estado = overrideStatus || garantia.estado;
  const cliente = garantia.cliente_nombre || 'Cliente';
  const marcaModelo = [garantia.equipo_marca, garantia.equipo_modelo]
    .filter(Boolean)
    .join(' ')
    .trim() || garantia.equipo_tipo;
  const equipoConSerie = `${marcaModelo} - S/N: ${garantia.equipo_serie}`;
  const codigo = garantia.codigo;

  switch (estado) {
    case 'Ingresado / Pendiente de revisión':
      return `Hola ${cliente}, confirmamos el ingreso de su equipo ${equipoConSerie} a nuestro taller con Orden N° ${codigo}. Su equipo se encuentra en cola de diagnóstico. Le mantendremos informado.`;
    case 'En diagnóstico':
      return `Hola ${cliente}, le informamos que su equipo ${marcaModelo} (Orden N° ${codigo}) se encuentra actualmente en evaluación y diagnóstico técnico. Le comunicaremos novedades a la brevedad.`;
    case 'En espera de repuesto / Envío a CAS (Centro Autorizado)':
      return `Hola ${cliente}, respecto a su equipo ${marcaModelo} con Orden N° ${codigo}, le comunicamos que se encuentra en gestión de repuesto / Centro Autorizado de Servicio (CAS). Le avisaremos apenas recibamos actualización.`;
    case 'Reparado / Listo para entrega':
      return `Estimado(a) ${cliente}, su equipo ${marcaModelo} con Orden N° ${codigo} ya se encuentra Reparado / Listo para entrega en nuestro local. Puede acercarse a recogerlo presentando su comprobante.`;
    case 'Rechazado / Sin solución':
      return `Estimado(a) ${cliente}, hemos culminado la revisión técnica de su equipo ${marcaModelo} con Orden N° ${codigo}. Por favor acérquese a nuestro local o respóndanos por este medio para brindarle el informe técnico y coordinar el recojo.`;
    case 'Entregado al cliente':
      return `Hola ${cliente}, confirmamos la entrega de su equipo ${marcaModelo} correspondiente a la Orden N° ${codigo}. Gracias por confiar en nuestro servicio técnico.`;
  }
}

function buildWhatsAppUrl(celular: string, message: string): string {
  const digits = (celular || '').replace(/\D/g, '');
  const cleanPeru = digits.startsWith('51') && digits.length === 11 ? digits.slice(2) : digits;
  return `https://wa.me/51${cleanPeru}?text=${encodeURIComponent(message)}`;
}

function inferEquipmentTypeFromItem(item: VentaItem): WarrantyEquipmentType {
  const text = `${item.categoria || ''} ${item.producto || ''}`.toLowerCase();
  if (/laptop|notebook|ultrabook|macbook|port[aá]til/.test(text)) return 'Laptop';
  if (/impresora|multifuncional|plotter|scanner|esc[aá]ner|epson|canon|hp ink/.test(text)) {
    return 'Impresora';
  }
  if (/pc |computadora|desktop|workstation|all in one|aio|ensambl/.test(text)) {
    return 'PC de escritorio';
  }
  if (/mouse|teclado|monitor|aud[ií]fono|headset|webcam|parlante|perif[eé]rico|estabilizador|ups/.test(text)) {
    return 'Periférico';
  }
  return 'Componente';
}

export const GarantiasView: React.FC<GarantiasViewProps> = ({
  garantias,
  ventas,
  usuarios,
  currentUser,
  company,
  logos,
  dniRucToken,
  onNotify,
}) => {
  const canEdit = currentUser.rol === 'admin' || currentUser.rol === 'soporte';

  // Live clock for real-time day counter
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, []);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [daysFilter, setDaysFilter] = useState<'ALL' | 'active' | '0-2' | '3-5' | '6+' | 'closed'>('ALL');
  const [techFilter, setTechFilter] = useState<string>('ALL');

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);

  // Sale picker inside Create Modal
  const [saleSearch, setSaleSearch] = useState('');
  const [selectedSale, setSelectedSale] = useState<VentaDoc | null>(null);
  const [selectedSaleItemIdx, setSelectedSaleItemIdx] = useState<number | null>(null);

  // Create Order Form Fields
  const [clienteTipoDoc, setClienteTipoDoc] = useState<'DNI' | 'RUC'>('DNI');
  const [clienteDoc, setClienteDoc] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteCelular, setClienteCelular] = useState('');
  const [clienteEmail, setClienteEmail] = useState('');
  const [lookingUpDoc, setLookingUpDoc] = useState(false);

  const [equipoTipo, setEquipoTipo] = useState<WarrantyEquipmentType>('Laptop');
  const [equipoMarca, setEquipoMarca] = useState('');
  const [equipoModelo, setEquipoModelo] = useState('');
  const [equipoSerie, setEquipoSerie] = useState('');
  const [equipoCodProd, setEquipoCodProd] = useState('');
  const [equipoNombre, setEquipoNombre] = useState('');
  const [saleAvailableSerials, setSaleAvailableSerials] = useState<string[]>([]);

  const [estadoFisico, setEstadoFisico] = useState('');
  const [accesorios, setAccesorios] = useState<string[]>([]);
  const [accesoriosExtra, setAccesoriosExtra] = useState('');
  const [fallaReportada, setFallaReportada] = useState('');
  const [diagnosticoInicial, setDiagnosticoInicial] = useState('');
  const [tecnicoAsignado, setTecnicoAsignado] = useState(currentUser.nombre || '');

  // Detail modal edit states
  const [detailNextStatus, setDetailNextStatus] = useState<WarrantyStatus>(
    'Ingresado / Pendiente de revisión'
  );
  const [detailDiagnostico, setDetailDiagnostico] = useState('');
  const [detailTecnico, setDetailTecnico] = useState('');
  const [detailNoteText, setDetailNoteText] = useState('');
  const [detailWaTemplateStatus, setDetailWaTemplateStatus] = useState<WarrantyStatus>(
    'Ingresado / Pendiente de revisión'
  );
  const [updatingOrder, setUpdatingOrder] = useState(false);
  const [inlineUpdatingId, setInlineUpdatingId] = useState<string | null>(null);

  const selectedOrder = useMemo(
    () => garantias.find((g) => g.id === selectedOrderId) || null,
    [garantias, selectedOrderId]
  );

  // Sync detail modal state when selecting an order
  useEffect(() => {
    if (!selectedOrder) return;
    setDetailNextStatus(selectedOrder.estado);
    setDetailDiagnostico(selectedOrder.diagnostico_inicial || '');
    setDetailTecnico(selectedOrder.tecnico_asignado || '');
    setDetailNoteText('');
    setDetailWaTemplateStatus(selectedOrder.estado);
  }, [selectedOrder?.id, selectedOrder?.estado]);

  // Technicians directory (soporte + admin active users)
  const technicians = useMemo(() => {
    const names = usuarios
      .filter((u) => u.activo !== false && (u.rol === 'soporte' || u.rol === 'admin'))
      .map((u) => u.nombre)
      .filter(Boolean);
    if (currentUser.nombre && !names.includes(currentUser.nombre)) {
      names.unshift(currentUser.nombre);
    }
    return Array.from(new Set(names));
  }, [usuarios, currentUser.nombre]);

  // Next automatic correlative code: GAR-YYYY-0001
  const nextOrderCode = useMemo(() => {
    const year = new Date().getFullYear();
    const prefix = `GAR-${year}-`;
    let maxSeq = 0;
    for (const g of garantias) {
      if (g.codigo && g.codigo.startsWith(prefix)) {
        const seq = parseInt(g.codigo.slice(prefix.length), 10);
        if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }, [garantias]);

  // Completed sales eligible for warranty lookup
  const completedSales = useMemo(() => {
    return ventas
      .filter((v) => v.estado !== 'anulada')
      .filter((v) => {
        if (!saleSearch.trim()) return true;
        const q = saleSearch.trim().toLowerCase();
        const docMeta = getSaleDocumentMeta(v, company);
        const matchesItem = (v.items || []).some(
          (it) =>
            (it.producto || '').toLowerCase().includes(q) ||
            (it.cod_prod || '').toLowerCase().includes(q) ||
            (it.seriales_vendidos || []).some((s) => s.toLowerCase().includes(q))
        );
        return (
          docMeta.docCode.toLowerCase().includes(q) ||
          (v.cliente_nombre || '').toLowerCase().includes(q) ||
          (v.cliente_dni || '').toLowerCase().includes(q) ||
          matchesItem
        );
      })
      .sort((a, b) => toDateObj(b.fecha).getTime() - toDateObj(a.fecha).getTime())
      .slice(0, 12);
  }, [ventas, saleSearch, company]);

  // Metrics, Monthly Intake Counter & Technician Workload Chart Data
  const metrics = useMemo(() => {
    const nowDate = new Date(nowMs);
    const currMonth = nowDate.getMonth();
    const currYear = nowDate.getFullYear();
    const monthLabel = nowDate.toLocaleDateString('es-PE', { month: 'long', year: 'numeric' });
    const capitalizedMonth = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);

    let active = 0;
    let onTime = 0;
    let attention = 0;
    let urgent = 0;
    let ready = 0;
    let monthlyIntake = 0;
    let monthlyDelivered = 0;

    const techMap = new Map<string, { tecnico: string; enTiempo: number; urgentes: number; total: number }>();
    const statusCounts: Record<WarrantyStatus, number> = {
      'Ingresado / Pendiente de revisión': 0,
      'En diagnóstico': 0,
      'En espera de repuesto / Envío a CAS (Centro Autorizado)': 0,
      'Reparado / Listo para entrega': 0,
      'Rechazado / Sin solución': 0,
      'Entregado al cliente': 0,
    };

    for (const g of garantias) {
      if (g.estado in statusCounts) {
        statusCounts[g.estado] += 1;
      }
      const ingressDate = toDateObj(g.fecha_ingreso);
      if (ingressDate.getMonth() === currMonth && ingressDate.getFullYear() === currYear) {
        monthlyIntake += 1;
      }
      if (isClosedStatus(g.estado)) {
        const delivDate = g.fecha_entrega ? toDateObj(g.fecha_entrega) : ingressDate;
        if (delivDate.getMonth() === currMonth && delivDate.getFullYear() === currYear) {
          monthlyDelivered += 1;
        }
        continue;
      }

      active += 1;
      const days = computeWarrantyDays(g, nowMs);
      const isUrgent = days > 5;
      if (days <= 2) onTime += 1;
      else if (days <= 5) attention += 1;
      else urgent += 1;
      if (g.estado === 'Reparado / Listo para entrega') ready += 1;

      const techName = (g.tecnico_asignado || 'Sin asignar').trim() || 'Sin asignar';
      const existing = techMap.get(techName) || {
        tecnico: techName,
        enTiempo: 0,
        urgentes: 0,
        total: 0,
      };
      if (isUrgent) existing.urgentes += 1;
      else existing.enTiempo += 1;
      existing.total += 1;
      techMap.set(techName, existing);
    }

    const technicianWorkload = Array.from(techMap.values()).sort((a, b) => b.total - a.total);

    return {
      active,
      onTime,
      attention,
      urgent,
      ready,
      monthlyIntake,
      monthlyDelivered,
      monthLabel: capitalizedMonth,
      technicianWorkload,
      statusCounts,
      total: garantias.length,
    };
  }, [garantias, nowMs]);

  // Filtered warranties
  const filteredGarantias = useMemo(() => {
    return garantias
      .filter((g) => {
        if (statusFilter !== 'ALL' && g.estado !== statusFilter) return false;
        if (techFilter !== 'ALL') {
          const assigned = (g.tecnico_asignado || 'Sin asignar').trim() || 'Sin asignar';
          if (assigned !== techFilter) return false;
        }
        const days = computeWarrantyDays(g, nowMs);
        const closed = isClosedStatus(g.estado);
        if (daysFilter === 'active' && closed) return false;
        if (daysFilter === '0-2' && (closed || days > 2)) return false;
        if (daysFilter === '3-5' && (closed || days < 3 || days > 5)) return false;
        if (daysFilter === '6+' && (closed || days <= 5)) return false;
        if (daysFilter === 'closed' && !closed) return false;

        if (!search.trim()) return true;
        const q = search.trim().toLowerCase();
        const qDigits = q.replace(/\D/g, '');
        return (
          (g.codigo || '').toLowerCase().includes(q) ||
          (g.cliente_nombre || '').toLowerCase().includes(q) ||
          (g.cliente_doc || '').toLowerCase().includes(q) ||
          (g.cliente_celular || '').toLowerCase().includes(q) ||
          (qDigits.length > 0 && (g.cliente_celular || '').replace(/\D/g, '').includes(qDigits)) ||
          (g.equipo_serie || '').toLowerCase().includes(q) ||
          (g.equipo_nombre || '').toLowerCase().includes(q) ||
          (g.equipo_marca || '').toLowerCase().includes(q) ||
          (g.equipo_modelo || '').toLowerCase().includes(q) ||
          (g.venta_comprobante || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => toDateObj(b.fecha_ingreso).getTime() - toDateObj(a.fecha_ingreso).getTime());
  }, [garantias, statusFilter, daysFilter, techFilter, search, nowMs]);

  const resetCreateForm = () => {
    setSaleSearch('');
    setSelectedSale(null);
    setSelectedSaleItemIdx(null);
    setClienteTipoDoc('DNI');
    setClienteDoc('');
    setClienteNombre('');
    setClienteCelular('');
    setClienteEmail('');
    setEquipoTipo('Laptop');
    setEquipoMarca('');
    setEquipoModelo('');
    setEquipoSerie('');
    setEquipoCodProd('');
    setEquipoNombre('');
    setSaleAvailableSerials([]);
    setEstadoFisico('');
    setAccesorios([]);
    setAccesoriosExtra('');
    setFallaReportada('');
    setDiagnosticoInicial('');
    setTecnicoAsignado(technicians[0] || currentUser.nombre || '');
  };

  const openCreateModal = () => {
    if (!canEdit) return;
    resetCreateForm();
    setCreateModalOpen(true);
  };

  const applySaleItemToForm = (item: VentaItem, index: number) => {
    setSelectedSaleItemIdx(index);
    setEquipoTipo(inferEquipmentTypeFromItem(item));
    setEquipoMarca(item.marca || item.producto || '');
    setEquipoModelo(item.modelo || '');
    setEquipoCodProd(item.cod_prod || '');
    setEquipoNombre(item.producto || '');
    const serials = item.seriales_vendidos || [];
    setSaleAvailableSerials(serials);
    if (serials.length >= 1) {
      setEquipoSerie(serials[0]);
    } else if (item.modelo) {
      setEquipoSerie(item.modelo.toUpperCase());
    } else {
      setEquipoSerie('');
    }
  };

  const handleSelectSale = (sale: VentaDoc) => {
    setSelectedSale(sale);
    const cleanDoc = (sale.cliente_dni || '').replace(/\D/g, '');
    const inferredType: 'DNI' | 'RUC' =
      sale.cliente_tipo_doc || (cleanDoc.length === 11 ? 'RUC' : 'DNI');
    setClienteTipoDoc(inferredType);
    if (cleanDoc && cleanDoc !== '00000000') {
      setClienteDoc(cleanDoc);
    }
    if (sale.cliente_nombre && sale.cliente_nombre.toUpperCase() !== 'CLIENTE VARIOS') {
      setClienteNombre(sale.cliente_nombre);
    }
    if (sale.cliente_celular) {
      const cleanPhone = sale.cliente_celular.replace(/\D/g, '');
      const normalized =
        cleanPhone.startsWith('51') && cleanPhone.length === 11
          ? cleanPhone.slice(2)
          : cleanPhone.slice(0, 9);
      setClienteCelular(normalized);
    }

    const physicalItems = (sale.items || []).filter((it) => !it.es_servicio);
    if (physicalItems.length === 1) {
      const idx = (sale.items || []).indexOf(physicalItems[0]);
      applySaleItemToForm(physicalItems[0], idx);
    } else {
      setSelectedSaleItemIdx(null);
      setSaleAvailableSerials([]);
    }
  };

  const handleLookupClientDoc = async () => {
    const digits = clienteDoc.replace(/\D/g, '');
    const effectiveType: 'DNI' | 'RUC' =
      digits.length === 11 ? 'RUC' : digits.length === 8 ? 'DNI' : clienteTipoDoc;
    setClienteTipoDoc(effectiveType);
    setLookingUpDoc(true);
    try {
      const res = await lookupDniOrRuc(digits, dniRucToken, effectiveType);
      setClienteDoc(res.documento);
      setClienteNombre(res.nombre);
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado`,
        message: res.nombre,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo consultar el documento',
        message: err instanceof Error ? err.message : 'Verifica el número ingresado.',
      });
    } finally {
      setLookingUpDoc(false);
    }
  };

  const toggleAccessory = (acc: string) => {
    setAccesorios((prev) =>
      prev.includes(acc) ? prev.filter((item) => item !== acc) : [...prev, acc]
    );
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    const cleanNombre = clienteNombre.trim();
    const cleanDoc = clienteDoc.replace(/\D/g, '');
    const cleanPhone = clienteCelular.replace(/\D/g, '');
    const cleanEmail = clienteEmail.trim().toLowerCase();
    const cleanMarca = equipoMarca.trim();
    const cleanModelo = equipoModelo.trim();
    const cleanSerie = equipoSerie.trim().toUpperCase();
    const cleanFalla = fallaReportada.trim();

    if (!cleanNombre) {
      onNotify({ type: 'error', title: 'Nombre requerido', message: 'Ingresa el nombre o razón social del cliente.' });
      return;
    }
    if (cleanDoc.length !== 8 && cleanDoc.length !== 11) {
      onNotify({ type: 'error', title: 'DNI/RUC inválido', message: 'Ingresa un DNI (8 dígitos) o RUC (11 dígitos).' });
      return;
    }
    if (!PERU_PHONE_REGEX.test(cleanPhone)) {
      onNotify({
        type: 'error',
        title: 'Celular inválido (Perú)',
        message: 'El número de celular/WhatsApp debe tener 9 dígitos y empezar con 9 (ej. 987654321).',
      });
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      onNotify({ type: 'error', title: 'Correo inválido', message: 'Verifica el formato del correo electrónico.' });
      return;
    }
    if (!cleanMarca) {
      onNotify({ type: 'error', title: 'Marca requerida', message: 'Indica la marca del equipo.' });
      return;
    }
    if (!cleanSerie) {
      onNotify({
        type: 'error',
        title: 'Número de Serie (S/N) obligatorio',
        message: 'El S/N es indispensable para la trazabilidad de la garantía.',
      });
      return;
    }
    if (!cleanFalla) {
      onNotify({ type: 'error', title: 'Falla reportada requerida', message: 'Describe la falla reportada por el cliente.' });
      return;
    }

    setSavingOrder(true);
    try {
      const codeToSave = nextOrderCode;
      const saleComprobante = selectedSale
        ? getSaleDocumentMeta(selectedSale, company).docCode
        : null;
      const initialNote: WarrantyNoteEntry = {
        id: `note-${Date.now()}`,
        fecha: new Date().toISOString(),
        autor_id: currentUser.uid,
        autor_nombre: currentUser.nombre,
        estado_nuevo: 'Ingresado / Pendiente de revisión',
        nota: diagnosticoInicial.trim()
          ? `Ingreso registrado. Diagnóstico inicial: ${diagnosticoInicial.trim()}`
          : 'Equipo ingresado al taller y registrado en cola de diagnóstico.',
      };

      const nowIso = new Date().toISOString();
      const payload = {
        codigo: codeToSave,
        fecha_ingreso: nowIso,
        fecha_entrega: null,
        venta_origen_id: selectedSale?.id || null,
        venta_comprobante: saleComprobante,
        cliente_tipo_doc: cleanDoc.length === 11 ? ('RUC' as const) : ('DNI' as const),
        cliente_doc: cleanDoc,
        cliente_nombre: cleanNombre,
        cliente_celular: cleanPhone,
        cliente_email: cleanEmail,
        equipo_tipo: equipoTipo,
        equipo_cod_prod: equipoCodProd,
        equipo_nombre: equipoNombre || cleanMarca,
        equipo_marca: cleanMarca,
        equipo_modelo: cleanModelo,
        equipo_serie: cleanSerie,
        estado_fisico: estadoFisico.trim() || 'Sin observaciones estéticas declaradas',
        accesorios,
        accesorios_extra: accesoriosExtra.trim(),
        falla_reportada: cleanFalla,
        diagnostico_inicial: diagnosticoInicial.trim(),
        tecnico_asignado: tecnicoAsignado.trim() || currentUser.nombre,
        estado: 'Ingresado / Pendiente de revisión' as WarrantyStatus,
        historial_notas: [initialNote],
        creado_por_id: currentUser.uid,
        creado_por_nombre: currentUser.nombre,
      };

      await upsertClienteRecord({
        tipo_doc: cleanDoc.length === 11 ? 'RUC' : 'DNI',
        num_doc: cleanDoc,
        nombre: cleanNombre,
        telefono: cleanPhone,
        email: cleanEmail,
      });

      const { data: inserted, error } = await supabase
        .from('garantias')
        .insert(payload)
        .select('id')
        .single();
      if (error || !inserted) throw error || new Error('No se pudo registrar la garantía.');
      setCreateModalOpen(false);
      setSelectedOrderId(String(inserted.id));
      onNotify({
        type: 'success',
        title: `Orden ${codeToSave} registrada`,
        message: `${equipoNombre || cleanMarca} (S/N: ${cleanSerie}) ingresada a taller.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al registrar orden',
        message: err instanceof Error ? err.message : 'No se pudo guardar en la base de datos.',
      });
    } finally {
      setSavingOrder(false);
    }
  };

  const handleUpdateOrderProgress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !selectedOrder) return;

    const statusChanged = detailNextStatus !== selectedOrder.estado;
    const noteClean = detailNoteText.trim();
    const diagChanged = detailDiagnostico.trim() !== (selectedOrder.diagnostico_inicial || '');
    const techChanged = detailTecnico.trim() !== (selectedOrder.tecnico_asignado || '');

    if (!statusChanged && !noteClean && !diagChanged && !techChanged) {
      onNotify({
        type: 'info',
        title: 'Sin cambios pendientes',
        message: 'Cambia el estado, actualiza el diagnóstico o escribe una nota técnica.',
      });
      return;
    }

    setUpdatingOrder(true);
    try {
      const nextHistory: WarrantyNoteEntry[] = [...(selectedOrder.historial_notas || [])];
      if (statusChanged || noteClean) {
        nextHistory.unshift({
          id: `note-${Date.now()}`,
          fecha: new Date().toISOString(),
          autor_id: currentUser.uid,
          autor_nombre: currentUser.nombre,
          estado_anterior: statusChanged ? selectedOrder.estado : undefined,
          estado_nuevo: detailNextStatus,
          nota:
            noteClean ||
            `Estado actualizado de "${selectedOrder.estado}" a "${detailNextStatus}".`,
        });
      }

      const patch: Record<string, unknown> = {
        estado: detailNextStatus,
        diagnostico_inicial: detailDiagnostico.trim(),
        tecnico_asignado: detailTecnico.trim() || selectedOrder.tecnico_asignado,
        historial_notas: nextHistory,
      };

      if (isClosedStatus(detailNextStatus) && !isClosedStatus(selectedOrder.estado)) {
        patch.fecha_entrega = new Date().toISOString();
      } else if (!isClosedStatus(detailNextStatus) && isClosedStatus(selectedOrder.estado)) {
        patch.fecha_entrega = null;
      }
      patch.updated_at = new Date().toISOString();

      const { error } = await supabase
        .from('garantias')
        .update(patch)
        .eq('id', selectedOrder.id);
      if (error) throw error;
      setDetailNoteText('');
      setDetailWaTemplateStatus(detailNextStatus);
      onNotify({
        type: 'success',
        title: `Orden ${selectedOrder.codigo} actualizada`,
        message: statusChanged
          ? `Nuevo estado: ${detailNextStatus}`
          : 'Observación técnica registrada.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al actualizar orden',
        message: err instanceof Error ? err.message : 'No se pudieron guardar los cambios.',
      });
    } finally {
      setUpdatingOrder(false);
    }
  };

  const handleInlineStatusChange = async (garantia: GarantiaDoc, nextStatus: WarrantyStatus) => {
    if (!canEdit || nextStatus === garantia.estado) return;
    setInlineUpdatingId(garantia.id);
    try {
      const nextHistory: WarrantyNoteEntry[] = [
        {
          id: `note-${Date.now()}`,
          fecha: new Date().toISOString(),
          autor_id: currentUser.uid,
          autor_nombre: currentUser.nombre,
          estado_anterior: garantia.estado,
          estado_nuevo: nextStatus,
          nota: `Estado actualizado desde la lista: "${garantia.estado}" → "${nextStatus}".`,
        },
        ...(garantia.historial_notas || []),
      ];

      const patch: Record<string, unknown> = {
        estado: nextStatus,
        historial_notas: nextHistory,
      };
      if (isClosedStatus(nextStatus) && !isClosedStatus(garantia.estado)) {
        patch.fecha_entrega = new Date().toISOString();
      } else if (!isClosedStatus(nextStatus) && isClosedStatus(garantia.estado)) {
        patch.fecha_entrega = null;
      }
      patch.updated_at = new Date().toISOString();

      const { error } = await supabase
        .from('garantias')
        .update(patch)
        .eq('id', garantia.id);
      if (error) throw error;
      onNotify({
        type: 'success',
        title: `Estado actualizado (${garantia.codigo})`,
        message: nextStatus,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo cambiar el estado',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setInlineUpdatingId(null);
    }
  };

  const handleDeleteOrder = async (order: GarantiaDoc) => {
    if (currentUser.rol !== 'admin') return;
    setUpdatingOrder(true);
    try {
      await deleteGarantiaInSupabase(order.id);
      setSelectedOrderId(null);
      onNotify({
        type: 'success',
        title: `Orden ${order.codigo} eliminada`,
        message: 'La orden de garantía fue eliminada de Supabase.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo eliminar la orden',
        message: err instanceof Error ? err.message : 'Error en Supabase.',
      });
    } finally {
      setUpdatingOrder(false);
    }
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    statusFilter !== 'ALL' ||
    daysFilter !== 'ALL' ||
    techFilter !== 'ALL';

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setDaysFilter('ALL');
    setTechFilter('ALL');
  };

  return (
    <div className="view-enter space-y-6">
      {/* Read-only notice for Vendedor role */}
      {!canEdit && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-900 font-medium">
          <Lock className="w-4 h-4 shrink-0 text-amber-700" />
          <span>
            <strong>Modo consulta (Vendedor):</strong> Puedes buscar órdenes y verificar estados en tiempo real para informar a los clientes. Solo los roles <strong>Soporte Técnico</strong> y <strong>Administrador</strong> pueden ingresar o modificar registros técnicos.
          </span>
        </div>
      )}

      {/* TOP HEADER BAR: Clean Title, Quiet Summary Metadata & Single Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-extrabold text-[#1c1917] tracking-tight">
            Panel de Garantías
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 mt-1 font-mono-num tabular-nums">
            <span>{metrics.active} en taller</span>
            <span aria-hidden="true">·</span>
            <span className={metrics.urgent > 0 ? 'text-red-700 font-semibold' : ''}>
              {metrics.urgent} urgente(s) &gt;5d
            </span>
            <span aria-hidden="true">·</span>
            <span>{metrics.monthlyIntake} ingresos en {metrics.monthLabel}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {techFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setTechFilter('ALL')}
              className="h-10 px-3.5 rounded-xl bg-white border border-neutral-300 hover:border-[#2c2825] text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
            >
              <span>Técnico: {techFilter}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={openCreateModal}
              className="h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Nueva Orden de Garantía</span>
            </button>
          )}
        </div>
      </div>

      {/* 4-COLUMN KPI SUMMARY STRIP */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5" aria-label="Indicadores de Garantías">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('ALL');
            setDaysFilter(daysFilter === 'active' ? 'ALL' : 'active');
          }}
          className={`text-left rounded-2xl p-4 sm:p-5 border transition-colors cursor-pointer ${
            daysFilter === 'active'
              ? 'bg-[#2c2825] border-[#2c2825] text-white'
              : 'bg-white border-neutral-200 hover:border-neutral-400 text-[#1c1917]'
          }`}
        >
          <p
            className={`text-xs font-semibold ${
              daysFilter === 'active' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            Equipos Activos
          </p>
          <p className="font-display text-3xl font-extrabold font-mono-num tabular-nums mt-2">
            {metrics.active}
          </p>
          <p
            className={`text-[11px] font-mono-num tabular-nums mt-1.5 ${
              daysFilter === 'active' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            0–2d: {metrics.onTime} · 3–5d: {metrics.attention}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('ALL');
            setDaysFilter(daysFilter === '6+' ? 'ALL' : '6+');
          }}
          className={`text-left rounded-2xl p-4 sm:p-5 border transition-colors cursor-pointer ${
            daysFilter === '6+'
              ? 'bg-red-600 border-red-600 text-white'
              : metrics.urgent > 0
              ? 'bg-red-50/60 border-red-200 hover:border-red-400 text-red-900'
              : 'bg-white border-neutral-200 hover:border-neutral-400 text-[#1c1917]'
          }`}
        >
          <p
            className={`text-xs font-semibold ${
              daysFilter === '6+'
                ? 'text-red-100'
                : metrics.urgent > 0
                ? 'text-red-700'
                : 'text-neutral-500'
            }`}
          >
            Urgentes (&gt;5 días)
          </p>
          <p className="font-display text-3xl font-extrabold font-mono-num tabular-nums mt-2">
            {metrics.urgent}
          </p>
          <p
            className={`text-[11px] mt-1.5 ${
              daysFilter === '6+'
                ? 'text-red-100'
                : metrics.urgent > 0
                ? 'text-red-700/80'
                : 'text-neutral-500'
            }`}
          >
            {metrics.urgent > 0 ? 'Prioridad de atención' : 'Sin demoras críticas'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setDaysFilter('ALL');
            setStatusFilter(
              statusFilter === 'Reparado / Listo para entrega'
                ? 'ALL'
                : 'Reparado / Listo para entrega'
            );
          }}
          className={`text-left rounded-2xl p-4 sm:p-5 border transition-colors cursor-pointer ${
            statusFilter === 'Reparado / Listo para entrega'
              ? 'bg-emerald-700 border-emerald-700 text-white'
              : 'bg-white border-neutral-200 hover:border-neutral-400 text-[#1c1917]'
          }`}
        >
          <p
            className={`text-xs font-semibold ${
              statusFilter === 'Reparado / Listo para entrega'
                ? 'text-emerald-100'
                : 'text-neutral-500'
            }`}
          >
            Listos para Entrega
          </p>
          <p
            className={`font-display text-3xl font-extrabold font-mono-num tabular-nums mt-2 ${
              statusFilter === 'Reparado / Listo para entrega'
                ? 'text-white'
                : metrics.ready > 0
                ? 'text-emerald-700'
                : 'text-[#1c1917]'
            }`}
          >
            {metrics.ready}
          </p>
          <p
            className={`text-[11px] mt-1.5 ${
              statusFilter === 'Reparado / Listo para entrega'
                ? 'text-emerald-100'
                : 'text-neutral-500'
            }`}
          >
            Pendientes de recojo
          </p>
        </button>

        <div className="rounded-2xl p-4 sm:p-5 bg-white border border-neutral-200 flex flex-col justify-between">
          <p className="text-xs font-semibold text-neutral-500">Ingresos del Mes</p>
          <p className="font-display text-3xl font-extrabold font-mono-num tabular-nums text-[#1c1917] mt-2">
            {metrics.monthlyIntake}
          </p>
          <p className="text-[11px] text-neutral-500 mt-1.5 font-mono-num tabular-nums">
            Entregados: <strong className="text-emerald-700">{metrics.monthlyDelivered}</strong> · Total: {metrics.total}
          </p>
        </div>
      </section>

      {/* WORKLOAD CHART + WORKFLOW STAGE DISTRIBUTION */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-8 bg-white rounded-2xl p-5 border border-neutral-200 flex flex-col justify-between min-h-[265px]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="font-display text-sm font-bold text-[#1c1917]">
                Carga de Trabajo por Técnico
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Selecciona una barra para filtrar la tabla por técnico asignado
              </p>
            </div>
            <span className="text-xs font-mono-num text-neutral-500 tabular-nums">
              {metrics.technicianWorkload.length} técnico(s) activos
            </span>
          </div>

          {metrics.technicianWorkload.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center rounded-xl bg-[#faf9f7] border border-dashed border-neutral-200 py-10 px-4 text-center">
              <Wrench className="w-5 h-5 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-600">
                Sin equipos activos asignados en taller
              </p>
              <p className="text-[11px] text-neutral-400 mt-0.5">
                Cuando ingreses órdenes activas, aquí se visualizará la carga por técnico.
              </p>
            </div>
          ) : (
            <div className="w-full h-[215px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.technicianWorkload}
                  margin={{ top: 8, right: 12, left: -18, bottom: 4 }}
                  barSize={34}
                  onClick={(state) => {
                    const label = state?.activeLabel;
                    if (typeof label === 'string' && label.trim()) {
                      setTechFilter((prev) => (prev === label ? 'ALL' : label));
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis
                    dataKey="tecnico"
                    tick={{ fontSize: 11, fill: '#525252', fontWeight: 600 }}
                    axisLine={{ stroke: '#d4d4d4' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#737373' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(44, 40, 37, 0.06)' }}
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #e5e5e5',
                      borderRadius: '12px',
                      fontSize: '12px',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} iconType="circle" />
                  <Bar
                    dataKey="enTiempo"
                    name="En plazo (≤5 días)"
                    stackId="carga"
                    fill="#2c2825"
                    radius={[0, 0, 4, 4]}
                    className="cursor-pointer"
                  />
                  <Bar
                    dataKey="urgentes"
                    name="Urgentes (>5 días)"
                    stackId="carga"
                    fill="#dc2626"
                    radius={[6, 6, 0, 0]}
                    className="cursor-pointer"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Clickable Workflow Stage Summary */}
        <div className="xl:col-span-4 bg-white rounded-2xl p-5 border border-neutral-200 flex flex-col justify-between">
          <div className="mb-3">
            <h3 className="font-display text-sm font-bold text-[#1c1917]">
              Estados del Taller
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Clic en cualquier estado para filtrar
            </p>
          </div>
          <div className="space-y-2 flex-1 flex flex-col justify-center">
            {WARRANTY_STATUSES.map((st) => {
              const count = metrics.statusCounts[st] || 0;
              const pct = metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0;
              const isSelected = statusFilter === st;
              const shortLabel =
                st === 'En espera de repuesto / Envío a CAS (Centro Autorizado)'
                  ? 'Espera repuesto / CAS'
                  : st === 'Ingresado / Pendiente de revisión'
                  ? 'Ingresado / Pendiente'
                  : st === 'Reparado / Listo para entrega'
                  ? 'Reparado / Listo'
                  : st;

              const widthClass =
                count === 0
                  ? 'w-0'
                  : pct >= 90
                  ? 'w-full'
                  : pct >= 75
                  ? 'w-5/6'
                  : pct >= 60
                  ? 'w-3/4'
                  : pct >= 45
                  ? 'w-1/2'
                  : pct >= 30
                  ? 'w-1/3'
                  : pct >= 15
                  ? 'w-1/5'
                  : 'w-2';

              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setDaysFilter('ALL');
                    setStatusFilter(isSelected ? 'ALL' : st);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2c2825] text-white'
                      : 'hover:bg-[#f7f6f4] text-[#1c1917]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold truncate">{shortLabel}</span>
                    <span className="font-mono-num font-bold tabular-nums shrink-0">
                      {count}{' '}
                      <span className={isSelected ? 'text-white/70 font-normal' : 'text-neutral-400 font-normal'}>
                        ({pct}%)
                      </span>
                    </span>
                  </div>
                  <div
                    className={`mt-1.5 h-1.5 w-full rounded-full overflow-hidden ${
                      isSelected ? 'bg-white/20' : 'bg-neutral-100'
                    }`}
                  >
                    <div
                      className={`h-full rounded-full transition-all ${widthClass} ${
                        isSelected
                          ? 'bg-white'
                          : st === 'Rechazado / Sin solución'
                          ? 'bg-red-500'
                          : st === 'Reparado / Listo para entrega'
                          ? 'bg-emerald-600'
                          : 'bg-[#2c2825]'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* MAIN ORDERS WORKSPACE */}
      <section className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
        {/* Toolbar: Segmented Quick Filters + Search + Dropdowns */}
        <div className="p-5 border-b border-neutral-200 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-xl w-fit">
              {(
                [
                  {
                    id: 'all',
                    label: `Todas (${metrics.total})`,
                    active: statusFilter === 'ALL' && daysFilter === 'ALL',
                    onClick: () => {
                      setStatusFilter('ALL');
                      setDaysFilter('ALL');
                    },
                  },
                  {
                    id: 'active',
                    label: `Activas (${metrics.active})`,
                    active: statusFilter === 'ALL' && daysFilter === 'active',
                    onClick: () => {
                      setStatusFilter('ALL');
                      setDaysFilter('active');
                    },
                  },
                  {
                    id: 'urgent',
                    label: `Urgentes >5d (${metrics.urgent})`,
                    active: statusFilter === 'ALL' && daysFilter === '6+',
                    onClick: () => {
                      setStatusFilter('ALL');
                      setDaysFilter('6+');
                    },
                  },
                  {
                    id: 'ready',
                    label: `Listas (${metrics.ready})`,
                    active: statusFilter === 'Reparado / Listo para entrega',
                    onClick: () => {
                      setDaysFilter('ALL');
                      setStatusFilter('Reparado / Listo para entrega');
                    },
                  },
                  {
                    id: 'closed',
                    label: 'Entregadas',
                    active: daysFilter === 'closed',
                    onClick: () => {
                      setStatusFilter('ALL');
                      setDaysFilter('closed');
                    },
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={tab.onClick}
                  className={`h-8 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    tab.active
                      ? 'bg-white text-[#1c1917] shadow-2xs'
                      : 'text-neutral-600 hover:text-[#1c1917]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <span className="text-xs font-mono-num text-neutral-500 tabular-nums">
              Mostrando {filteredGarantias.length} de {metrics.total} orden(es)
            </span>
          </div>

          <div className="flex flex-col md:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por código (GAR-...), DNI/RUC, cliente, celular o número de serie (S/N)..."
                className="w-full h-10 pl-10 pr-9 rounded-xl bg-[#f7f6f4] focus:bg-white border border-neutral-200 text-xs font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825] transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="p-1 rounded-lg hover:bg-neutral-200 text-neutral-400 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filtrar por estado"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-10 px-3.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
            >
              <option value="ALL">Todos los estados</option>
              {WARRANTY_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por tiempo en taller"
              value={daysFilter}
              onChange={(e) => setDaysFilter(e.target.value as typeof daysFilter)}
              className="h-10 px-3.5 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
            >
              <option value="ALL">Todos los tiempos</option>
              <option value="active">Solo activas</option>
              <option value="0-2">0 a 2 días (En plazo)</option>
              <option value="3-5">3 a 5 días (En proceso)</option>
              <option value="6+">Más de 5 días (Urgente)</option>
              <option value="closed">Entregadas / Cerradas</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="h-10 px-3.5 rounded-xl bg-white border border-neutral-300 hover:bg-neutral-100 text-xs font-semibold text-neutral-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        </div>

        {/* Orders Table */}
        {filteredGarantias.length === 0 ? (
          <div className="py-16 px-6 text-center bg-[#faf9f7]">
            <div className="w-12 h-12 rounded-2xl bg-white border border-neutral-200 text-[#2c2825] flex items-center justify-center mx-auto">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="font-display text-sm font-bold text-[#1c1917] mt-3">
              {garantias.length === 0
                ? 'Aún no hay órdenes de garantía registradas'
                : 'No hay órdenes que coincidan con tus filtros'}
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-md mx-auto">
              {garantias.length === 0
                ? 'Registra el ingreso de un equipo manualmente o vinculando una venta existente para controlar tiempos, S/N y entregas.'
                : 'Prueba limpiando los filtros o buscando por otro código, DNI/RUC, celular o S/N.'}
            </p>
            {canEdit && garantias.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Registrar Primera Orden</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#faf9f7] border-b border-neutral-200 text-[11px] font-bold text-neutral-500">
                  <th className="py-3.5 pl-5 pr-3 whitespace-nowrap">Orden / Ingreso</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Tiempo Taller</th>
                  <th className="py-3.5 px-3">Cliente / Contacto</th>
                  <th className="py-3.5 px-3">Equipo / Serie S/N</th>
                  <th className="py-3.5 px-3">Estado / Técnico</th>
                  <th className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredGarantias.map((g) => {
                  const days = computeWarrantyDays(g, nowMs);
                  const sla = getSlaBadgeMeta(g, days);
                  const waHref = buildWhatsAppUrl(g.cliente_celular, buildWhatsAppMessage(g));

                  return (
                    <tr key={g.id} className="hover:bg-[#faf9f7]/80 transition-colors align-middle">
                      <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                        <p className="font-mono-num text-[13px] font-extrabold text-[#1c1917] tabular-nums">
                          {g.codigo}
                        </p>
                        <p className="text-[11px] text-neutral-500 font-mono-num mt-0.5 tabular-nums">
                          {formatDateTime(g.fecha_ingreso)}
                        </p>
                        {g.venta_comprobante && (
                          <p className="text-[11px] font-mono-num text-neutral-500 mt-0.5">
                            Ref: <span className="font-semibold text-neutral-700">{g.venta_comprobante}</span>
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <p className={`font-mono-num text-[13px] font-extrabold tabular-nums ${sla.textClass}`}>
                          {sla.label}
                        </p>
                        <p className={`text-[11px] mt-0.5 ${sla.subClass}`}>{sla.sublabel}</p>
                      </td>

                      <td className="py-3.5 px-3 max-w-[220px]">
                        <p className="font-bold text-[#1c1917] text-[13px] truncate">
                          {g.cliente_nombre}
                        </p>
                        <p className="text-[11px] text-neutral-500 font-mono-num mt-0.5 tabular-nums">
                          {g.cliente_tipo_doc || (g.cliente_doc?.length === 11 ? 'RUC' : 'DNI')} {g.cliente_doc} · +51 {g.cliente_celular}
                        </p>
                      </td>

                      <td className="py-3.5 px-3 max-w-[250px]">
                        <p className="font-bold text-[#1c1917] text-[13px] truncate">
                          {g.equipo_marca}
                          {g.equipo_modelo ? ` ${g.equipo_modelo}` : ''}
                        </p>
                        {g.equipo_nombre &&
                          g.equipo_nombre.toLowerCase() !==
                            `${g.equipo_marca} ${g.equipo_modelo}`.trim().toLowerCase() && (
                            <p className="text-[11px] text-neutral-500 truncate">
                              {g.equipo_nombre}
                            </p>
                          )}
                        <p className="mt-0.5 font-mono-num text-[11px] font-bold text-neutral-700">
                          S/N: <span className="text-[#1c1917]">{g.equipo_serie}</span>
                        </p>
                      </td>

                      <td className="py-3.5 px-3 max-w-[260px]">
                        {canEdit ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Cambiar estado técnico de ${g.codigo}`}
                              value={g.estado}
                              disabled={inlineUpdatingId === g.id}
                              onChange={(e) =>
                                handleInlineStatusChange(g, e.target.value as WarrantyStatus)
                              }
                              className={`max-w-[235px] h-8.5 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#2c2825]/20 disabled:opacity-50 ${getStatusBadgeClass(
                                g.estado
                              )}`}
                            >
                              {WARRANTY_STATUSES.map((st) => (
                                <option key={st} value={st} className="bg-white text-[#1c1917]">
                                  {st}
                                </option>
                              ))}
                            </select>
                            {inlineUpdatingId === g.id && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-neutral-500 shrink-0" />
                            )}
                          </div>
                        ) : (
                          <p className="text-xs font-bold text-[#1c1917]">{g.estado}</p>
                        )}
                        <p className="text-[11px] text-neutral-500 mt-1 truncate">
                          Técnico:{' '}
                          <strong className="text-neutral-700">
                            {g.tecnico_asignado || 'Por asignar'}
                          </strong>
                        </p>
                      </td>

                      <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Enviar mensaje por WhatsApp según estado actual"
                            className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">WhatsApp</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => exportWarrantyOrderToPdf(g, company, logos)}
                            title="Descargar Orden de Garantía en PDF"
                            className="h-9 w-9 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <FileText className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              try {
                                printWarrantyOrder(g, company, logos);
                              } catch (err) {
                                onNotify({
                                  type: 'error',
                                  title: 'No se pudo imprimir la garantía',
                                  message:
                                    err instanceof Error
                                      ? err.message
                                      : 'Error al abrir el diálogo de impresión.',
                                });
                              }
                            }}
                            title="Imprimir Orden de Garantía (A4)"
                            className="h-9 w-9 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Printer className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setSelectedOrderId(g.id)}
                            className="h-9 px-3.5 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{canEdit ? 'Gestionar' : 'Ver'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* MODAL 1: CREATE NEW WARRANTY / TECHNICAL SERVICE ORDER */}
      {createModalOpen &&
        canEdit &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingOrder) setCreateModalOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-[96vw] max-w-6xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[93dvh] flex flex-col overflow-hidden">
              {/* Header */}
              <div className="px-6 py-4 bg-white border-b border-neutral-200 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="font-display text-lg font-extrabold text-[#1c1917]">
                      Nueva Orden de Garantía
                    </h3>
                    <span className="font-mono-num text-xs font-extrabold text-neutral-500">
                      · {nextOrderCode}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Puedes vincular una venta previa para importar cliente y equipo, o registrar el ingreso manualmente.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingOrder}
                  onClick={() => setCreateModalOpen(false)}
                  className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-xs transition-colors"
                >
                  <X className="w-4 h-4" />
                  <span>Cerrar</span>
                </button>
              </div>

              <form onSubmit={handleCreateOrder} className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 space-y-5 bg-[#faf9f7]">
                  {/* OPTIONAL: IMPORT FROM EXISTING SALE */}
                  <div className="rounded-2xl bg-white border border-neutral-200 p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] flex items-center justify-center">
                          <Receipt className="w-3.5 h-3.5" />
                        </span>
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          Traer datos desde una Venta (Opcional)
                        </h4>
                      </div>
                      {selectedSale && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSale(null);
                            setSelectedSaleItemIdx(null);
                            setSaleAvailableSerials([]);
                          }}
                          className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                        >
                          Desvincular venta
                        </button>
                      )}
                    </div>

                    <div className="relative">
                      <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={saleSearch}
                        onChange={(e) => setSaleSearch(e.target.value)}
                        placeholder="Buscar venta por comprobante (B001-..., F001-...), cliente, DNI/RUC, producto o S/N..."
                        className="w-full h-10 pl-10 pr-4 rounded-xl bg-[#f7f6f4] focus:bg-white border border-neutral-200 text-xs font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>

                    {completedSales.length > 0 && !selectedSale && (
                      <div className="max-h-40 overflow-y-auto divide-y divide-neutral-100 border border-neutral-200 rounded-xl">
                        {completedSales.map((sale) => {
                          const meta = getSaleDocumentMeta(sale, company);
                          const physCount = (sale.items || []).filter((i) => !i.es_servicio).length;
                          return (
                            <button
                              key={sale.id}
                              type="button"
                              onClick={() => handleSelectSale(sale)}
                              className="w-full px-3.5 py-2.5 text-left hover:bg-[#faf9f7] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#1c1917] truncate">
                                  <span className="font-mono-num">{meta.docCode}</span> · {sale.cliente_nombre}
                                </p>
                                <p className="text-[11px] text-neutral-500 font-mono-num">
                                  Doc: {sale.cliente_dni}
                                  {sale.cliente_celular ? ` · Cel: +51 ${sale.cliente_celular}` : ''}
                                  {' · '}
                                  {formatDateTime(sale.fecha)} · {physCount} producto(s)
                                </p>
                              </div>
                              <span className="text-xs font-mono-num font-bold text-[#1c1917] shrink-0">
                                {formatPEN(sale.total)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Multi-product selector when a sale is selected */}
                    {selectedSale && (
                      <div className="rounded-xl bg-[#faf9f7] border border-neutral-200 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[#1c1917]">
                            Venta vinculada: {getSaleDocumentMeta(selectedSale, company).docCode} — {selectedSale.cliente_nombre}
                          </span>
                          <span className="text-[11px] text-neutral-500">
                            Selecciona el producto que ingresa a garantía:
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(selectedSale.items || []).map((it, idx) => {
                            const isPicked = selectedSaleItemIdx === idx;
                            return (
                              <button
                                key={`${it.cod_prod}-${idx}`}
                                type="button"
                                onClick={() => applySaleItemToForm(it, idx)}
                                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                                  isPicked
                                    ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                    : 'bg-white border-neutral-200 hover:border-[#2c2825] text-[#1c1917]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-xs font-bold leading-snug">{it.producto}</p>
                                  {isPicked && <Check className="w-4 h-4 shrink-0 text-emerald-300" />}
                                </div>
                                <p
                                  className={`text-[11px] font-mono-num mt-1 ${
                                    isPicked ? 'text-neutral-300' : 'text-neutral-500'
                                  }`}
                                >
                                  {it.cod_prod} · Cant: {it.cantidad}
                                  {it.marca ? ` · ${it.marca}` : ''}
                                </p>
                                {it.seriales_vendidos && it.seriales_vendidos.length > 0 && (
                                  <p
                                    className={`text-[10px] font-mono-num mt-1 ${
                                      isPicked ? 'text-emerald-300' : 'text-emerald-700 font-semibold'
                                    }`}
                                  >
                                    S/N: {it.seriales_vendidos.join(', ')}
                                  </p>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* SECTION 1: CLIENT DATA */}
                  <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3.5">
                    <div className="flex items-center gap-2 pb-2.5 border-b border-neutral-100">
                      <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center">
                        1
                      </span>
                      <h4 className="font-display text-sm font-bold text-[#1c1917]">
                        Datos del Cliente
                      </h4>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-4">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          DNI / RUC *
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            required
                            maxLength={11}
                            value={clienteDoc}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '');
                              setClienteDoc(digits);
                              setClienteTipoDoc(digits.length === 11 ? 'RUC' : 'DNI');
                            }}
                            placeholder="DNI (8) o RUC (11)"
                            className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                          <button
                            type="button"
                            disabled={lookingUpDoc || (clienteDoc.length !== 8 && clienteDoc.length !== 11)}
                            onClick={handleLookupClientDoc}
                            title="Consultar SUNAT / RENIEC"
                            className="h-10 px-3 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white cursor-pointer disabled:opacity-45 shrink-0"
                          >
                            {lookingUpDoc ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <UserSearch className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-8">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Nombre Completo / Razón Social *
                        </label>
                        <input
                          type="text"
                          required
                          value={clienteNombre}
                          onChange={(e) => setClienteNombre(e.target.value)}
                          placeholder="Ej. Juan Pérez García / Empresa SAC"
                          className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>

                      <div className="sm:col-span-6">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Celular / WhatsApp (Perú - 9 dígitos) *
                        </label>
                        <div className="flex items-center">
                          <span className="h-10 px-3 rounded-l-xl border border-r-0 border-neutral-200 bg-neutral-100 text-xs font-mono-num font-bold text-neutral-600 flex items-center">
                            +51
                          </span>
                          <input
                            type="tel"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            required
                            maxLength={9}
                            value={clienteCelular}
                            onChange={(e) => setClienteCelular(e.target.value.replace(/\D/g, '').slice(0, 9))}
                            onKeyDown={(e) => {
                              if (
                                e.ctrlKey ||
                                e.metaKey ||
                                e.altKey ||
                                ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Home', 'End', 'Enter'].includes(e.key)
                              ) {
                                return;
                              }
                              if (!/^\d$/.test(e.key)) {
                                e.preventDefault();
                              }
                            }}
                            placeholder="987654321"
                            className={`flex-1 h-10 px-3 rounded-r-xl border bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none ${
                              clienteCelular.length > 0 && !PERU_PHONE_REGEX.test(clienteCelular)
                                ? 'border-red-400 focus:border-red-500'
                                : 'border-neutral-200 focus:border-[#2c2825]'
                            }`}
                          />
                        </div>
                        {clienteCelular.length > 0 && !PERU_PHONE_REGEX.test(clienteCelular) && (
                          <p className="text-[11px] text-red-600 font-medium mt-1">
                            Debe tener 9 dígitos iniciando en 9.
                          </p>
                        )}
                      </div>

                      <div className="sm:col-span-6">
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Correo Electrónico (Opcional)
                        </label>
                        <input
                          type="email"
                          value={clienteEmail}
                          onChange={(e) => setClienteEmail(e.target.value)}
                          placeholder="cliente@correo.com"
                          className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* SECTION 2: EQUIPMENT DATA (Full Product Name + Marca + Número de Serie, auto-pulled from sale) */}
                  <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-neutral-100">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center">
                          2
                        </span>
                        <h4 className="font-display text-sm font-bold text-[#1c1917]">
                          Datos del Equipo
                        </h4>
                      </div>
                      {equipoCodProd && (
                        <span className="text-[11px] font-mono-num font-semibold text-neutral-500">
                          SKU: {equipoCodProd}
                        </span>
                      )}
                    </div>

                    <div className="space-y-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Nombre Completo del Producto *
                        </label>
                        <input
                          type="text"
                          required
                          value={equipoNombre}
                          onChange={(e) => setEquipoNombre(e.target.value)}
                          placeholder="Ej. Laptop Lenovo IdeaPad Slim 3 15.6 Intel Core i5 16GB 512GB SSD"
                          className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Marca *
                          </label>
                          <input
                            type="text"
                            required
                            value={equipoMarca}
                            onChange={(e) => setEquipoMarca(e.target.value)}
                            placeholder="Ej. Lenovo, ASUS, HP, MSI..."
                            className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Número de Serie (S/N) *
                          </label>
                          <input
                            type="text"
                            required
                            value={equipoSerie}
                            onChange={(e) => setEquipoSerie(e.target.value.toUpperCase())}
                            placeholder="Ej. SN-8F29A103"
                            className="w-full h-10 px-3.5 rounded-xl border border-neutral-300 bg-white font-mono-num text-sm font-extrabold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>
                      </div>
                    </div>

                    {saleAvailableSerials.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-semibold text-neutral-500">
                          Series registradas en la venta:
                        </span>
                        {saleAvailableSerials.map((sn) => (
                          <button
                            key={sn}
                            type="button"
                            onClick={() => setEquipoSerie(sn)}
                            className={`px-2.5 py-1 rounded-lg font-mono-num text-[11px] font-bold border cursor-pointer transition-colors ${
                              equipoSerie === sn
                                ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                : 'bg-[#f7f6f4] border-neutral-200 text-neutral-700 hover:border-[#2c2825]'
                            }`}
                          >
                            {sn}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* SECTION 3: PHYSICAL STATE, ACCESSORIES, FAULT & TECHNICIAN */}
                  <div className="rounded-2xl bg-white border border-neutral-200 p-5 space-y-4">
                    <div className="flex items-center gap-2 pb-2.5 border-b border-neutral-100">
                      <span className="w-6 h-6 rounded-lg bg-[#2c2825] text-white text-xs font-bold flex items-center justify-center">
                        3
                      </span>
                      <h4 className="font-display text-sm font-bold text-[#1c1917]">
                        Estado Físico, Accesorios y Diagnóstico
                      </h4>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-neutral-600">
                        Accesorios Incluidos al Recepcionar
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {COMMON_WARRANTY_ACCESSORIES.map((acc) => {
                          const active = accesorios.includes(acc);
                          return (
                            <button
                              key={acc}
                              type="button"
                              onClick={() => toggleAccessory(acc)}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                                active
                                  ? 'bg-[#2c2825] border-[#2c2825] text-white'
                                  : 'bg-[#f7f6f4] border-neutral-200 text-neutral-700 hover:border-neutral-400'
                              }`}
                            >
                              {active && <Check className="w-3 h-3" />}
                              <span>{acc}</span>
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        value={accesoriosExtra}
                        onChange={(e) => setAccesoriosExtra(e.target.value)}
                        placeholder="Otros accesorios adicionales (opcional, ej. USB receptor, cable HDMI)..."
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Condición Estética / Estado Físico
                        </label>
                        <textarea
                          rows={2}
                          value={estadoFisico}
                          onChange={(e) => setEstadoFisico(e.target.value)}
                          placeholder="Ej. Rayones leves en tapa superior, sellos intactos, sin golpes..."
                          className="w-full p-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Técnico Asignado *
                        </label>
                        <input
                          type="text"
                          list="warranty-technicians-list"
                          required
                          value={tecnicoAsignado}
                          onChange={(e) => setTecnicoAsignado(e.target.value)}
                          placeholder="Nombre del técnico responsable"
                          className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                        <datalist id="warranty-technicians-list">
                          {technicians.map((name) => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                        <p className="text-[11px] text-neutral-400 mt-1">
                          Fecha y hora de recepción se registran automáticamente al guardar.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Falla Reportada por el Cliente *
                        </label>
                        <textarea
                          rows={3}
                          required
                          value={fallaReportada}
                          onChange={(e) => setFallaReportada(e.target.value)}
                          placeholder="Describe los síntomas reportados (ej. No enciende, pantalla parpadea, sobrecalentamiento...)"
                          className="w-full p-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-neutral-600 mb-1">
                          Diagnóstico Técnico Inicial (Opcional)
                        </label>
                        <textarea
                          rows={3}
                          value={diagnosticoInicial}
                          onChange={(e) => setDiagnosticoInicial(e.target.value)}
                          placeholder="Observaciones iniciales del técnico al recibir el equipo..."
                          className="w-full p-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-white border-t border-neutral-200 flex items-center justify-between gap-3 shrink-0">
                  <div className="text-xs text-neutral-500 hidden sm:flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Recepción automática: {new Date().toLocaleString('es-PE')}</span>
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      disabled={savingOrder}
                      onClick={() => setCreateModalOpen(false)}
                      className="h-10 px-5 rounded-full bg-[#f7f6f4] border border-neutral-200 hover:bg-neutral-200 text-xs font-semibold text-neutral-700 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingOrder}
                      className="h-10 px-6 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {savingOrder ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>Registrar Orden {nextOrderCode}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* MODAL 2: ORDER DETAIL, TECHNICAL WORKFLOW, TIMELINE, WHATSAPP & PDF */}
      {selectedOrder &&
        (() => {
          const days = computeWarrantyDays(selectedOrder, nowMs);
          const sla = getSlaBadgeMeta(selectedOrder, days);
          const previewWaMessage = buildWhatsAppMessage(selectedOrder, detailWaTemplateStatus);
          const waDirectUrl = buildWhatsAppUrl(selectedOrder.cliente_celular, previewWaMessage);
          const allAccessories = [
            ...(selectedOrder.accesorios || []),
            selectedOrder.accesorios_extra || '',
          ].filter(Boolean);

          return createPortal(
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget && !updatingOrder) setSelectedOrderId(null);
              }}
              className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs overflow-y-auto"
            >
              <div className="w-[96vw] max-w-6xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[93dvh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-6 py-4 bg-white border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="font-display text-lg sm:text-xl font-extrabold font-mono-num text-[#1c1917]">
                        {selectedOrder.codigo}
                      </h3>
                      <span className="text-neutral-300" aria-hidden="true">·</span>
                      <span className={`font-mono-num text-xs font-extrabold ${sla.textClass}`}>
                        {sla.label} ({sla.sublabel})
                      </span>
                      <span className="text-neutral-300" aria-hidden="true">·</span>
                      <span className="text-xs font-bold text-[#1c1917]">
                        {selectedOrder.estado}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Ingresado el {formatDateTime(selectedOrder.fecha_ingreso)}
                      {selectedOrder.fecha_entrega
                        ? ` · Entregado el ${formatDateTime(selectedOrder.fecha_entrega)}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportWarrantyOrderToPdf(selectedOrder, company, logos)}
                      className="h-9 px-3.5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Descargar PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          printWarrantyOrder(selectedOrder, company, logos);
                        } catch (err) {
                          onNotify({
                            type: 'error',
                            title: 'No se pudo imprimir la garantía',
                            message:
                              err instanceof Error
                                ? err.message
                                : 'Error al abrir el diálogo de impresión.',
                          });
                        }
                      }}
                      className="h-9 px-3.5 rounded-full bg-[#f7f6f4] hover:bg-neutral-200 border border-neutral-300 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Imprimir A4</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderId(null)}
                      className="h-9 px-4 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs transition-colors"
                    >
                      <X className="w-4 h-4" />
                      <span>Cerrar</span>
                    </button>
                  </div>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-5 bg-[#faf9f7] grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* LEFT COLUMN: Dossier + Timeline (7 cols) */}
                  <div className="lg:col-span-7 space-y-4">
                    {/* Client & Equipment Summary Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400">
                          Cliente
                        </p>
                        <p className="text-sm font-bold text-[#1c1917]">
                          {selectedOrder.cliente_nombre}
                        </p>
                        <p className="text-xs font-mono-num text-neutral-600">
                          {selectedOrder.cliente_tipo_doc || (selectedOrder.cliente_doc?.length === 11 ? 'RUC' : 'DNI')}: {selectedOrder.cliente_doc}
                        </p>
                        <p className="text-xs font-mono-num text-neutral-700 font-semibold">
                          WhatsApp: +51 {selectedOrder.cliente_celular}
                        </p>
                        {selectedOrder.cliente_email && (
                          <p className="text-xs text-neutral-500 truncate">
                            {selectedOrder.cliente_email}
                          </p>
                        )}
                        {selectedOrder.venta_comprobante && (
                          <p className="text-[11px] font-mono-num font-bold text-neutral-700 pt-1">
                            Comprobante: {selectedOrder.venta_comprobante}
                          </p>
                        )}
                      </div>

                      <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400 flex items-center gap-1">
                          <Laptop className="w-3.5 h-3.5" />
                          Equipo
                        </p>
                        {selectedOrder.equipo_nombre && (
                          <p className="text-sm font-bold text-[#1c1917] leading-snug">
                            {selectedOrder.equipo_nombre}
                          </p>
                        )}
                        <p className="text-xs text-neutral-600 font-medium">
                          {selectedOrder.equipo_marca}
                          {selectedOrder.equipo_modelo ? ` · ${selectedOrder.equipo_modelo}` : ''}
                          {selectedOrder.equipo_tipo ? ` · ${selectedOrder.equipo_tipo}` : ''}
                        </p>
                        <div className="pt-1">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#f7f6f4] border border-neutral-300 font-mono-num text-xs font-extrabold text-[#1c1917]">
                            S/N: {selectedOrder.equipo_serie}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 pt-0.5">
                          Técnico: <strong className="text-[#1c1917]">{selectedOrder.tecnico_asignado || 'Por asignar'}</strong>
                        </p>
                      </div>
                    </div>

                    {/* Fault, Diagnosis, Physical State & Accessories */}
                    <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3 text-xs">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400 mb-1">
                          Falla Reportada por el Cliente
                        </p>
                        <p className="text-[#1c1917] leading-relaxed bg-[#faf9f7] border border-neutral-200/80 rounded-xl p-3">
                          {selectedOrder.falla_reportada}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400 mb-1">
                          Diagnóstico Técnico Actual
                        </p>
                        <p className="text-[#1c1917] leading-relaxed bg-[#faf9f7] border border-neutral-200/80 rounded-xl p-3">
                          {selectedOrder.diagnostico_inicial || 'Pendiente de evaluación técnica.'}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400 mb-1">
                            Condición Física al Recibir
                          </p>
                          <p className="text-neutral-700">
                            {selectedOrder.estado_fisico || 'Sin observaciones.'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-400 mb-1">
                            Accesorios Recibidos
                          </p>
                          {allAccessories.length === 0 ? (
                            <p className="text-neutral-500">Solo equipo (sin accesorios).</p>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {allAccessories.map((acc) => (
                                <span
                                  key={acc}
                                  className="px-2 py-0.5 rounded-md bg-[#f7f6f4] border border-neutral-200 text-[11px] font-semibold text-neutral-700"
                                >
                                  {acc}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Technical Notes & Status Timeline */}
                    <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
                      <h4 className="font-display text-xs font-bold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                        <ClipboardList className="w-3.5 h-3.5" />
                        Bitácora de Estados y Notas Técnicas ({(selectedOrder.historial_notas || []).length})
                      </h4>

                      <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                        {(selectedOrder.historial_notas || []).length === 0 ? (
                          <p className="text-xs text-neutral-400">Sin registros en el historial.</p>
                        ) : (
                          (selectedOrder.historial_notas || []).map((entry) => (
                            <div
                              key={entry.id}
                              className="rounded-xl bg-[#faf9f7] border border-neutral-200/80 p-3 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                                <span className="font-bold text-[#1c1917]">
                                  {entry.autor_nombre}
                                </span>
                                <span className="font-mono-num text-neutral-400">
                                  {formatDateTime(new Date(entry.fecha))}
                                </span>
                              </div>
                              <p className="text-[11px] font-semibold text-neutral-600">
                                {entry.estado_anterior
                                  ? `${entry.estado_anterior} → ${entry.estado_nuevo}`
                                  : entry.estado_nuevo}
                              </p>
                              <p className="text-xs text-[#1c1917] leading-snug">{entry.nota}</p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>

                  {/* RIGHT COLUMN: Status Workflow Form + WhatsApp Direct Panel (5 cols) */}
                  <div className="lg:col-span-5 space-y-4">
                    {/* Status & Technical Update (Admin + Soporte only) */}
                    {canEdit ? (
                      <form
                        onSubmit={handleUpdateOrderProgress}
                        className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3.5"
                      >
                        <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
                          <h4 className="font-display text-sm font-bold text-[#1c1917]">
                            Actualizar Estado y Bitácora
                          </h4>
                          <span className="text-[11px] font-semibold text-neutral-500">
                            {currentUser.rol === 'admin' ? 'Admin' : 'Soporte'}
                          </span>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Estado de la Orden
                          </label>
                          <select
                            value={detailNextStatus}
                            onChange={(e) => setDetailNextStatus(e.target.value as WarrantyStatus)}
                            className="w-full h-10 px-3 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                          >
                            {WARRANTY_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Técnico Asignado
                          </label>
                          <input
                            type="text"
                            list="warranty-technicians-list-detail"
                            value={detailTecnico}
                            onChange={(e) => setDetailTecnico(e.target.value)}
                            className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                          <datalist id="warranty-technicians-list-detail">
                            {technicians.map((name) => (
                              <option key={name} value={name} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Diagnóstico Técnico
                          </label>
                          <textarea
                            rows={2}
                            value={detailDiagnostico}
                            onChange={(e) => setDetailDiagnostico(e.target.value)}
                            placeholder="Actualiza el diagnóstico técnico del equipo..."
                            className="w-full p-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-neutral-600 mb-1">
                            Nota u Observación Técnica Interna
                          </label>
                          <textarea
                            rows={2}
                            value={detailNoteText}
                            onChange={(e) => setDetailNoteText(e.target.value)}
                            placeholder="Ej. Se cambió placa madre / Se envió a CAS Lenovo con guía #4412..."
                            className="w-full p-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={updatingOrder}
                          className="w-full h-10 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          {updatingOrder ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                          <span>Guardar Actualización Técnica</span>
                        </button>
                        {currentUser.rol === 'admin' && (
                          <button
                            type="button"
                            disabled={updatingOrder}
                            onClick={() => handleDeleteOrder(selectedOrder)}
                            className="w-full h-9 rounded-full bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Eliminar Orden de Garantía</span>
                          </button>
                        )}
                      </form>
                    ) : (
                      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 space-y-1">
                        <p className="font-bold flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5" />
                          Permiso solo lectura (Vendedor)
                        </p>
                        <p className="text-[11px] leading-relaxed">
                          Puedes revisar el estado y la bitácora para responder al cliente, o descargar el comprobante PDF. Los cambios técnicos corresponden a Soporte o Administrador.
                        </p>
                      </div>
                    )}

                    {/* Direct WhatsApp Communication Panel */}
                    <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="font-display text-sm font-bold text-[#1c1917] flex items-center gap-1.5">
                          <MessageCircle className="w-4 h-4 text-emerald-600" />
                          <span>Notificar por WhatsApp</span>
                        </h4>
                        <span className="font-mono-num text-[11px] font-bold text-neutral-500">
                          +51 {selectedOrder.cliente_celular}
                        </span>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                          Plantilla según estado:
                        </label>
                        <select
                          value={detailWaTemplateStatus}
                          onChange={(e) =>
                            setDetailWaTemplateStatus(e.target.value as WarrantyStatus)
                          }
                          className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                        >
                          {WARRANTY_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="rounded-xl bg-emerald-50/60 border border-emerald-200/80 p-3 text-xs text-neutral-800 leading-relaxed">
                        {previewWaMessage}
                      </div>

                      <a
                        href={waDirectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full h-10 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Abrir WhatsApp con Mensaje Listo</span>
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}
    </div>
  );
};
