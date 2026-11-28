import React, { useState } from 'react';
import { Eye, EyeOff, ShieldCheck, Lock, AlertCircle, Loader2 } from 'lucide-react';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  auth,
  db,
  isAllowedEmail,
  toFirebaseAuthPassword,
} from '../lib/firebase';
import type { CorporateLogos, CompanyInfo, UsuarioDoc } from '../types';

interface LoginModalProps {
  logos: CorporateLogos;
  company: CompanyInfo;
  externalError?: string | null;
  onAuthenticated: (userDoc: UsuarioDoc) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  logos,
  company,
  externalError,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState(() => localStorage.getItem('mega_erp_remember_email') || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(externalError || null);

  const displayError = errorMsg || externalError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const normalizedEmail = email.trim().toLowerCase();
    const rawPassword = password.trim();

    if (!normalizedEmail || !rawPassword) {
      setErrorMsg('Ingresa tu correo electrónico y contraseña.');
      return;
    }

    // Strict whitelist check
    if (!isAllowedEmail(normalizedEmail)) {
      setErrorMsg('Acceso denegado: este correo no tiene permisos para ingresar al sistema.');
      return;
    }

    setLoading(true);
    try {
      const normalizedFbPass = toFirebaseAuthPassword(rawPassword);
      let userCredential;

      // 1. Try signing in with raw password first (in case user already exists with exact password)
      try {
        userCredential = await signInWithEmailAndPassword(auth, normalizedEmail, rawPassword);
      } catch (rawErr: unknown) {
        const rawCode = (rawErr as { code?: string })?.code || '';
        // 2. If short password (<6 chars), try normalized Firebase-compatible password
        if (rawPassword !== normalizedFbPass) {
          try {
            userCredential = await signInWithEmailAndPassword(
              auth,
              normalizedEmail,
              normalizedFbPass
            );
          } catch (normErr: unknown) {
            const normCode = (normErr as { code?: string })?.code || '';
            // 3. Fallback auto-provisioning if user does not exist yet in Firebase Auth (default "123")
            if (
              (normCode === 'auth/user-not-found' ||
                normCode === 'auth/invalid-credential' ||
                rawCode === 'auth/user-not-found' ||
                rawCode === 'auth/invalid-credential') &&
              rawPassword === '123'
            ) {
              try {
                userCredential = await createUserWithEmailAndPassword(
                  auth,
                  normalizedEmail,
                  toFirebaseAuthPassword('123')
                );
              } catch (createErr: unknown) {
                const createCode = (createErr as { code?: string })?.code || '';
                if (createCode === 'auth/email-already-in-use') {
                  throw new Error('Contraseña incorrecta para este correo autorizado.');
                }
                throw createErr;
              }
            } else {
              throw new Error('Contraseña incorrecta. Verifica tus credenciales de acceso.');
            }
          }
        } else if (
          rawCode === 'auth/user-not-found' ||
          rawCode === 'auth/invalid-credential'
        ) {
          // If 6+ char password and user doesn't exist, check if trying to create with default
          throw new Error('Credenciales inválidas. La contraseña por defecto es "123".');
        } else {
          throw rawErr;
        }
      }

      const fbUser = userCredential.user;
      const userRef = doc(db, 'usuario', fbUser.uid);
      const userSnap = await getDoc(userRef);

      let userDoc: UsuarioDoc;
      if (!userSnap.exists()) {
        const newProfile = {
          nombre: normalizedEmail.split('@')[0].toUpperCase(),
          email: normalizedEmail,
          rol: 'admin' as const,
          clave_acceso: rawPassword || '123',
          activo: true,
        };
        await setDoc(userRef, newProfile);
        userDoc = { uid: fbUser.uid, ...newProfile };
      } else {
        const data = userSnap.data();
        if (data.activo === false) {
          await signOut(auth);
          setErrorMsg('Tu cuenta está desactivada por el administrador.');
          setLoading(false);
          return;
        }
        userDoc = {
          uid: fbUser.uid,
          nombre: data.nombre || normalizedEmail.split('@')[0].toUpperCase(),
          email: data.email || normalizedEmail,
          rol: data.rol === 'vendedor' ? 'vendedor' : 'admin',
          clave_acceso: data.clave_acceso || rawPassword,
          activo: data.activo !== false,
        };
      }

      if (remember) {
        localStorage.setItem('mega_erp_remember_email', normalizedEmail);
      } else {
        localStorage.removeItem('mega_erp_remember_email');
      }

      onAuthenticated(userDoc);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo autenticar con Firebase. Verifica tu conexión.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#f4f3f1] p-3 md:p-5 grid grid-cols-1 md:grid-cols-12 overflow-hidden view-enter">
        {/* Left Dark Warm Espresso-Obsidian Panel */}
        <div className="md:col-span-4 lg:col-span-4 payflow-sidebar-panel rounded-[1.75rem] p-7 md:p-10 text-white flex flex-col justify-between relative overflow-hidden min-h-[280px]">
          {/* Subtle geometric dot wave pattern */}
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

          {/* Brand Header */}
          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-10">
              {logos.horizontalDark ? (
                <img
                  src={logos.horizontalDark}
                  alt={company.nombre}
                  className="h-9 max-w-[190px] object-contain"
                />
              ) : (
                <>
                  <div className="w-9 h-9 rounded-full bg-white text-[#1c1917] flex items-center justify-center font-display font-extrabold text-sm tracking-tight shadow-sm">
                    MC
                  </div>
                  <span className="font-display font-bold text-lg tracking-tight text-white">
                    Mega ERP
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
              Control unificado de Punto de Venta, Kardex en tiempo real, Cotizaciones, Compras y Reporte Financiero.
            </p>
          </div>

          {/* Bottom Security Card */}
          <div className="relative z-10 mt-10 bg-white/[0.07] border border-white/10 backdrop-blur-md rounded-2xl p-4 flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white leading-tight">
                Plataforma 100% segura
              </p>
              <p className="text-xs text-[#b7afa6] mt-0.5">
                Acceso exclusivo con lista blanca y Firebase Auth
              </p>
            </div>
          </div>
        </div>

        {/* Right White Form Panel */}
        <div className="md:col-span-8 bg-white md:rounded-[1.75rem] md:ml-4 px-6 py-8 md:px-14 md:py-12 flex flex-col justify-between border border-neutral-200/75">
          <div className="max-w-[380px] w-full mx-auto my-auto">
            <div className="text-center mb-8">
              <h2 className="font-display text-2xl md:text-[28px] font-bold text-[#1c1917] tracking-tight">
                Iniciar Sesión
              </h2>
              <p className="text-sm text-neutral-500 mt-1.5">
                Ingresa tus credenciales para acceder a tu panel ERP.
              </p>
            </div>

            {displayError && (
              <div className="mb-5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{displayError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="usuario@empresa.com"
                  autoComplete="email"
                  required
                  className="w-full h-11 px-4 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-sm text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#2c2825]/15 focus:border-[#2c2825] transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                  Contraseña
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Ingresa tu contraseña"
                    autoComplete="current-password"
                    required
                    className="w-full h-11 pl-4 pr-11 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-sm text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#2c2825]/15 focus:border-[#2c2825] transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-700 transition-colors"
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
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="w-4 h-4 rounded border-neutral-300 accent-[#2c2825]"
                  />
                  Recordar correo
                </label>
                <span className="inline-flex items-center gap-1 text-xs text-neutral-400">
                  <Lock className="w-3.5 h-3.5" />
                  Solo correos autorizados
                </span>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 mt-2 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-sm font-semibold shadow-lg shadow-black/15 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Verificando acceso...
                  </>
                ) : (
                  'Ingresar al Sistema'
                )}
              </button>
            </form>

            {/* Quick select helper for authorized accounts */}
            <div className="mt-6 pt-5 border-t border-neutral-100">
              <p className="text-[11px] font-medium text-neutral-400 text-center mb-2.5">
                Cuentas autorizadas en lista blanca (clave por defecto: 123)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {['dincil1993@gmail.com', 'bycdrs@gmail.com'].map((acc) => (
                  <button
                    key={acc}
                    type="button"
                    onClick={() => {
                      setEmail(acc);
                      if (!password) setPassword('123');
                      setErrorMsg(null);
                    }}
                    className="px-3 py-2 rounded-xl border border-neutral-200 hover:border-[#2c2825]/40 hover:bg-neutral-50 text-xs font-medium text-neutral-700 transition-all truncate cursor-pointer"
                  >
                    {acc}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-6 flex items-center justify-between text-[11px] text-neutral-400">
            <span>© {new Date().getFullYear()} {company.nombre}</span>
            <span>Acceso Protegido · Firebase v11</span>
          </div>
        </div>
    </div>
  );
};
