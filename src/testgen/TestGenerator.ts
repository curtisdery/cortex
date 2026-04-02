import { existsSync } from 'fs'
import { dirname, join, relative } from 'path'
import type { GeneratedTest, GraphNode, KnowledgeGraph, TestCandidate } from '../types.js'
import { getNeighbors } from '../graph/traversal.js'
import { buildTestGenerationPrompt } from '../prompts/testGeneration.js'

/**
 * Generates test code for a given candidate using graph context.
 *
 * The generator:
 * 1. Gathers context from the graph (signature, call sites, types)
 * 2. Detects the test framework from project config
 * 3. Builds a prompt with all context
 * 4. Returns the generated test content and target file path
 */

export type TestFramework = 'jest' | 'vitest' | 'pytest' | 'node:test'

/**
 * Generate a test for a single candidate.
 * Returns the test content and metadata — does NOT write to disk.
 */
export function generateTestForCandidate(
	graph: KnowledgeGraph,
	candidate: TestCandidate,
	projectRoot: string,
	framework: TestFramework,
): GeneratedTest {
	const node = candidate.node

	// Gather context from graph
	const context = gatherTestContext(graph, node)

	// Determine test file path
	const testFilePath = resolveTestFilePath(node.filePath, framework)

	// Build the test content using templates + graph context
	const content = buildTestContent(node, context, framework, projectRoot)

	return {
		targetNodeId: node.id,
		filePath: testFilePath,
		content,
		framework,
		status: 'generated',
		iterations: 0,
	}
}

/**
 * Generate tests for multiple candidates.
 */
export function generateTests(
	graph: KnowledgeGraph,
	candidates: TestCandidate[],
	projectRoot: string,
	framework: TestFramework,
): GeneratedTest[] {
	return candidates.map((c) =>
		generateTestForCandidate(graph, c, projectRoot, framework),
	)
}

// ─── Context Gathering ──────────────────────────────────────────

type TestContext = {
	signature?: string
	callSiteExamples: string[]
	dependencies: string[]
	types: string[]
	isAsync: boolean
}

function gatherTestContext(
	graph: KnowledgeGraph,
	node: GraphNode,
): TestContext {
	// Get call sites (how other code uses this function)
	const callers = getNeighbors(graph, node.id, 'incoming', ['calls'])
	const callSiteExamples = callers.slice(0, 5).map((c) => {
		return `${c.name} in ${c.filePath}`
	})

	// Get dependencies (what this function calls)
	const deps = getNeighbors(graph, node.id, 'outgoing', [
		'calls',
		'imports',
		'queries',
	])
	const dependencies = deps.map((d) => `${d.kind}: ${d.name}`)

	// Get type information
	const types = getNeighbors(graph, node.id, 'outgoing', ['type_of'])
		.map((t) => t.name)

	// Check if async
	const isAsync = node.signature?.includes('async') ?? false

	return {
		signature: node.signature,
		callSiteExamples,
		dependencies,
		types,
		isAsync,
	}
}

// ─── Test File Path Resolution ──────────────────────────────────

function resolveTestFilePath(
	sourcePath: string,
	framework: TestFramework,
): string {
	const ext = framework === 'pytest' ? '.py' : getTestExtension(sourcePath)
	const baseName = sourcePath
		.replace(/\.[^.]+$/, '') // Remove extension

	// Strategy 1: Colocated test (e.g., GraphStore.test.ts)
	const colocated = `${baseName}.test${ext}`

	// Strategy 2: __tests__ directory
	const dir = dirname(sourcePath)
	const fileName = sourcePath.split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'test'
	const testsDir = `${dir}/__tests__/${fileName}.test${ext}`

	// Prefer colocated for simplicity
	return colocated
}

function getTestExtension(sourcePath: string): string {
	if (sourcePath.endsWith('.tsx')) return '.tsx'
	if (sourcePath.endsWith('.ts')) return '.ts'
	if (sourcePath.endsWith('.jsx')) return '.jsx'
	if (sourcePath.endsWith('.mjs')) return '.mjs'
	return '.js'
}

// ─── Test Content Building ──────────────────────────────────────

function buildTestContent(
	node: GraphNode,
	context: TestContext,
	framework: TestFramework,
	projectRoot: string,
): string {
	const importPath = computeImportPath(node.filePath)
	const name = node.name

	switch (framework) {
		case 'jest':
			return buildJestTest(name, importPath, node, context)
		case 'vitest':
			return buildVitestTest(name, importPath, node, context)
		case 'pytest':
			return buildPytestTest(name, importPath, node, context)
		case 'node:test':
			return buildNodeTest(name, importPath, node, context)
	}
}

function computeImportPath(filePath: string): string {
	// Remove extension and add relative prefix
	const withoutExt = filePath.replace(/\.[^.]+$/, '')
	return `./${withoutExt.split('/').pop()}`
}

