import type { GraphEdge, GraphNode, ParseResult } from '../../types.js'

/**
 * Regex-based Python parser.
 *
 * Extracts functions, classes, methods, decorators, imports,
 * pytest fixtures, Flask/Django routes, and env var access.
 */

const FUNCTION_DEF = /^(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)\s*(?:->[\s\w\[\],.|]+)?:/gm
const CLASS_DEF = /^class\s+(\w+)(?:\(([^)]*)\))?:/gm
const METHOD_DEF = /^\s{4}(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)/gm

const IMPORT_FROM = /^from\s+([\w.]+)\s+import\s+(.+)/gm
const IMPORT_PLAIN = /^import\s+([\w.]+)(?:\s+as\s+\w+)?/gm

const DECORATOR = /^@(\w[\w.]*)/gm
const ROUTE_DECORATOR = /^@\w+\.route\(\s*['"]([^'"]+)['"]\s*(?:,\s*methods=\[([^\]]+)\])?/gm
const PYTEST_FIXTURE = /^@pytest\.fixture/gm

const ENV_ACCESS = /os\.(?:environ\.get|getenv)\(\s*['"](\w+)['"]/g
const ENV_BRACKET = /os\.environ\[['"](\w+)['"]\]/g

export function parsePython(
	content: string,
	filePath: string,
): ParseResult {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []
	const now = Date.now()
	const lines = content.split('\n')

	// File node
	const fileNodeId = `file:${filePath}:${baseName(filePath)}`
	nodes.push({
		id: fileNodeId,
		kind: 'file',
		name: baseName(filePath),
		filePath,
		metadata: { lineCount: lines.length, language: 'python' },
		lastIndexedAt: now,
		contentHash: '',
	})

	// Track decorators by line for association with the next def/class
	const decoratorsByLine = new Map<number, string[]>()
	for (const match of content.matchAll(DECORATOR)) {
		const line = getLineNumber(content, match.index!)
		if (!decoratorsByLine.has(line)) decoratorsByLine.set(line, [])
		decoratorsByLine.get(line)!.push(match[1]!)
	}

	// ─── Classes ────────────────────────────────────────────────
	const classRanges: Array<{ name: string; startLine: number }> = []
	for (const match of content.matchAll(CLASS_DEF)) {
		const name = match[1]!
		const bases = match[2]?.trim() ?? ''
		const line = getLineNumber(content, match.index!)

		const nodeId = `class:${filePath}:${name}`
		nodes.push({
			id: nodeId,
			kind: 'class',
			name,
			filePath,
			startLine: line,
			exportedAs: 'named',
			metadata: { bases, language: 'python' },
			lastIndexedAt: now,
			contentHash: '',
		})
		classRanges.push({ name, startLine: line })

		// Inheritance edges
		if (bases) {
			for (const base of bases.split(',').map((b) => b.trim())) {
				if (base && base !== 'object') {
					edges.push({
						id: `${nodeId}-extends-${base}`,
						source: nodeId,
						target: `class:*:${base}`,
						kind: 'extends',
						metadata: {},
						lastIndexedAt: now,
					})
				}
			}
		}
	}

	// ─── Functions ──────────────────────────────────────────────
	for (const match of content.matchAll(FUNCTION_DEF)) {
		const name = match[1]!
		const params = match[2] ?? ''
		const line = getLineNumber(content, match.index!)
		const indentation = match[0].length - match[0].trimStart().length

		// Skip methods (indented functions) — handled separately
		if (indentation >= 4) continue

		// Check decorators
		const decorators = collectDecorators(decoratorsByLine, line)
		const isFixture = decorators.some((d) => d.includes('pytest.fixture'))

		const kind = isFixture ? 'test_case' : isTestFunction(name) ? 'test_case' : 'function'
		const nodeId = `${kind}:${filePath}:${name}`

		nodes.push({
			id: nodeId,
			kind,
			name,
			filePath,
			startLine: line,
			signature: `def ${name}(${params})`,
			exportedAs: 'named',
			metadata: { decorators, language: 'python' },
			lastIndexedAt: now,
			contentHash: '',
		})
	}

	// ─── Methods (indented defs inside classes) ─────────────────
	for (const match of content.matchAll(METHOD_DEF)) {
		const methodName = match[1]!
		const params = match[2] ?? ''
		const line = getLineNumber(content, match.index!)

		// Find which class this method belongs to
		const ownerClass = findOwnerClass(classRanges, line)
		if (!ownerClass) continue
		if (methodName === '__init__' || methodName.startsWith('_')) continue

		const fullName = `${ownerClass}.${methodName}`
		const methodId = `method:${filePath}:${fullName}`
		nodes.push({
			id: methodId,
			kind: 'method',
			name: fullName,
			filePath,
			startLine: line,
			signature: `def ${methodName}(${params})`,
			metadata: { className: ownerClass, language: 'python' },
			lastIndexedAt: now,
			contentHash: '',
		})

		// Class contains method
		edges.push({
			id: `class:${filePath}:${ownerClass}-contains-${methodId}`,
			source: `class:${filePath}:${ownerClass}`,
			target: methodId,
			kind: 'contains',
			metadata: {},
			lastIndexedAt: now,
		})
	}

	// ─── Routes ─────────────────────────────────────────────────
	for (const match of content.matchAll(ROUTE_DECORATOR)) {
		const path = match[1]!
		const methods = match[2]?.replace(/['"]/g, '').split(',').map((m) => m.trim()) ?? ['GET']
		const line = getLineNumber(content, match.index!)

		for (const method of methods) {
			const nodeId = `route:${filePath}:${method.toUpperCase()} ${path}`
			nodes.push({
				id: nodeId,
				kind: 'route',
				name: `${method.toUpperCase()} ${path}`,
				filePath,
				startLine: line,
				metadata: { method: method.toUpperCase(), path, language: 'python' },
				lastIndexedAt: now,
				contentHash: '',
			})
		}
	}

	// ─── Imports ────────────────────────────────────────────────
	for (const match of content.matchAll(IMPORT_FROM)) {
		const module = match[1]!
		const names = match[2]!.split(',').map((n) => n.trim().replace(/\s+as\s+\w+/, ''))

		for (const name of names) {
			if (!name || name === '*') continue
			edges.push({
				id: `${fileNodeId}-imports-${name}@${module}`,
				source: fileNodeId,
				target: `*:${module}:${name}`,
				kind: 'imports',
				metadata: { importSource: module },
				lastIndexedAt: now,
			})
		}
	}

	// ─── Env Vars ───────────────────────────────────────────────
	const envVars = new Set<string>()
	for (const match of content.matchAll(ENV_ACCESS)) envVars.add(match[1]!)
	for (const match of content.matchAll(ENV_BRACKET)) envVars.add(match[1]!)

	for (const envVar of envVars) {
		const envNodeId = `env_var:global:${envVar}`
		if (!nodes.some((n) => n.id === envNodeId)) {
			nodes.push({
				id: envNodeId,
				kind: 'env_var',
				name: envVar,
				filePath: 'global',
				metadata: {},
				lastIndexedAt: now,
				contentHash: '',
			})
		}
		edges.push({
			id: `${fileNodeId}-reads_env-${envNodeId}`,
			source: fileNodeId,
			target: envNodeId,
			kind: 'reads_env',
			metadata: {},
			lastIndexedAt: now,
		})
	}

	return { nodes, edges }
}

// ─── Helpers ────────────────────────────────────────────────────

function getLineNumber(content: string, charIndex: number): number {
	let line = 1
	for (let i = 0; i < charIndex && i < content.length; i++) {
		if (content[i] === '\n') line++
	}
	return line
}

function baseName(filePath: string): string {
	const parts = filePath.split('/')
	return parts[parts.length - 1] ?? filePath
}

function isTestFunction(name: string): boolean {
	return name.startsWith('test_') || name.startsWith('test')
}

function findOwnerClass(
	classes: Array<{ name: string; startLine: number }>,
	methodLine: number,
): string | null {
	let best: string | null = null
	let bestLine = 0
	for (const cls of classes) {
		if (cls.startLine < methodLine && cls.startLine > bestLine) {
			best = cls.name
			bestLine = cls.startLine
		}
	}
	return best
}

function collectDecorators(
	decoratorsByLine: Map<number, string[]>,
	defLine: number,
): string[] {
	const result: string[] = []
	// Decorators appear on lines immediately before the def
	for (let l = defLine - 1; l >= defLine - 5; l--) {
		const decs = decoratorsByLine.get(l)
		if (decs) result.push(...decs)
		else break
	}
	return result
}
