import type { EdgeKind, GraphNode, KnowledgeGraph } from '../types.js'
import {
	findNodesByFile,
	findNodesByKind,
	findNodesByName,
	findShortestPath,
	getNeighbors,
	getTransitiveDependencies,
	traceDataFlow,
	type PathResult,
} from './traversal.js'

/**
 * Structured query operations on the knowledge graph.
 *
 * These functions translate common query patterns into
 * graph traversal operations. The CortexQueryTool uses these
 * to answer natural language questions about the codebase.
 */

export type QueryResult = {
	answer: string
	nodes: GraphNode[]
	paths?: PathResult[]
	metadata?: Record<string, unknown>
}

// ─── Query Operations ───────────────────────────────────────────

/**
 * Find what a function/entity depends on (outgoing dependencies).
 */
export function queryDependencies(
	graph: KnowledgeGraph,
	entityName: string,
	maxDepth = 5,
): QueryResult {
	const nodes = findNodesByName(graph, entityName)
	if (nodes.length === 0) {
		return { answer: `No entity found matching "${entityName}"`, nodes: [] }
	}

	const target = nodes[0]!
	const deps = getTransitiveDependencies(
		graph,
		target.id,
		'outgoing',
		['imports', 'calls', 'depends_on', 'queries', 'reads_env'],
		maxDepth,
	)

	const depNodes = Array.from(deps.values())
		.sort((a, b) => a.distance - b.distance)
		.map((d) => d.node)

	return {
		answer: `"${target.name}" depends on ${depNodes.length} entities`,
		nodes: depNodes,
		metadata: { rootNode: target, maxDepth },
	}
}

/**
 * Find what depends on a function/entity (incoming dependents).
 */
export function queryDependents(
	graph: KnowledgeGraph,
	entityName: string,
	maxDepth = 5,
): QueryResult {
	const nodes = findNodesByName(graph, entityName)
	if (nodes.length === 0) {
		return { answer: `No entity found matching "${entityName}"`, nodes: [] }
	}

	const target = nodes[0]!
	const deps = getTransitiveDependencies(
		graph,
		target.id,
		'incoming',
		['imports', 'calls', 'depends_on', 'called_by', 'depended_by'],
		maxDepth,
	)

	const depNodes = Array.from(deps.values())
		.sort((a, b) => a.distance - b.distance)
		.map((d) => d.node)

	return {
		answer: `${depNodes.length} entities depend on "${target.name}"`,
		nodes: depNodes,
		metadata: { rootNode: target, maxDepth },
	}
}

/**
 * Trace the data/execution flow from a starting point.
 */
export function queryFlow(
	graph: KnowledgeGraph,
	entityName: string,
	maxDepth = 15,
): QueryResult {
	const nodes = findNodesByName(graph, entityName)
	if (nodes.length === 0) {
		return { answer: `No entity found matching "${entityName}"`, nodes: [] }
	}

	const target = nodes[0]!
	const flowNodes = traceDataFlow(graph, target.id, maxDepth)

	return {
		answer: `Flow from "${target.name}" reaches ${flowNodes.length} entities`,
		nodes: flowNodes,
		metadata: { rootNode: target },
	}
}

/**
 * Find the shortest path between two entities.
 */
export function queryPath(
	graph: KnowledgeGraph,
	fromName: string,
	toName: string,
): QueryResult {
	const fromNodes = findNodesByName(graph, fromName)
	const toNodes = findNodesByName(graph, toName)

	if (fromNodes.length === 0) {
		return { answer: `No entity found matching "${fromName}"`, nodes: [] }
	}
	if (toNodes.length === 0) {
		return { answer: `No entity found matching "${toName}"`, nodes: [] }
	}

	const from = fromNodes[0]!
	const to = toNodes[0]!
	const path = findShortestPath(graph, from.id, to.id)

	if (!path) {
		return {
			answer: `No path found between "${from.name}" and "${to.name}"`,
			nodes: [],
		}
	}

	return {
		answer: `Path from "${from.name}" to "${to.name}" (${path.distance} hops)`,
		nodes: path.nodes,
		paths: [path],
		metadata: { distance: path.distance },
	}
}

/**
 * List all entities of a specific kind.
 */
