import type { GraphNode, ParseResult } from '../../types.js'

/**
 * Fallback regex-based parser for unsupported languages.
 *
 * Extracts basic function/class patterns and import-like statements.
 * Lower-confidence edges are marked with weight: 0.5.
 */

// Generic function-like patterns across languages
const FUNCTION_PATTERNS = [
	// Python: def name(
	/^(?:async\s+)?def\s+(\w+)\s*\(/gm,
	// Ruby: def name
	/^def\s+(\w+)/gm,
	// Go: func Name(
	/^func\s+(?:\(\w+\s+\*?\w+\)\s+)?(\w+)\s*\(/gm,
	// Rust: fn name(
	/^(?:pub\s+)?(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(/gm,
	// Java/C#: public/private type Name(
	/^\s*(?:public|private|protected|internal|static|\s)*\s+\w+(?:<[^>]*>)?\s+(\w+)\s*\(/gm,
]

const CLASS_PATTERNS = [
	// Python: class Name
	/^class\s+(\w+)/gm,
	// Ruby: class Name
	/^class\s+(\w+)/gm,
	// Go: type Name struct
	/^type\s+(\w+)\s+struct/gm,
	// Rust: struct Name
	/^(?:pub\s+)?struct\s+(\w+)/gm,
	// Java/C#: class Name
	/^\s*(?:public|private|protected|internal|abstract|final|\s)*\s*class\s+(\w+)/gm,
]

export function parseGeneric(
	content: string,
	filePath: string,
): ParseResult {
	const nodes: GraphNode[] = []
	const now = Date.now()
	const lines = content.split('\n')

	// File node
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

	const seenNames = new Set<string>()

	// Extract functions
	for (const pattern of FUNCTION_PATTERNS) {
		for (const match of content.matchAll(pattern)) {
			const name = match[1]!
			if (seenNames.has(name)) continue
			seenNames.add(name)

			nodes.push({
				id: `function:${filePath}:${name}`,
				kind: 'function',
				name,
				filePath,
				startLine: getLineNumber(content, match.index!),
				metadata: { parser: 'generic' },
				lastIndexedAt: now,
				contentHash: '',
			})
		}
	}

	// Extract classes
	for (const pattern of CLASS_PATTERNS) {
		for (const match of content.matchAll(pattern)) {
			const name = match[1]!
			if (seenNames.has(name)) continue
			seenNames.add(name)

			nodes.push({
				id: `class:${filePath}:${name}`,
				kind: 'class',
				name,
				filePath,
				startLine: getLineNumber(content, match.index!),
				metadata: { parser: 'generic' },
				lastIndexedAt: now,
				contentHash: '',
			})
		}
	}

	// No edges from generic parser — too unreliable without language-specific knowledge
	return { nodes, edges: [] }
}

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
