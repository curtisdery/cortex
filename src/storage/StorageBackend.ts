import type {
	GraphEdge,
	GraphNode,
	GraphVersion,
	GuardianState,
	IndexState,
	KnowledgeGraph,
	NodeKind,
	EdgeKind,
	OrchestratorMetric,
} from '../types.js'

/**
 * Abstract storage backend interface.
 *
 * All graph persistence goes through this interface.
 * Implementations: SQLiteBackend (local), JSONBackend (legacy),
 * and future: RemoteBackend (HTTP), Neo4jBackend, etc.
 *
 * This is the Tier 3 abstraction that makes the storage layer pluggable.
 */

// ─── Query Types ────────────────────────────────────────────────

export type NodeQuery = {
	kind?: NodeKind | NodeKind[]
	filePath?: string
	name?: string           // Substring match
	nameExact?: string      // Exact match
	exportedAs?: string
	limit?: number
	offset?: number
}

export type EdgeQuery = {
	kind?: EdgeKind | EdgeKind[]
	sourceId?: string
	targetId?: string
	limit?: number
	offset?: number
}

export type PaginatedResult<T> = {
	items: T[]
	total: number
	hasMore: boolean
}

export type SearchResult = {
	node: GraphNode
	score: number
	matchType: 'exact' | 'prefix' | 'contains' | 'fts'
}

// ─── Storage Backend Interface ──────────────────────────────────

export interface StorageBackend {
	readonly type: string

	// ── Lifecycle ────────────────────────────────────────────────
	open(projectRoot: string): void
	close(): void
	isOpen(): boolean
	getProjectRoot(): string

	// ── Graph Version / Metadata ────────────────────────────────
	getVersion(): GraphVersion | null
	setVersion(version: GraphVersion): void

	// ── Nodes ───────────────────────────────────────────────────
	getNode(id: string): GraphNode | null
	getNodes(query: NodeQuery): PaginatedResult<GraphNode>
	getAllNodes(): GraphNode[]
	upsertNode(node: GraphNode): void
	upsertNodes(nodes: GraphNode[]): void
	deleteNode(id: string): void
	deleteNodesByFile(filePath: string): string[] // Returns deleted IDs
	getNodeCount(): number

	// ── Edges ───────────────────────────────────────────────────
	getEdge(id: string): GraphEdge | null
	getEdges(query: EdgeQuery): PaginatedResult<GraphEdge>
	getOutgoingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[]
	getIncomingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[]
	upsertEdge(edge: GraphEdge): void
	upsertEdges(edges: GraphEdge[]): void
	deleteEdge(id: string): void
	deleteEdgesByNode(nodeId: string): void
	getEdgeCount(): number

	// ── Search ──────────────────────────────────────────────────
	searchNodes(query: string, limit?: number): SearchResult[]

	// ── Traversal Helpers ───────────────────────────────────────
	getNeighborIds(nodeId: string, direction: 'out' | 'in' | 'both', kinds?: EdgeKind[]): string[]

	// ── Index State ─────────────────────────────────────────────
	getIndexState(): IndexState
	setIndexState(state: IndexState): void
	getFileHash(filePath: string): string | null
	setFileHash(filePath: string, hash: string, nodeIds: string[]): void
	deleteFileEntry(filePath: string): void

	// ── Metrics ─────────────────────────────────────────────────
	appendMetric(metric: OrchestratorMetric): void
	getMetrics(since?: number): OrchestratorMetric[]

	// ── Guardian State ──────────────────────────────────────────
	getGuardianState(): GuardianState
	setGuardianState(state: GuardianState): void

	// ── Bulk Operations ─────────────────────────────────────────
	beginTransaction(): void
	commitTransaction(): void
	rollbackTransaction(): void

	// ── Full Graph (compat with existing traversal code) ────────
	loadFullGraph(): KnowledgeGraph
	getStats(): { nodeCount: number; edgeCount: number; lastUpdated: number | null }
}
