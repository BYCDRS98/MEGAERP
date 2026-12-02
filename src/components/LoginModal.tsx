import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  ShieldCheck,
  Lock,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  authenticateSystemUser,
  normalizeAuthEmail,
  type UserPermissions,
} from '../lib/authSyncService';
import { recordSystemAuditEvent } from '../lib/systemAudit';
import { getBrandDisplayName, getBrandMonogram } from '../lib/utils';
import type { CorporateLogos, CompanyInfo, UsuarioDoc } from '../types';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LoginModalProps {
  logos: CorporateLogos;
  company: CompanyInfo;
  externalError?: string | null;
  onAuthenticated: (userDoc: UsuarioDoc, permissions?: UserPermissions) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  logos,
  company,
  externalError,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState(
    () => (localStorage.getItem('mega_erp_remember_email') || '').trim().toLowerCase()
  );
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(
    () => Boolean(localStorage.getItem('mega_erp_remember_email'))
  );
  const [loading, setLoading] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(externalError || null);
  const [emailFieldError, setEmailFieldError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  // Password stays strictly out of React state, window, localStorage, and sessionStorage
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (passwordInputRef.current) {
        passwordInputRef.current.value = '';
      }
    };
  }, []);

  const displayError = errorMsg || externalError;
  const sanitizeEmail = (raw: string): string => normalizeAuthEmail(raw);

  const normalizedLiveEmail = sanitizeEmail(email);
  const isLiveEmailValid = Boolean(normalizedLiveEmail) && EMAIL_REGEX.test(normalizedLiveEmail);
  const isGmailValid = isLiveEmailValid && normalizedLiveEmail.endsWith('@gmail.com');
  const isHotmailValid = isLiveEmailValid && normalizedLiveEmail.endsWith('@hotmail.com');
  const validEmailMessage = isGmailValid
    ? 'Correo @gmail.com escrito correctamente'
    : isHotmailValid
    ? 'Correo @hotmail.com escrito correctamente'
    : isLiveEmailValid
    ? 'Correo electrónico válido'
    : null;

  const validateEmailSyntax = (normalized: string, showEmptyError = true): boolean => {
    if (!normalized) {
      if (showEmptyError) {
        setEmailFieldError('Ingresa tu correo electrónico.');
        setErrorMsg('Ingresa un correo electrónico válido antes de continuar.');
      } else {
        setEmailFieldError(null);
      }
      return false;
    }
    if (!EMAIL_REGEX.test(normalized)) {
      setEmailFieldError('Formato de correo inválido (ej. usuario@gmail.com o @hotmail.com).');
      setErrorMsg('El correo electrónico tiene errores de sintaxis o está incompleto.');
      return false;
    }
    setEmailFieldError(null);
    return true;
  };

  const handleEmailBlur = () => {
    const normalized = sanitizeEmail(email);
    if (normalized !== email) setEmail(normalized);
    if (normalized) {
      validateEmailSyntax(normalized, false);
    } else {
      setEmailFieldError(null);
    }
  };

  const handleEmailKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setInfoMsg(null);
      const normalized = sanitizeEmail(email);
      setEmail(normalized);
      if (!validateEmailSyntax(normalized, true)) {
        emailInputRef.current?.focus();
        return;
      }
      setErrorMsg(null);
      passwordInputRef.current?.focus();
    }
  };

  const clearVolatilePassword = () => {
    if (passwordInputRef.current) {
      passwordInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const normalizedEmail = sanitizeEmail(email);
    setEmail(normalizedEmail);

    if (!validateEmailSyntax(normalizedEmail, true)) {
      emailInputRef.current?.focus();
      return;
    }

    let volatilePassword = passwordInputRef.current?.value ?? '';
    if (!volatilePassword.trim()) {
      setErrorMsg('Ingresa tu contraseña para continuar.');
      passwordInputRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const authResult = await authenticateSystemUser(normalizedEmail, volatilePassword);
      volatilePassword = '';
      clearVolatilePassword();
      setShowPassword(false);

      if (!authResult.ok || !authResult.user) {
        const isSuspended = authResult.code === 'suspended';
        const isUnauthorized = authResult.code === 'unauthorized';
        const isRate = authResult.code === 'rate_limited';

        void recordSystemAuditEvent({
          categoria: 'acceso',
          accion: isSuspended
            ? 'acceso_bloqueado_suspendido'
            : isUnauthorized
            ? 'acceso_bloqueado_no_autorizado'
            : isRate
            ? 'login_bloqueado_rate_limit'
            : 'login_fallido',
          severidad: isSuspended || isUnauthorized || isRate ? 'critico' : 'advertencia',
          actor_nombre: normalizedEmail.split('@')[0].toUpperCase() || 'DESCONOCIDO',
          actor_email: normalizedEmail,
          modulo: 'Autenticación',
          entidad_ref: normalizedEmail,
          resumen: `Intento de acceso rechazado: ${normalizedEmail}`,
          detalle: authResult.error || authResult.message,
          allowOfflineQueue: true,
        });

        setErrorMsg(authResult.error || authResult.message);
        passwordInputRef.current?.focus();
        return;
      }

      const userDoc = authResult.user;

      if (remember) {
        localStorage.setItem('mega_erp_remember_email', normalizedEmail);
      } else {
        localStorage.removeItem('mega_erp_remember_email');
      }

      void recordSystemAuditEvent({
        categoria: 'acceso',
        accion: 'login_exitoso',
        severidad: 'info',
        actor_id: userDoc.uid,
        actor_nombre: userDoc.nombre,
        actor_email: userDoc.email,
        actor_rol: userDoc.rol,
        modulo: 'Autenticación',
        entidad_id: userDoc.uid,
        entidad_ref: userDoc.email,
        resumen: `Inicio de sesión exitoso: ${userDoc.nombre} (${userDoc.rol})`,
        detalle:
          authResult.authMode === 'db_verified'
            ? `Acceso validado en base de datos para ${userDoc.email}.`
            : `Acceso autorizado vía Supabase Auth para ${userDoc.email}.`,
      });

      onAuthenticated(userDoc, authResult.permissions);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setErrorMsg(
        msg || 'Error inesperado al verificar credenciales. Verifica tu conexión e intenta nuevamente.'
      );
      passwordInputRef.current?.focus();
    } finally {
      volatilePassword = '';
      clearVolatilePassword();
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    const normalizedEmail = sanitizeEmail(email);
    setEmail(normalizedEmail);

    if (!validateEmailSyntax(normalizedEmail, true)) {
      emailInputRef.current?.focus();
      return;
    }

    setResetSending(true);
    try {
      await supabase.auth.resetPasswordForEmail(normalizedEmail);
    } catch {
      // Swallow errors to prevent account enumeration
    } finally {
      void recordSystemAuditEvent({
        categoria: 'acceso',
        accion: 'solicitud_recuperacion_clave',
        severidad: 'advertencia',
        actor_nombre: normalizedEmail.split('@')[0].toUpperCase() || 'Visitante',
        actor_email: normalizedEmail,
        modulo: 'Autenticación',
        entidad_ref: normalizedEmail,
        resumen: `Solicitud de restablecimiento de contraseña: ${normalizedEmail}`,
        detalle: 'Se solicitó envío de correo de recuperación vía Supabase Auth.',
        allowOfflineQueue: true,
      });
      setResetSending(false);
      setInfoMsg(
        'Si el correo está registrado en el sistema, recibirás un enlace para restablecer tu contraseña.'
      );
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#f4f3f1] p-3 md:p-5 grid grid-cols-1 md:grid-cols-12 overflow-hidden view-enter">
      {/* Left Dark Warm Espresso-Obsidian Panel */}
      <div className="md:col-span-4 lg:col-span-4 payflow-sidebar-panel rounded-[1.75rem] p-7 md:p-10 text-white flex flex-col justify-between relative overflow-hidden min-h-[280px]">
        <svg
          className="absolute inset-0 w-full h-full opacity-30 pointer-events-none"
          viewBox="0 0 400 600"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="waveGlow" cx="65%" cy="55%" r="60%">
              <stop offset="0%" stopColor="#f5ede3" stopOpacity="0.34" />
              <stop offset="60%" stopColor="#a89888" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#171513" stopOpacity="0" />
            </radialGradient>
            <pattern id="dotGrid" x="0" y="0" width="14" height="14" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#e7e1d9" fillOpacity="0.45" />
            </pattern>
          </defs>
          <path
            d="M-60 440 C 70 370, 170 500, 290 320 C 350 230, 410 210, 460 190 L 460 620 L -60 620 Z"
            fill="url(#dotGrid)"
            opacity="0.7"
          />
          <path
            d="M-40 490 C 90 410, 210 380, 340 240 C 390 185, 420 170, 460 160"
            stroke="url(#waveGlow)"
            strokeWidth="44"
            strokeLinecap="round"
          />
          <circle cx="310" cy="110" r="140" fill="url(#waveGlow)" />
        </svg>

        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-10">
            {logos.horizontalDark ? (
              <img
                src={logos.horizontalDark}
                alt={getBrandDisplayName(company)}
                className="h-9 max-w-[190px] object-contain"
              />
            ) : (
              <>
                <div className="w-9 h-9 rounded-full bg-white text-[#1c1917] flex items-center justify-center font-display font-extrabold text-sm tracking-tight shadow-sm">
                  {getBrandMonogram(getBrandDisplayName(company))}
                </div>
                <span className="font-display font-bold text-lg tracking-tight text-white">
                  {getBrandDisplayName(company)}
                </span>
              </>
            )}
          </div>

          <h1 className="font-display text-3xl md:text-4xl font-bold leading-[1.15] tracking-tight text-white mb-4">
            Bienvenido
            <br />
            de nuevo
          </h1>
          <p className="text-sm text-[#b7afa6] leading-relaxed max-w-[260px]">
            Control unificado de Ventas, Kardex en tiempo real con Supabase PostgreSQL, Cotizaciones, Garantías y Reporte Financiero.
          </p>
        </div>

        <div className="relative z-10 mt-10 bg-white/[0.07] border border-white/10 backdrop-blur-md rounded-2xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 text-emerald-300" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white leading-tight">
              Supabase Realtime Activo
            </p>
            <p className="text-xs text-[#b7afa6] mt-0.5">
              Autenticación cifrada y sincronización instantánea en PostgreSQL
            </p>
          </div>
        </div>
      </div>

      {/* Right White Form Panel */}
      <div className="md:col-span-8 bg-white md:rounded-[1.75rem] md:ml-4 px-6 py-8 md:px-14 md:py-12 flex flex-col justify-between border border-neutral-200/75">
        <div className="max-w-[380px] w-full mx-auto my-auto">
          <div className="text-center mb-7">
            <h2 className="font-display text-2xl md:text-[28px] font-bold text-[#1c1917] tracking-tight">
              Iniciar Sesión
            </h2>
            <p className="text-sm text-neutral-500 mt-1.5">
              Ingresa tu correo electrónico y contraseña para continuar.
            </p>
          </div>

          {displayError && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{displayError}</span>
            </div>
          )}

          {infoMsg && (
            <div className="mb-5 p-3.5 rounded-2xl bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] text-xs font-medium flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{infoMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">

            <div>
              <label
                htmlFor="login-email"
                className="block text-xs font-semibold text-neutral-700 mb-1.5"
              >
                Correo electrónico
              </label>
              <div className="relative">
                <input
                  ref={emailInputRef}
                  id="login-email"
                  type="email"
                  data-case-mode="lowercase"
                  tabIndex={1}
                  value={email}
                  onChange={(e) => {
                    setEmail(normalizeAuthEmail(e.target.value));
                    if (emailFieldError) setEmailFieldError(null);
                  }}
                  onBlur={handleEmailBlur}
                  onKeyDown={handleEmailKeyDown}
                  placeholder="usuario@gmail.com o usuario@hotmail.com"
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  aria-invalid={Boolean(emailFieldError)}
                  required
                  className={`w-full h-11 pl-4 pr-10 rounded-xl border text-sm placeholder:text-neutral-400 focus:outline-none focus:ring-2 transition-all ${
                    emailFieldError
                      ? 'border-red-400 bg-red-50/40 text-red-950 focus:bg-white focus:border-red-500 focus:ring-red-500/15'
                      : isGmailValid || isHotmailValid
                      ? 'border-emerald-500 bg-emerald-50/50 text-emerald-950 font-medium focus:bg-emerald-50/30 focus:border-emerald-600 focus:ring-emerald-500/20'
                      : isLiveEmailValid
                      ? 'border-emerald-400 bg-emerald-50/30 text-[#1c1917] focus:bg-white focus:border-emerald-500 focus:ring-emerald-500/15'
                      : 'border-neutral-200 bg-[#f7f6f4] text-[#1c1917] focus:bg-white focus:ring-[#2c2825]/15 focus:border-[#2c2825]'
                  }`}
                />
                {!emailFieldError && isLiveEmailValid && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-emerald-600"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                )}
              </div>
              {emailFieldError ? (
                <p className="mt-1 text-[11px] font-medium text-red-600">
                  {emailFieldError}
                </p>
              ) : (
                validEmailMessage && (
                  <p className="mt-1 text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                    <span>{validEmailMessage}</span>
                  </p>
                )
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-neutral-700"
                >
                  Contraseña
                </label>
                <button
                  type="button"
                  tabIndex={-1}
                  disabled={resetSending || loading}
                  onClick={handlePasswordReset}
                  className="text-xs font-semibold text-neutral-500 hover:text-[#1c1917] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {resetSending ? 'Enviando...' : '¿Olvidaste tu contraseña?'}
                </button>
              </div>
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  data-case-mode="preserve"
                  tabIndex={2}
                  defaultValue=""
                  placeholder="Ingresa tu contraseña"
                  autoComplete="current-password"
                  spellCheck={false}
                  autoCapitalize="none"
                  required
                  className="w-full h-11 pl-4 pr-11 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-sm text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#2c2825]/15 focus:border-[#2c2825] transition-all"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 text-xs text-neutral-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="w-4 h-4 rounded border-neutral-300 accent-[#2c2825]"
                />
                Recordar correo
              </label>
              <span className="inline-flex items-center gap-1 text-xs text-neutral-400">
                <Lock className="w-3.5 h-3.5" />
                Supabase Auth
              </span>
            </div>

            <button
              type="submit"
              tabIndex={3}
              disabled={loading}
              className="w-full h-12 mt-2 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-sm font-semibold shadow-lg shadow-black/15 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Verificando credenciales...
                </>
              ) : (
                'Iniciar Sesión'
              )}
            </button>

            <p className="text-[11px] text-center text-neutral-400 pt-1">
              El acceso de nuevos usuarios se administra exclusivamente desde Configuración.
            </p>
          </form>
        </div>

        <div className="pt-6 flex items-center justify-between text-[11px] text-neutral-400">
          <span>© {new Date().getFullYear()} {company.nombre}</span>
          <span>Supabase PostgreSQL + Realtime</span>
        </div>
      </div>
    </div>
  );
};