export function queryByKind(
	graph: KnowledgeGraph,
	kind: GraphNode['kind'],
): QueryResult {
	const nodes = findNodesByKind(graph, kind)
	return {
		answer: `Found ${nodes.length} ${kind} entities`,
		nodes: nodes.sort((a, b) => a.name.localeCompare(b.name)),
	}
}

/**
 * Find all entities in a specific file.
 */
export function queryByFile(
	graph: KnowledgeGraph,
	filePath: string,
): QueryResult {
	const nodes = findNodesByFile(graph, filePath)
	return {
		answer: `Found ${nodes.length} entities in "${filePath}"`,
		nodes,
	}
}

/**
 * Find what files import from a given file.
 */
export function queryImporters(
	graph: KnowledgeGraph,
	filePath: string,
): QueryResult {
	const fileNodes = findNodesByFile(graph, filePath).filter(
		(n) => n.kind === 'file',
	)
	if (fileNodes.length === 0) {
		return { answer: `File "${filePath}" not found in graph`, nodes: [] }
	}

	const fileNode = fileNodes[0]!

	// Find all entities in this file
	const childNodes = getNeighbors(graph, fileNode.id, 'outgoing', ['contains'])

	// For each child, find who calls/imports them
	const importers = new Set<string>()
	const importerNodes: GraphNode[] = []

	for (const child of childNodes) {
		const callers = getNeighbors(graph, child.id, 'incoming', [
			'calls',
			'imports',
			'depends_on',
		])
		for (const caller of callers) {
			if (!importers.has(caller.filePath) && caller.filePath !== filePath) {
				importers.add(caller.filePath)
				importerNodes.push(caller)
			}
		}
	}

	// Also check direct file-level imports
	const directImporters = getNeighbors(graph, fileNode.id, 'incoming', [
		'imports',
	])
	for (const imp of directImporters) {
		if (!importers.has(imp.filePath)) {
			importers.add(imp.filePath)
			importerNodes.push(imp)
		}
	}

	return {
		answer: `${importers.size} files import from "${filePath}"`,
		nodes: importerNodes,
		metadata: { importerFiles: Array.from(importers) },
	}
}

/**
 * Search for entities by name pattern.
 */
export function querySearch(
	graph: KnowledgeGraph,
	pattern: string,
): QueryResult {
	const nodes = findNodesByName(graph, pattern)
	return {
		answer: `Found ${nodes.length} entities matching "${pattern}"`,
		nodes: nodes.slice(0, 50), // Cap results
	}
}

// ─── Query Dispatcher ───────────────────────────────────────────

export type QueryIntent =
	| { type: 'dependencies'; entity: string }
	| { type: 'dependents'; entity: string }
	| { type: 'flow'; entity: string }
	| { type: 'path'; from: string; to: string }
	| { type: 'kind'; kind: GraphNode['kind'] }
	| { type: 'file'; filePath: string }
	| { type: 'importers'; filePath: string }
	| { type: 'search'; pattern: string }

/**
 * Parse a natural language query into a structured intent.
 * Returns null if the query doesn't match any pattern.
 */
