import type { GraphNode, NodeKind } from '../../types.js'

/**
 * Model-assisted node classification.
 *
 * Refines node kinds using heuristic rules and optionally
 * batched model calls for ambiguous cases.
 * Haiku (fast tier) handles the batch classification.
 */

type ClassificationHint = {
	nodeId: string
	suggestedKind: NodeKind
	confidence: number // 0-1
	reason: string
}

/**
 * Classify nodes using heuristic rules.
 * Returns hints for nodes whose kind could be refined.
 */
export function classifyNodes(nodes: GraphNode[]): ClassificationHint[] {
	const hints: ClassificationHint[] = []

	for (const node of nodes) {
		const hint = classifySingle(node)
		if (hint) hints.push(hint)
	}

	return hints
}

/**
 * Apply classification hints to nodes in-place.
 * Only applies hints above the confidence threshold.
 */
export function applyClassifications(
	nodes: GraphNode[],
	hints: ClassificationHint[],
	minConfidence = 0.7,
): number {
	const hintMap = new Map(hints.map((h) => [h.nodeId, h]))
	let applied = 0

	for (const node of nodes) {
		const hint = hintMap.get(node.id)
		if (hint && hint.confidence >= minConfidence && hint.suggestedKind !== node.kind) {
			node.kind = hint.suggestedKind
			node.metadata.classifiedFrom = node.kind
			node.metadata.classificationReason = hint.reason
			applied++
		}
	}

	return applied
}

function classifySingle(node: GraphNode): ClassificationHint | null {
	const name = node.name
	const path = node.filePath

	// ─── React Components ───────────────────────────────────────
	if (
		node.kind === 'function' &&
		isPascalCase(name) &&
		(path.endsWith('.tsx') || path.endsWith('.jsx') || path.includes('component'))
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'component',
			confidence: 0.9,
			reason: 'PascalCase function in TSX/component file',
		}
	}

	// ─── React Hooks ────────────────────────────────────────────
	if (
		node.kind === 'function' &&
		name.startsWith('use') &&
		name.length > 3 &&
		name[3] === name[3]!.toUpperCase()
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'hook',
			confidence: 0.95,
			reason: 'Starts with "use" + PascalCase — React hook convention',
		}
	}

	// ─── Middleware ──────────────────────────────────────────────
	if (
		node.kind === 'function' &&
		(name.toLowerCase().includes('middleware') ||
			path.includes('middleware'))
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'middleware',
			confidence: 0.85,
			reason: 'Name or path contains "middleware"',
		}
	}

	// ─── Test Suites ────────────────────────────────────────────
	if (
		node.kind === 'function' &&
		(name.startsWith('describe') || name.startsWith('test_')) &&
		isTestFile(path)
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'test_suite',
			confidence: 0.9,
			reason: 'describe/test_ function in test file',
		}
	}

	// ─── Test Cases ─────────────────────────────────────────────
	if (
		node.kind === 'function' &&
		(name.startsWith('it') || name.startsWith('test')) &&
		isTestFile(path)
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'test_case',
			confidence: 0.85,
			reason: 'it/test function in test file',
		}
	}

	// ─── API Endpoints ──────────────────────────────────────────
	if (
		node.kind === 'function' &&
		(path.includes('/api/') || path.includes('routes/') || path.includes('endpoints/')) &&
		(name.startsWith('handle') || name.startsWith('get') || name.startsWith('post') || name.startsWith('create') || name.startsWith('update') || name.startsWith('delete'))
	) {
		return {
			nodeId: node.id,
			suggestedKind: 'api_endpoint',
			confidence: 0.7,
			reason: 'Handler function in API/routes directory',
		}
	}

	return null
}

/**
 * Build a batch classification prompt for ambiguous nodes.
 * Used with Haiku for bulk classification.
 */
export function buildBatchClassificationInput(
	nodes: GraphNode[],
): string {
	const items = nodes.slice(0, 20).map((n, i) => {
		return `${i + 1}. ${n.kind} "${n.name}" in ${n.filePath}${n.signature ? ` — ${n.signature}` : ''}`
	})

	return `Classify these code entities into the most specific category:
Categories: function, class, method, interface, type, module, route, api_endpoint, component, hook, middleware, test_suite, test_case

Entities:
${items.join('\n')}

For each, respond with: NUMBER. CATEGORY (one word)
Only reclassify if you're confident. Keep current category otherwise.`
}

// ─── Helpers ────────────────────────────────────────────────────

function isPascalCase(name: string): boolean {
	return /^[A-Z][a-zA-Z0-9]*$/.test(name)
}

function isTestFile(path: string): boolean {
	return (
		path.includes('.test.') ||
		path.includes('.spec.') ||
		path.includes('__tests__') ||
		path.includes('test/') ||
		path.includes('tests/')
	)
}
