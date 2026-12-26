/** What the site is called and how it describes itself to search engines and in link previews. */
export const SITE_NAME = 'ReadMyReadings';
export const SITE_TITLE = `Turn PDFs, Word files and ebooks into audio – ${SITE_NAME}`;
export const SITE_DESCRIPTION =
  'Open a PDF, Word document, EPUB or slideshow and listen to it in a natural voice. Free, with no sign-up. Your files stay on your device.';

/** The picture in link previews, made by scripts/make-images.mjs. */
export const PREVIEW_IMAGE = {
  path: '/preview.png',
  width: '1200',
  height: '630',
  alt: `${SITE_NAME}: turn PDFs, Word files and ebooks into audio.`,
};

/** Structured data (schema.org), so search engines know the site's name and that it's a free web app. */
export function structuredData(site: URL) {
  const url = site.href;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${url}#website`,
        url,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        inLanguage: 'en',
      },
      {
        '@type': 'WebApplication',
        '@id': `${url}#app`,
        url,
        name: SITE_NAME,
        description: SITE_DESCRIPTION,
        image: new URL(PREVIEW_IMAGE.path, site).href,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript and WebAssembly.',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        featureList: [
          'Reads PDF, Word, EPUB, PowerPoint, OpenDocument, Markdown and text files',
          'Reads scanned PDFs',
          'Downloads audio as an audiobook (M4B), MP3, Opus or WAV',
          'Runs in the browser, without uploading files',
        ],
      },
    ],
  };
}
