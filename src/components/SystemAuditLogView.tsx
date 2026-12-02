import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  AdelantoDoc,
  CompraDoc,
  CotizacionDoc,
  ProductoDoc,
  SystemAuditCategory,
  SystemAuditLogDoc,
  SystemAuditSeverity,
  ToastMessage,
  UsuarioDoc,
  VentaDoc,
} from '../types';
import {
  buildCentralizedSystemAuditEvents,
  type NormalizedSystemAuditEvent,
} from '../lib/systemAudit';
import { exportSystemAuditLogsToTable } from '../lib/tableExporters';
import { formatDateTime, formatPEN } from '../lib/utils';

interface SystemAuditLogViewProps {
  currentUser: UsuarioDoc;
  systemLogs: SystemAuditLogDoc[];
  productos: ProductoDoc[];
  ventas: VentaDoc[];
  compras: CompraDoc[];
  adelantos: AdelantoDoc[];
  cotizaciones: CotizacionDoc[];
  usuarios: UsuarioDoc[];
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

type CategoryFilter = 'all' | SystemAuditCategory;
type SeverityFilter = 'all' | SystemAuditSeverity;

const CATEGORY_META: Record<
  SystemAuditCategory,
  { label: string; shortLabel: string; textClass: string }
> = {
  acceso: {
    label: 'Intentos de Acceso',
    shortLabel: 'Accesos',
    textClass: 'text-sky-700',
  },
  cambio_precio: {
    label: 'Cambio de Precio',
    shortLabel: 'Precios',
    textClass: 'text-amber-700',
  },
  anulacion_venta: {
    label: 'Anulación de Venta',
    shortLabel: 'Anul. Ventas',
    textClass: 'text-red-700',
  },
  anulacion_operativa: {
    label: 'Anulación Operativa',
    shortLabel: 'Otras Anul.',
    textClass: 'text-orange-700',
  },
  usuarios_seguridad: {
    label: 'Usuarios y Seguridad',
    shortLabel: 'Usuarios',
    textClass: 'text-violet-700',
  },
  configuracion: {
    label: 'Configuración',
    shortLabel: 'Config.',
    textClass: 'text-neutral-700',
  },
};

const SEVERITY_META: Record<
  SystemAuditSeverity,
  { label: string; textClass: string; rowTint: string }
> = {
  critico: {
    label: 'Crítico',
    textClass: 'text-red-700 font-bold',
    rowTint: 'bg-red-50/35 hover:bg-red-50/60',
  },
  advertencia: {
    label: 'Advertencia',
    textClass: 'text-amber-700 font-semibold',
    rowTint: 'hover:bg-[#f7f6f4]',
  },
  info: {
    label: 'Informativo',
    textClass: 'text-neutral-500 font-medium',
    rowTint: 'hover:bg-[#f7f6f4]',
  },
};

const SOURCE_LABELS: Record<string, string> = {
  bitacora_sistema: 'bitacora_sistema',
  productos: 'productos',
  venta: 'venta',
  compras: 'compras',
  adelantos: 'adelantos',
  cotizaciones: 'cotizaciones',
  usuario: 'usuario',
};

const PAGE_SIZE = 40;

export const SystemAuditLogView: React.FC<SystemAuditLogViewProps> = ({
  currentUser,
  systemLogs,
  productos,
  ventas,
  compras,
  adelantos,
  cotizaciones,
  usuarios,
  onNotify,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const isAdmin = currentUser.rol === 'admin';

  const allEvents = useMemo(
    () =>
      buildCentralizedSystemAuditEvents({
        systemLogs,
        productos,
        ventas,
        compras,
        adelantos,
        cotizaciones,
        usuarios,
      }),
    [systemLogs, productos, ventas, compras, adelantos, cotizaciones, usuarios]
  );

  const summary = useMemo(() => {
    let critical = 0;
    let accessTotal = 0;
    let accessAlerts = 0;
    let priceChanges = 0;
    let saleAnnulments = 0;
    let saleAnnulmentsAmount = 0;

    for (const ev of allEvents) {
      if (ev.severidad === 'critico') critical += 1;
      if (ev.categoria === 'acceso') {
        accessTotal += 1;
        if (ev.severidad !== 'info') accessAlerts += 1;
      } else if (ev.categoria === 'cambio_precio') {
        priceChanges += 1;
      } else if (ev.categoria === 'anulacion_venta') {
        saleAnnulments += 1;
        saleAnnulmentsAmount += Number(ev.monto_pen) || 0;
      }
    }

    return {
      total: allEvents.length,
      critical,
      accessTotal,
      accessAlerts,
      priceChanges,
      saleAnnulments,
      saleAnnulmentsAmount,
    };
  }, [allEvents]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return allEvents.filter((ev) => {
      if (categoryFilter !== 'all' && ev.categoria !== categoryFilter) return false;
      if (severityFilter !== 'all' && ev.severidad !== severityFilter) return false;
      if (fromMs !== null && ev.timestampMs > 0 && ev.timestampMs < fromMs) return false;
      if (toMs !== null && ev.timestampMs > 0 && ev.timestampMs > toMs) return false;

      if (q) {
        const haystack = [
          ev.resumen,
          ev.detalle || '',
          ev.actor_nombre,
          ev.actor_email || '',
          ev.entidad_ref || '',
          ev.modulo,
          ev.accion,
          ev.valor_anterior || '',
          ev.valor_nuevo || '',
          ev.origen,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [allEvents, categoryFilter, severityFilter, searchQuery, dateFrom, dateTo]);

  const hasActiveFilters =
    categoryFilter !== 'all' ||
    severityFilter !== 'all' ||
    Boolean(searchQuery.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const visibleEvents = useMemo(
    () => filteredEvents.slice(0, visibleCount),
    [filteredEvents, visibleCount]
  );

  const resetFilters = () => {
    setCategoryFilter('all');
    setSeverityFilter('all');
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setVisibleCount(PAGE_SIZE);
  };

  const handleExport = (format: 'xlsx' | 'csv') => {
    if (filteredEvents.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Sin registros para exportar',
        message: 'Ajusta los filtros para incluir eventos en la exportación.',
      });
      return;
    }
    const { filename, count } = exportSystemAuditLogsToTable(filteredEvents, format);
    onNotify({
      type: 'success',
      title: `Bitácora exportada (${format.toUpperCase()})`,
      message: `${count} eventos guardados en ${filename}.`,
    });
  };

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-2xl p-8 border border-neutral-200 text-center space-y-3">
        <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <h3 className="font-display text-base font-bold text-[#1c1917]">
          Acceso Restringido a Administradores
        </h3>
        <p className="text-xs text-neutral-600 max-w-md mx-auto">
          La Bitácora de Sistema contiene registros sensibles de auditoría y solo puede ser consultada por cuentas con rol Administrador.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Strip */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#1c1917] tracking-tight">
            Bitácora de Sistema
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Auditoría centralizada en solo lectura · Acceso exclusivo Administrador · Sincronizada en tiempo real con Supabase
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="h-9 px-3.5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Exportar Excel</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="h-9 px-3.5 rounded-xl bg-white hover:bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* 4-Column Clickable KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => {
            setCategoryFilter('all');
            setSeverityFilter('all');
            setVisibleCount(PAGE_SIZE);
          }}
          className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
            categoryFilter === 'all' && severityFilter === 'all'
              ? 'bg-[#2c2825] text-white border-[#2c2825]'
              : 'bg-white text-[#1c1917] border-neutral-200 hover:bg-[#f7f6f4]'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              categoryFilter === 'all' && severityFilter === 'all'
                ? 'text-neutral-300'
                : 'text-neutral-500'
            }`}
          >
            Total de eventos
          </p>
          <p className="font-mono-num text-2xl font-bold tabular-nums mt-1">
            {summary.total}
          </p>
          <p
            className={`text-[11px] mt-1 ${
              categoryFilter === 'all' && severityFilter === 'all'
                ? 'text-neutral-300'
                : 'text-neutral-500'
            }`}
          >
            {summary.critical} críticos registrados
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCategoryFilter(categoryFilter === 'acceso' ? 'all' : 'acceso');
            setVisibleCount(PAGE_SIZE);
          }}
          className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
            categoryFilter === 'acceso'
              ? 'bg-[#2c2825] text-white border-[#2c2825]'
              : 'bg-white text-[#1c1917] border-neutral-200 hover:bg-[#f7f6f4]'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              categoryFilter === 'acceso' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            Intentos de acceso
          </p>
          <p className="font-mono-num text-2xl font-bold tabular-nums mt-1">
            {summary.accessTotal}
          </p>
          <p
            className={`text-[11px] mt-1 ${
              categoryFilter === 'acceso'
                ? 'text-amber-300'
                : summary.accessAlerts > 0
                ? 'text-amber-700 font-medium'
                : 'text-neutral-500'
            }`}
          >
            {summary.accessAlerts} fallidos o bloqueados
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCategoryFilter(categoryFilter === 'cambio_precio' ? 'all' : 'cambio_precio');
            setVisibleCount(PAGE_SIZE);
          }}
          className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
            categoryFilter === 'cambio_precio'
              ? 'bg-[#2c2825] text-white border-[#2c2825]'
              : 'bg-white text-[#1c1917] border-neutral-200 hover:bg-[#f7f6f4]'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              categoryFilter === 'cambio_precio' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            Cambios de precios
          </p>
          <p className="font-mono-num text-2xl font-bold tabular-nums mt-1">
            {summary.priceChanges}
          </p>
          <p
            className={`text-[11px] mt-1 ${
              categoryFilter === 'cambio_precio' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            Modificaciones en catálogo y costos
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setCategoryFilter(
              categoryFilter === 'anulacion_venta' ? 'all' : 'anulacion_venta'
            );
            setVisibleCount(PAGE_SIZE);
          }}
          className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
            categoryFilter === 'anulacion_venta'
              ? 'bg-[#2c2825] text-white border-[#2c2825]'
              : 'bg-white text-[#1c1917] border-neutral-200 hover:bg-[#f7f6f4]'
          }`}
        >
          <p
            className={`text-xs font-medium ${
              categoryFilter === 'anulacion_venta' ? 'text-neutral-300' : 'text-neutral-500'
            }`}
          >
            Anulaciones de ventas
          </p>
          <p className="font-mono-num text-2xl font-bold tabular-nums mt-1">
            {summary.saleAnnulments}
          </p>
          <p
            className={`text-[11px] font-mono-num tabular-nums mt-1 ${
              categoryFilter === 'anulacion_venta'
                ? 'text-red-300'
                : summary.saleAnnulments > 0
                ? 'text-red-700 font-medium'
                : 'text-neutral-500'
            }`}
          >
            Total anulado: {formatPEN(summary.saleAnnulmentsAmount)}
          </p>
        </button>
      </div>

      {/* Main Audit Table Container */}
      <section className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
        {/* Filter Toolbar */}
        <div className="p-4 sm:p-5 border-b border-neutral-200 space-y-3.5">
          {/* Segmented Category Filter */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 rounded-xl w-fit max-w-full overflow-x-auto">
            {(
              [
                { id: 'all' as const, label: `Todos (${allEvents.length})` },
                { id: 'acceso' as const, label: `Accesos (${summary.accessTotal})` },
                { id: 'cambio_precio' as const, label: `Precios (${summary.priceChanges})` },
                {
                  id: 'anulacion_venta' as const,
                  label: `Anul. Ventas (${summary.saleAnnulments})`,
                },
                { id: 'anulacion_operativa' as const, label: 'Otras Anul.' },
                { id: 'usuarios_seguridad' as const, label: 'Usuarios' },
                { id: 'configuracion' as const, label: 'Configuración' },
              ] as const
            ).map((tab) => {
              const active = categoryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(tab.id);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#1c1917] shadow-xs'
                      : 'text-neutral-600 hover:text-[#1c1917]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search + Severity + Date Range */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder="Buscar por usuario, correo, comprobante, SKU o detalle..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825]"
              />
            </div>

            <div className="md:col-span-2">
              <select
                value={severityFilter}
                onChange={(e) => {
                  setSeverityFilter(e.target.value as SeverityFilter);
                  setVisibleCount(PAGE_SIZE);
                }}
                aria-label="Filtrar por severidad"
                className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-medium text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
              >
                <option value="all">Todas las severidades</option>
                <option value="critico">Crítico</option>
                <option value="advertencia">Advertencia</option>
                <option value="info">Informativo</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                aria-label="Desde fecha"
                className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
              />
            </div>

            <div className="md:col-span-2">
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                aria-label="Hasta fecha"
                className="w-full h-9 px-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
              />
            </div>

            <div className="md:col-span-1 flex justify-end">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  title="Limpiar filtros"
                  className="h-9 px-3 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-semibold text-neutral-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              ) : (
                <span className="text-[11px] font-mono-num tabular-nums text-neutral-400">
                  {filteredEvents.length} reg.
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Table Content / Empty State */}
        {filteredEvents.length === 0 ? (
          <div className="px-6 py-14 text-center space-y-2.5">
            <ShieldAlert className="w-8 h-8 text-neutral-300 mx-auto" />
            <p className="text-sm font-semibold text-[#1c1917]">
              {hasActiveFilters
                ? 'No hay registros que coincidan con los filtros actuales'
                : 'Aún no hay eventos críticos registrados'}
            </p>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Prueba ampliando el rango de fechas o seleccionando otra categoría de auditoría.'
                : 'Los intentos de inicio de sesión, cambios de precio en Kardex, anulaciones de ventas y suspensiones de cuentas aparecerán aquí automáticamente desde Supabase.'}
            </p>
            {hasActiveFilters && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-9 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold cursor-pointer"
                >
                  Restablecer filtros
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 bg-[#f7f6f4]/80 text-[11px] font-semibold text-neutral-500">
                    <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Fecha y hora</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Categoría / Nivel</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Usuario / Actor</th>
                    <th className="py-2.5 px-3">Evento y referencia</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Cambio / Impacto</th>
                    <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Origen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 text-xs">
                  {visibleEvents.map((ev: NormalizedSystemAuditEvent) => {
                    const cat = CATEGORY_META[ev.categoria] || CATEGORY_META.configuracion;
                    const sev = SEVERITY_META[ev.severidad] || SEVERITY_META.info;
                    const isExpanded = expandedId === ev.id;
                    const dateLabel =
                      ev.timestampMs > 0 ? formatDateTime(ev.fecha) : 'Sin fecha';

                    return (
                      <React.Fragment key={ev.id}>
                        <tr
                          onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                          className={`transition-colors cursor-pointer ${sev.rowTint}`}
                        >
                          <td className="py-3 pl-4 pr-3 align-top whitespace-nowrap font-mono-num tabular-nums text-[11px] text-neutral-600">
                            {dateLabel}
                          </td>

                          <td className="py-3 px-3 align-top whitespace-nowrap">
                            <div className={`text-xs font-semibold ${cat.textClass}`}>
                              {cat.shortLabel}
                            </div>
                            <div className={`text-[11px] ${sev.textClass}`}>
                              {sev.label}
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top max-w-[200px]">
                            <div className="font-semibold text-[#1c1917] truncate">
                              {ev.actor_nombre}
                              {ev.actor_suspendido && (
                                <span className="text-red-600 font-normal"> · Suspendido</span>
                              )}
                            </div>
                            {(ev.actor_email || ev.actor_rol) && (
                              <div className="text-[11px] text-neutral-500 truncate">
                                {[ev.actor_email, ev.actor_rol].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top max-w-[340px]">
                            <div className="font-medium text-[#1c1917] leading-snug">
                              {ev.resumen}
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                              {[ev.modulo, ev.entidad_ref].filter(Boolean).join(' · ')}
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top whitespace-nowrap font-mono-num tabular-nums text-[11px]">
                            {ev.valor_anterior || ev.valor_nuevo ? (
                              <div className="space-y-0.5">
                                {ev.valor_anterior && (
                                  <div className="text-neutral-400 line-through">
                                    {ev.valor_anterior}
                                  </div>
                                )}
                                {ev.valor_nuevo && (
                                  <div className="font-semibold text-[#1c1917]">
                                    {ev.valor_nuevo}
                                  </div>
                                )}
                              </div>
                            ) : ev.monto_pen !== undefined ? (
                              <span className="font-semibold text-[#1c1917]">
                                {formatPEN(ev.monto_pen)}
                              </span>
                            ) : (
                              <span className="text-neutral-400">—</span>
                            )}
                          </td>

                          <td className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-num text-neutral-500">
                              <span>{SOURCE_LABELS[ev.origen] || ev.origen}</span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5 text-neutral-400" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-neutral-400" />
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-[#f7f6f4]/70">
                            <td colSpan={6} className="px-4 py-3.5 border-t border-neutral-100">
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                                <div className="md:col-span-2 space-y-1">
                                  <p className="text-[11px] font-semibold text-neutral-500">
                                    Detalle técnico del evento
                                  </p>
                                  <p className="text-[#1c1917] leading-relaxed">
                                    {ev.detalle || ev.resumen}
                                  </p>
                                </div>
                                <div className="space-y-1 text-[11px] text-neutral-600 font-mono-num">
                                  <div>
                                    <span className="text-neutral-400">Acción: </span>
                                    <span className="text-[#1c1917]">{ev.accion}</span>
                                  </div>
                                  <div>
                                    <span className="text-neutral-400">Colección: </span>
                                    <span className="text-[#1c1917]">{ev.origen}</span>
                                  </div>
                                  {ev.entidad_id && (
                                    <div className="truncate">
                                      <span className="text-neutral-400">ID Entidad: </span>
                                      <span className="text-[#1c1917]">{ev.entidad_id}</span>
                                    </div>
                                  )}
                                  {ev.actor_id && (
                                    <div className="truncate">
                                      <span className="text-neutral-400">UID Actor: </span>
                                      <span className="text-[#1c1917]">{ev.actor_id}</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Footer / Pagination */}
            <div className="px-4 py-3 border-t border-neutral-200 bg-[#f7f6f4]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-neutral-500">
              <span className="font-mono-num tabular-nums">
                Mostrando {visibleEvents.length} de {filteredEvents.length} registros
              </span>
              {visibleCount < filteredEvents.length && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                  className="h-8 px-3.5 rounded-lg bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] font-semibold cursor-pointer self-start sm:self-auto"
                >
                  Cargar {Math.min(PAGE_SIZE, filteredEvents.length - visibleCount)} más
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
};
