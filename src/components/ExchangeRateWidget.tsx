import React, { useState, useRef, useEffect } from 'react';
import { RefreshCw, Check, X } from 'lucide-react';

interface ExchangeRateWidgetProps {
  tipoCambio: number;
  tipoCambioCompra: number;
  source: 'api' | 'manual';
  sourceLabel?: string;
  fecha?: string;
  loading: boolean;
  onRefresh: () => void;
  onManualUpdate: (newValue: number) => void;
}

export const ExchangeRateWidget: React.FC<ExchangeRateWidgetProps> = ({
  tipoCambio,
  tipoCambioCompra,
  source,
  sourceLabel,
  fecha,
  loading,
  onRefresh,
  onManualUpdate,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftValue, setDraftValue] = useState(tipoCambio.toFixed(3));
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftValue(tipoCambio.toFixed(3));
  }, [tipoCambio]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    if (popoverOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [popoverOpen]);

  const handleSaveManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseFloat(draftValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      onManualUpdate(parsed);
      setPopoverOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <div className="rounded-full px-3.5 py-1.5 bg-white border border-neutral-200 text-xs font-semibold flex items-center gap-2 shadow-xs hover:border-neutral-300 transition-colors">
        <button
          type="button"
          onClick={() => setPopoverOpen((o) => !o)}
          className="flex items-center gap-2 cursor-pointer whitespace-nowrap"
          title="Clic para editar tipo de cambio manualmente"
        >
          <span className="text-[#1c1917] font-mono-num">
            TC USD: S/ {tipoCambio.toFixed(3)}
          </span>
          <span className="text-neutral-500 font-medium hidden sm:inline">
            ({source === 'api' ? sourceLabel || 'SUNAT' : 'Manual'})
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
          className="w-6 h-6 rounded-full bg-neutral-100 border border-neutral-200 hover:bg-[#2c2825] hover:text-white hover:border-[#2c2825] text-neutral-700 flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Quick Popover for Manual TC Editing */}
      {popoverOpen && (
        <div className="absolute right-0 mt-2 w-72 bg-white rounded-3xl shadow-xl border border-neutral-200 p-4 z-50 view-enter">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className="font-display text-sm font-bold text-[#1c1917]">
                Tipo de Cambio USD
              </h4>
              <p className="text-[11px] text-neutral-500 font-mono-num">
                Compra: S/ {tipoCambioCompra.toFixed(3)}{fecha ? ` · ${fecha}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              className="p-1.5 rounded-full hover:bg-neutral-100 text-neutral-500 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSaveManual} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                Valor de respaldo manual (S/ por 1 USD)
              </label>
              <input
                type="number"
                step="0.001"
                min="0.1"
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-sm font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                autoFocus
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="flex-1 h-9 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                Aplicar ahora
              </button>
              <button
                type="button"
                onClick={() => {
                  onRefresh();
                  setPopoverOpen(false);
                }}
                className="h-9 px-3 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
              >
                Consultar API
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
