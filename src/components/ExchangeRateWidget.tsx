import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Check, X } from 'lucide-react';
import type { TcSyncStatus } from '../types';

interface ExchangeRateWidgetProps {
  tipoCambio: number;
  tipoCambioCompra: number;
  source: 'api' | 'manual';
  sourceLabel?: string;
  fecha?: string;
  status: TcSyncStatus;
  loading: boolean;
  onRefresh: () => void;
  onManualUpdate: (newValue: number) => void;
}

const STATUS_META: Record<
  TcSyncStatus,
  { dotClass: string; label: string; description: string }
> = {
  synced: {
    dotClass: 'bg-emerald-500',
    label: 'Sincronizado',
    description: 'Actualizado en vivo con la API SUNAT',
  },
  stale: {
    dotClass: 'bg-amber-400',
    label: 'Manual',
    description: 'Valor manual o pendiente de actualización del día',
  },
  failed: {
    dotClass: 'bg-blue-500',
    label: 'Respaldo',
    description: 'No se logró conectar con la API (usando respaldo)',
  },
};

export const ExchangeRateWidget: React.FC<ExchangeRateWidgetProps> = ({
  tipoCambio,
  tipoCambioCompra,
  source,
  sourceLabel,
  fecha,
  status,
  loading,
  onRefresh,
  onManualUpdate,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(tipoCambio.toFixed(3));

  useEffect(() => {
    setDraftValue(tipoCambio.toFixed(3));
  }, [tipoCambio]);

  useEffect(() => {
    if (!modalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen]);

  const handleSaveManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(draftValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      onManualUpdate(parsed);
      setModalOpen(false);
    }
  };

  const statusMeta = STATUS_META[status];

  return (
    <div className="shrink-0">
      <div className="rounded-xl px-3 py-1.5 bg-white border border-neutral-200 text-xs font-semibold flex items-center gap-2 shadow-2xs hover:border-neutral-300 transition-colors">
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="flex items-center gap-2 cursor-pointer whitespace-nowrap"
          title={`Tipo de cambio USD (${source === 'api' ? sourceLabel || 'SUNAT' : 'Manual'} · ${statusMeta.label}). Clic para editar.`}
        >
          <span
            aria-label={`Estado tipo de cambio: ${statusMeta.label}`}
            className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`}
          />
          <span className="text-[#1c1917] font-mono-num tabular-nums font-bold">
            TC S/ {tipoCambio.toFixed(3)}
          </span>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRefresh();
          }}
          disabled={loading}
          title="Actualizar tipo de cambio SUNAT en vivo"
          className="w-6 h-6 rounded-lg bg-neutral-100 border border-neutral-200 hover:bg-[#2c2825] hover:text-white hover:border-[#2c2825] text-neutral-700 flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Portal Modal rendered directly on document.body at top z-index so it always appears in front */}
      {modalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Tipo de Cambio USD"
          >
            <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-neutral-200 p-5 space-y-4 view-enter">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-display text-base font-bold text-[#1c1917]">
                    Tipo de Cambio USD
                  </h4>
                  <p className="text-xs text-neutral-500 font-mono-num tabular-nums mt-0.5">
                    Compra: S/ {tipoCambioCompra.toFixed(3)}
                    {fecha ? ` · ${fecha}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Cerrar tipo de cambio"
                  className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-[#1c1917] cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200/80 px-3.5 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#1c1917]">
                  <span className="inline-flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusMeta.dotClass}`} />
                    <span>{statusMeta.label}</span>
                  </span>
                  <span className="font-mono-num text-[11px] font-semibold text-neutral-500">
                    {source === 'api' ? sourceLabel || 'SUNAT' : 'Manual'}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-600 leading-snug">
                  {statusMeta.description}
                </p>
              </div>

              <form onSubmit={handleSaveManual} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Tipo de cambio manual (S/ por 1 USD)
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.1"
                    value={draftValue}
                    onChange={(e) => setDraftValue(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-xl border border-neutral-300 bg-[#f7f6f4] focus:bg-white font-mono-num tabular-nums text-base font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    autoFocus
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 h-10 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Check className="w-4 h-4" />
                    <span>Aplicar valor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onRefresh();
                      setModalOpen(false);
                    }}
                    disabled={loading}
                    className="h-10 px-4 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>SUNAT</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
