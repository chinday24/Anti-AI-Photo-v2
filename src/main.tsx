import { loadAppFonts } from './utils/fonts';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import './utils/theme';
import { initSettingsPersistence } from './services/settingsPersist';

// Restore the user's last settings before the first render
initSettingsPersistence();

createRoot(document.getElementById('root')!).render(<App />);

void loadAppFonts();
