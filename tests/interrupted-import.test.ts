import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { build } from 'vite'
import bundled from '@shared/marketplace-catalog.json'
import { openStore } from '../src/main/store'
import { fakeBus } from '../src/main/store/test-helpers'
import { createSkillService } from '../src/main/skills/skills'
import { createMemoryService } from '../src/main/memory/memory'
import { createRecipeService } from '../src/main/recipes/recipes'

it('survives a forced exit during import without a partial bot or discoverable private instructions', async () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'faibots-import-'))
  try {
    await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@shared': resolve('src/shared') } },
      ssr: { noExternal: true }, build: { ssr: resolve('tests/fixtures/interrupted-import.ts'), target: 'node24',
        outDir: homeDir, emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'import.mjs' } } } })
    const result = spawnSync(process.execPath, [join(homeDir, 'import.mjs'), homeDir],
      { windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL', encoding: 'utf8' })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).not.toBe(0)
    expect(result.stderr).not.toMatch(/Error:/)
    const leftovers = readdirSync(join(homeDir, 'bot-skills'), { recursive: true, encoding: 'utf8' })
    expect(leftovers.some(file => /SKILL\.md$/i.test(file))).toBe(true)

    const store = openStore(join(homeDir, 'test.db'), { homeDir })
    try {
      expect(store.bots.list().map(bot => bot.name)).toEqual(['Keep this bot'])
      expect(store.settings.get().marketplaceOrigins).toBeUndefined()
      expect(store.db.prepare('pragma integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
      expect(store.db.prepare('pragma foreign_key_check').all()).toEqual([])
      const skills = createSkillService({ store, homeDir, dataDir: homeDir, bus: fakeBus() })
      expect(skills.list()).toEqual([])
      expect(skills.rescan()).toEqual([])
      const recipes = createRecipeService({ store, skills, memory: createMemoryService(store.db), mcp: { list: () => [] } })
      const entry = bundled.entries.find(item => item.recipe.skills.length)!
      const bot = recipes.importRecipe(entry.recipe, { connectorNames: [] })
      expect(skills.rescan().map(s => s.ownerBotId)).toEqual(entry.recipe.skills.map(() => bot.id))
      expect(store.settings.get().marketplaceOrigins?.[bot.id]?.id).toBe(entry.id)
    } finally { store.close() }
  } finally { rmSync(homeDir, { recursive: true, force: true, maxRetries: 5 }) }
}, 45_000)
