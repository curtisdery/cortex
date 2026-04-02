import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync } from 'fs'
import { createHash } from 'crypto'
import { join } from 'path'
import type {
	EdgeKind,
	GraphEdge,
	GraphNode,
	GraphVersion,
	GuardianState,
	IndexState,
	KnowledgeGraph,
	NodeKind,
	OrchestratorMetric,
} from '../types.js'
import type {
	EdgeQuery,
	NodeQuery,
	PaginatedResult,
	SearchResult,
	StorageBackend,
} from './StorageBackend.js'

/**
 * SQLite-backed storage for the Cortex knowledge graph.
 *
 * Tier 1: Replaces JSON file storage with SQLite.
 * - Lazy loading: queries pull only what's needed
 * - Transactional writes: no full-file rewrites
 * - FTS5 full-text search on node names and file paths
 * - Scales to 200K+ nodes comfortably
 *
 * Uses bun:sqlite (built-in, zero dependencies).
 */

function getClaudeHomeDir(): string {
	return join(process.env.HOME ?? process.env.USERPROFILE ?? '~', '.claude')
}

function hashPath(projectRoot: string): string {
	return createHash('sha256').update(projectRoot).digest('hex').slice(0, 16)
}

export function getCortexDbPath(projectRoot: string): string {
	const dir = join(getClaudeHomeDir(), 'cortex', hashPath(projectRoot))
	if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
	return join(dir, 'graph.db')
}

export class SQLiteBackend implements StorageBackend {
	readonly type = 'sqlite'
	private db: Database | null = null
	private projectRoot: string = ''

	// ── Lifecycle ────────────────────────────────────────────────

	open(projectRoot: string): void {
		if (this.db) this.close()
		this.projectRoot = projectRoot
		const dbPath = getCortexDbPath(projectRoot)
		this.db = new Database(dbPath)
		this.db.run('PRAGMA journal_mode = WAL')
		this.db.run('PRAGMA synchronous = NORMAL')
		this.db.run('PRAGMA cache_size = -64000') // 64MB cache
		this.db.run('PRAGMA busy_timeout = 5000')
		this.initSchema()
	}

	close(): void {
		this.db?.close()
		this.db = null
	}

	isOpen(): boolean {
		return this.db !== null
	}

	getProjectRoot(): string {
		return this.projectRoot
	}

	private get D(): Database {
		if (!this.db) throw new Error('SQLiteBackend not open')
		return this.db
	}

