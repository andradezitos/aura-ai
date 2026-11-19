import { limits, type Activity, type Draft, type Flow, type Note, type Settings } from '../core/types.ts'

export interface Database {
  settings: Settings
  flows: Flow[]
  notes: Note[]
  drafts: Draft[]
  activity: Activity[]
}
type Key = keyof Database

export const defaults: Database = {
  settings: { multiTab: true, fill: true, provider: 'local', port: 8787 },
  notes: [],
  drafts: [],
  flows: [
    {
      id: 'compare-quotes',
      title: 'Comparar cotações',
      prompt: 'Compare as cotações anexadas e indique o melhor custo para até 4 dias.',
      intents: ['compare'],
      updatedAt: 0,
    },
    {
      id: 'weekly-review',
      title: 'Organizar referências',
      prompt: 'Resuma os pontos principais e organize os links das páginas anexadas.',
      intents: ['summary', 'links'],
      updatedAt: 0,
    },
    {
      id: 'inspect-data',
      title: 'Revisar uma planilha',
      prompt: 'Organize os dados, calcule as métricas e destaque os campos vazios das tabelas anexadas.',
      intents: ['metrics'],
      updatedAt: 0,
    },
    {
      id: 'meeting-notes',
      title: 'Transformar reunião em checklist',
      prompt: 'Resuma as decisões e transforme os próximos passos explícitos em um checklist.',
      intents: ['summary', 'checklist'],
      updatedAt: 0,
    },
  ],
  activity: [],
}

const prefix = 'aura.v1.'
const extension = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id
const fullKey = (key: Key) => prefix + key

export async function read<K extends Key>(key: K): Promise<Database[K]> {
  const name = fullKey(key)
  let value: Database[K] | undefined
  if (extension()) {
    value = (await chrome.storage.local.get(name))[name] as Database[K] | undefined
  } else {
    const json = localStorage.getItem(name)
    if (json !== null) {
      try { value = JSON.parse(json) as Database[K] } catch { value = undefined }
    }
  }
  if (key === 'settings') return { ...defaults.settings, ...value } as Database[K]
  return Array.isArray(value) ? value : defaults[key]
}

export function subscribe<K extends Key>(key: K, fn: () => void) {
  const name = fullKey(key)
  if (extension()) {
    const callback: Parameters<typeof chrome.storage.onChanged.addListener>[0] =
      (changes, area) => { if (area === 'local' && name in changes) fn() }
    chrome.storage.onChanged.addListener(callback)
    return () => chrome.storage.onChanged.removeListener(callback)
  }
  const callback = (e: Event) => {
    if (e instanceof StorageEvent ? e.key === name : (e as CustomEvent).detail === name) fn()
  }
  window.addEventListener('storage', callback)
  window.addEventListener('aura-storage', callback)
  return () => {
    window.removeEventListener('storage', callback)
    window.removeEventListener('aura-storage', callback)
  }
}

export async function update<K extends Key>(key: K, next: (current: Database[K]) => Database[K]) {
  const name = fullKey(key)
  // The panel and full activity page share an origin. Serialize read/modify/write operations.
  return navigator.locks.request(name, async () => {
    const value = next(await read(key))
    if (extension()) {
      await chrome.storage.local.set({ [name]: value })
    } else {
      localStorage.setItem(name, JSON.stringify(value))
      window.dispatchEvent(new CustomEvent('aura-storage', { detail: name }))
    }
  })
}

export function log(event: Omit<Activity, 'id' | 'at'>) {
  return update('activity', current => [
    { ...event, id: crypto.randomUUID(), at: Date.now() }, ...current,
  ].slice(0, limits.activity))
}

export function saveDraft(draft: Draft, expectedUpdatedAt?: number) {
  return update('drafts', items => {
    const current = items.find(item => item.id === draft.id)
    if (expectedUpdatedAt !== undefined && current?.updatedAt !== expectedUpdatedAt) {
      throw new Error('Este rascunho mudou em outra aba. Salve sua edição como cópia para preservar os dois textos.')
    }
    if (!current && items.length >= limits.drafts) throw new Error('Há espaço para até 50 rascunhos. Libere espaço antes de salvar.')
    return [
      { ...draft, updatedAt: Math.max(Date.now(), (current?.updatedAt ?? 0) + 1) },
      ...items.filter(item => item.id !== draft.id),
    ]
  })
}

export async function sessionToken(value?: string): Promise<string> {
  if (!extension()) return ''
  const key = 'auraGatewayToken'
  if (value !== undefined) {
    if (value) await chrome.storage.session.set({ [key]: value })
    else await chrome.storage.session.remove(key)
    return value
  }
  const stored = (await chrome.storage.session.get(key))[key]
  return typeof stored === 'string' ? stored : ''
}
