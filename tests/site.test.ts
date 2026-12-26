import { describe, expect, it } from 'vitest';
import { PREVIEW_IMAGE, SITE_NAME, structuredData } from '../src/lib/site';

describe('structuredData', () => {
  it('describes the site and the app with full addresses', () => {
    const [website, app] = structuredData(new URL('https://example.com'))['@graph'];
    expect(website).toMatchObject({ '@type': 'WebSite', url: 'https://example.com/', name: SITE_NAME });
    expect(app).toMatchObject({
      '@type': 'WebApplication',
      image: `https://example.com${PREVIEW_IMAGE.path}`,
      isAccessibleForFree: true,
    });
  });
});
