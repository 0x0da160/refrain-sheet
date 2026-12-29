// SPDX-License-Identifier: MIT
import './styles/index.css';
import { loadCatalogs } from './app/i18n';
import { startApp } from './ui/shell';

void loadCatalogs().then(startApp);
