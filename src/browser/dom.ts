import type { Change, FieldType, PageData, PatchResult } from '../core/types.ts'

export type BridgeRequest = { kind: 'capture'; expectedHref?: string } | { kind: 'patch'; token: string; changes: Change[] }
export type BridgeResult = { kind: 'capture'; token: string; page: PageData } |
  ({ kind: 'patch' } & PatchResult) | { kind: 'unavailable'; error: string }

// The browser serializes this function into the isolated world of the top frame.
export function pageBridge(request: BridgeRequest): BridgeResult {
  type TextField = HTMLInputElement | HTMLTextAreaElement
  type Target = { control: TextField; before: string; name: string; type: FieldType; form: HTMLFormElement | null }
  type Snapshot = { token: string; href: string; until: number; root: Element; targets: Map<string, Target> }
  const world = globalThis as typeof globalThis & { __aura_page_review__?: Snapshot }
  if (request.kind === 'capture' && request.expectedHref !== undefined && request.expectedHref !== location.href) {
    return { kind: 'unavailable', error: 'A aba mudou. Anexe a página novamente.' }
  }
  const root = document.querySelector('[data-aura-document]') ??
    document.querySelector('main, [role="main"], article') ?? document.body
  if (!root || !['http:', 'https:'].includes(location.protocol)) {
    return { kind: 'unavailable', error: 'Abra uma página HTTP ou HTTPS para ler a aba.' }
  }

  const clean = (text: string, length: number) => text.replace(/\s+/g, ' ').trim().slice(0, length)
  const excluded = 'script,style,noscript,template,svg,iframe,object,canvas,[hidden],[inert],[aria-hidden="true"],[data-aura-private]'
  const privateText = excluded + ',input,textarea,select,option,[contenteditable]:not([contenteditable="false"])'
  const sensitive = /password|passphrase|senha|credential|credencial|captcha|one[-_ ]time|(?:^|\W)otp(?:$|\W)|(?:^|\W)pin(?:$|\W)|token|secret|segredo|authenticat|autentica|login|username|security.?code|verifica(?:tion|cao)|credit.?card|cartao|card.?number|cc-|cvv|cvc|iban|bank.?account|conta.?bancaria|pix/

  function visible(element: Element) {
    if (!element.isConnected || element.closest(excluded)) return false
    const css = getComputedStyle(element)
    return css.visibility === 'visible' && css.opacity !== '0' &&
      (element.getClientRects().length > 0 || css.display === 'contents')
  }

  function descriptor(control: TextField): { name: string; type: FieldType } | null {
    if (!visible(control) || control.matches(':disabled,[readonly],[aria-disabled="true"],[aria-readonly="true"]')) return null
    if (control.form?.querySelector('input[type="password"],[autocomplete="current-password"],[autocomplete="new-password"]')) return null
    const type = control instanceof HTMLTextAreaElement ? 'textarea' : control.type
    if (type !== 'text' && type !== 'email' && type !== 'tel' && type !== 'url' && type !== 'textarea') return null
    const named = (control.getAttribute('aria-labelledby') ?? '').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim()
    const labels = [...(control.labels ?? [])].map(label => label.innerText).join(' ')
    const name = clean(named || control.getAttribute('aria-label') || labels || control.placeholder || control.name, 100)
    const metadata = [name, control.name, control.id, control.autocomplete, control.placeholder, control.getAttribute('title')]
      .join(' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    if (!name || sensitive.test(metadata)) return null
    return { name, type }
  }

  if (request.kind === 'patch') {
    const saved = world.__aura_page_review__
    const stale = 'A página ou o formulário mudou. Anexe a aba novamente e revise os campos.'
    const fail = (error: string, applied = 0): BridgeResult => ({ kind: 'patch', applied, error })
    if (!saved || saved.token !== request.token || saved.root !== root || saved.href !== location.href || saved.until < Date.now()) {
      return fail(stale)
    }

    if (!request.changes.length || request.changes.length > 12 ||
      new Set(request.changes.map(change => change.fieldId)).size !== request.changes.length) {
      return fail('Os campos enviados para revisão são inválidos.')
    }

    function stillMatches(target?: Target): target is Target {
      if (!target || !root.contains(target.control) || target.control.value !== target.before || target.form !== target.control.form) return false
      const current = descriptor(target.control)
      return current?.type === target.type && current.name === target.name
    }

    const jobs: { target: Target; value: string }[] = []
    for (const change of request.changes) {
      const target = saved.targets.get(change.fieldId)
      if (!stillMatches(target)) return fail(stale)
      const maxLength = target.control.maxLength
      const value = change.value
      if (typeof value !== 'string' || !value.trim() || value.length > 600 ||
        (maxLength >= 0 && value.length > maxLength) || (target.type !== 'textarea' && /[\r\n]/.test(value))) {
        return fail(`Revise o valor do campo “${target.name}”.`)
      }
      const copy = target.control.cloneNode() as TextField
      copy.value = value
      if (!copy.validity.valid || copy.value !== value) {
        return fail(`O campo “${target.name}” não aceita esse valor.`)
      }
      jobs.push({ target, value })
    }

    // Consume a valid review before any events. Retrying starts with a fresh read.
    delete world.__aura_page_review__
    let applied = 0
    for (const { target, value } of jobs) {
      if (saved.href !== location.href || !stillMatches(target)) return fail(stale, applied)
      const control = target.control
      const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      try {
        const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
        if (!setter) return fail('O navegador não conseguiu preencher o campo.', applied)
        setter.call(control, value)
        control.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
        control.dispatchEvent(new Event('change', { bubbles: true }))
        if (!control.isConnected || control.value !== value) return fail(`A página não manteve o valor de “${target.name}”.`, applied)
        applied++
      } catch {
        return fail('A página interrompeu o preenchimento. Revise o formulário.', applied)
      }
    }
    return { kind: 'patch', applied }
  }

  const textOf = (container: Element, cap: number, paragraphs = false) => {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
    let output = ''
    let previous: Element | null = null
    let visited = 0
    for (let node = walker.nextNode(); node && output.length < cap && visited < 16000; node = walker.nextNode()) {
      visited++
      const parent = node.parentElement
      if (!parent || parent.closest(privateText) || !visible(parent)) continue
      const value = clean(node.nodeValue ?? '', cap - output.length)
      if (!value) continue
      const block = paragraphs ? parent.closest('h1,h2,h3,h4,p,li,td,th,dt,dd,pre,blockquote,div,section') : null
      if (output) output += paragraphs && block && block !== previous ? '\n' : ' '
      output += value
      previous = block
    }
    return output.slice(0, cap)
  }

  const targets = new Map<string, Target>()
  const fields: PageData['fields'] = []
  for (const control of root.querySelectorAll<TextField>('input,textarea')) {
    const field = descriptor(control)
    if (!field) continue
    const id = `f${fields.length + 1}`
    targets.set(id, { control, before: control.value, name: field.name, type: field.type, form: control.form })
    fields.push({ id, label: field.name, type: field.type, occupied: !!control.value })
    if (fields.length >= 24) break
  }

  const headings = [...root.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].filter(visible).slice(0, 18)
    .map(element => textOf(element, 140)).filter(Boolean)
  const links: PageData['links'] = []
  const seenLinks = new Set<string>()
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!visible(anchor)) continue
    let url: URL
    try { url = new URL(anchor.href, document.baseURI) } catch { continue }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue
    const href = (url.origin + url.pathname).slice(0, 600)
    if (seenLinks.has(href)) continue
    seenLinks.add(href)
    links.push({ text: textOf(anchor, 110) || url.hostname, url: href })
    if (links.length >= 30) break
  }

  const tables: PageData['tables'] = []
  for (const table of root.querySelectorAll<HTMLTableElement>('table')) {
    if (!visible(table)) continue
    const rows: HTMLTableRowElement[] = []
    let inspected = 0
    for (const row of table.rows) {
      inspected++
      if (row.closest('table') === table && visible(row)) rows.push(row)
      if (rows.length >= 20 || inspected >= 400) break
    }
    if (!rows.length) continue
    const first = rows[0]
    const hasHead = first.parentElement?.tagName === 'THEAD' || [...first.cells].some(cell => cell.tagName === 'TH' && cell.scope !== 'row')
    const cells = (row: HTMLTableRowElement) => [...row.cells].slice(0, 8).map(cell => visible(cell) ? textOf(cell, 160) : '')
    tables.push({
      caption: table.caption ? textOf(table.caption, 120) : '',
      columns: hasHead ? cells(first) : [],
      rows: (hasHead ? rows.slice(1) : rows).slice(0, 18).map(cells),
      sampled: inspected < table.rows.length || rows.length - (hasHead ? 1 : 0) > 18,
      columnCount: rows.reduce((width, row) => Math.max(width, row.cells.length), 0),
    })
    if (tables.length >= 4) break
  }

  let selection = ''
  const picked = getSelection()
  if (picked && picked.rangeCount === 1 && !picked.isCollapsed && picked.anchorNode && picked.focusNode &&
    root.contains(picked.anchorNode) && root.contains(picked.focusNode)) {
    const ancestorNode = picked.getRangeAt(0).commonAncestorContainer
    const ancestor = ancestorNode instanceof Element ? ancestorNode : ancestorNode.parentElement
    if (ancestor && visible(ancestor) && !ancestor.closest(privateText)) {
      const walker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT)
      const range = picked.getRangeAt(0)
      const parts: string[] = []
      let chars = 0
      let visited = 0
      const first = ancestorNode.nodeType === Node.TEXT_NODE ? ancestorNode : walker.nextNode()
      for (let node = first; node && chars < 2500 && visited < 16000; node = walker.nextNode()) {
        visited++
        if (!range.intersectsNode(node) || !node.parentElement || node.parentElement.closest(privateText) || !visible(node.parentElement)) continue
        const start = range.startContainer === node ? range.startOffset : 0
        const end = range.endContainer === node ? range.endOffset : undefined
        const part = clean((node.nodeValue ?? '').slice(start, end), 2500 - chars)
        if (part) {
          parts.push(part)
          chars += part.length + 1
        }
        if (ancestorNode.nodeType === Node.TEXT_NODE) break
      }
      selection = parts.join(' ').slice(0, 2500)
    }
  }

  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("")
  world.__aura_page_review__ = { token, href: location.href, until: Date.now() + 10 * 60 * 1000, root, targets }
  return {
    kind: 'capture',
    token,
    page: {
      title: clean(root.getAttribute('data-aura-title') || document.title || headings[0] || location.hostname, 150),
      origin: location.origin,
      text: textOf(root, 7000, true),
      selection,
      headings,
      links,
      tables,
      fields,
    },
  }
}
