import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppWindow, ArrowUpRight, Building2, CheckCircle2, ClipboardList, FileText, LockKeyhole, Package, Plus } from 'lucide-react'
import { demoPort } from '../browser/runtime.ts'
import { AuraPanel } from '../ui/panel.tsx'
import '../ui/styles.css'
import './styles.css'

const quotes = [
  { vendor: 'Gráfica Horizonte', price: 'R$ 0,41', time: '4 dias', freight: 'Incluso', status: 'Válida', tone: 'green', code: 'GH' },
  { vendor: 'Papel & Cia', price: 'R$ 0,38', time: '9 dias', freight: 'R$ 120', status: 'Válida', tone: 'green', code: 'PC' },
  { vendor: 'Distribuidora Sol', price: 'R$ 0,44', time: '2 dias', freight: 'Incluso', status: 'Vence hoje', tone: 'amber', code: 'DS' },
  { vendor: 'Pedido anterior #4790', price: 'R$ 0,40', time: '5 dias', freight: 'Incluso', status: 'Fechada', tone: 'gray', code: 'PA' },
]
const history = [
  { month: 'mai', value: 43 }, { month: 'jun', value: 40 }, { month: 'jul', value: 45 },
  { month: 'ago', value: 42 }, { month: 'set', value: 40 }, { month: 'out', value: 41 },
]
const clientFields = [
  { id: 'razao', name: 'Razão social', auto: 'organization', type: 'text', placeholder: 'Nome da empresa' },
  { id: 'cnpj', name: 'CNPJ', auto: 'off', type: 'text', placeholder: '00.000.000/0000-00' },
  { id: 'contato', name: 'Contato', auto: 'name', type: 'text', placeholder: 'Pessoa responsável' },
  { id: 'email', name: 'E-mail', auto: 'email', type: 'email', placeholder: 'contato@empresa.example' },
  { id: 'segmento', name: 'Segmento', auto: 'off', type: 'text', placeholder: 'Área de atuação' },
  { id: 'origem', name: 'Origem', auto: 'off', type: 'text', placeholder: 'Como conheceu a empresa' },
]

function Quotes() {
  return <>
    <div className="portal-top">
      <div className="portal-brand"><span><Package size={19} /></span> Atlas Papéis</div>
      <a className="portal-link" href="#pedido"><FileText size={15} /> Pedido #4821 <ArrowUpRight size={12} /></a>
    </div>
    <div className="portal-intro">
      <div className="portal-eyebrow"><ClipboardList size={15} /> Compras e fornecedores</div>
      <h1>Cotações abertas</h1>
      <p>3 propostas para o pedido #4821 · Papel couchê 150 g, 5.000 folhas.</p>
    </div>
    <div className="quote-table">
      <table>
        <thead><tr><th>Fornecedor</th><th>Preço unit.</th><th>Prazo</th><th>Frete</th><th>Status</th></tr></thead>
        <tbody>{quotes.map(quote => <tr key={quote.vendor} className={quote.tone === 'gray' ? 'closed' : ''}>
          <td><span className={'vendor-mark ' + quote.tone} aria-hidden="true">{quote.code}</span><strong>{quote.vendor}</strong></td>
          <td>{quote.price}</td><td>{quote.time}</td><td>{quote.freight}</td><td><span className={'quote-tag ' + quote.tone}>{quote.status}</span></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="portal-notes" id="pedido">
      <article className="portal-card"><h2>Observação do comprador</h2><p>Priorize a entrega em até 4 dias. Compare o custo das 5.000 folhas com o frete.</p></article>
      <article className="portal-card portal-accent"><h2>Especificação do pedido</h2><p>Papel couchê 150 g, tamanho A3. Entrega no centro de distribuição de São Paulo.</p></article>
    </div>
    <article className="portal-card chart-card">
      <h2>Preço por folha nos últimos pedidos</h2>
      <div className="chart" role="list" aria-label="Histórico de preço por folha">
        {history.map(item => <div className="bar-item" role="listitem" key={item.month}>
          <span>R$ 0,{item.value}</span><div className={'bar bar-' + item.value + (item.month === 'out' ? ' accent' : '')} /><small>{item.month}</small>
        </div>)}
      </div>
    </article>
  </>
}

function Client() {
  const [saved, setSaved] = useState('')
  return <>
    <div className="portal-top"><div className="portal-brand"><span><Building2 size={19} /></span> Estúdio Ventura</div></div>
    <div className="portal-intro">
      <div className="portal-eyebrow"><Plus size={15} /> Cadastro de clientes</div>
      <h1>Novo cliente</h1>
      <p>Preencha os dados da empresa e revise antes de salvar.</p>
    </div>
    <form className="client-form portal-card" onReset={() => setSaved('')} onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      setSaved(String(form.get('razao') || 'Cliente de teste'))
    }}>
      <div className="client-grid">{clientFields.map(field => <label key={field.id} htmlFor={field.id}>
        <span>{field.name}</span><input id={field.id} name={field.id} type={field.type} autoComplete={field.auto} placeholder={field.placeholder} required={field.id === 'razao'} />
      </label>)}</div>
      <label htmlFor="observacoes"><span>Observações</span><textarea id="observacoes" name="observacoes" rows={4} placeholder="Detalhes para a equipe comercial" /></label>
      <div className="client-actions"><button type="submit">Salvar cliente de teste</button><button type="reset">Limpar</button></div>
      {saved && <p className="demo-saved" role="status"><CheckCircle2 size={16} /> {saved} salvo nesta demonstração.</p>}
    </form>
  </>
}

const browser = demoPort()
function Demo() {
  const [tab, setTab] = useState(1)
  return <div className="demo-shell">
    <header className="demo-header">
      <a href="https://andradelab.com/aura/" className="lab-name" target="_blank" rel="noreferrer">andrade<span>lab</span><sup>°</sup></a>
      <span className="demo-label"><AppWindow size={14} /> Demonstração · Dados fictícios</span>
    </header>
    <div className="demo-browser">
      <div className="desktop-bar">
        <div className="window-controls" aria-hidden="true"><i /><i /><i /></div>
        <nav aria-label="Abas do portal de demonstração">
          <button aria-current={tab === 1 ? 'page' : undefined} onClick={() => setTab(1)}><Package size={14} /> Cotações</button>
          <button aria-current={tab === 2 ? 'page' : undefined} onClick={() => setTab(2)}><Building2 size={14} /> Cadastro</button>
        </nav>
        <div className="address"><LockKeyhole size={13} /> <span>{tab === 1 ? 'atlas-papeis.example/cotacoes' : 'ventura.example/clientes/novo'}</span></div>
        <img alt="" width="25" height="25" src="./assets/icon-32.png" />
      </div>
      <div className="demo-grid">
        <section className="portal" key={tab} data-aura-document data-demo-tab={tab} data-aura-title={tab === 1 ? 'Cotações abertas' : 'Novo cliente'} aria-label={tab === 1 ? 'Portal de fornecedores' : 'Portal de clientes'}>
          {tab === 1 ? <Quotes /> : <Client />}
        </section>
        <AuraPanel browser={browser} />
      </div>
    </div>
  </div>
}
createRoot(document.getElementById('root')!).render(<Demo />)
