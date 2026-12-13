// Build both CPU paths from one SHA-256 checked upstream tree. No toolchain is
// installed by this script, and only the two executables and notice are shipped.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkRuntime } from '../native/whisper/smoke.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the Windows voice runtime with x64 Node on Windows.')
}

const source = fileURLToPath(new URL('../native/whisper/', import.meta.url))
const cache = fileURLToPath(new URL('../node_modules/.cache/faibots-whisper/', import.meta.url))
const runtime = join(cache, 'runtime')
const vswhere = join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe')
const [vs] = JSON.parse(execFileSync(vswhere, [
  '-latest', '-products', '*', '-version', '[17.0,19.0)', '-requires',
  'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-format', 'json', '-utf8'
], { encoding: 'utf8' }).trim())
if (!vs) throw new Error('Use Visual Studio 2022 or 2026 with Desktop development with C++ and the Windows SDK.')
const generator = vs.installationVersion.startsWith('18.') ? 'Visual Studio 18 2026' : 'Visual Studio 17 2022'
const bundled = join(vs.installationPath, 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe')
const cmake = (...args) => execFileSync(existsSync(bundled) ? bundled : 'cmake.exe', args, { stdio: 'inherit' })

const upstream = join(cache, 'b/_deps/upstream-src')
for (const accelerated of [false, true]) {
  const dir = join(cache, accelerated ? 'o' : 'b')
  const options = accelerated
    ? ['-DFAIBOTS_AVX2=ON', '-DFETCHCONTENT_SOURCE_DIR_UPSTREAM=' + upstream]
    : ['-DFAIBOTS_AVX2=OFF']
  cmake('-S', source, '-B', dir, '-G', generator, '-A', 'x64', ...options)
  cmake('--build', dir, '--config', 'Release', '--target', 'faibots-whisper', '--parallel', '4')
  cmake('--install', dir, '--config', 'Release', '--prefix', runtime, '--component', 'voice')

  const exe = join(runtime, accelerated ? 'faibots-whisper-avx2.exe' : 'faibots-whisper.exe')
  const linker = readFileSync(join(dir, 'CMakeCache.txt'), 'utf8').match(/^CMAKE_LINKER:FILEPATH=(.+)$/m)?.[1]
  if (!linker) throw new Error('Could not locate the MSVC linker used by CMake.')
  const dumpbin = join(dirname(linker), 'dumpbin.exe')
  const deps = execFileSync(dumpbin, ['/nologo', '/dependents', exe], { encoding: 'utf8' })
  const names = Array.from(deps.matchAll(/^\s*([\w.-]+\.dll)\s*$/gim), entry => entry[1].toLowerCase())
  if (!names.includes('kernel32.dll') || names.some(name => !['kernel32.dll', 'advapi32.dll'].includes(name))) {
    throw new Error('Unexpected Windows voice dependencies.\n' + deps)
  }
}
checkRuntime(runtime, upstream)
