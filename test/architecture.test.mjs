import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'src')

/** Strict allowed-dependency matrix (matches ARCHITECTURE.md Section 3). */
const ALLOWED = {
  types: [],
  config: ['types'],
  utils: ['config'],
  domain: ['types', 'config'],
  platform: ['types', 'config'],
  controllers: ['types', 'config', 'utils', 'domain', 'services'],
  services: ['types', 'config'],
  chart: ['config', 'utils'],
  presentation: ['types', 'config', 'utils', 'domain', 'chart'],
  stores: ['types', 'config', 'domain', 'platform', 'services', 'presentation', 'controllers'],
  composables: ['types', 'config', 'utils', 'domain', 'platform', 'services', 'presentation', 'stores'],
  'components/pixel': ['config', 'utils', 'platform', 'chart'],
  'components/world': [],
  'components/chart': ['types', 'config', 'utils', 'domain', 'platform', 'chart', 'presentation'],
  'components/common': ['types', 'config', 'utils', 'domain', 'presentation'],
  'components/home': ['types', 'config', 'utils', 'domain', 'platform', 'chart', 'presentation', 'components/pixel', 'components/chart', 'components/common'],
  'components/detail': ['types', 'config', 'utils', 'domain', 'chart', 'presentation', 'components/pixel', 'components/common'],
  'components/history': ['types', 'config', 'utils', 'domain', 'chart', 'presentation', 'components/chart'],
  'components/layout': ['types', 'config', 'utils', 'platform', 'presentation', 'components/pixel'],
  'components/ssh': ['types', 'config', 'utils', 'platform', 'presentation', 'components/pixel'],
  views: ['types', 'config', 'utils', 'domain', 'presentation', 'stores', 'composables', 'components/pixel', 'components/chart', 'components/common', 'components/home', 'components/detail', 'components/history', 'components/ssh'],
  app: ['types', 'config', 'domain', 'platform', 'presentation', 'stores', 'components/world', 'components/layout', 'views'],
  'main.ts': ['app'],
}

const PURE_NO_FRAMEWORK = new Set(['types', 'config', 'utils', 'domain', 'platform', 'services', 'chart', 'presentation', 'controllers'])
const FRAMEWORK_PKGS = new Set(['vue', 'pinia', 'vue-router'])

function walk(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (/\.(ts|vue)$/.test(entry.name)) out.push(full)
  }
  return out.sort()
}

function moduleOf(rel) {
  if (rel === 'main.ts') return 'main.ts'
  const parts = rel.split('/')
  if (parts[0] === 'components') return `components/${parts[1]}`
  return parts[0]
}

function extractScripts(rel, content) {
  if (!rel.endsWith('.vue')) return [content]
  const blocks = []
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/g
  let m
  while ((m = re.exec(content))) blocks.push(m[1])
  return blocks
}

function parseImports(code, fileName) {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const specs = []
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specs.push(node.moduleSpecifier.text)
    }
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      specs.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return specs
}

function resolveInternal(fromRel, spec) {
  let raw = null
  if (spec.startsWith('@/')) raw = spec.slice(2)
  else if (spec.startsWith('.')) raw = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec))
  if (!raw) return null
  if (raw.startsWith('assets/') || raw.startsWith('styles/') || raw.endsWith('.css')) return null
  const candidates = [raw, `${raw}.ts`, `${raw}.vue`, `${raw}/index.ts`]
  for (const c of candidates) {
    if (fs.existsSync(path.join(SRC, c))) return c
  }
  throw new Error(`Unresolved internal import "${spec}" from src/${fromRel}`)
}

function findCycles(graph) {
  const state = new Map() // 1 = visiting, 2 = done
  const stack = []
  const cycles = []
  const dfs = (u) => {
    state.set(u, 1)
    stack.push(u)
    for (const v of graph.get(u) ?? []) {
      const st = state.get(v)
      if (st === 1) {
        const idx = stack.indexOf(v)
        cycles.push([...stack.slice(idx), v].join(' -> '))
      }
      else if (!st) {
        dfs(v)
      }
    }
    stack.pop()
    state.set(u, 2)
  }
  for (const node of graph.keys()) {
    if (!state.get(node)) dfs(node)
  }
  return cycles
}

