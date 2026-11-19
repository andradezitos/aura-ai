import { createRoot } from 'react-dom/client'
import { extensionPort } from '../browser/runtime.ts'
import { AuraPanel } from './panel.tsx'
import './styles.css'

const dashboard = new URLSearchParams(location.search).get('view') === 'activity'
createRoot(document.getElementById('root')!).render(<AuraPanel browser={extensionPort()} dashboard={dashboard} />)
