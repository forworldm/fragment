import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as Vue from 'vue'

const SRC = path.resolve(import.meta.dirname, '../src')

/** Load the shipped script setup and template together; only explicit child/IO modules are replaced. */
export async function loadSfc(file, overrides = {}) {
  const absolute = path.join(SRC, file)
  const descriptor = parse(fs.readFileSync(absolute, 'utf8')).descriptor
  const compiled = compileScript(descriptor, {
    id: file,
    inlineTemplate: true,
    templateOptions: { compilerOptions: { hoistStatic: false } },
  }).content
  const javascript = ts.transpileModule(compiled, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const modules = { vue: Vue }
  for (const [, specifier] of javascript.matchAll(/require\("([^"]+)"\)/g)) {
    if (specifier in modules) continue
    if (specifier in overrides) modules[specifier] = overrides[specifier]
    else if (specifier.endsWith('.vue')) {
      const target = specifier.startsWith('@/') ? specifier.slice(2) : path.join(path.dirname(file), specifier)
      modules[specifier] = { default: await loadSfc(target, overrides) }
    }
    else {
      const target = specifier.startsWith('@/')
        ? path.join(SRC, `${specifier.slice(2)}.ts`)
        : path.resolve(path.dirname(absolute), specifier)
      modules[specifier] = await import(pathToFileURL(target).href)
    }
  }
  const exports = {}
  new Function('require', 'exports', javascript)((specifier) => {
    if (!(specifier in modules)) throw new Error(`Unexpected import ${specifier} in ${file}`)
    return modules[specifier]
  }, exports)
  return exports.default
}

/** Vue host with no DOM; records actual template output and component lifetimes. */
export function makeHost() {
  const node = (type, text = '') => ({ type, text, children: [], props: {}, parent: null })
  const renderer = Vue.createRenderer({
    createElement: type => node(type), createText: text => node('text', text), createComment: text => node('comment', text),
    setText: (el, text) => { el.text = text },
    setElementText: (el, text) => { el.text = text; el.children = [] },
    patchProp: (el, key, _old, value) => {
      if (value === null || value === undefined) delete el.props[key]
      else el.props[key] = value
    },
    parentNode: el => el.parent,
    nextSibling: el => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
    insert(el, parent, anchor = null) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
      el.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index < 0) parent.children.push(el)
      else parent.children.splice(index, 0, el)
    },
    remove(el) {
      if (el.parent) el.parent.children.splice(el.parent.children.indexOf(el), 1)
      el.parent = null
    },
  })
  const root = node('root')
  const walk = (start = root) => {
    const out = []
    const visit = (el) => { out.push(el); el.children.forEach(visit) }
    visit(start)
    return out
  }
  const hasClass = (el, cls) => String(el.props.class ?? '').split(/\s+/).includes(cls)
  return { renderer, root, walk, all: walk, hasClass }
}
