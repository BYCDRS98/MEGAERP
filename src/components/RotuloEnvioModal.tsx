import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Tag,
  Download,
  Printer,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Database,
  Ruler,
} from 'lucide-react';
import type { CompanyInfo, GuiaRemisionDoc, ToastMessage } from '../types';
import {
  fetchEmpresaConfigFromSupabase,
  fetchGuiaRemisionByIdFromSupabase,
} from '../lib/supabaseService';
import {
  ROTULO_DIMENSION_PRESETS,
  ROTULO_MAX_MM,
  ROTULO_MIN_MM,
  buildAndValidateRotuloData,
  exportRotuloEnvioToPdf,
  loadRotuloDimensions,
  printRotuloEnvio,
  sanitizeRotuloDimensions,
  saveRotuloDimensions,
  type RotuloDimensions,
} from '../lib/exporters';

export interface RotuloEnvioModalProps {
  isOpen: boolean;
  guiaId: string | null;
  fallbackGuiaNumero?: string;
  company: CompanyInfo;
  onClose: () => void;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

export const RotuloEnvioModal: React.FC<RotuloEnvioModalProps> = ({
  isOpen,
  guiaId,
  fallbackGuiaNumero,
  company,
  onClose,
  onNotify,
}) => {
  const [loadingDb, setLoadingDb] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [verifiedGuia, setVerifiedGuia] = useState<GuiaRemisionDoc | null>(null);
  const [verifiedCompany, setVerifiedCompany] = useState<CompanyInfo>(company);

  const [dimensions, setDimensions] = useState<RotuloDimensions>(() => loadRotuloDimensions());
  const [widthInput, setWidthInput] = useState<string>(() => String(loadRotuloDimensions().widthMm));
  const [heightInput, setHeightInput] = useState<string>(() => String(loadRotuloDimensions().heightMm));

  const verifyFromDatabase = useCallback(async () => {
    if (!guiaId) {
      setVerifiedGuia(null);
      setDbError(
        'La guía aún no tiene un registro confirmado en la base de datos. Guárdala primero antes de generar el rótulo.'
      );
      return;
    }

    setLoadingDb(true);
    setDbError(null);

    try {
      const [dbGuia, dbEmpresa] = await Promise.all([
        fetchGuiaRemisionByIdFromSupabase(guiaId),
        fetchEmpresaConfigFromSupabase().catch(() => null),
      ]);

      if (!dbGuia) {
        setVerifiedGuia(null);
        setDbError(
          'No se encontró el registro confirmado en guias_remision de Supabase. Verifica que la guía se haya guardado correctamente e intenta nuevamente.'
        );
        return;
      }

      const mergedCompany: CompanyInfo = {
        ...company,
        ...(dbEmpresa || {}),
        nombre: dbEmpresa?.nombre || company.nombre,
        nombre_comercial: dbEmpresa?.nombre_comercial || company.nombre_comercial,
        ruc: dbEmpresa?.ruc || company.ruc,
        direccion: dbEmpresa?.direccion || company.direccion,
        telefono: dbEmpresa?.telefono || company.telefono,
        correo: dbEmpresa?.correo || company.correo,
      };

      setVerifiedGuia(dbGuia);
      setVerifiedCompany(mergedCompany);
    } catch (err) {
      setVerifiedGuia(null);
      setDbError(
        err instanceof Error
          ? err.message
          : 'Error al verificar la guía en la base de datos de Supabase.'
      );
    } finally {
      setLoadingDb(false);
    }
  }, [guiaId, company]);

  useEffect(() => {
    if (!isOpen) return;
    const savedDims = loadRotuloDimensions();
    setDimensions(savedDims);
    setWidthInput(String(savedDims.widthMm));
    setHeightInput(String(savedDims.heightMm));
    void verifyFromDatabase();
  }, [isOpen, verifyFromDatabase]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const parsedWidth = parseFloat(widthInput);
  const parsedHeight = parseFloat(heightInput);
  const widthValid =
    Number.isFinite(parsedWidth) && parsedWidth >= ROTULO_MIN_MM && parsedWidth <= ROTULO_MAX_MM;
  const heightValid =
    Number.isFinite(parsedHeight) && parsedHeight >= ROTULO_MIN_MM && parsedHeight <= ROTULO_MAX_MM;
  const dimensionsValid = widthValid && heightValid;

  const applyPreset = (widthMm: number, heightMm: number) => {
    const clean = saveRotuloDimensions({ widthMm, heightMm });
    setDimensions(clean);
    setWidthInput(String(clean.widthMm));
    setHeightInput(String(clean.heightMm));
  };

  const handleWidthChange = (raw: string) => {
    setWidthInput(raw);
    const num = parseFloat(raw);
    if (Number.isFinite(num) && num >= ROTULO_MIN_MM && num <= ROTULO_MAX_MM) {
      const next = saveRotuloDimensions({ widthMm: num, heightMm: dimensions.heightMm });
      setDimensions(next);
    }
  };

  const handleHeightChange = (raw: string) => {
    setHeightInput(raw);
    const num = parseFloat(raw);
    if (Number.isFinite(num) && num >= ROTULO_MIN_MM && num <= ROTULO_MAX_MM) {
      const next = saveRotuloDimensions({ widthMm: dimensions.widthMm, heightMm: num });
      setDimensions(next);
    }
  };

  const handleDimensionBlur = () => {
    const clean = saveRotuloDimensions(
      sanitizeRotuloDimensions({
        widthMm: parseFloat(widthInput),
        heightMm: parseFloat(heightInput),
      })
    );
    setDimensions(clean);
    setWidthInput(String(clean.widthMm));
    setHeightInput(String(clean.heightMm));
  };

  const validation = useMemo(() => {
    if (!verifiedGuia) return null;
    return buildAndValidateRotuloData(verifiedGuia, verifiedCompany);
  }, [verifiedGuia, verifiedCompany]);

  const canGenerate = Boolean(
    !loadingDb && !dbError && verifiedGuia && validation?.valid && dimensionsValid
  );

  const handleDownloadPdf = () => {
    if (!canGenerate || !verifiedGuia) return;
    try {
      const activeDims = saveRotuloDimensions({
        widthMm: parsedWidth,
        heightMm: parsedHeight,
      });
      setDimensions(activeDims);
      const file = exportRotuloEnvioToPdf(verifiedGuia, verifiedCompany, activeDims);
      onNotify({
        type: 'success',
        title: 'Rótulo PDF descargado',
        message: `Se generó ${file} (${activeDims.widthMm} × ${activeDims.heightMm} mm).`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo generar el rótulo',
        message: err instanceof Error ? err.message : 'Error al generar el PDF del rótulo.',
      });
    }
  };

  const handlePrint = () => {
    if (!canGenerate || !verifiedGuia) return;
    try {
      const activeDims = saveRotuloDimensions({
        widthMm: parsedWidth,
        heightMm: parsedHeight,
      });
      setDimensions(activeDims);
      printRotuloEnvio(verifiedGuia, verifiedCompany, activeDims);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo imprimir el rótulo',
        message: err instanceof Error ? err.message : 'Error al abrir la impresión del rótulo.',
      });
    }
  };

