import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  Loader2,
  Package,
  Building2,
  Receipt,
  ClipboardList,
  ShieldCheck,
  Trash2,
  X,
  Wallet,
  Wrench,
  ScrollText,
  ArrowLeftRight,
} from 'lucide-react';
import { wipeSupabaseTable } from '../lib/supabaseService';
import type { ToastMessage } from '../types';

export interface SystemResetCounts {
  productos: number;
  movimientos_kardex?: number;
  compras: number;
  ventas: number;
  adelantos: number;
  cotizaciones: number;
  garantias: number;
  bitacora_sistema: number;
}

interface SystemResetModalProps {
  open: boolean;
  counts: SystemResetCounts;
  onClose: () => void;
  onCompleted?: (deletedTotal: number) => void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

type TableGroupKey =
  | 'movimientos_kardex'
  | 'ventas'
  | 'cotizaciones'
  | 'compras'
  | 'adelantos'
  | 'garantias'
  | 'bitacora_sistema'
  | 'productos';

const TABLE_OPTIONS: Array<{
  key: TableGroupKey;
  countKey: keyof SystemResetCounts;
  tablesToWipe: string[];
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'movimientos_kardex',
    countKey: 'movimientos_kardex',
    tablesToWipe: ['movimientos_kardex'],
    label: 'Movimientos de Kardex',
    description: 'Elimina el historial de entradas, salidas y ajustes en movimientos_kardex.',
    icon: ArrowLeftRight,
  },
  {
    key: 'ventas',
    countKey: 'ventas',
    tablesToWipe: ['venta_detalles', 'ventas'],
    label: 'Historial de Ventas',
    description: 'Elimina boletas, facturas, notas de venta y sus detalles en ventas / venta_detalles.',
    icon: Receipt,
  },
  {
    key: 'cotizaciones',
    countKey: 'cotizaciones',
    tablesToWipe: ['cotizacion_detalles', 'cotizaciones'],
    label: 'Historial de Cotizaciones',
    description: 'Elimina todas las proformas en cotizaciones y cotizacion_detalles.',
    icon: ClipboardList,
  },
  {
    key: 'compras',
    countKey: 'compras',
    tablesToWipe: ['compra_detalles', 'compras'],
    label: 'Ingresos de Proveedores',
    description: 'Elimina el historial de compras mayoristas en compras y compra_detalles.',
    icon: Building2,
  },
  {
    key: 'adelantos',
    countKey: 'adelantos',
    tablesToWipe: ['adelantos'],
    label: 'Recibos Provisionales / Adelantos',
    description: 'Elimina todos los recibos provisionales pendientes, aplicados y anulados.',
    icon: Wallet,
  },
  {
    key: 'garantias',
    countKey: 'garantias',
    tablesToWipe: ['garantias'],
    label: 'Órdenes de Garantías y Soporte',
    description: 'Elimina todos los tickets de garantía, diagnósticos y entregas técnicas.',
    icon: Wrench,
  },
  {
    key: 'bitacora_sistema',
    countKey: 'bitacora_sistema',
    tablesToWipe: ['bitacora_sistema'],
    label: 'Bitácora Central de Sistema',
    description: 'Elimina todos los registros de auditoría, accesos, ediciones y anulaciones.',
    icon: ScrollText,
  },
  {
    key: 'productos',
    countKey: 'productos',
    tablesToWipe: ['producto_series', 'productos'],
    label: 'Catálogo de Productos, Servicios y Series',
    description: 'Elimina productos, servicios, stock y números de serie (producto_series).',
    icon: Package,
  },
];

