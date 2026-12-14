import { useState, useSyncExternalStore } from 'react'
import { personalDictionary } from '../../spelling/dictionary'
import { wordKey } from '../../spelling/words'
import { SettingRow, Toggle } from '../ui/Toggle'
import { TextInput } from '../ui/Field'

export function SpellingSettings() {
  const { enabled, words } = useSyncExternalStore(personalDictionary.subscribe, personalDictionary.get)
  const [search, setSearch] = useState('')
  const matches = words.filter(word => wordKey(word).includes(wordKey(search.trim())))
  return (
    <section aria-label="Spelling" className="rounded-xl border border-line-soft px-4">
      <SettingRow title="Check spelling" description="Check English and Arabic on this device. Right-click an underlined word to correct it or choose Learn Spelling.">
        <Toggle label="Check spelling" checked={enabled} onChange={personalDictionary.enable} />
      </SettingRow>
      <details className="border-t border-line-soft py-3 text-ui">
        <summary className="cursor-pointer">Personal dictionary ({words.length})</summary>
        {words.length > 0 && <div className="mt-3">
          <TextInput type="search" aria-label="Search learned words" placeholder="Search learned words" value={search} onChange={e => setSearch(e.target.value)} />
          <ul className="scroll-y max-h-52 divide-y divide-line-soft">
            {matches.map(word => (
              <li key={word} className="flex items-center justify-between gap-3 py-2">
                <bdi className="break-all">{word}</bdi>
                <button className="rounded-control px-2 py-1 text-fg-2 hover:bg-hover" aria-label={`Remove ${word} from dictionary`}
                  onClick={() => personalDictionary.change(word, false)}>Remove</button>
              </li>
            ))}
          </ul>
        </div>}
        {!matches.length && <p className="mt-2 text-fg-3">{words.length ? 'No matching words.' : 'Words you teach faibots will appear here.'}</p>}
      </details>
    </section>
  )
}
