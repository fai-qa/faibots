// Build both CPU paths from one SHA-256 checked upstream tree. No toolchain is
// installed by this script, and only the two executables and notice are shipped.
import { checkDependencies, cmake, generator } from './windows-cmake.mjs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkRuntime } from '../native/whisper/smoke.mjs'

const source = fileURLToPath(new URL('../native/whisper/', import.meta.url))
const cache = fileURLToPath(new URL('../node_modules/.cache/faibots-whisper/', import.meta.url))
const runtime = join(cache, 'runtime')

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
  checkDependencies(dir, exe)
}
checkRuntime(runtime, upstream)
