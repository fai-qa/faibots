import { join } from 'node:path'
import bundled from '@shared/marketplace-catalog.json'
import { openStore } from '../../src/main/store'
import { fakeBus } from '../../src/main/store/test-helpers'
import { createSkillService } from '../../src/main/skills/skills'
import { createMemoryService } from '../../src/main/memory/memory'
import { createRecipeService } from '../../src/main/recipes/recipes'

const homeDir = process.argv[2]!
const store = openStore(join(homeDir, 'test.db'), { homeDir })
const skills = createSkillService({ store, homeDir, dataDir: homeDir, bus: fakeBus() })
const recipes = createRecipeService({ store, skills, memory: createMemoryService(store.db), mcp: { list: () => [] } })
store.bots.create({ name: 'Keep this bot', isPrimary: false })
const save = skills.save.bind(skills)
skills.save = input => {
  save(input)
  // Simulate a hard process exit after writing the private file and before commit.
  process.kill(process.pid, 'SIGKILL')
  throw new Error('Forced exit failed')
}
recipes.importRecipe(bundled.entries.find(entry => entry.recipe.skills.length)!.recipe, { connectorNames: [] })
throw new Error('No private skill was written')