	private initSchema(): void {
		this.D.run(`
			CREATE TABLE IF NOT EXISTS version (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				schema_version INTEGER NOT NULL DEFAULT 2,
				created_at INTEGER NOT NULL,
				last_updated_at INTEGER NOT NULL,
				node_count INTEGER NOT NULL DEFAULT 0,
				edge_count INTEGER NOT NULL DEFAULT 0,
				indexing_status TEXT NOT NULL DEFAULT 'idle',
				project_root TEXT NOT NULL
			)
		`)

		this.D.run(`
			CREATE TABLE IF NOT EXISTS nodes (
				id TEXT PRIMARY KEY,
				kind TEXT NOT NULL,
				name TEXT NOT NULL,
				file_path TEXT NOT NULL,
				start_line INTEGER,
				end_line INTEGER,
				signature TEXT,
				docstring TEXT,
				exported_as TEXT,
				metadata TEXT NOT NULL DEFAULT '{}',
				last_indexed_at INTEGER NOT NULL,
				content_hash TEXT NOT NULL DEFAULT ''
			)
		`)

		this.D.run(`
			CREATE TABLE IF NOT EXISTS edges (
				id TEXT PRIMARY KEY,
				source TEXT NOT NULL,
				target TEXT NOT NULL,
				kind TEXT NOT NULL,
				metadata TEXT NOT NULL DEFAULT '{}',
				weight REAL,
				last_indexed_at INTEGER NOT NULL
			)
		`)

		this.D.run(`
			CREATE TABLE IF NOT EXISTS file_index (
				file_path TEXT PRIMARY KEY,
				content_hash TEXT NOT NULL,
				last_indexed_at INTEGER NOT NULL,
				node_ids TEXT NOT NULL DEFAULT '[]'
			)
		`)

		this.D.run(`
			CREATE TABLE IF NOT EXISTS metrics (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				timestamp INTEGER NOT NULL,
				task_type TEXT NOT NULL,
				model TEXT NOT NULL,
				tier TEXT NOT NULL,
				latency_ms INTEGER NOT NULL,
				input_tokens INTEGER NOT NULL,
				output_tokens INTEGER NOT NULL,
				estimated_cost_usd REAL NOT NULL,
				quality_score REAL,
				success INTEGER NOT NULL
			)
		`)

		this.D.run(`
			CREATE TABLE IF NOT EXISTS guardian_state (
				id INTEGER PRIMARY KEY CHECK (id = 1),
				data TEXT NOT NULL DEFAULT '{}'
			)
		`)

		// Indexes for fast queries
		this.D.run('CREATE INDEX IF NOT EXISTS idx_nodes_kind ON nodes(kind)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_nodes_file ON nodes(file_path)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_edges_kind ON edges(kind)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_edges_source_kind ON edges(source, kind)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_edges_target_kind ON edges(target, kind)')
		this.D.run('CREATE INDEX IF NOT EXISTS idx_metrics_timestamp ON metrics(timestamp)')

		// FTS5 virtual table for full-text search on nodes
		this.D.run(`
			CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
				name, file_path, signature,
				content=nodes,
				content_rowid=rowid
			)
		`)

		// Triggers to keep FTS in sync
		this.D.run(`
			CREATE TRIGGER IF NOT EXISTS nodes_ai AFTER INSERT ON nodes BEGIN
				INSERT INTO nodes_fts(rowid, name, file_path, signature)
				VALUES (new.rowid, new.name, new.file_path, new.signature);
			END
		`)
		this.D.run(`
			CREATE TRIGGER IF NOT EXISTS nodes_ad AFTER DELETE ON nodes BEGIN
				INSERT INTO nodes_fts(nodes_fts, rowid, name, file_path, signature)
				VALUES ('delete', old.rowid, old.name, old.file_path, old.signature);
			END
		`)
		this.D.run(`
			CREATE TRIGGER IF NOT EXISTS nodes_au AFTER UPDATE ON nodes BEGIN
				INSERT INTO nodes_fts(nodes_fts, rowid, name, file_path, signature)
				VALUES ('delete', old.rowid, old.name, old.file_path, old.signature);
				INSERT INTO nodes_fts(rowid, name, file_path, signature)
				VALUES (new.rowid, new.name, new.file_path, new.signature);
			END
		`)
	}

	// ── Graph Version ───────────────────────────────────────────

	getVersion(): GraphVersion | null {
		const row = this.D.query('SELECT * FROM version WHERE id = 1').get() as VersionRow | null
		if (!row) return null
		return {
			schema: row.schema_version,
			createdAt: row.created_at,
			lastUpdatedAt: row.last_updated_at,
			nodeCount: row.node_count,
			edgeCount: row.edge_count,
			indexingStatus: row.indexing_status,
			projectRoot: row.project_root,
		}
	}

	setVersion(version: GraphVersion): void {
		this.D.run(`
			INSERT OR REPLACE INTO version (id, schema_version, created_at, last_updated_at, node_count, edge_count, indexing_status, project_root)
			VALUES (1, ?, ?, ?, ?, ?, ?, ?)
		`, [version.schema, version.createdAt, version.lastUpdatedAt, version.nodeCount, version.edgeCount, version.indexingStatus, version.projectRoot])
	}

	// ── Nodes ───────────────────────────────────────────────────