  if (!isOpen) return null;

  const activePresetId =
    ROTULO_DIMENSION_PRESETS.find(
      (p) =>
        Math.abs(p.widthMm - dimensions.widthMm) < 0.05 &&
        Math.abs(p.heightMm - dimensions.heightMm) < 0.05
    )?.id || null;

  // Compute proportional adhesive-label frame inside the preview stage
  const previewAspect = dimensions.widthMm / Math.max(1, dimensions.heightMm);
  const isLandscapeLabel = dimensions.widthMm > dimensions.heightMm * 1.15;
  const orientationLabel = isLandscapeLabel
    ? 'Horizontal'
    : Math.abs(previewAspect - 1) < 0.08
    ? 'Cuadrada'
    : 'Vertical';

  const previewWidthPx =
    previewAspect >= 1
      ? Math.min(390, Math.max(280, Math.round(320 * Math.min(1.25, previewAspect))))
      : Math.max(245, Math.min(330, Math.round(415 * previewAspect)));

  const previewStyle: React.CSSProperties = {
    width: '100%',
    maxWidth: `${previewWidthPx}px`,
    aspectRatio: `${dimensions.widthMm} / ${dimensions.heightMm}`,
  };

  const displayCode = verifiedGuia?.numero_completo || fallbackGuiaNumero || 'Guía';

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[10050] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white rounded-[24px] shadow-2xl border border-neutral-200 max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#1c1917] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display text-sm sm:text-base font-extrabold leading-tight">
                  Rótulo de Envío
                </h3>
                <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 font-mono-num text-[11px] font-bold text-amber-200">
                  {displayCode}
                </span>
              </div>
              <p className="text-[11px] text-neutral-300 truncate">
                PDF limpio (texto negro sobre fondo blanco) · Dimensiones editables en milímetros (mm)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de rótulo"
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#faf9f7]">
          {/* DB Verification Banner */}
          {loadingDb ? (
            <div className="mb-4 rounded-2xl bg-white border border-neutral-200 p-4 flex items-center gap-3 text-xs text-neutral-700">
              <Loader2 className="w-4 h-4 animate-spin text-[#1c1917] shrink-0" />
              <span>Verificando registro confirmado en la base de datos (guias_remision)...</span>
            </div>
          ) : dbError ? (
            <div className="mb-4 rounded-2xl bg-red-50 border border-red-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-red-900 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-extrabold">Registro no confirmado en base de datos</p>
                  <p className="text-red-800 mt-0.5">{dbError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void verifyFromDatabase()}
                className="h-9 px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reintentar verificación</span>
              </button>
            </div>
          ) : validation && !validation.valid ? (
            <div className="mb-4 rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-extrabold">Datos incompletos para emitir el rótulo</p>
                  <p className="text-amber-900 mt-0.5">
                    Completa primero: {validation.missingFields.join(', ')}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void verifyFromDatabase()}
                className="h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recargar desde BD</span>
              </button>
            </div>
          ) : verifiedGuia ? (
            <div className="mb-4 rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-bold">
                  Guía {verifiedGuia.numero_completo} verificada en Supabase
                </span>
                <span className="text-emerald-700 hidden sm:inline">
                  · Datos leídos directamente desde la base de datos.
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono-num font-bold text-emerald-800">
                <Database className="w-3 h-3" />
                <span>guias_remision</span>
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left column: Dimensions config */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl bg-white border border-neutral-200 p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#1c1917] flex items-center gap-1.5">
                    <Ruler className="w-3.5 h-3.5 text-neutral-600" />
                    <span>Dimensiones del PDF (mm)</span>
                  </p>
                  <span className="font-mono-num text-[11px] font-bold text-neutral-600">
                    {dimensions.widthMm} × {dimensions.heightMm} mm
                  </span>
                </div>

                {/* Quick presets */}
                <div className="grid grid-cols-2 gap-2">
                  {ROTULO_DIMENSION_PRESETS.map((preset) => {
                    const isActive = activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.widthMm, preset.heightMm)}
                        className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#1c1917] border-[#1c1917] text-white'
                            : 'bg-[#f7f6f4] border-neutral-200 text-[#1c1917] hover:bg-neutral-200/70'
                        }`}
                      >
                        <p className="font-mono-num text-xs font-extrabold leading-tight">
                          {preset.label}
                        </p>
                        <p
                          className={`text-[10px] mt-0.5 ${
                            isActive ? 'text-neutral-300' : 'text-neutral-500'
                          }`}
                        >
                          {preset.sublabel}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Editable numeric inputs */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label
                      htmlFor="rotulo-ancho-mm"
                      className="block text-[11px] font-bold text-neutral-700 mb-1"
                    >
                      Ancho (mm)
                    </label>
                    <input
                      id="rotulo-ancho-mm"
                      type="number"
                      min={ROTULO_MIN_MM}
                      max={ROTULO_MAX_MM}
                      step="0.5"
                      value={widthInput}
                      onChange={(e) => handleWidthChange(e.target.value)}
                      onBlur={handleDimensionBlur}
                      className={`w-full h-9 px-3 rounded-xl border font-mono-num text-xs font-bold focus:outline-none ${
                        widthValid
                          ? 'border-neutral-300 bg-white text-[#1c1917] focus:border-[#1c1917]'
                          : 'border-red-400 bg-red-50/60 text-red-700'
                      }`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rotulo-alto-mm"
                      className="block text-[11px] font-bold text-neutral-700 mb-1"
                    >
                      Alto (mm)
                    </label>
                    <input
                      id="rotulo-alto-mm"
                      type="number"
                      min={ROTULO_MIN_MM}
                      max={ROTULO_MAX_MM}
                      step="0.5"
                      value={heightInput}
                      onChange={(e) => handleHeightChange(e.target.value)}
                      onBlur={handleDimensionBlur}
                      className={`w-full h-9 px-3 rounded-xl border font-mono-num text-xs font-bold focus:outline-none ${
                        heightValid
                          ? 'border-neutral-300 bg-white text-[#1c1917] focus:border-[#1c1917]'
                          : 'border-red-400 bg-red-50/60 text-red-700'
                      }`}
                    />
                  </div>
                </div>

                {!dimensionsValid && (
                  <p className="text-[11px] font-semibold text-red-600">
                    Las medidas deben estar entre {ROTULO_MIN_MM} y {ROTULO_MAX_MM} mm.
                  </p>
                )}

                <p className="text-[11px] text-neutral-500 leading-relaxed">
                  Las dimensiones elegidas se guardan automáticamente para tus próximos rótulos.
                </p>
              </div>
            </div>

            {/* Right column: Structured Adhesive Shipping Label Preview (matches PDF 1:1) */}
            <div className="lg:col-span-7">
              <div className="rounded-2xl bg-[#ecebe8] border border-neutral-300/80 p-5 sm:p-6 flex flex-col items-center justify-center min-h-[380px]">
                <div className="flex items-center gap-2 text-[11px] font-semibold text-neutral-600 mb-4">
                  <span>Vista previa de etiqueta</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num tabular-nums text-[#1c1917] font-bold">
                    {dimensions.widthMm} × {dimensions.heightMm} mm
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{orientationLabel}</span>
                </div>

                {validation ? (
                  <div
                    style={previewStyle}
                    className="bg-white text-black rounded-[6px] shadow-[0_12px_30px_rgba(0,0,0,0.14)] p-6 sm:p-7 flex flex-col justify-between gap-4 overflow-y-auto font-sans antialiased"
                  >
                    {/* ZONE 1: ORIGEN & DESTINO */}
                    <div
                      className={`grid gap-3 items-start ${
                        isLandscapeLabel ? 'grid-cols-[46fr_54fr] gap-x-5' : 'grid-cols-1'
                      }`}
                    >
                      {validation.data.origen && (
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                            ORIGEN:
                          </p>
                          <p className="text-[11px] font-normal leading-snug text-black break-words">
                            {validation.data.origen}
                          </p>
                        </div>
                      )}

                      {validation.data.destino && (
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                            DESTINO:
                          </p>
                          <p className="text-[14px] font-bold leading-tight text-black break-words">
                            {validation.data.destino}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* ZONE 2: DESTINATARIO (Primary Focal Anchor) */}
                    <div className="space-y-2.5">
                      <p className="text-[10px] font-bold tracking-[0.14em] leading-none text-black">
                        DESTINATARIO:
                      </p>

                      {validation.data.destinatario.nombreCompleto && (
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                            NOMBRE COMPLETO:
                          </p>
                          <p className="text-[15px] font-bold leading-tight text-black break-words">
                            {validation.data.destinatario.nombreCompleto}
                          </p>
                        </div>
                      )}

                      {(validation.data.destinatario.ruc ||
                        validation.data.destinatario.dni ||
                        validation.data.destinatario.celular) && (
                        <div
                          className={`grid gap-3 items-start ${
                            (validation.data.destinatario.ruc || validation.data.destinatario.dni) &&
                            validation.data.destinatario.celular
                              ? 'grid-cols-[54fr_46fr]'
                              : 'grid-cols-1'
                          }`}
                        >
                          {validation.data.destinatario.ruc ? (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                                RUC:
                              </p>
                              <p className="text-[12px] font-bold leading-snug text-black tabular-nums break-words">
                                {validation.data.destinatario.ruc}
                              </p>
                            </div>
                          ) : validation.data.destinatario.dni ? (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                                DNI:
                              </p>
                              <p className="text-[12px] font-bold leading-snug text-black tabular-nums break-words">
                                {validation.data.destinatario.dni}
                              </p>
                            </div>
                          ) : null}

                          {validation.data.destinatario.celular && (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[9px] font-bold tracking-[0.08em] leading-none text-black">
                                CEL.:
                              </p>
                              <p className="text-[12px] font-bold leading-snug text-black tabular-nums break-words">
                                {validation.data.destinatario.celular}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* ZONE 3: REMITENTE (Grounded Compact Footer) */}
                    <div className="space-y-2">
                      <p className="text-[9.5px] font-bold tracking-[0.14em] leading-none text-black">
                        REMITENTE:
                      </p>

                      {validation.data.remitente.nombreCompleto && (
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[8.5px] font-bold tracking-[0.08em] leading-none text-black">
                            NOMBRE COMPLETO:
                          </p>
                          <p className="text-[11.5px] font-bold leading-snug text-black break-words">
                            {validation.data.remitente.nombreCompleto}
                          </p>
                        </div>
                      )}

                      {(validation.data.remitente.ruc ||
                        validation.data.remitente.dni ||
                        validation.data.remitente.celular) && (
                        <div
                          className={`grid gap-3 items-start ${
                            (validation.data.remitente.ruc || validation.data.remitente.dni) &&
                            validation.data.remitente.celular
                              ? 'grid-cols-[54fr_46fr]'
                              : 'grid-cols-1'
                          }`}
                        >
                          {validation.data.remitente.ruc ? (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[8.5px] font-bold tracking-[0.08em] leading-none text-black">
                                RUC:
                              </p>
                              <p className="text-[10.5px] font-normal leading-snug text-black tabular-nums break-words">
                                {validation.data.remitente.ruc}
                              </p>
                            </div>
                          ) : validation.data.remitente.dni ? (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[8.5px] font-bold tracking-[0.08em] leading-none text-black">
                                DNI:
                              </p>
                              <p className="text-[10.5px] font-normal leading-snug text-black tabular-nums break-words">
                                {validation.data.remitente.dni}
                              </p>
                            </div>
                          ) : null}

                          {validation.data.remitente.celular && (
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[8.5px] font-bold tracking-[0.08em] leading-none text-black">
                                CEL.:
                              </p>
                              <p className="text-[10.5px] font-normal leading-snug text-black tabular-nums break-words">
                                {validation.data.remitente.celular}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="w-full max-w-xs aspect-[2/3] bg-white/80 rounded-[6px] flex items-center justify-center p-6 text-center text-xs text-neutral-500">
                    {loadingDb
                      ? 'Cargando datos confirmados desde Supabase...'
                      : 'Sin datos confirmados en base de datos para mostrar vista previa.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-white border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-neutral-700 cursor-pointer"
          >
            Cerrar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canGenerate}
              onClick={handlePrint}
              className="h-10 px-4 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-300 text-xs font-bold text-[#1c1917] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Rótulo</span>
            </button>
            <button
              type="button"
              disabled={!canGenerate}
              onClick={handleDownloadPdf}
              className="h-10 px-5 rounded-xl bg-[#1c1917] hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4" />
              <span>Descargar Rótulo PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
