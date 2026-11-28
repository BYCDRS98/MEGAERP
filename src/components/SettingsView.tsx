import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  Check,
  RotateCcw,
  Upload,
  Trash2,
  Loader2,
  Zap,
  Database,
  Sliders,
  Image as ImageIcon,
  Building2,
  Users,
  KeyRound,
  Briefcase,
  Plug,
  Shield,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { updatePassword } from 'firebase/auth';
import {
  auth,
  db,
  getActiveFirebaseConfig,
  resetFirebaseConfigToDefault,
  saveCustomFirebaseConfig,
  toFirebaseAuthPassword,
} from '../lib/firebase';
import type {
  ApiSettings,
  CompanyInfo,
  CorporateLogos,
  FirebaseConfigFields,
  RoundingRule,
  ToastMessage,
  UserRole,
  UsuarioDoc,
} from '../types';
import {
  applyRoundingRule,
  fetchApisPeruExchangeRate,
  formatPEN,
  lookupDniOrRuc,
} from '../lib/utils';

interface SettingsViewProps {
  apiSettings: ApiSettings;
  onUpdateApiSettings: (next: ApiSettings) => void;
  roundingRule: RoundingRule;
  onUpdateRoundingRule: (rule: RoundingRule) => void;
  logos: CorporateLogos;
  onUpdateLogos: (next: CorporateLogos) => void;
  company: CompanyInfo;
  onUpdateCompany: (next: CompanyInfo) => void;
  usuarios: UsuarioDoc[];
  currentUser: UsuarioDoc;
  onSyncExchangeRate: (overrideSettings?: ApiSettings) => Promise<void>;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  apiSettings,
  onUpdateApiSettings,
  roundingRule,
  onUpdateRoundingRule,
  logos,
  onUpdateLogos,
  company,
  onUpdateCompany,
  usuarios,
  currentUser,
  onSyncExchangeRate,
  onNotify,
}) => {
  const [showTcToken, setShowTcToken] = useState(false);
  const [showDniToken, setShowDniToken] = useState(false);
  const [testingTc, setTestingTc] = useState(false);
  const [tcTestResult, setTcTestResult] = useState<string | null>(null);
  const [testingDni, setTestingDni] = useState(false);
  const [testDocInput, setTestDocInput] = useState('20100047218');
  const [dniTestResult, setDniTestResult] = useState<string | null>(null);

  const [fbConfig, setFbConfig] = useState<FirebaseConfigFields>(() =>
    getActiveFirebaseConfig()
  );

  const sampleBasePrice = 42.35;
  const sampleRounded = applyRoundingRule(sampleBasePrice, roundingRule);

  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({});
  const [savingUserId, setSavingUserId] = useState<string | null>(null);

  const handleTestTcConnection = async () => {
    setTestingTc(true);
    setTcTestResult(null);
    try {
      const res = await fetchApisPeruExchangeRate(apiSettings.tcToken, true);
      setTcTestResult(
        `OK (${res.source || 'SUNAT Oficial'}): Venta S/ ${res.venta.toFixed(3)} · Compra S/ ${res.compra.toFixed(3)}${res.fecha ? ` · ${res.fecha}` : ''}`
      );
      onNotify({
        type: 'success',
        title: `Tipo de cambio conectado (${res.source || 'SUNAT'})`,
        message: `Venta: S/ ${res.venta.toFixed(3)} · Compra: S/ ${res.compra.toFixed(3)}`,
      });
      await onSyncExchangeRate(apiSettings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión';
      setTcTestResult(`Error: ${msg}`);
      onNotify({ type: 'error', title: 'Fallo al consultar TC', message: msg });
    } finally {
      setTestingTc(false);
    }
  };

  const handleTestDniConnection = async () => {
    const cleanDoc = testDocInput.replace(/\D/g, '');
    if (cleanDoc.length !== 8 && cleanDoc.length !== 11) {
      setDniTestResult('Error: Ingresa un DNI (8 dígitos) o RUC (11 dígitos) para probar.');
      return;
    }
    setTestingDni(true);
    setDniTestResult(null);
    try {
      const expected = cleanDoc.length === 8 ? 'DNI' : 'RUC';
      const res = await lookupDniOrRuc(cleanDoc, apiSettings.dniRucToken, expected);
      const meta = [res.estado, res.condicion].filter(Boolean).join(' · ');
      setDniTestResult(
        `OK (${res.source || 'SUNAT/RENIEC'}): ${res.nombre}${meta ? ` [${meta}]` : ''}${res.direccion ? ` — ${res.direccion}` : ''}`
      );
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado en vivo`,
        message: res.nombre,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error en consulta DNI/RUC';
      setDniTestResult(`Error: ${msg}`);
      onNotify({ type: 'error', title: 'Error API DNI/RUC', message: msg });
    } finally {
      setTestingDni(false);
    }
  };

  const handleSaveFirebase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbConfig.apiKey.trim() || !fbConfig.projectId.trim()) {
      onNotify({
        type: 'error',
        title: 'Credenciales incompletas',
        message: 'apiKey y projectId son obligatorios.',
      });
      return;
    }
    saveCustomFirebaseConfig(fbConfig);
    onNotify({
      type: 'success',
      title: 'Credenciales de Firebase guardadas',
      message: 'Recargando aplicación para inicializar el nuevo proyecto...',
    });
    setTimeout(() => window.location.reload(), 900);
  };

  const handleResetFirebase = () => {
    resetFirebaseConfigToDefault();
    onNotify({
      type: 'info',
      title: 'Credenciales restablecidas por defecto',
      message: 'Recargando sistema...',
    });
    setTimeout(() => window.location.reload(), 800);
  };

  const handleLogoUpload = (
    slot: keyof CorporateLogos,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      onNotify({
        type: 'error',
        title: 'Archivo demasiado grande',
        message: 'Usa una imagen menor a 1.5 MB (PNG, SVG o WebP).',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result || '');
      onUpdateLogos({ ...logos, [slot]: base64 });
      onNotify({
        type: 'success',
        title: 'Logotipo actualizado',
        message: 'Aplicado en tiempo real en Sidebar, Header y PDFs.',
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRoleChange = async (u: UsuarioDoc, newRole: UserRole) => {
    setSavingUserId(u.uid);
    try {
      await updateDoc(doc(db, 'usuario', u.uid), { rol: newRole });
      onNotify({
        type: 'success',
        title: 'Rol actualizado',
        message: `${u.nombre} ahora tiene rol "${newRole}".`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al cambiar rol',
        message: err instanceof Error ? err.message : 'Verifica Firestore.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const handleToggleUserActive = async (u: UsuarioDoc) => {
    if (u.uid === currentUser.uid && u.activo) {
      onNotify({
        type: 'warning',
        title: 'Acción bloqueada',
        message: 'No puedes desactivar tu propia cuenta mientras tienes sesión iniciada.',
      });
      return;
    }
    setSavingUserId(u.uid);
    try {
      const nextActive = !u.activo;
      await updateDoc(doc(db, 'usuario', u.uid), { activo: nextActive });
      onNotify({
        type: nextActive ? 'success' : 'warning',
        title: nextActive ? 'Usuario activado' : 'Usuario desactivado',
        message: `${u.email} ${nextActive ? 'puede' : 'ya no podrá'} iniciar sesión.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al actualizar usuario',
        message: err instanceof Error ? err.message : 'Verifica Firestore.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const handlePasswordUpdate = async (u: UsuarioDoc) => {
    const newPass = (passwordDrafts[u.uid] || '').trim();
    if (!newPass) {
      onNotify({ type: 'error', title: 'Ingresa una nueva contraseña' });
      return;
    }
    setSavingUserId(u.uid);
    try {
      await updateDoc(doc(db, 'usuario', u.uid), { clave_acceso: newPass });

      if (auth.currentUser && auth.currentUser.uid === u.uid) {
        try {
          await updatePassword(auth.currentUser, toFirebaseAuthPassword(newPass));
        } catch (authErr) {
          const msg =
            authErr instanceof Error ? authErr.message : 'Requiere inicio de sesión reciente.';
          onNotify({
            type: 'warning',
            title: 'Clave actualizada en Firestore',
            message: `Firebase Auth pidió re-autenticación: ${msg}`,
          });
          setPasswordDrafts((prev) => ({ ...prev, [u.uid]: '' }));
          setSavingUserId(null);
          return;
        }
      }

      setPasswordDrafts((prev) => ({ ...prev, [u.uid]: '' }));
      onNotify({
        type: 'success',
        title: 'Contraseña actualizada',
        message:
          auth.currentUser?.uid === u.uid
            ? 'Actualizada en Firestore y Firebase Auth.'
            : 'Actualizada en Firestore.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al actualizar clave',
        message: err instanceof Error ? err.message : 'Verifica Firestore.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  return (
    <div className="view-enter space-y-7">
      {/* ================================================================= */}
      {/* BLOQUE 1: OPERATIVO Y PARÁMETROS DEL NEGOCIO                      */}
      {/* ================================================================= */}
      <div className="space-y-4">
        <div className="flex items-center gap-2.5 px-1">
          <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-[#1c1917] shadow-2xs flex items-center justify-center">
            <Briefcase className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-[#1c1917]">
              1. Bloque Operativo y Parámetros del Negocio
            </h2>
            <p className="text-xs text-neutral-500">
              Identidad fiscal, reglas globales de redondeo y logotipos corporativos
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          {/* Datos de Empresa */}
          <section className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Datos de Empresa
                </h3>
                <p className="text-xs text-neutral-500">
                  Encabezados de proformas, comprobantes PDF y tarjetas WhatsApp
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                  Nombre / Razón Social
                </label>
                <input
                  type="text"
                  value={company.nombre}
                  onChange={(e) => onUpdateCompany({ ...company, nombre: e.target.value })}
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                  RUC
                </label>
                <input
                  type="text"
                  value={company.ruc}
                  onChange={(e) =>
                    onUpdateCompany({
                      ...company,
                      ruc: e.target.value.replace(/\D/g, '').slice(0, 11),
                    })
                  }
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-semibold focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                  Teléfono / WhatsApp Comercial
                </label>
                <input
                  type="text"
                  value={company.telefono}
                  onChange={(e) => onUpdateCompany({ ...company, telefono: e.target.value })}
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                  Dirección Fiscal
                </label>
                <input
                  type="text"
                  value={company.direccion}
                  onChange={(e) => onUpdateCompany({ ...company, direccion: e.target.value })}
                  className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          </section>

          {/* Reglas de Redondeo de Precios */}
          <section className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Sliders className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Reglas de Redondeo de Precios
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Aplicada globalmente en POS, Kardex y Cotizaciones
                  </p>
                </div>
              </div>

              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] px-3.5 py-2 text-right shrink-0">
                <p className="text-[10px] text-neutral-500">Ejemplo en vivo</p>
                <p className="font-mono-num text-xs font-bold text-[#1c1917]">
                  {formatPEN(sampleBasePrice)} →{' '}
                  <span className="text-emerald-700">{formatPEN(sampleRounded)}</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  {
                    id: 'none' as const,
                    title: 'Sin redondeo',
                    formula: 'Exacto (2 dec.)',
                    preview: formatPEN(applyRoundingRule(sampleBasePrice, 'none')),
                  },
                  {
                    id: 'ceil' as const,
                    title: 'Entero superior',
                    formula: 'Math.ceil(precio)',
                    preview: formatPEN(applyRoundingRule(sampleBasePrice, 'ceil')),
                  },
                  {
                    id: 'multiple5' as const,
                    title: 'Múltiplo de 5',
                    formula: 'ceil(p / 5) * 5',
                    preview: formatPEN(applyRoundingRule(sampleBasePrice, 'multiple5')),
                  },
                ]
              ).map((opt) => {
                const selected = roundingRule === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onUpdateRoundingRule(opt.id);
                      onNotify({ type: 'success', title: `Regla activa: ${opt.title}` });
                    }}
                    className={`text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                      selected
                        ? 'border-emerald-500 bg-emerald-50/70 text-[#1c1917] shadow-xs'
                        : 'border-neutral-200 bg-[#f7f6f4] text-[#1c1917] hover:border-neutral-400 hover:bg-white'
                    }`}
                  >
                    <p className="text-xs font-bold text-[#1c1917]">{opt.title}</p>
                    <p className="text-[11px] font-mono-num mt-1 text-neutral-500">
                      {opt.formula}
                    </p>
                    <p
                      className={`font-mono-num text-base font-extrabold mt-3 ${
                        selected ? 'text-emerald-700' : 'text-[#1c1917]'
                      }`}
                    >
                      {opt.preview}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Logotipos Corporativos (Base64) */}
          <section className="xl:col-span-2 bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <ImageIcon className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Logotipos Corporativos (Base64)
                </h3>
                <p className="text-xs text-neutral-500">
                  Se guardan en localStorage y actualizan Sidebar, Header, PDFs y Proformas sin recargar
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {(
                [
                  {
                    key: 'horizontalLight' as const,
                    label: 'Horizontal Claro',
                    desc: 'Header y Comprobantes blancos',
                    darkBg: false,
                  },
                  {
                    key: 'horizontalDark' as const,
                    label: 'Horizontal Oscuro',
                    desc: 'Sidebar, Login y Tarjeta Express',
                    darkBg: true,
                  },
                  {
                    key: 'isotipo' as const,
                    label: 'Isotipo Colapsado (MC)',
                    desc: 'Sidebar en modo contraído',
                    darkBg: true,
                  },
                ]
              ).map((slot) => {
                const currentSrc = logos[slot.key];
                return (
                  <div
                    key={slot.key}
                    className="rounded-2xl border border-neutral-200 p-3.5 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#1c1917]">{slot.label}</p>
                      <p className="text-[11px] text-neutral-400">{slot.desc}</p>
                    </div>

                    <div
                      className={`h-20 rounded-xl border flex items-center justify-center p-2 overflow-hidden ${
                        slot.darkBg
                          ? 'bg-[#e7e5e0] border-neutral-300/90'
                          : 'bg-[#f7f6f4] border-neutral-200'
                      }`}
                    >
                      {currentSrc ? (
                        <img
                          src={currentSrc}
                          alt={slot.label}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] font-medium text-neutral-500">
                          Sin cargar
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <label className="flex-1 h-8 px-2.5 rounded-full bg-neutral-100 hover:bg-[#1c1917] hover:text-white text-[#1c1917] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors">
                        <Upload className="w-3 h-3" />
                        Subir imagen
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleLogoUpload(slot.key, e)}
                          className="hidden"
                        />
                      </label>
                      {currentSrc && (
                        <button
                          type="button"
                          onClick={() => onUpdateLogos({ ...logos, [slot.key]: '' })}
                          title="Quitar logotipo"
                          className="w-8 h-8 rounded-full bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>

      {/* ================================================================= */}
      {/* BLOQUE 2: CUENTAS Y GESTIÓN DE USUARIOS                           */}
      {/* ================================================================= */}
      <div className="space-y-4">
        <div className="flex items-center gap-2.5 px-1">
          <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-[#1c1917] shadow-2xs flex items-center justify-center">
            <Shield className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-[#1c1917]">
              2. Cuentas y Gestión de Usuarios
            </h2>
            <p className="text-xs text-neutral-500">
              Tabla reactiva sincronizada en vivo con la colección{' '}
              <code className="font-mono-num text-[#1c1917]">usuario</code> de Firestore
            </p>
          </div>
        </div>

        <section className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm">
          <div className="flex items-center gap-2.5 mb-4">
            <Users className="w-5 h-5 text-emerald-600" />
            <h3 className="font-display text-sm font-bold text-[#1c1917]">
              Cuentas Autorizadas ({usuarios.length})
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-100 text-[11px] font-semibold text-neutral-400">
                  <th className="pb-3 pr-3">Usuario / Correo</th>
                  <th className="pb-3 pr-3">Rol</th>
                  <th className="pb-3 pr-3">Contraseña Actual</th>
                  <th className="pb-3 pr-3">Editar Contraseña</th>
                  <th className="pb-3 text-right">Estado (Activo)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {usuarios.map((u) => {
                  const isSelf = u.uid === currentUser.uid;
                  const showPass = !!visiblePasswords[u.uid];
                  return (
                    <tr key={u.uid} className="hover:bg-neutral-50/70">
                      <td className="py-3.5 pr-3">
                        <p className="font-bold text-[#1c1917]">
                          {u.nombre}{' '}
                          {isSelf && (
                            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full ml-1">
                              Tú
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-neutral-500">{u.email}</p>
                      </td>

                      <td className="py-3.5 pr-3">
                        <select
                          value={u.rol}
                          disabled={savingUserId === u.uid}
                          onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                          className="h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500 cursor-pointer"
                        >
                          <option value="admin">Administrador (admin)</option>
                          <option value="vendedor">Vendedor (vendedor)</option>
                        </select>
                      </td>

                      <td className="py-3.5 pr-3">
                        <div className="inline-flex items-center gap-2 bg-[#f7f6f4] border border-neutral-200 rounded-xl px-3 h-9">
                          <span className="font-mono-num text-xs font-semibold text-[#1c1917] min-w-[68px]">
                            {showPass ? u.clave_acceso || '123' : '••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setVisiblePasswords((prev) => ({
                                ...prev,
                                [u.uid]: !prev[u.uid],
                              }))
                            }
                            className="text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                            title={showPass ? 'Ocultar clave' : 'Ver clave'}
                          >
                            {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 pr-3">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={passwordDrafts[u.uid] || ''}
                            onChange={(e) =>
                              setPasswordDrafts((prev) => ({
                                ...prev,
                                [u.uid]: e.target.value,
                              }))
                            }
                            placeholder="Nueva clave..."
                            className="h-9 w-36 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs focus:outline-none focus:border-emerald-500"
                          />
                          <button
                            type="button"
                            disabled={savingUserId === u.uid || !(passwordDrafts[u.uid] || '').trim()}
                            onClick={() => handlePasswordUpdate(u)}
                            className="h-9 px-3 rounded-xl bg-[#1c1917] hover:bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 transition-colors"
                          >
                            <KeyRound className="w-3 h-3" />
                            Guardar
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 text-right">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={u.activo}
                          disabled={savingUserId === u.uid}
                          onClick={() => handleToggleUserActive(u)}
                          className={`inline-flex items-center w-12 h-7 rounded-full p-1 transition-colors cursor-pointer ${
                            u.activo ? 'bg-emerald-500' : 'bg-neutral-300'
                          }`}
                          title={u.activo ? 'Activo' : 'Inactivo'}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                              u.activo ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* ================================================================= */}
      {/* BLOQUE 3 (FINAL): INTEGRACIONES, APIS Y CREDENCIALES              */}
      {/* ================================================================= */}
      <div className="space-y-4">
        <div className="flex items-center gap-2.5 px-1">
          <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-[#1c1917] shadow-2xs flex items-center justify-center">
            <Plug className="w-4 h-4 text-amber-600" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-[#1c1917]">
              3. APIs y Credenciales
            </h2>
            <p className="text-xs text-neutral-500">
              Conexión SUNAT / RENIEC en vivo sin CORS y configuración dinámica Firebase v11
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          {/* Tipo de Cambio y APIs (APISPERU) */}
          <section className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-5">
            <div className="flex items-center gap-2.5">
              <Zap className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Tipo de Cambio SUNAT y Consulta DNI / RUC
                </h3>
                <p className="text-xs text-neutral-500">
                  Operativo en vivo vía servidor integrado sin CORS. Token APISPERU / apis.net.pe opcional para mayor cuota.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-[#1c1917]">
                  {apiSettings.autoFetchTc
                    ? 'Actualización Automática vía API SUNAT'
                    : 'Usar Tipo de Cambio Manual Fijo'}
                </p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {apiSettings.autoFetchTc
                    ? 'Consulta el tipo de cambio SUNAT real al iniciar y al refrescar.'
                    : 'Mantiene siempre el valor manual de respaldo en todo el ERP.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={apiSettings.autoFetchTc}
                onClick={() =>
                  onUpdateApiSettings({
                    ...apiSettings,
                    autoFetchTc: !apiSettings.autoFetchTc,
                  })
                }
                className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                  apiSettings.autoFetchTc ? 'bg-emerald-600' : 'bg-neutral-300'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    apiSettings.autoFetchTc ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                Tipo de Cambio Manual de Respaldo (S/ por 1 USD)
              </label>
              <input
                type="number"
                step="0.001"
                min="0.1"
                value={apiSettings.manualTc}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  onUpdateApiSettings({
                    ...apiSettings,
                    manualTc: Number.isFinite(v) && v > 0 ? v : 3.75,
                  });
                }}
                className="w-full h-10 px-4 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-700">
                Token API Tipo de Cambio (opcional — APISPERU / apis.net.pe)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showTcToken ? 'text' : 'password'}
                    value={apiSettings.tcToken}
                    onChange={(e) =>
                      onUpdateApiSettings({ ...apiSettings, tcToken: e.target.value })
                    }
                    placeholder="Opcional: déjalo vacío para usar SUNAT Oficial"
                    className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTcToken((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                  >
                    {showTcToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={testingTc}
                  onClick={handleTestTcConnection}
                  className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-emerald-50 border border-neutral-300 hover:border-emerald-400 text-[#1c1917] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap transition-colors"
                >
                  {testingTc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Probar TC SUNAT
                </button>
              </div>
              {tcTestResult && (
                <p
                  className={`text-[11px] font-medium ${
                    tcTestResult.startsWith('Error') ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {tcTestResult}
                </p>
              )}
            </div>

            <div className="space-y-2.5 pt-2 border-t border-neutral-100">
              <label className="block text-xs font-semibold text-neutral-700">
                Token API DNI / RUC (opcional — APISPERU / apis.net.pe)
              </label>
              <div className="relative">
                <input
                  type={showDniToken ? 'text' : 'password'}
                  value={apiSettings.dniRucToken}
                  onChange={(e) =>
                    onUpdateApiSettings({ ...apiSettings, dniRucToken: e.target.value })
                  }
                  placeholder="Opcional: déjalo vacío para consultas RENIEC / SUNAT públicas"
                  className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => setShowDniToken((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                >
                  {showDniToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={testDocInput}
                  onChange={(e) => setTestDocInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleTestDniConnection();
                    }
                  }}
                  placeholder="Ingresa DNI (8) o RUC (11) para probar en vivo"
                  className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={testingDni}
                  onClick={handleTestDniConnection}
                  className="h-10 px-4 rounded-xl bg-neutral-100 hover:bg-[#2c2825] hover:text-white text-[#1c1917] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap transition-colors"
                >
                  {testingDni && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Probar DNI / RUC
                </button>
              </div>
              {dniTestResult && (
                <p
                  className={`text-[11px] font-medium ${
                    dniTestResult.startsWith('Error') ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {dniTestResult}
                </p>
              )}
            </div>
          </section>

          {/* Credenciales de Firebase v11 */}
          <section className="bg-white rounded-3xl p-6 border border-neutral-200/80 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <Database className="w-5 h-5 text-amber-600" />
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Credenciales de Firebase v11
                </h3>
                <p className="text-xs text-neutral-500">
                  Proyecto activo:{' '}
                  <strong className="font-mono-num text-[#1c1917]">{fbConfig.projectId}</strong>
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveFirebase} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    'apiKey',
                    'authDomain',
                    'projectId',
                    'storageBucket',
                    'messagingSenderId',
                    'appId',
                    'measurementId',
                  ] as const
                ).map((field) => (
                  <div key={field} className={field === 'appId' ? 'sm:col-span-2' : ''}>
                    <label className="block text-[11px] font-semibold text-neutral-600 mb-1 font-mono-num">
                      {field}
                    </label>
                    <input
                      type="text"
                      value={fbConfig[field]}
                      onChange={(e) =>
                        setFbConfig((prev) => ({ ...prev, [field]: e.target.value }))
                      }
                      className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] font-mono-num text-[11px] text-[#1c1917] focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="submit"
                  className="h-10 px-5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Check className="w-4 h-4" />
                  Guardar Credenciales
                </button>
                <button
                  type="button"
                  onClick={handleResetFirebase}
                  className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restablecer por Defecto
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
