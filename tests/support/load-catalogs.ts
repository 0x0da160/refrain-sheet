// SPDX-License-Identifier: MIT
/** Runs before every test file (vite.config.ts), as src/main.ts does before the app starts. */
import { loadCatalogs } from '../../src/app/i18n';

await loadCatalogs();
