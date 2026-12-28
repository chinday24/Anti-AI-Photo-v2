import { loadAppFonts } from './utils/fonts';
import { createRoot } from 'react-dom/client';
import AdminApp from './AdminApp.tsx';
import './index.css';

createRoot(document.getElementById('admin-root')!).render(<AdminApp />);

void loadAppFonts();
