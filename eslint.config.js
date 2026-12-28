import base from '@resmart/config/eslint';
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';

// Next's flat config targets every file by default; scope it to the web app so
// the API and shared packages keep the base TypeScript rules only.
const webConfig = nextCoreWebVitals.map((config) =>
  config.files ? { ...config, files: config.files.map((pattern) => `apps/web/${pattern}`) } : config
);

export default [
  ...base,
  ...webConfig,
  {
    files: ['apps/web/**/*.{js,jsx,mjs,ts,tsx}'],
    settings: { next: { rootDir: 'apps/web' } },
    rules: {
      // The web app is App Router only (no pages/ directory): the rule only
      // prints a "Pages directory cannot be found" notice at startup here.
      '@next/next/no-html-link-for-pages': 'off'
    }
  }
];
