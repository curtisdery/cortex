// ─── Graph Node Types ───────────────────────────────────────────

export type NodeKind =
	| 'file'
	| 'function'
	| 'class'
	| 'method'
	| 'interface'
	| 'type'
	| 'module'
	| 'route'
	| 'api_endpoint'
	| 'db_table'
	| 'db_column'
	| 'env_var'
	| 'config_key'
	| 'test_suite'
	| 'test_case'
	| 'business_concept'
	| 'component'
	| 'hook'
	| 'middleware'
	| 'migration'

export type GraphNode = {
	id: string // Deterministic: `${kind}:${filePath}:${name}`
	kind: NodeKind
	name: string
	filePath: string // Relative to project root
	startLine?: number
	endLine?: number
	signature?: string
	docstring?: string
	exportedAs?: string // 'default' | 'named' | 'none'
	metadata: Record<string, unknown>
	lastIndexedAt: number
	contentHash: string
}

// ─── Graph Edge Types ───────────────────────────────────────────

export type EdgeKind =
	| 'imports'
	| 'exports'
	| 'calls'
	| 'called_by'
	| 'extends'
	| 'implements'
	| 'depends_on'
	| 'depended_by'
	| 'flows_to'
	| 'flows_from'
	| 'tests'
	| 'tested_by'
	| 'documents'
	| 'configures'
	| 'routes_to'
	| 'queries'
	| 'mutates'
	| 'reads_env'
	| 'defines_schema'
	| 'contains'
	| 'type_of'

export type GraphEdge = {
	id: string // `${sourceId}-${kind}-${targetId}`
	source: string
	target: string
	kind: EdgeKind
	metadata: Record<string, unknown>
	weight?: number // For ranking/scoring (0-1, lower = less confident)
	lastIndexedAt: number
}

// ─── Graph Container ────────────────────────────────────────────

export type GraphVersion = {
	schema: number
	createdAt: number
	lastUpdatedAt: number
	nodeCount: number
	edgeCount: number
	indexingStatus: 'idle' | 'indexing' | 'error'
	projectRoot: string
}

export type KnowledgeGraph = {
	version: GraphVersion
	nodes: Map<string, GraphNode>
	edges: Map<string, GraphEdge>
	// Adjacency indices — rebuilt on load, not persisted
	outEdges: Map<string, Set<string>> // nodeId → Set<edgeId>
	inEdges: Map<string, Set<string>> // nodeId → Set<edgeId>
}

// ─── Index State ────────────────────────────────────────────────

export type IndexedFileState = {
	contentHash: string
	lastIndexedAt: number
	nodeIds: string[]
}

export type IndexState = {
	files: Record<string, IndexedFileState>
	lastFullIndexAt: number
	lastIncrementalAt: number
}

// ─── Parser Output ──────────────────────────────────────────────

export type ParseResult = {
	nodes: GraphNode[]
	edges: GraphEdge[]
}

// ─── Orchestrator Types ─────────────────────────────────────────

export type ModelTier = 'fast' | 'mid' | 'premium'

export type TaskType =
	| 'indexing'
	| 'classification'
	| 'simple_query'
	| 'code_analysis'
	| 'graph_building'
	| 'impact_analysis'
	| 'test_scaffolding'
	| 'test_generation'
	| 'architectural_reasoning'
	| 'flow_tracing'
	| 'ambiguous_query'
	| 'drift_detection'
	| 'pr_review'

export type RoutingDecision = {
	taskType: TaskType
	selectedTier: ModelTier
	resolvedModel: string
	reason: string
	estimatedCost?: number
	estimatedLatencyMs?: number
}

export type OrchestratorMetric = {
	timestamp: number
	taskType: TaskType
	model: string
	tier: ModelTier
	latencyMs: number
	inputTokens: number
	outputTokens: number
	estimatedCostUsd: number
	qualityScore?: number
	success: boolean
}

export type RoutingRule = {
	taskType: TaskType
	tier: ModelTier
	condition?: string
}

// ─── Test Generation Types ──────────────────────────────────────

export type TestCandidate = {
	nodeId: string
	node: GraphNode
	priority: number
	reasons: string[]
	callSites: GraphNode[]
	existingTests: GraphNode[]
}

export type GeneratedTest = {
	targetNodeId: string
	filePath: string
	content: string
	framework: 'jest' | 'vitest' | 'pytest' | 'node:test'
	status: 'generated' | 'passing' | 'failing' | 'error'
	iterations: number
	lastError?: string
}

// ─── Impact Analysis Types ──────────────────────────────────────

export type ImpactResult = {
	change: {
		description: string
		filePath: string
		entityName?: string
	}
	affectedFiles: Array<{
		path: string
		reason: string
		distance: number
	}>
	affectedTests: Array<{
		path: string
		testName: string
		reason: string
	}>
	affectedDocs: Array<{
		path: string
		reason: string
	}>
	riskScore: number // 0-100
	riskFactors: string[]
	suggestedActions: string[]
}

// ─── Guardian Types ─────────────────────────────────────────────

export type DriftReport = {
	category: string
	description: string
	files: string[]
	patterns: string[]
	severity: 'info' | 'warning' | 'error'
	suggestedFix?: string
}

export type GuardianState = {
	enabled: boolean
	lastScanAt: number
	knownPatterns: Record<string, string[]>
	pendingDrifts: DriftReport[]
	watchedPaths: string[]
}

// ─── AppState Extension ─────────────────────────────────────────

export type CortexAppState = {
	graphStatus: 'uninitialized' | 'indexing' | 'ready' | 'error'
	indexProgress?: {
		totalFiles: number
		indexedFiles: number
		currentFile?: string
	}
	guardianEnabled: boolean
	lastIndexedAt?: number
	nodeCount: number
	edgeCount: number
}
