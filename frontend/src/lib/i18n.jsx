import { createContext, useCallback, useContext, useMemo, useState } from 'react';

// English is the source. Swahili and Luganda fall back to English for any phrase not translated.
// The Luganda text should be checked by a native speaker before students see it.
const S = {
  en: {
    'nav.home': 'Home', 'nav.track': 'Track an order', 'nav.docs': 'Document help', 'nav.dashboard': 'Dashboard', 'nav.new': 'New print',
    'nav.orders': 'My orders', 'nav.documents': 'Documents', 'nav.wallet': 'Wallet', 'nav.signin': 'Sign in', 'nav.create': 'Create account',
    'nav.signout': 'Sign out', 'nav.payments': 'Payments', 'nav.referrals': 'Referrals and bonuses', 'nav.profile': 'Profile and settings',
    'nav.notifications': 'Notifications', 'nav.allnotifs': 'See all notifications', 'nav.markread': 'Mark all read', 'nav.caughtup': 'You are all caught up.',
    'hello': 'Hello', 'dash.sub': 'Here is where your prints stand.', 'dash.new': 'New print job', 'dash.recent': 'Recent orders', 'dash.all': 'All orders',
    'dash.placed': 'Orders placed', 'dash.progress': 'In progress', 'dash.collected': 'Collected', 'dash.spent': 'Total spent', 'dash.awaiting': 'Waiting for your payment',
    'up.title': 'New print job', 'up.sub': 'Choose what to print, set your options, then pay.', 'up.options': 'Print options', 'up.copies': 'Copies of each',
    'up.pages': 'Total pages', 'up.notes': 'Notes for the printer (optional)', 'up.station': 'Print station', 'up.discount': 'Discount code', 'up.submit': 'Place order',
    'wallet.title': 'Wallet', 'wallet.balance': 'Balance', 'wallet.topup': 'Add money', 'lang': 'Language',
    'pay.title': 'Pay for order', 'pay.wallet': 'Pay from wallet',
  },
  sw: {
    'nav.home': 'Mwanzo', 'nav.track': 'Fuatilia oda', 'nav.docs': 'Msaada wa hati', 'nav.dashboard': 'Dashibodi', 'nav.new': 'Chapisha mpya',
    'nav.orders': 'Oda zangu', 'nav.documents': 'Hati', 'nav.wallet': 'Pochi', 'nav.signin': 'Ingia', 'nav.create': 'Fungua akaunti',
    'nav.signout': 'Toka', 'nav.payments': 'Malipo', 'nav.referrals': 'Rufaa na bonasi', 'nav.profile': 'Wasifu na mipangilio',
    'nav.notifications': 'Arifa', 'nav.allnotifs': 'Ona arifa zote', 'nav.markread': 'Weka zote zimesomwa', 'nav.caughtup': 'Hakuna kipya.',
    'hello': 'Habari', 'dash.sub': 'Hali ya chapa zako iko hapa.', 'dash.new': 'Chapisha mpya', 'dash.recent': 'Oda za hivi karibuni', 'dash.all': 'Oda zote',
    'dash.placed': 'Oda zilizotolewa', 'dash.progress': 'Zinaendelea', 'dash.collected': 'Zilizochukuliwa', 'dash.spent': 'Jumla uliyotumia', 'dash.awaiting': 'Inasubiri malipo yako',
    'up.title': 'Kazi mpya ya kuchapisha', 'up.sub': 'Chagua cha kuchapisha, weka chaguo zako, kisha ulipe.', 'up.options': 'Chaguo za uchapishaji', 'up.copies': 'Nakala za kila moja',
    'up.pages': 'Jumla ya kurasa', 'up.notes': 'Maelezo kwa mchapishaji (hiari)', 'up.station': 'Kituo cha kuchapisha', 'up.discount': 'Msimbo wa punguzo', 'up.submit': 'Tuma oda',
    'wallet.title': 'Pochi', 'wallet.balance': 'Salio', 'wallet.topup': 'Weka pesa', 'lang': 'Lugha',
    'pay.title': 'Lipia oda', 'pay.wallet': 'Lipa kwa pochi',
  },
  lg: {
    'nav.home': 'Awaka', 'nav.track': 'Goberera oda', 'nav.docs': 'Obuyambi bwa empapula', 'nav.dashboard': 'Ekibaawo', 'nav.new': 'Nyiga empya',
    'nav.orders': 'Oda zange', 'nav.documents': 'Empapula', 'nav.wallet': 'Silingi yange', 'nav.signin': 'Yingira', 'nav.create': 'Kola akawunti',
    'nav.signout': 'Fuluma', 'nav.payments': 'Okusasula', 'nav.referrals': 'Okuleeta abalala', 'nav.profile': 'Ebikukwatako',
    'nav.notifications': 'Obubaka', 'nav.allnotifs': 'Laba obubaka bwonna', 'nav.markread': 'Obusomye bwonna', 'nav.caughtup': 'Tewali kipya.',
    'hello': 'Gyebale', 'dash.sub': 'Wano webiri by\'onyiga.', 'dash.new': 'Nyiga empya', 'dash.recent': 'Oda ez\'oggulo', 'dash.all': 'Oda zonna',
    'dash.placed': 'Oda ezikoleddwa', 'dash.progress': 'Ziri mu kukolebwa', 'dash.collected': 'Ezitwaliddwa', 'dash.spent': 'Ensimbi zonna ezigasiddwa', 'dash.awaiting': 'Eyinza okusasulwa',
    'up.title': 'Omulimu omupya ogw\'okunyiga', 'up.sub': 'Londa ky\'onyiga, teekawo by\'oyagala, olwo osasule.', 'up.options': 'Ebikwata ku kunyiga', 'up.copies': 'Kopi za buli kimu',
    'up.pages': 'Empapula zonna', 'up.notes': 'Obubaka eri anyiga (si kwetaagisa)', 'up.station': 'Ekifo ky\'okunyigira', 'up.discount': 'Koodi y\'okukendeeza', 'up.submit': 'Tuma oda',
    'wallet.title': 'Silingi yange', 'wallet.balance': 'Ensimbi eziriwo', 'wallet.topup': 'Teekamu ensimbi', 'lang': 'Olulimi',
    'pay.title': 'Sasula oda', 'pay.wallet': 'Sasula okuva mu silingi',
  },
};
export const LANGS = [['en', 'English'], ['sw', 'Kiswahili'], ['lg', 'Luganda']];
const KEY = 'ph_lang';
const I18nCtx = createContext({ lang: 'en', setLang: () => {}, t: (k) => S.en[k] || k });

const initial = () => {
  try { const v = localStorage.getItem(KEY); if (S[v]) return v; } catch { /* ignore */ }
  const n = (navigator.language || 'en').slice(0, 2);
  return S[n] ? n : 'en';
};

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(initial);
  const setLang = useCallback((l) => {
    if (!S[l]) return;
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
    document.documentElement.lang = l;
  }, []);
  const t = useCallback((k) => S[lang][k] || S.en[k] || k, [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}
export const useT = () => useContext(I18nCtx);

export function LangSwitch() {
  const { lang, setLang, t } = useT();
  return (
    <label className="langsw"><span className="sr-only">{t('lang')}</span>
      <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('lang')}>{LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
    </label>
  );
}
