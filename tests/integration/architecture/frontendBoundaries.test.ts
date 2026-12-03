import { readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'
import { expect, it } from 'vitest'

const src = fileURLToPath(new URL('../../../src', import.meta.url))

function importsOf(file: string): string[] {
  const content = readFileSync(file, 'utf8')
  const vue = file.endsWith('.vue') ? parse(content).descriptor : undefined
  const source = vue ? [vue.script?.content, vue.scriptSetup?.content].join('\n') : content
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const imports: string[] = []
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [target] = node.arguments
      if (target && ts.isStringLiteralLike(target)) imports.push(target.text)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push(node.argument.literal.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return imports
}

it('keeps frontend layers independent and acyclic', () => {
  const files = new Set(readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) =>
    /\.(ts|vue)$/.test(file) && !file.endsWith('.d.ts')))
  const graph = new Map<string, string[]>()
  const errors: string[] = []

  for (const file of files) {
    const [layer, module] = file.split(sep)
    const edges: string[] = []
    graph.set(file, edges)
    for (const specifier of importsOf(resolve(src, file))) {
      const absolute = specifier.startsWith('@/')
        ? resolve(src, specifier.slice(2))
        : specifier.startsWith('.') ? resolve(src, dirname(file), specifier) : undefined
      const target = absolute && relative(src, absolute)
      const [targetLayer, targetModule] = target?.split(sep) ?? []
      const dependency = target && [target, target + '.ts', target + '.vue', [target, 'index.ts'].join(sep)]
        .find((path) => files.has(path))

      if (dependency) edges.push(dependency)
      const invalid = targetLayer === '..'
        || (layer === 'domain' && targetLayer !== 'domain')
        || (['platform', 'shared'].includes(layer) && ['app', 'modules', 'domain'].includes(targetLayer))
        || (layer === 'modules' && (targetLayer === 'app' || (targetLayer === 'modules' && module !== targetModule)))
        || (targetLayer === 'modules' && layer !== 'modules'
          && dependency !== ['modules', targetModule, 'index.ts'].join(sep))
      if (invalid) errors.push(`${file} → ${specifier}`)
    }
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  function visit(file: string) {
    if (visiting.has(file)) {
      errors.push(`Cycle: ${[...visiting, file].join(' → ')}`)
      return
    }
    if (visited.has(file)) return
    visiting.add(file)
    graph.get(file)?.forEach(visit)
    visiting.delete(file)
    visited.add(file)
  }
  files.forEach(visit)
  expect(errors).toEqual([])
})
