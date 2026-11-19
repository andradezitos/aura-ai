import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { defaults, read, subscribe, type Database } from '../browser/storage.ts'

export function useStored<K extends keyof Database>(key: K) {
  const [value, set] = useState(defaults[key])
  useEffect(() => {
    let active = true
    let revision = 0
    const sync = () => {
      const current = ++revision
      read(key).then(data => { if (active && current === revision) set(data) }).catch(console.error)
    }
    const off = subscribe(key, sync)
    sync()
    return () => { active = false; off() }
  }, [key])
  return value
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string }

export function IconButton({ label, className = '', children, ...props }: IconProps) {
  return <button type="button" className={'icon-button ' + className} aria-label={label} title={label} {...props}>{children}</button>
}

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog className="dialog" ref={ref} aria-labelledby={heading} onCancel={e => { e.preventDefault(); onClose() }}>
    <div className="dialog-heading">
      <h2 id={heading}>{title}</h2>
      <IconButton label="Fechar" onClick={onClose}><X size={18} /></IconButton>
    </div>
    {children}
  </dialog>
}

export function Empty({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return <div className="empty">
    <span className="empty-icon" aria-hidden="true">{icon}</span>
    <h3>{title}</h3><p>{text}</p>{children}
  </div>
}

export const date = (at: number) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(at)
export const readable = (error: unknown) => error instanceof Error ? error.message : 'A operação falhou. Tente novamente.'

export function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function speakLocally(text: string) {
  if (!('speechSynthesis' in window)) throw new Error('A leitura em voz alta está indisponível neste navegador.')
  const voices = speechSynthesis.getVoices().filter(voice => voice.localService)
  const voice = voices.find(voice => /^pt[-_]/i.test(voice.lang))
  if (!voice) throw new Error('Instale uma voz em português nas configurações do sistema para ouvir o resultado.')
  speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text.slice(0, 3500))
  utterance.lang = voice.lang
  utterance.voice = voice
  speechSynthesis.speak(utterance)
}