function buildJestTest(
	name: string,
	importPath: string,
	node: GraphNode,
	ctx: TestContext,
): string {
	const sig = ctx.signature ?? `${name}()`
	const asyncPrefix = ctx.isAsync ? 'async ' : ''
	const awaitPrefix = ctx.isAsync ? 'await ' : ''

	return `import { ${name} } from '${importPath}'

describe('${name}', () => {
\tit('should exist and be a function', () => {
\t\texpect(typeof ${name}).toBe('function')
\t})

\tit('should handle basic invocation', ${asyncPrefix}() => {
\t\t// TODO: Add appropriate arguments based on: ${sig}
\t\tconst result = ${awaitPrefix}${name}()
\t\texpect(result).toBeDefined()
\t})

\tit('should handle edge cases', ${asyncPrefix}() => {
\t\t// TODO: Test with null/undefined/empty inputs
\t\t// Call sites: ${ctx.callSiteExamples.slice(0, 3).join(', ') || 'none found'}
\t})
${ctx.dependencies.length > 0 ? `
\t// Dependencies to consider mocking:
${ctx.dependencies.slice(0, 5).map((d) => `\t// - ${d}`).join('\n')}
` : ''}})
`
}

function buildVitestTest(
	name: string,
	importPath: string,
	node: GraphNode,
	ctx: TestContext,
): string {
	const sig = ctx.signature ?? `${name}()`
	const asyncPrefix = ctx.isAsync ? 'async ' : ''
	const awaitPrefix = ctx.isAsync ? 'await ' : ''

	return `import { describe, it, expect } from 'vitest'
import { ${name} } from '${importPath}'

describe('${name}', () => {
\tit('should exist and be a function', () => {
\t\texpect(typeof ${name}).toBe('function')
\t})

\tit('should handle basic invocation', ${asyncPrefix}() => {
\t\t// TODO: Add appropriate arguments based on: ${sig}
\t\tconst result = ${awaitPrefix}${name}()
\t\texpect(result).toBeDefined()
\t})

\tit('should handle edge cases', ${asyncPrefix}() => {
\t\t// TODO: Test with null/undefined/empty inputs
\t\t// Call sites: ${ctx.callSiteExamples.slice(0, 3).join(', ') || 'none found'}
\t})
})
`
}

function buildPytestTest(
	name: string,
	importPath: string,
	node: GraphNode,
	ctx: TestContext,
): string {
	const modulePath = importPath.replace(/^\.\//, '').replace(/\//g, '.')

	return `from ${modulePath} import ${name}


def test_${toSnakeCase(name)}_exists():
\tassert callable(${name})


def test_${toSnakeCase(name)}_basic():
\t# TODO: Add appropriate arguments based on: ${ctx.signature ?? name + '()'}
\tresult = ${name}()
\tassert result is not None


def test_${toSnakeCase(name)}_edge_cases():
\t# TODO: Test with None/empty inputs
\t# Call sites: ${ctx.callSiteExamples.slice(0, 3).join(', ') || 'none found'}
\tpass
`
}

function buildNodeTest(
	name: string,
	importPath: string,
	node: GraphNode,
	ctx: TestContext,
): string {
	const sig = ctx.signature ?? `${name}()`
	const asyncPrefix = ctx.isAsync ? 'async ' : ''
	const awaitPrefix = ctx.isAsync ? 'await ' : ''

	return `import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ${name} } from '${importPath}'

describe('${name}', () => {
\tit('should exist and be a function', () => {
\t\tassert.equal(typeof ${name}, 'function')
\t})

\tit('should handle basic invocation', ${asyncPrefix}() => {
\t\t// TODO: Add appropriate arguments based on: ${sig}
\t\tconst result = ${awaitPrefix}${name}()
\t\tassert.ok(result !== undefined)
\t})

\tit('should handle edge cases', ${asyncPrefix}() => {
\t\t// TODO: Test with null/undefined/empty inputs
\t\t// Call sites: ${ctx.callSiteExamples.slice(0, 3).join(', ') || 'none found'}
\t})
})
`
}

function toSnakeCase(str: string): string {
	return str
		.replace(/([A-Z])/g, '_$1')
		.toLowerCase()
		.replace(/^_/, '')
}

// ─── Framework Detection ────────────────────────────────────────

/**
 * Auto-detect the test framework from project configuration.
 */
export function detectTestFramework(projectRoot: string): TestFramework {
	const { readFileSync } = require('fs') as typeof import('fs')

	try {
		const pkgPath = join(projectRoot, 'package.json')
		if (existsSync(pkgPath)) {
			const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
			const allDeps = {
				...pkg.dependencies,
				...pkg.devDependencies,
			}

			if (allDeps.vitest) return 'vitest'
			if (allDeps.jest || allDeps['@jest/core']) return 'jest'
		}
	} catch {
		// Fall through
	}

	// Check for Python project
	if (
		existsSync(join(projectRoot, 'pytest.ini')) ||
		existsSync(join(projectRoot, 'setup.py')) ||
		existsSync(join(projectRoot, 'pyproject.toml'))
	) {
		return 'pytest'
	}

	// Default to node:test (built-in, no deps needed)
	return 'node:test'
}
