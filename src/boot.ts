// SPDX-License-Identifier: MIT
/**
 * Runs in the page's head, before anything is drawn, so the first frame has the
 * theme the person chose: the app itself takes a moment longer to start. The
 * build bundles it on its own (scripts/lib/boot-script.mjs); keep it tiny.
 */
import { getTheme, markRoot } from './app/theme';

markRoot(getTheme());