	getNode(id: string): GraphNode | null {
		const row = this.D.query('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | null
		return row ? rowToNode(row) : null
	}

	getNodes(query: NodeQuery): PaginatedResult<GraphNode> {
		const { where, params } = buildNodeWhere(query)
		const limit = query.limit ?? 100
		const offset = query.offset ?? 0

		const countRow = this.D.query(`SELECT COUNT(*) as c FROM nodes ${where}`).get(...params) as CountRow
		const total = countRow.c

		const rows = this.D.query(`SELECT * FROM nodes ${where} ORDER BY name LIMIT ? OFFSET ?`).all(...params, limit, offset) as NodeRow[]
		return {
			items: rows.map(rowToNode),
			total,
			hasMore: offset + rows.length < total,
		}
	}

	getAllNodes(): GraphNode[] {
		return (this.D.query('SELECT * FROM nodes').all() as NodeRow[]).map(rowToNode)
	}

	upsertNode(node: GraphNode): void {
		this.D.run(`
			INSERT OR REPLACE INTO nodes (id, kind, name, file_path, start_line, end_line, signature, docstring, exported_as, metadata, last_indexed_at, content_hash)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, [node.id, node.kind, node.name, node.filePath, node.startLine ?? null, node.endLine ?? null, node.signature ?? null, node.docstring ?? null, node.exportedAs ?? null, JSON.stringify(node.metadata), node.lastIndexedAt, node.contentHash])
	}

	upsertNodes(nodes: GraphNode[]): void {
		const stmt = this.D.prepare(`
			INSERT OR REPLACE INTO nodes (id, kind, name, file_path, start_line, end_line, signature, docstring, exported_as, metadata, last_indexed_at, content_hash)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`)
		for (const node of nodes) {
			stmt.run(node.id, node.kind, node.name, node.filePath, node.startLine ?? null, node.endLine ?? null, node.signature ?? null, node.docstring ?? null, node.exportedAs ?? null, JSON.stringify(node.metadata), node.lastIndexedAt, node.contentHash)
		}
	}

	deleteNode(id: string): void {
		this.deleteEdgesByNode(id)
		this.D.run('DELETE FROM nodes WHERE id = ?', [id])
	}

	deleteNodesByFile(filePath: string): string[] {
		const rows = this.D.query('SELECT id FROM nodes WHERE file_path = ?').all(filePath) as IdRow[]
		const ids = rows.map((r) => r.id)
		if (ids.length === 0) return []

		for (const id of ids) {
			this.deleteEdgesByNode(id)
		}
		this.D.run('DELETE FROM nodes WHERE file_path = ?', [filePath])
		return ids
	}

	getNodeCount(): number {
		return (this.D.query('SELECT COUNT(*) as c FROM nodes').get() as CountRow).c
	}

	// ── Edges ───────────────────────────────────────────────────

	getEdge(id: string): GraphEdge | null {
		const row = this.D.query('SELECT * FROM edges WHERE id = ?').get(id) as EdgeRow | null
		return row ? rowToEdge(row) : null
	}

	getEdges(query: EdgeQuery): PaginatedResult<GraphEdge> {
		const { where, params } = buildEdgeWhere(query)
		const limit = query.limit ?? 100
		const offset = query.offset ?? 0

		const countRow = this.D.query(`SELECT COUNT(*) as c FROM edges ${where}`).get(...params) as CountRow
		const total = countRow.c

		const rows = this.D.query(`SELECT * FROM edges ${where} LIMIT ? OFFSET ?`).all(...params, limit, offset) as EdgeRow[]
		return {
			items: rows.map(rowToEdge),
			total,
			hasMore: offset + rows.length < total,
		}
	}

	getOutgoingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] {
		if (kinds && kinds.length > 0) {
			const placeholders = kinds.map(() => '?').join(',')
			return (this.D.query(`SELECT * FROM edges WHERE source = ? AND kind IN (${placeholders})`).all(nodeId, ...kinds) as EdgeRow[]).map(rowToEdge)
		}
		return (this.D.query('SELECT * FROM edges WHERE source = ?').all(nodeId) as EdgeRow[]).map(rowToEdge)
	}

	getIncomingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] {
		if (kinds && kinds.length > 0) {
			const placeholders = kinds.map(() => '?').join(',')
			return (this.D.query(`SELECT * FROM edges WHERE target = ? AND kind IN (${placeholders})`).all(nodeId, ...kinds) as EdgeRow[]).map(rowToEdge)
		}
		return (this.D.query('SELECT * FROM edges WHERE target = ?').all(nodeId) as EdgeRow[]).map(rowToEdge)
	}

	upsertEdge(edge: GraphEdge): void {
		this.D.run(`
			INSERT OR REPLACE INTO edges (id, source, target, kind, metadata, weight, last_indexed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
		`, [edge.id, edge.source, edge.target, edge.kind, JSON.stringify(edge.metadata), edge.weight ?? null, edge.lastIndexedAt])
	}

	upsertEdges(edges: GraphEdge[]): void {
		const stmt = this.D.prepare(`
			INSERT OR REPLACE INTO edges (id, source, target, kind, metadata, weight, last_indexed_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
		`)
		for (const edge of edges) {
			stmt.run(edge.id, edge.source, edge.target, edge.kind, JSON.stringify(edge.metadata), edge.weight ?? null, edge.lastIndexedAt)
		}
	}

	deleteEdge(id: string): void {
		this.D.run('DELETE FROM edges WHERE id = ?', [id])
	}

	deleteEdgesByNode(nodeId: string): void {
		this.D.run('DELETE FROM edges WHERE source = ? OR target = ?', [nodeId, nodeId])
	}

	getEdgeCount(): number {
		return (this.D.query('SELECT COUNT(*) as c FROM edges').get() as CountRow).c
	}

	// ── Search (FTS5) ───────────────────────────────────────────

	searchNodes(query: string, limit = 20): SearchResult[] {
		// Try exact match first
		const exactRows = this.D.query(
			'SELECT *, 100 as score FROM nodes WHERE name = ? LIMIT ?',
		).all(query, limit) as (NodeRow & { score: number })[]

		if (exactRows.length > 0) {
			return exactRows.map((r) => ({
				node: rowToNode(r),
				score: 100,
				matchType: 'exact' as const,
			}))
		}

		// Try FTS5 search
		try {
			const ftsRows = this.D.query(`
				SELECT nodes.*, rank as score
				FROM nodes_fts
				JOIN nodes ON nodes.rowid = nodes_fts.rowid
				WHERE nodes_fts MATCH ?
				ORDER BY rank
				LIMIT ?
			`).all(query + '*', limit) as (NodeRow & { score: number })[]

			if (ftsRows.length > 0) {
				return ftsRows.map((r) => ({
					node: rowToNode(r),
					score: Math.abs(r.score),
					matchType: 'fts' as const,
				}))
			}
		} catch {
			// FTS query syntax error — fall through to LIKE
		}

		// Fallback: LIKE search
		const likeRows = this.D.query(
			'SELECT *, 50 as score FROM nodes WHERE name LIKE ? OR file_path LIKE ? LIMIT ?',
		).all(`%${query}%`, `%${query}%`, limit) as (NodeRow & { score: number })[]

		return likeRows.map((r) => ({
			node: rowToNode(r),
			score: 50,
			matchType: 'contains' as const,
		}))
	}

	// ── Traversal Helpers ───────────────────────────────────────

	getNeighborIds(nodeId: string, direction: 'out' | 'in' | 'both', kinds?: EdgeKind[]): string[] {
		const ids = new Set<string>()

		if (direction === 'out' || direction === 'both') {
			const edges = this.getOutgoingEdges(nodeId, kinds)
			for (const e of edges) ids.add(e.target)
		}
		if (direction === 'in' || direction === 'both') {
			const edges = this.getIncomingEdges(nodeId, kinds)
			for (const e of edges) ids.add(e.source)
		}

		return Array.from(ids)
	}

	// ── Index State ─────────────────────────────────────────────

	getIndexState(): IndexState {
		const rows = this.D.query('SELECT * FROM file_index').all() as FileIndexRow[]
		const files: IndexState['files'] = {}
		for (const row of rows) {
			files[row.file_path] = {
				contentHash: row.content_hash,
				lastIndexedAt: row.last_indexed_at,
				nodeIds: JSON.parse(row.node_ids),
			}
		}

		const version = this.getVersion()
		return {
			files,
			lastFullIndexAt: version?.lastUpdatedAt ?? 0,
			lastIncrementalAt: version?.lastUpdatedAt ?? 0,
		}
	}

	setIndexState(state: IndexState): void {
		this.D.run('DELETE FROM file_index')
		const stmt = this.D.prepare(
			'INSERT INTO file_index (file_path, content_hash, last_indexed_at, node_ids) VALUES (?, ?, ?, ?)',
		)
		for (const [path, entry] of Object.entries(state.files)) {
			stmt.run(path, entry.contentHash, entry.lastIndexedAt, JSON.stringify(entry.nodeIds))
		}
	}

	getFileHash(filePath: string): string | null {
		const row = this.D.query('SELECT content_hash FROM file_index WHERE file_path = ?').get(filePath) as { content_hash: string } | null
		return row?.content_hash ?? null
	}

	setFileHash(filePath: string, hash: string, nodeIds: string[]): void {
		this.D.run(
			'INSERT OR REPLACE INTO file_index (file_path, content_hash, last_indexed_at, node_ids) VALUES (?, ?, ?, ?)',
			[filePath, hash, Date.now(), JSON.stringify(nodeIds)],
		)
	}

	deleteFileEntry(filePath: string): void {
		this.D.run('DELETE FROM file_index WHERE file_path = ?', [filePath])
	}

	// ── Metrics ─────────────────────────────────────────────────

	appendMetric(metric: OrchestratorMetric): void {
		this.D.run(`
			INSERT INTO metrics (timestamp, task_type, model, tier, latency_ms, input_tokens, output_tokens, estimated_cost_usd, quality_score, success)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, [metric.timestamp, metric.taskType, metric.model, metric.tier, metric.latencyMs, metric.inputTokens, metric.outputTokens, metric.estimatedCostUsd, metric.qualityScore ?? null, metric.success ? 1 : 0])
	}

	getMetrics(since?: number): OrchestratorMetric[] {
		const query = since
			? 'SELECT * FROM metrics WHERE timestamp >= ? ORDER BY timestamp'
			: 'SELECT * FROM metrics ORDER BY timestamp'
		const rows = (since ? this.D.query(query).all(since) : this.D.query(query).all()) as MetricRow[]
		return rows.map(rowToMetric)
	}

	// ── Guardian State ──────────────────────────────────────────

	getGuardianState(): GuardianState {
		const row = this.D.query('SELECT data FROM guardian_state WHERE id = 1').get() as GuardianRow | null
		if (!row) {
			return { enabled: false, lastScanAt: 0, knownPatterns: {}, pendingDrifts: [], watchedPaths: [] }
		}
		return JSON.parse(row.data)
	}

	setGuardianState(state: GuardianState): void {
		this.D.run(
			'INSERT OR REPLACE INTO guardian_state (id, data) VALUES (1, ?)',
			[JSON.stringify(state)],
		)
	}

	// ── Bulk Operations ─────────────────────────────────────────

	beginTransaction(): void {
		this.D.run('BEGIN TRANSACTION')
	}

	commitTransaction(): void {
		this.D.run('COMMIT')
	}

	rollbackTransaction(): void {
		this.D.run('ROLLBACK')
	}

	// ── Full Graph (compat) ─────────────────────────────────────

	loadFullGraph(): KnowledgeGraph {
		const nodes = new Map<string, GraphNode>()
		const edges = new Map<string, GraphEdge>()
		const outEdges = new Map<string, Set<string>>()
		const inEdges = new Map<string, Set<string>>()

		for (const node of this.getAllNodes()) {
			nodes.set(node.id, node)
		}

		for (const row of this.D.query('SELECT * FROM edges').all() as EdgeRow[]) {
			const edge = rowToEdge(row)
			edges.set(edge.id, edge)

			if (!outEdges.has(edge.source)) outEdges.set(edge.source, new Set())
			outEdges.get(edge.source)!.add(edge.id)

			if (!inEdges.has(edge.target)) inEdges.set(edge.target, new Set())
			inEdges.get(edge.target)!.add(edge.id)
		}

		const version = this.getVersion() ?? {
			schema: 2,
			createdAt: Date.now(),
			lastUpdatedAt: Date.now(),
			nodeCount: nodes.size,
			edgeCount: edges.size,
			indexingStatus: 'idle' as const,
			projectRoot: this.projectRoot,
		}

		return { version, nodes, edges, outEdges, inEdges }
	}

	getStats(): { nodeCount: number; edgeCount: number; lastUpdated: number | null } {
		const version = this.getVersion()
		return {
			nodeCount: this.getNodeCount(),
			edgeCount: this.getEdgeCount(),
			lastUpdated: version?.lastUpdatedAt ?? null,
		}
	}
}

// ─── Typed Row Interfaces ───────────────────────────────────────

type NodeRow = {
	id: string
	kind: string
	name: string
	file_path: string
	start_line: number | null
	end_line: number | null
	signature: string | null
	docstring: string | null
	exported_as: string | null
	metadata: string
	last_indexed_at: number
	content_hash: string
	score?: number // From FTS5 rank
	rowid?: number
}

type EdgeRow = {
	id: string
	source: string
	target: string
	kind: string
	metadata: string
	weight: number | null
	last_indexed_at: number
}

type MetricRow = {
	id: number
	timestamp: number
	task_type: string
	model: string
	tier: string
	latency_ms: number
	input_tokens: number
	output_tokens: number
	estimated_cost_usd: number
	quality_score: number | null
	success: number
}

type VersionRow = {
	id: number
	schema_version: number
	created_at: number
	last_updated_at: number
	node_count: number
	edge_count: number
	indexing_status: string
	project_root: string
}

type CountRow = { c: number }

type FileIndexRow = {
	file_path: string
	content_hash: string
	last_indexed_at: number
	node_ids: string
}

type GuardianRow = { data: string }

type IdRow = { id: string }

// ─── Row Converters ─────────────────────────────────────────────

function rowToNode(row: NodeRow): GraphNode {
	return {
		id: row.id,
		kind: row.kind as GraphNode['kind'],
		name: row.name,
		filePath: row.file_path,
		startLine: row.start_line ?? undefined,
		endLine: row.end_line ?? undefined,
		signature: row.signature ?? undefined,
		docstring: row.docstring ?? undefined,
		exportedAs: row.exported_as ?? undefined,
		metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata ?? {},
		lastIndexedAt: row.last_indexed_at,
		contentHash: row.content_hash ?? '',
	}
}

function rowToEdge(row: EdgeRow): GraphEdge {
	return {
		id: row.id,
		source: row.source,
		target: row.target,
		kind: row.kind as GraphEdge['kind'],
		metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata ?? {},
		weight: row.weight ?? undefined,
		lastIndexedAt: row.last_indexed_at,
	}
}

function rowToMetric(row: MetricRow): OrchestratorMetric {
	return {
		timestamp: row.timestamp,
		taskType: row.task_type as OrchestratorMetric['taskType'],
		model: row.model,
		tier: row.tier as OrchestratorMetric['tier'],
		latencyMs: row.latency_ms,
		inputTokens: row.input_tokens,
		outputTokens: row.output_tokens,
		estimatedCostUsd: row.estimated_cost_usd,
		qualityScore: row.quality_score ?? undefined,
		success: row.success === 1,
	}
}

// ─── Query Builders ─────────────────────────────────────────────

type WhereClause = { where: string; params: (string | number)[] }

function buildNodeWhere(query: NodeQuery): WhereClause {
	const clauses: string[] = []
	const params: (string | number)[] = []

	if (query.kind) {
		if (Array.isArray(query.kind)) {
			clauses.push(`kind IN (${query.kind.map(() => '?').join(',')})`)
			params.push(...query.kind)
		} else {
			clauses.push('kind = ?')
			params.push(query.kind)
		}
	}
	if (query.filePath) {
		clauses.push('file_path = ?')
		params.push(query.filePath)
	}
	if (query.name) {
		clauses.push('name LIKE ?')
		params.push(`%${query.name}%`)
	}
	if (query.nameExact) {
		clauses.push('name = ?')
		params.push(query.nameExact)
	}
	if (query.exportedAs) {
		clauses.push('exported_as = ?')
		params.push(query.exportedAs)
	}

	const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
	return { where, params }
}

function buildEdgeWhere(query: EdgeQuery): WhereClause {
	const clauses: string[] = []
	const params: (string | number)[] = []

	if (query.kind) {
		if (Array.isArray(query.kind)) {
			clauses.push(`kind IN (${query.kind.map(() => '?').join(',')})`)
			params.push(...query.kind)
		} else {
			clauses.push('kind = ?')
			params.push(query.kind)
		}
	}
	if (query.sourceId) {
		clauses.push('source = ?')
		params.push(query.sourceId)
	}
	if (query.targetId) {
		clauses.push('target = ?')
		params.push(query.targetId)
	}

	const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
	return { where, params }
}
