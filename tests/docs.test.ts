// The guides against the repository: links, named files and npm scripts that no longer exist.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'

const read = (file: string) => readFileSync(file, 'utf8')
const docs = ['README.md', 'CLAUDE.md', 'AGENTS.md', ...readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)]
/** Fetched or generated, so not in a fresh copy, or in the datamine that docs/GEAR.md cites. */
const LOCAL = /^(data\/raw|data\/proto|data\/custom|data\/normalized\/pair-forms\.json|dist|exports|node_modules)(\/|$)/
const problems = (check: (file: string, text: string) => string[]) => docs.flatMap((file) => check(file, read(file)).map((p) => `${file}: ${p}`))

test('links between the guides lead somewhere', () => {
  assert.deepEqual(problems((file, text) => [...text.matchAll(/\]\((?!https?:|#)([^)\s#]+)[^)]*\)/g)].map((m) => m[1]!).filter((to) => !existsSync(join(dirname(file), to)))), [])
})

test('files named in the guides exist', () => {
  assert.deepEqual(problems((_, text) => [...text.matchAll(/`((?:src|tests|scripts|docs|config|data)\/[\w./-]+)`/g)].map((m) => m[1]!).filter((name) => !LOCAL.test(name) && !existsSync(name))), [])
})

test('npm scripts named in the guides exist here or in GVGPlanner', () => {
  const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  const planner = new Set(['agent', 'battleplanner:update', 'battle:data'])
  assert.deepEqual(problems((_, text) => [...text.matchAll(/npm(?:\.cmd)? run ([a-z][\w:-]*)/g)].map((m) => m[1]!).filter((name) => !scripts[name] && !planner.has(name))), [])
})

test('the README lists every guide', () => {
  const readme = read('README.md')
  assert.deepEqual(docs.filter((d) => d.startsWith('docs/') && !readme.includes(`(${d})`)), [])
})
