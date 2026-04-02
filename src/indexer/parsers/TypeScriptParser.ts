import type { GraphEdge, GraphNode, ParseResult } from '../../types.js'

/**
 * Regex-based TypeScript/JavaScript parser.
 *
 * Extracts functions, classes, interfaces, types, components, hooks,
 * exports, and imports without requiring the TypeScript compiler.
 * Captures ~80-90% of meaningful relationships.
 */

// ─── Regex Patterns ─────────────────────────────────────────────

const EXPORT_FUNCTION =
	/^export\s+(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/gm

const EXPORT_CONST_ARROW =
	/^export\s+(?:const|let)\s+(\w+)\s*(?::\s*[^=]+)?\s*=\s*(?:async\s+)?\(?/gm

const EXPORT_CLASS = /^export\s+(?:abstract\s+)?class\s+(\w+)/gm

const EXPORT_INTERFACE = /^export\s+(?:type|interface)\s+(\w+)/gm

const EXPORT_DEFAULT = /^export\s+default\s+(?:function|class)?\s*(\w*)/gm

const IMPORT_NAMED =
	/^import\s+(?:type\s+)?{([^}]+)}\s+from\s+['"]([^'"]+)['"]/gm

const IMPORT_DEFAULT =
	/^import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/gm

const IMPORT_STAR =
	/^import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"]/gm

const CLASS_EXTENDS = /class\s+\w+\s+extends\s+(\w+)/g
const CLASS_IMPLEMENTS = /class\s+\w+(?:\s+extends\s+\w+)?\s+implements\s+([\w,\s]+)/g

const FUNCTION_DECL =
	/(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g

const CONST_ARROW =
	/(?:const|let)\s+(\w+)\s*(?::\s*[^=]+)?\s*=\s*(?:async\s+)?\(?/g

const METHOD_DECL =
	/^\s+(?:async\s+)?(\w+)\s*\(([^)]*)\)\s*(?::\s*\w+)?\s*{/gm

const ROUTE_PATTERN =
	/(?:app|router)\.\s*(get|post|put|delete|patch|all)\s*\(\s*['"]([^'"]+)['"]/g

const ENV_ACCESS = /process\.env\.(\w+)/g

const REACT_COMPONENT =
	/^export\s+(?:const|function)\s+((?:[A-Z]\w*))(?:\s*[:=]|[(<])/gm

const REACT_HOOK =
	/^export\s+(?:const|function)\s+(use\w+)(?:\s*[:=]|[(<])/gm

export function parseTypeScript(
	content: string,
	filePath: string,
): ParseResult {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []
	const now = Date.now()
	const lines = content.split('\n')

	// Create file node
	const fileNodeId = `file:${filePath}:${baseName(filePath)}`
	nodes.push({
		id: fileNodeId,
		kind: 'file',
		name: baseName(filePath),
		filePath,
		metadata: { lineCount: lines.length },
		lastIndexedAt: now,
		contentHash: '',
	})

	// Track all function/class names defined in this file for call detection
	const definedNames = new Set<string>()

	// ─── Extract Exports ────────────────────────────────────────

	// Exported functions
	for (const match of content.matchAll(EXPORT_FUNCTION)) {
		const name = match[1]!
		const params = match[2] ?? ''
		const line = getLineNumber(content, match.index!)
		const kind = detectKind(name, params, filePath)

		const nodeId = `${kind}:${filePath}:${name}`
		nodes.push({
			id: nodeId,
			kind,
			name,
			filePath,
			startLine: line,
			signature: `function ${name}(${params})`,
			exportedAs: 'named',
			metadata: { params },
			lastIndexedAt: now,
			contentHash: '',
		})
		definedNames.add(name)
	}

	// Exported const/arrow functions
	for (const match of content.matchAll(EXPORT_CONST_ARROW)) {
		const name = match[1]!
		const line = getLineNumber(content, match.index!)
		const kind = detectKind(name, '', filePath)

		// Skip if already added by another pattern
		const nodeId = `${kind}:${filePath}:${name}`
		if (nodes.some((n) => n.id === nodeId)) continue

		nodes.push({
			id: nodeId,
			kind,
			name,
			filePath,
			startLine: line,
			exportedAs: 'named',
			metadata: {},
			lastIndexedAt: now,
			contentHash: '',
		})
		definedNames.add(name)
	}

	// Exported classes
	for (const match of content.matchAll(EXPORT_CLASS)) {
		const name = match[1]!
		const line = getLineNumber(content, match.index!)

		const nodeId = `class:${filePath}:${name}`
		nodes.push({
			id: nodeId,
			kind: 'class',
			name,
			filePath,
			startLine: line,
			exportedAs: 'named',
			metadata: {},
			lastIndexedAt: now,
			contentHash: '',
		})
		definedNames.add(name)

		// Extract methods within class
		const classBody = extractBlock(content, match.index!)
		if (classBody) {
			for (const methodMatch of classBody.matchAll(METHOD_DECL)) {
				const methodName = methodMatch[1]!
				if (methodName === 'constructor') continue
				const methodId = `method:${filePath}:${name}.${methodName}`
				nodes.push({
					id: methodId,
					kind: 'method',
					name: `${name}.${methodName}`,
					filePath,
					startLine: line + getLineNumber(classBody, methodMatch.index!),
					metadata: { className: name },
					lastIndexedAt: now,
					contentHash: '',
				})
				// Class contains method
				edges.push({
					id: `${nodeId}-contains-${methodId}`,
					source: nodeId,
					target: methodId,
					kind: 'contains',
					metadata: {},
					lastIndexedAt: now,
				})
			}
		}
	}

	// Exported interfaces/types
	for (const match of content.matchAll(EXPORT_INTERFACE)) {
		const name = match[1]!
		const line = getLineNumber(content, match.index!)
		const kind = content.slice(match.index!).startsWith('export type')
			? 'type'
			: 'interface'

		const nodeId = `${kind}:${filePath}:${name}`
		nodes.push({
			id: nodeId,
			kind,
			name,
			filePath,
			startLine: line,
			exportedAs: 'named',
			metadata: {},
			lastIndexedAt: now,
			contentHash: '',
		})
		definedNames.add(name)
	}

	// ─── Extract Imports (→ edges) ──────────────────────────────

	for (const match of content.matchAll(IMPORT_NAMED)) {
		const names = match[1]!.split(',').map((n) => n.trim().replace(/\s+as\s+\w+/, '').replace('type ', ''))
		const source = match[2]!

		for (const name of names) {
			if (!name) continue
			edges.push({
				id: `${fileNodeId}-imports-${name}@${source}`,
				source: fileNodeId,
				target: `*:${resolveImportPath(filePath, source)}:${name}`,
				kind: 'imports',
				metadata: { importSource: source },
				lastIndexedAt: now,
			})
		}
	}

	for (const match of content.matchAll(IMPORT_DEFAULT)) {
		const name = match[1]!
		const source = match[2]!
		edges.push({
			id: `${fileNodeId}-imports-default@${source}`,
			source: fileNodeId,
			target: `*:${resolveImportPath(filePath, source)}:${name}`,
			kind: 'imports',
			metadata: { importSource: source, isDefault: true },
			lastIndexedAt: now,
		})
	}

	// ─── Extract Inheritance ────────────────────────────────────

	for (const match of content.matchAll(CLASS_EXTENDS)) {
		const parent = match[1]!
		const classMatch = /class\s+(\w+)/.exec(
			content.slice(Math.max(0, match.index! - 100), match.index! + match[0].length),
		)
		if (classMatch) {
			const child = classMatch[1]!
			edges.push({
				id: `class:${filePath}:${child}-extends-${parent}`,
				source: `class:${filePath}:${child}`,
				target: `class:*:${parent}`,
				kind: 'extends',
				metadata: {},
				lastIndexedAt: now,
			})
		}
	}

	// ─── Extract Routes ─────────────────────────────────────────

	for (const match of content.matchAll(ROUTE_PATTERN)) {
		const method = match[1]!.toUpperCase()
		const path = match[2]!
		const nodeId = `route:${filePath}:${method} ${path}`
		nodes.push({
			id: nodeId,
			kind: 'route',
			name: `${method} ${path}`,
			filePath,
			startLine: getLineNumber(content, match.index!),
			metadata: { method, path },
			lastIndexedAt: now,
			contentHash: '',
		})
	}

	// ─── Extract Env Var Access ─────────────────────────────────

	const envVars = new Set<string>()
	for (const match of content.matchAll(ENV_ACCESS)) {
		envVars.add(match[1]!)
	}
	for (const envVar of envVars) {
		const envNodeId = `env_var:global:${envVar}`
		// Only add the env node if not already in our local results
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

	// ─── Detect Function Calls ──────────────────────────────────

	// Simple call detection: look for functionName( patterns
	// Only track calls to functions defined in this file or imported
	for (const node of nodes) {
		if (node.kind === 'file' || node.kind === 'env_var') continue
		if (!node.startLine) continue

		// Get the function body (approximate: from startLine to next export/function)
		const bodyStart = lineOffset(content, node.startLine)
		const body = content.slice(bodyStart, bodyStart + 5000) // Cap at 5KB

		for (const calledName of definedNames) {
			if (calledName === node.name) continue
			const callRegex = new RegExp(`\\b${escapeRegex(calledName)}\\s*\\(`, 'g')
			if (callRegex.test(body)) {
				const targetId = findNodeId(nodes, calledName, filePath)
				if (targetId) {
					edges.push({
						id: `${node.id}-calls-${targetId}`,
						source: node.id,
						target: targetId,
						kind: 'calls',
						metadata: {},
						lastIndexedAt: now,
					})
				}
			}
		}
	}

	return { nodes, edges }
}

// ─── Helpers ────────────────────────────────────────────────────

function detectKind(
	name: string,
	_params: string,
	filePath: string,
): GraphNode['kind'] {
	// React hooks
	if (name.startsWith('use') && name[3] && name[3] === name[3].toUpperCase()) {
		return 'hook'
	}
	// React components (PascalCase + in component-like path)
	if (
		name[0] === name[0]?.toUpperCase() &&
		name[0] !== name[0]?.toLowerCase() &&
		(filePath.includes('component') || filePath.endsWith('.tsx'))
	) {
		return 'component'
	}
	// Middleware pattern
	if (name.includes('middleware') || name.includes('Middleware')) {
		return 'middleware'
	}
	return 'function'
}

function getLineNumber(content: string, charIndex: number): number {
	let line = 1
	for (let i = 0; i < charIndex && i < content.length; i++) {
		if (content[i] === '\n') line++
	}
	return line
}

function lineOffset(content: string, lineNumber: number): number {
	let line = 1
	for (let i = 0; i < content.length; i++) {
		if (line === lineNumber) return i
		if (content[i] === '\n') line++
	}
	return content.length
}

function baseName(filePath: string): string {
	const parts = filePath.split('/')
	return parts[parts.length - 1] ?? filePath
}

function resolveImportPath(fromFile: string, importSource: string): string {
	if (!importSource.startsWith('.')) return importSource

	const fromDir = fromFile.split('/').slice(0, -1).join('/')
	const parts = importSource.split('/')
	const resolved: string[] = fromDir.split('/').filter(Boolean)

	for (const part of parts) {
		if (part === '.') continue
		if (part === '..') {
			resolved.pop()
		} else {
			resolved.push(part)
		}
	}

	return resolved.join('/')
}

function extractBlock(content: string, startIndex: number): string | null {
	let braceCount = 0
	let inBlock = false
	let blockStart = startIndex

	for (let i = startIndex; i < content.length; i++) {
		if (content[i] === '{') {
			if (!inBlock) {
				inBlock = true
				blockStart = i + 1
			}
			braceCount++
		} else if (content[i] === '}') {
			braceCount--
			if (braceCount === 0 && inBlock) {
				return content.slice(blockStart, i)
			}
		}
	}
	return null
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findNodeId(
	nodes: GraphNode[],
	name: string,
	filePath: string,
): string | null {
	// Prefer same-file match
	for (const node of nodes) {
		if (node.name === name && node.filePath === filePath && node.kind !== 'file') {
			return node.id
		}
	}
	return null
}
