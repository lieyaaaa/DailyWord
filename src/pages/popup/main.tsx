import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../styles/index.css';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Popup } from './Popup';

document.body.dataset.page = 'popup';

const container = document.getElementById('root');
if (!container) throw new Error('未找到挂载节点 #root');

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <Popup />
    </ErrorBoundary>
  </StrictMode>,
);
