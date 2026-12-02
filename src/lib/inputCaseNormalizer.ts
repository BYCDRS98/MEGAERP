/**
 * Global input case normalizer for Mega ERP.
 *
 * Rules:
 * - Standard user text inputs (<input type="text">, <input type="search">, <textarea>)
 *   are converted to uppercase using Spanish-Peru locale (`es-PE`) as the user types or pastes,
 *   so the persisted value itself is stored in uppercase with zero visual/CSS alterations.
 * - Email fields (`type="email"`, `data-case-mode="lowercase"`, `autocomplete="email"|"username"`)
 *   are kept strictly lowercase without whitespace.
 * - Password & confirm-password fields (even when toggled to `type="text"` to show the password),
 *   API tokens, URLs, and non-text controls are NEVER altered.
 */

export type InputCaseMode = 'uppercase' | 'lowercase' | 'preserve';

const NON_TEXT_INPUT_TYPES = new Set([
  'password',
  'number',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
  'file',
  'checkbox',
  'radio',
  'hidden',
  'color',
  'range',
  'url',
  'tel',
  'submit',
  'button',
  'reset',
  'image',
]);

const PRESERVE_ATTR_PATTERN =
  /(pass|clave|contrase|secret|token|apikey|api_key|bearer|supabase|webhook|https?:\/\/)/i;

const EMAIL_ATTR_PATTERN = /(^|[\s._-])(email|e-mail|correo)([\s._-]|$)/i;

export function transformValueByCaseMode(value: string, mode: InputCaseMode): string {
  if (!value || mode === 'preserve') return value;
  if (mode === 'lowercase') {
    return value.replace(/\s+/g, '').toLowerCase();
  }
  return value.toLocaleUpperCase('es-PE');
}

export function getInputCaseMode(el: HTMLInputElement | HTMLTextAreaElement): InputCaseMode {
  const explicit = el.dataset?.caseMode;
  if (explicit === 'preserve' || explicit === 'lowercase' || explicit === 'uppercase') {
    return explicit;
  }

  if (el.readOnly || el.disabled) {
    return 'preserve';
  }

  const autoComplete = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (autoComplete.includes('password')) {
    return 'preserve';
  }

  if (el instanceof HTMLInputElement) {
    const rawType = (el.getAttribute('type') || el.type || 'text').toLowerCase();
    if (rawType === 'email') {
      return 'lowercase';
    }
    if (NON_TEXT_INPUT_TYPES.has(rawType)) {
      return 'preserve';
    }
  }

  if (autoComplete === 'email' || autoComplete === 'username') {
    return 'lowercase';
  }

  const descriptor = [
    el.id || '',
    el.name || '',
    el.getAttribute('placeholder') || '',
    el.getAttribute('aria-label') || '',
  ].join(' ');

  if (PRESERVE_ATTR_PATTERN.test(descriptor)) {
    return 'preserve';
  }

  if (EMAIL_ATTR_PATTERN.test(descriptor)) {
    return 'lowercase';
  }

  return 'uppercase';
}

function normalizeElementValue(el: HTMLInputElement | HTMLTextAreaElement): void {
  const mode = getInputCaseMode(el);
  if (mode === 'preserve') return;

  const current = el.value;
  if (!current) return;

  const transformed = transformValueByCaseMode(current, mode);
  if (transformed === current) return;

  const selStart = el.selectionStart;
  const selEnd = el.selectionEnd;

  el.value = transformed;

  // Restore caret position accurately (accounting for removed spaces in email lowercase mode)
  if (selStart !== null && selEnd !== null) {
    try {
      const nextStart =
        mode === 'lowercase'
          ? transformValueByCaseMode(current.slice(0, selStart), mode).length
          : Math.min(selStart, transformed.length);
      const nextEnd =
        mode === 'lowercase'
          ? transformValueByCaseMode(current.slice(0, selEnd), mode).length
          : Math.min(selEnd, transformed.length);
      el.setSelectionRange(nextStart, nextEnd);
    } catch {
      // Some input types (e.g. email in certain browsers) throw on setSelectionRange
    }
  }
}

/**
 * Installs capture-phase listeners on `window` so text typed or pasted by the user
 * is normalized BEFORE React's delegated `onChange` handler reads `e.target.value`.
 */
export function installGlobalUppercaseNormalizer(): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleInputCapture = (event: Event) => {
    const target = event.target;
    if (
      !(target instanceof HTMLInputElement) &&
      !(target instanceof HTMLTextAreaElement)
    ) {
      return;
    }
    if ('isComposing' in event && (event as InputEvent).isComposing) {
      return;
    }
    normalizeElementValue(target);
  };

  const handleCompositionEndCapture = (event: Event) => {
    const target = event.target;
    if (
      !(target instanceof HTMLInputElement) &&
      !(target instanceof HTMLTextAreaElement)
    ) {
      return;
    }
    normalizeElementValue(target);
  };

  window.addEventListener('input', handleInputCapture, true);
  window.addEventListener('compositionend', handleCompositionEndCapture, true);

  return () => {
    window.removeEventListener('input', handleInputCapture, true);
    window.removeEventListener('compositionend', handleCompositionEndCapture, true);
  };
}
