// Запись эффектов в holo-web (решение 0034 holo-web): вход оператора и callable.
//
// Студия открыта только на этом компьютере (scripts/serve.py studio), и её
// сервер проксирует эмуляторы holo-web со своего адреса:
//   /__auth → эмулятор Auth (:9099), /__fn → эмулятор функций (:5001).
// Вход — тот же оператор, что в интерфейсе оператора holo-web (OPERATOR_EMAIL и
// OPERATOR_PASSWORD из .env holo-web, его создаёт npm run seed). Токен живёт
// в sessionStorage вкладки и обновляется сам.

const PROJECT = new URLSearchParams(location.search).get('project') || 'demo-holo-web';
const REGION = 'us-central1';
const KEY = 'holo-studio.auth';

function load() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
}
function save(v) {
  try { if (v) sessionStorage.setItem(KEY, JSON.stringify(v)); else sessionStorage.removeItem(KEY); } catch (e) { /* приватный режим */ }
}

let auth = load();

export function signedIn() { return auth ? auth.email : null; }

export async function signIn(email, password) {
  const resp = await fetch('/__auth/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=studio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  }).catch(() => null);
  if (!resp) throw new Error('holo-web не отвечает. Запущен ли стенд (bash scripts/stand-up.sh в holo-web)?');
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const code = body.error && body.error.message || '';
    if (/INVALID|PASSWORD|EMAIL_NOT_FOUND|INVALID_LOGIN/.test(code)) throw new Error('Неверная почта или пароль.');
    throw new Error('Не удалось войти: ' + (code || resp.status));
  }
  auth = { email, idToken: body.idToken, refreshToken: body.refreshToken, expires: Date.now() + (Number(body.expiresIn) || 3600) * 1000 - 60000 };
  save(auth);
  return email;
}

export function signOut() { auth = null; save(null); }

async function token() {
  if (!auth) throw Object.assign(new Error('Войдите под оператором holo-web.'), { code: 'UNAUTHENTICATED' });
  if (Date.now() < auth.expires) return auth.idToken;
  const resp = await fetch('/__auth/securetoken.googleapis.com/v1/token?key=studio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(auth.refreshToken),
  }).catch(() => null);
  const body = resp ? await resp.json().catch(() => ({})) : {};
  if (!resp || !resp.ok || !body.id_token) {
    signOut();
    throw Object.assign(new Error('Сессия истекла — войдите снова.'), { code: 'UNAUTHENTICATED' });
  }
  auth = { ...auth, idToken: body.id_token, refreshToken: body.refresh_token || auth.refreshToken, expires: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60000 };
  save(auth);
  return auth.idToken;
}

async function call(name, data) {
  const t = await token();
  const resp = await fetch(`/__fn/${PROJECT}/${REGION}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t },
    body: JSON.stringify({ data: data || {} }),
  }).catch(() => null);
  if (!resp) throw new Error('holo-web не отвечает.');
  const body = await resp.json().catch(() => ({}));
  if (body.error) {
    if (body.error.status === 'UNAUTHENTICATED') signOut();
    throw Object.assign(new Error(body.error.message || 'Ошибка holo-web'), { code: body.error.status });
  }
  if (!resp.ok) throw new Error('holo-web ответил ' + resp.status);
  return body.result;
}

export const listPresets = () => call('listEffectPresets', {}).then((r) => r.presets || []);
export const savePreset = (p) => call('saveEffectPreset', { ...(p.id ? { id: p.id } : {}), name: p.name, icon: p.icon, definition: p.definition });
export const deletePreset = (id) => call('deleteEffectPreset', { id });
export const setUi = (items) => call('setEffectPresetsUi', { items });