export const SystemResetModal: React.FC<SystemResetModalProps> = ({
  open,
  counts,
  onClose,
  onCompleted,
  onNotify,
}) => {
  const [selected, setSelected] = useState<Record<TableGroupKey, boolean>>({
    movimientos_kardex: true,
    ventas: true,
    cotizaciones: true,
    compras: true,
    adelantos: true,
    garantias: true,
    bitacora_sistema: true,
    productos: true,
  });
  const [confirmText, setConfirmText] = useState('');
  const [running, setRunning] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');

  const selectedKeys = useMemo(
    () => (Object.keys(selected) as TableGroupKey[]).filter((k) => selected[k]),
    [selected]
  );

  const selectedRecordsCount = useMemo(
    () =>
      TABLE_OPTIONS.reduce(
        (acc, opt) => (selected[opt.key] ? acc + (counts[opt.countKey] || 0) : acc),
        0
      ),
    [selected, counts]
  );

  const allSelected = selectedKeys.length === TABLE_OPTIONS.length;

  if (!open) return null;

  const canConfirm =
    !running &&
    selectedKeys.length > 0 &&
    confirmText.trim().toUpperCase() === 'LIMPIAR';

  const handleToggle = (key: TableGroupKey) => {
    if (running) return;
    setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelectAllToggle = () => {
    if (running) return;
    const nextVal = !allSelected;
    setSelected({
      movimientos_kardex: nextVal,
      ventas: nextVal,
      cotizaciones: nextVal,
      compras: nextVal,
      adelantos: nextVal,
      garantias: nextVal,
      bitacora_sistema: nextVal,
      productos: nextVal,
    });
  };

  const handleClose = () => {
    if (running) return;
    setConfirmText('');
    setProgressLabel('');
    onClose();
  };

  const handleConfirmReset = async () => {
    if (!canConfirm) return;
    setRunning(true);
    let totalDeleted = 0;

    try {
      for (const opt of TABLE_OPTIONS) {
        if (!selected[opt.key]) continue;
        setProgressLabel(`Limpiando ${opt.label.toLowerCase()}...`);
        for (const tbl of opt.tablesToWipe) {
          const count = await wipeSupabaseTable(tbl);
          totalDeleted += count;
        }
      }

      setConfirmText('');
      setProgressLabel('');
      onNotify({
        type: 'success',
        title: 'Base de datos Supabase limpiada',
        message:
          totalDeleted > 0
            ? `Se eliminaron ${totalDeleted} registros de los módulos seleccionados.`
            : 'Todas las tablas seleccionadas ya estaban vacías.',
      });
      onCompleted?.(totalDeleted);
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo completar la limpieza en Supabase.';
      onNotify({
        type: 'error',
        title: 'Error al limpiar datos',
        message: msg,
      });
    } finally {
      setRunning(false);
      setProgressLabel('');
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-2xl max-h-[92dvh] bg-white rounded-3xl border border-neutral-200 shadow-2xl flex flex-col overflow-hidden view-enter">
        <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base font-extrabold text-[#1c1917]">
                Mantenimiento · Limpiar Todos los Datos
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Elimina los registros operativos seleccionados en PostgreSQL (Supabase) y sincroniza en tiempo real.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-white border border-neutral-200 hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Acceso protegido:</strong> no se eliminarán tus usuarios autorizados, datos de empresa, logotipos, reglas de redondeo ni la conexión con Supabase.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[#1c1917]">
                Tablas a limpiar ({selectedKeys.length}/{TABLE_OPTIONS.length} ·{' '}
                <span className="font-mono-num tabular-nums">{selectedRecordsCount}</span> registros)
              </p>
              <button
                type="button"
                disabled={running}
                onClick={handleSelectAllToggle}
                className="text-xs font-semibold text-[#1c1917] underline hover:text-red-600 cursor-pointer disabled:opacity-40"
              >
                {allSelected ? 'Desmarcar todo' : 'Seleccionar todo'}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {TABLE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const isChecked = selected[opt.key];
                const count = counts[opt.countKey] || 0;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={running}
                    onClick={() => handleToggle(opt.key)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60 ${
                      isChecked
                        ? 'bg-red-50/45 border-red-200'
                        : 'bg-[#f7f6f4] border-neutral-200/80 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isChecked
                            ? 'bg-red-600 border-red-600 text-white'
                            : 'bg-white border-neutral-300'
                        }`}
                      >
                        {isChecked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <Icon className="w-4 h-4 text-neutral-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1c1917] truncate">{opt.label}</p>
                        <p className="text-[11px] text-neutral-500 truncate">{opt.description}</p>
                      </div>
                    </div>
                    <span className="font-mono-num text-xs font-extrabold text-[#1c1917] tabular-nums shrink-0">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <label className="block text-xs font-semibold text-neutral-700">
              Para confirmar esta limpieza irreversible, escribe{' '}
              <span className="font-mono-num font-extrabold text-red-600">LIMPIAR</span>
            </label>
            <input
              type="text"
              value={confirmText}
              disabled={running}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="Escribe LIMPIAR aquí..."
              className="w-full h-11 px-4 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] uppercase tracking-wider focus:outline-none focus:border-red-500"
            />
          </div>

          {running && progressLabel && (
            <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200 px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-[#1c1917]">
              <Loader2 className="w-4 h-4 animate-spin text-red-600 shrink-0" />
              <span>{progressLabel}</span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-neutral-200 bg-[#faf9f7] flex flex-wrap items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            disabled={running}
            onClick={handleClose}
            className="h-10 px-4 rounded-xl bg-white border border-neutral-300 hover:bg-neutral-100 text-neutral-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirmReset}
            className="h-10 px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors shadow-xs"
          >
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Trash2 className="w-4 h-4" />
            )}
            <span>{running ? 'Eliminando registros...' : 'Limpiar Todos los Datos'}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
