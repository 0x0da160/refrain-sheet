// SPDX-License-Identifier: MIT
/**
 * Runs in the page's head, before anything is drawn, so the first frame has the
 * theme and the colours the person chose: the app itself takes a moment longer to start. The
 * build bundles it on its own (scripts/lib/boot-script.mjs); keep it tiny.
 */
import { getColors, getTheme, markColors, markRoot } from './app/theme';

markRoot(getTheme());
markColors(getColors());
