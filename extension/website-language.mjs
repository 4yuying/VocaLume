export const WEBSITE_ORIGIN = 'https://vocalume.vercel.app';
// Public home page; the API above serves both hosts from one project.
export const WEBSITE_HOME = 'https://vocalume.4yuying.tech';
export const WEBSITE_ORIGINS = [WEBSITE_ORIGIN, WEBSITE_HOME];

export function websiteLocale(locale) {
  return ({'zh-TW': 'zh-Hant', 'zh-CN': 'zh-Hans', en: 'en', ja: 'ja', ko: 'ko'})[locale] ?? 'en';
}

export function localizedWebsiteUrl(locale) {
  const url = new URL(WEBSITE_HOME);
  url.searchParams.set('lang', locale === 'auto' ? 'auto' : websiteLocale(locale));
  return url.href;
}
