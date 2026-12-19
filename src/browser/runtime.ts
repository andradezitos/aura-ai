import { httpUrl, type Capture, type Change, type PatchResult } from '../core/types.ts'
import { pageBridge, type BridgeRequest, type BridgeResult } from './dom.ts'

export interface TabChoice {
  id: number
  title: string
  url: string
  active: boolean
}

export interface BrowserPort {
  kind: 'extension' | 'demo'
  captureActive(): Promise<Capture>
  listTabs(): Promise<TabChoice[]>
  captureTab(tab: TabChoice): Promise<Capture>
  apply(capture: Capture, changes: Change[]): Promise<PatchResult>
  showActivity?(): Promise<void>
  forgetSites?(): Promise<number>
  connectModel?(): Promise<boolean>
  extensionId?: string
}

function unpack(result: BridgeResult | undefined, tabId: number, documentId: string): Capture {
  if (result?.kind !== 'capture') {
    throw new Error(result?.kind === 'unavailable' ? result.error : 'A Aura não conseguiu ler a página.')
  }
  return { tabId, documentId, token: result.token, page: result.page }
}

export function extensionPort(): BrowserPort {
  const loopback = 'http://127.0.0.1/' + '*'
  const needsAccess = 'Abra uma página comum e clique no ícone da Aura naquela aba para liberar a leitura.'
  const getActive = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]

  async function capture(tabId: number, expectedHref: string) {
    // The tab can navigate between the browser lookup and injection. Verify the
    // URL in the document that yields the page, without including it in the capture.
    const request: BridgeRequest = { kind: 'capture', expectedHref }
    let read: chrome.scripting.InjectionResult<BridgeResult | undefined> | undefined
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId }, func: pageBridge, args: [request] satisfies [BridgeRequest],
      })
      read = results[0]
    } catch {
      throw new Error(needsAccess)
    }
    if (!read?.documentId) throw new Error('A aba mudou. Anexe a página novamente.')
    return unpack(read.result, tabId, read.documentId)
  }

  return {
    kind: 'extension',
    extensionId: chrome.runtime.id,
    async captureActive() {
      const tab = await getActive()
      if (tab?.id === undefined) throw new Error('Não encontrei uma aba ativa.')
      // activeTab exposes the URL after the user invokes Aura on this tab. If
      // unavailable, don't read an unidentified page or ask for broad access.
      if (!tab.url) throw new Error(needsAccess)
      return capture(tab.id, tab.url)
    },
    async listTabs() {
      const allowed = await chrome.permissions.request({ permissions: ['tabs'] })
      if (!allowed) throw new Error('Autorize a listagem de abas para anexar outra página.')
      const tabs = await chrome.tabs.query({ currentWindow: true })
      return tabs.filter((tab): tab is chrome.tabs.Tab & { id: number; url: string } =>
        tab.id !== undefined && !!tab.url && !!httpUrl(tab.url),
      ).map(tab => ({ id: tab.id, title: tab.title || 'Página sem título', url: tab.url, active: tab.active }))
    },
    async captureTab(tab) {
      const url = httpUrl(tab.url)
      if (!url) throw new Error('Essa aba não aceita leitura.')
      const allowed = await chrome.permissions.request({ origins: [url.protocol + '//' + url.hostname + '/' + '*'] })
      if (!allowed) throw new Error('Acesso a este site foi recusado.')
      const current = await chrome.tabs.get(tab.id)
      if (current.url !== tab.url) throw new Error('A aba mudou. Abra a lista novamente.')
      const read = await capture(tab.id, tab.url)
      if (read.page.origin !== url.origin) throw new Error('O site da aba mudou durante a leitura.')
      return read
    },
    async apply(context, changes) {
      const tab = await getActive()
      if (tab?.id !== context.tabId) {
        return { applied: 0, error: 'Volte para a aba do formulário e revise a proposta novamente.' }
      }
      try {
        const [patch] = await chrome.scripting.executeScript({
          target: { tabId: context.tabId, documentIds: [context.documentId] },
          func: pageBridge,
          args: [{ kind: 'patch', token: context.token, changes }] satisfies [BridgeRequest],
        })
        if (patch?.result?.kind === 'patch') return patch.result
      } catch {
        return { applied: 0, error: 'A aba mudou ou perdeu acesso. Anexe a página novamente.' }
      }
      return { applied: 0, error: 'Não foi possível aplicar a proposta nesta página.' }
    },
    async showActivity() {
      await chrome.tabs.create({ url: chrome.runtime.getURL('panel.html?view=activity') })
    },
    async forgetSites() {
      const grants = await chrome.permissions.getAll()
      const origins = grants.origins ?? []
      const revokeTabs = grants.permissions?.includes('tabs') ?? false
      if (!origins.length && !revokeTabs) return 0
      const removed = await chrome.permissions.remove({
        ...(origins.length ? { origins } : {}),
        ...(revokeTabs ? { permissions: ['tabs'] } : {}),
      })
      if (!removed) throw new Error('Não foi possível revogar todas as permissões opcionais. Tente novamente.')
      return origins.length
    },
    connectModel() {
      return chrome.permissions.request({ origins: [loopback] })
    },
  }
}

export function demoPort(): BrowserPort {
  const getDemoPage = () => document.querySelector<HTMLElement>('[data-aura-document]')
  const active = () => Number(getDemoPage()?.dataset.demoTab ?? 1)
  const read = () => unpack(pageBridge({ kind: 'capture' }), active(), 'demo-' + active())

  return {
    kind: 'demo',
    async captureActive() { return read() },
    async listTabs() {
      const page = getDemoPage()
      return [{ id: active(), title: page?.dataset.auraTitle ?? 'Demonstração', url: location.href, active: true }]
    },
    async captureTab() { return read() },
    async apply(context, changes) {
      if (context.tabId !== active()) return { applied: 0, error: 'Volte ao cadastro fictício e anexe a página novamente.' }
      const result = pageBridge({ kind: 'patch', token: context.token, changes })
      return result.kind === 'patch' ? result : { applied: 0, error: 'Abra o cadastro fictício para preencher.' }
    },
  }
}
