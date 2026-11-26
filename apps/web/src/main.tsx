import { createRoot } from 'react-dom/client';
import { App } from './site';
import './site.css';

const root = document.getElementById('root');
if (!root) throw new Error('Noetix web root is missing.');
createRoot(root).render(<App />);
