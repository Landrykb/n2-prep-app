import { useState, lazy, Suspense } from 'react'
import { MessageCircle, X } from 'lucide-react'
import { useLanguage } from '../hooks/useLanguage.js'
import { Skel } from './Skeleton.jsx'
import Mascot from './Mascot.jsx'

// Only pull the tutor bundle once the user actually opens the chat.
const AiTutor = lazy(() => import('./AiTutor.jsx'))

export default function ChatBubble({ context }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label={t('shell.tutor.openLabel')}
        className="fixed z-40 flex items-center gap-2 px-4 py-3 rounded-full bg-[#FF6B57] hover:bg-[#FF7F6E] text-white font-medium shadow-lg shadow-[#FF6B57]/30 transition hover:-translate-y-1 right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:right-6 lg:bottom-6"
      >
        <Mascot agent="koe" size={20} showName={false} motion="none" />
        <span className="hidden sm:inline text-sm">{t('shell.tutor.ask')}</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-40" onClick={() => setOpen(false)}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 h-[85vh] max-h-[720px] rounded-t-3xl sm:rounded-none sm:inset-y-0 sm:right-0 sm:left-auto sm:w-[min(480px,100vw)] sm:h-auto sm:max-h-none bg-bun-900/95 sm:bg-bun-900 border-t sm:border-t-0 sm:border-l border-bun-600/30 flex flex-col pb-[env(safe-area-inset-bottom)]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-bun-600/30 bg-bun-800/50">
              <div className="flex items-center gap-2 text-[#FFA08D]">
                <MessageCircle size={18} />
                <span className="font-bold text-sm">{t('shell.tutor.title')}</span>
                <span className="text-xs text-slate-400">· {context || 'general'}</span>
              </div>
              <button onClick={() => setOpen(false)} aria-label={t('shell.tutor.closeLabel')} className="p-2 rounded-lg bg-bun-700 text-slate-300 hover:text-white">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden p-4">
              <Suspense fallback={<div role="status" className="space-y-3 pt-1"><span className="sr-only">{t('shell.tutor.loading')}</span><Skel className="h-16 w-3/4 rounded-2xl" /><Skel className="h-16 w-2/3 rounded-2xl ml-auto" /><Skel className="h-16 w-3/4 rounded-2xl" /></div>}>
                <AiTutor context={context} compact onNavigate={() => setOpen(false)} />
              </Suspense>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