test('Architecture: strict module dependency graph, zero cycles, and pure-layer isolation', () => {
  const files = walk(SRC)
  const fileGraph = new Map()
  const modGraph = new Map()
  const violations = []

  for (const full of files) {
    const rel = path.relative(SRC, full).split(path.sep).join('/')
    const mod = moduleOf(rel)
    assert.ok(Object.hasOwn(ALLOWED, mod), `Unexpected module location: src/${rel} (mapped to "${mod}")`)

    const content = fs.readFileSync(full, 'utf8')
    const lineCount = content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
    if (lineCount > 460) {
      violations.push(`File too large (${lineCount} LOC > 460): src/${rel}`)
    }

    const scripts = extractScripts(rel, content)
    const deps = new Set()
    fileGraph.set(rel, deps)
    if (!modGraph.has(mod)) modGraph.set(mod, new Set())

    for (const script of scripts) {
      for (const spec of parseImports(script, rel)) {
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
        if (PURE_NO_FRAMEWORK.has(mod) && FRAMEWORK_PKGS.has(pkg)) {
          violations.push(`Pure layer "${mod}" (src/${rel}) must not import framework "${spec}"`)
        }
        const target = resolveInternal(rel, spec)
        if (!target) continue
        const auth = /^(controllers\/auth|stores\/auth|services\/auth|config\/auth|types\/auth|presentation\/auth|components\/layout\/AuthMenu)/
        const ssh = /^(controllers\/ssh|stores\/ssh|services\/ssh|domain\/ssh|config\/ssh|types\/ssh|presentation\/ssh|components\/ssh|views\/SshDock)/
        if ((auth.test(rel) && ssh.test(target)) || (ssh.test(rel) && auth.test(target))) {
          violations.push('Auth/SSH coordination belongs in app/session.ts: ' + rel + ' -> ' + target)
        }
        deps.add(target)
        const targetMod = moduleOf(target)
        if (targetMod !== mod) {
          modGraph.get(mod).add(targetMod)
          if (!ALLOWED[mod].includes(targetMod)) {
            violations.push(`Forbidden dependency: src/${rel} (${mod}) -> src/${target} (${targetMod})`)
          }
        }
      }
    }

    // AST-level purity checks (ignores comments/JSDoc).
    if (mod === 'domain' || mod === 'services') {
      const sf = ts.createSourceFile(rel, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
      const forbiddenGlobals = new Set(['window', 'document', 'localStorage', 'fetch', 'WebSocket', 'matchMedia'])
      const checkNode = (node) => {
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          if (/[\u4e00-\u9fff]/.test(node.text)) {
            violations.push(`UI copy (CJK) leaked into ${mod}: src/${rel} ("${node.text}")`)
          }
          if (mod === 'domain' && node.text.includes('var(--')) {
            violations.push(`CSS variable leaked into domain: src/${rel} ("${node.text}")`)
          }
        }
        if (mod === 'domain' && ts.isIdentifier(node) && forbiddenGlobals.has(node.text)) {
          const parent = node.parent
          const isPropName = (ts.isPropertyAccessExpression(parent) && parent.name === node)
            || (ts.isPropertyAssignment(parent) && parent.name === node)
            || (ts.isPropertySignature(parent) && parent.name === node)
          if (!isPropName) {
            violations.push(`Browser global "${node.text}" leaked into domain: src/${rel}`)
          }
        }
        ts.forEachChild(node, checkNode)
      }
      checkNode(sf)
    }
  }

  // Legacy grab-bag directories must be gone.
  assert.equal(fs.existsSync(path.join(SRC, 'api')), false, 'Legacy src/api must be removed')
  assert.equal(fs.existsSync(path.join(SRC, 'lib')), false, 'Legacy src/lib must be removed')

  assert.deepEqual(violations, [], `Architecture violations:\n${violations.join('\n')}`)
  assert.deepEqual(findCycles(fileGraph), [], 'File-level circular dependencies detected')
  assert.deepEqual(findCycles(modGraph), [], 'Module-level circular dependencies detected')
})