export function parseQueryIntent(query: string): QueryIntent | null {
	const lower = query.toLowerCase().trim()

	// "what depends on X" / "who uses X" / "what calls X"
	const dependentMatch = lower.match(
		/(?:what|who)\s+(?:depends on|uses?|calls?|imports?)\s+(?:the\s+)?['"]?(.+?)['"]?\s*\??$/,
	)
	if (dependentMatch) {
		return { type: 'dependents', entity: dependentMatch[1]!.trim() }
	}

	// "what does X depend on" / "what does X use/call/import"
	const dependencyMatch = lower.match(
		/what\s+does\s+['"]?(.+?)['"]?\s+(?:depend on|use|call|import)/,
	)
	if (dependencyMatch) {
		return { type: 'dependencies', entity: dependencyMatch[1]!.trim() }
	}

	// "trace flow from X" / "what happens when X"
	const flowMatch = lower.match(
		/(?:trace|flow|what happens)\s+(?:from|when|after)\s+['"]?(.+?)['"]?\s*\??$/,
	)
	if (flowMatch) {
		return { type: 'flow', entity: flowMatch[1]!.trim() }
	}

	// "path from X to Y" / "how does X connect to Y"
	const pathMatch = lower.match(
		/(?:path|connection|how\s+does)\s+(?:from\s+)?['"]?(.+?)['"]?\s+(?:to|connect\s+to|reach)\s+['"]?(.+?)['"]?\s*\??$/,
	)
	if (pathMatch) {
		return { type: 'path', from: pathMatch[1]!.trim(), to: pathMatch[2]!.trim() }
	}

	// "list all functions/classes/routes/etc"
	const kindMatch = lower.match(
		/(?:list|show|find)\s+(?:all\s+)?(\w+?)s?\s*$/,
	)
	if (kindMatch) {
		const kindMap: Record<string, GraphNode['kind']> = {
			function: 'function',
			class: 'class',
			interface: 'interface',
			type: 'type',
			route: 'route',
			endpoint: 'api_endpoint',
			component: 'component',
			hook: 'hook',
			middleware: 'middleware',
			test: 'test_case',
			migration: 'migration',
			table: 'db_table',
			file: 'file',
		}
		const kind = kindMap[kindMatch[1]!]
		if (kind) return { type: 'kind', kind }
	}

	// "what files import X" / "importers of X"
	const importerMatch = lower.match(
		/(?:what\s+files?\s+import|importers?\s+of)\s+['"]?(.+?)['"]?\s*\??$/,
	)
	if (importerMatch) {
		return { type: 'importers', filePath: importerMatch[1]!.trim() }
	}

	// "entities in file X" / "what's in X"
	const fileMatch = lower.match(
		/(?:entities?\s+in|what'?s?\s+in)\s+['"]?(.+?)['"]?\s*\??$/,
	)
	if (fileMatch) {
		return { type: 'file', filePath: fileMatch[1]!.trim() }
	}

	// Fallback: treat as search
	return { type: 'search', pattern: query.trim() }
}

/**
 * Execute a parsed query intent against the graph.
 */
export function executeQuery(
	graph: KnowledgeGraph,
	intent: QueryIntent,
): QueryResult {
	switch (intent.type) {
		case 'dependencies':
			return queryDependencies(graph, intent.entity)
		case 'dependents':
			return queryDependents(graph, intent.entity)
		case 'flow':
			return queryFlow(graph, intent.entity)
		case 'path':
			return queryPath(graph, intent.from, intent.to)
		case 'kind':
			return queryByKind(graph, intent.kind)
		case 'file':
			return queryByFile(graph, intent.filePath)
		case 'importers':
			return queryImporters(graph, intent.filePath)
		case 'search':
			return querySearch(graph, intent.pattern)
	}
}

// ─── Result Formatting ──────────────────────────────────────────

/**
 * Format a query result as human-readable text.
 */
export function formatQueryResult(
	result: QueryResult,
	format: 'summary' | 'detailed' | 'paths' = 'summary',
): string {
	const lines: string[] = [result.answer, '']

	if (result.nodes.length === 0) {
		return result.answer
	}

	switch (format) {
		case 'summary': {
			for (const node of result.nodes.slice(0, 30)) {
				lines.push(`  ${node.kind.padEnd(12)} ${node.name} (${node.filePath}${node.startLine ? `:${node.startLine}` : ''})`)
			}
			if (result.nodes.length > 30) {
				lines.push(`  ... and ${result.nodes.length - 30} more`)
			}
			break
		}

		case 'detailed': {
			for (const node of result.nodes.slice(0, 20)) {
				lines.push(`  ${node.kind}: ${node.name}`)
				lines.push(`    File: ${node.filePath}${node.startLine ? `:${node.startLine}` : ''}`)
				if (node.signature) lines.push(`    Sig:  ${node.signature}`)
				if (node.exportedAs) lines.push(`    Export: ${node.exportedAs}`)
				lines.push('')
			}
			if (result.nodes.length > 20) {
				lines.push(`  ... and ${result.nodes.length - 20} more`)
			}
			break
		}

		case 'paths': {
			if (result.paths) {
				for (const path of result.paths) {
					lines.push('  Path:')
					for (let i = 0; i < path.nodes.length; i++) {
						const node = path.nodes[i]!
						const edge = path.edges[i]
						lines.push(`    ${node.kind}: ${node.name} (${node.filePath})`)
						if (edge) {
							lines.push(`      ──${edge.kind}──>`)
						}
					}
					lines.push('')
				}
			} else {
				// Fall back to summary
				return formatQueryResult(result, 'summary')
			}
			break
		}
	}

	return lines.join('\n')
}
