import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const policy: Record<string, string[]> = {
  contract: [],
  io: ['contract'],
  platform: ['contract'],
  domain: ['contract'],
  theatre: ['contract', 'domain', 'platform'],
  art: ['contract', 'domain', 'theatre'],
  state: ['contract', 'domain', 'platform', 'io', 'theatre'],
  ui: ['contract', 'domain', 'platform', 'theatre', 'art'],
  views: ['contract', 'domain', 'theatre', 'art', 'state', 'ui'],
  'App.tsx': ['contract', 'domain', 'views', 'state', 'ui'],
  'main.tsx': ['App.tsx'],
}
const layers = (file: string) => file.split('/')[0]
function codeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const file = path.join(dir, d.name)
    if (d.isDirectory()) return codeFiles(file)
    if (/\.(ts|tsx)$/.test(file)) return [path.relative('src', file)]
    assert.match(file, /\.(woff2?|css|html|svg)$/)
    return []
  })
}
function references(file: string) {
  const content = readFileSync('src/' + file, 'utf8')
  const tree = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true)
  const references: string[] = []
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
        references.push(node.moduleSpecifier.text)
    }
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === 'require')
    ) {
      const name = node.arguments[0]
      assert.ok(ts.isStringLiteral(name))
      references.push(name.text)
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    )
      references.push(node.argument.literal.text)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (['contract', 'domain'].includes(layers(file)))
    assert.doesNotMatch(content, /\b(window\.|document\.|localStorage|fetch\(|WebSocket|useState\()/, file)
  if (layers(file) !== 'io')
    assert.doesNotMatch(content, /\b(fetch\(|new WebSocket|XMLHttpRequest|\/api\/v1\/nodes)/, file)
  assert.doesNotMatch(content, /komari|\/api\/clients|\/api\/rpc|@ts-ignore|@ts-nocheck|\.uuid\b/i, file)
  return references.flatMap((spec) => {
    if (!spec.startsWith('.')) {
      // The terminal emulator is an environment adapter. It is the only package below the React layers.
      if (file === 'platform/xterm.ts') {
        assert.match(spec, /^@xterm\//)
        return []
      }
      assert.ok(['state', 'ui', 'views', 'App.tsx', 'main.tsx'].includes(layers(file)), `Framework in ${file}`)
      assert.match(spec, /^(react($|[-/])|@fontsource-variable\/)/)
      return []
    }
    const ref = path.normalize(path.join(path.dirname(file), spec.split('?')[0]))
    if (/\.(css|svg|html)$/.test(ref)) {
      assert.ok(existsSync('src/' + ref))
      return []
    }
    const target = [ref, ref + '.ts', ref + '.tsx', ref + '/index.ts'].find(
      (f) => existsSync('src/' + f) && /\.tsx?$/.test(f),
    )
    assert.ok(target, `Cannot resolve ${spec} from ${file}`)
    const lower = layers(target),
      source = layers(file)
    assert.ok(source === lower || policy[source].includes(lower), `Inverted dependency: ${file} -> ${target}`)
    return [target]
  })
}
function visitGraph(
  graph: Map<string, string[]>,
  root: string,
  seen = new Set<string>(),
  parents: string[] = [],
) {
  assert.ok(!parents.includes(root), `Cycle: ${parents.concat(root).join(' -> ')}`)
  if (!seen.has(root)) {
    seen.add(root)
    for (const next of graph.get(root) ?? []) visitGraph(graph, next, seen, parents.concat(root))
  }
  return seen
}
test('M16: imports, types, reexports and lazy imports form a reachable DAG', () => {
  const files = codeFiles('src')
  const graph = new Map<string, string[]>(),
    packages = new Map<string, string[]>()
  const group = (f: string) => (f.startsWith('art/') ? path.dirname(f) : layers(f))
  for (const file of files) {
    assert.ok(Object.hasOwn(policy, layers(file)), file)
    const deps = references(file)
    graph.set(file, deps)
    const parent = group(file)
    packages.set(parent, [...(packages.get(parent) ?? []), ...deps.map(group).filter((d) => d !== parent)])
  }
  const connected = visitGraph(graph, 'main.tsx')
  assert.deepEqual(
    files.filter((f) => !connected.has(f)),
    [],
    'Orphan modules',
  )
  visitGraph(packages, 'main.tsx')
})
test('Identity, terminals and node data only meet in state/visit', () => {
  const area = (file: string) =>
    /(^|\/)(access|AccessMenu)(\/|\.)/.test(file)
      ? 'access'
      : /(^|\/)(terminal|xterm|hints|remote)(\/|\.)/i.test(file)
        ? 'terminal'
        : 'station'
  for (const file of codeFiles('src')) {
    const mine = area(file)
    for (const target of references(file)) {
      const other = area(target)
      if (mine !== 'station' && other !== 'station')
        assert.equal(other, mine, `${file} must not know ${target}`)
      if (mine !== 'station' && layers(file) !== 'views')
        assert.doesNotMatch(target, /^state\/(site|archive|history|rates|targets|visit)/, file)
    }
  }
  assert.deepEqual(
    references('state/visit.ts')
      .filter((f) => layers(f) === 'state')
      .sort(),
    ['state/access/index.ts', 'state/terminal/index.ts'],
  )
})
