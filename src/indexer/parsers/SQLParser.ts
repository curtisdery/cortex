import type { GraphEdge, GraphNode, ParseResult } from '../../types.js'

/**
 * Parser for SQL migration and schema files.
 *
 * Extracts table definitions, columns, indexes, and
 * foreign key relationships from CREATE TABLE / ALTER TABLE.
 */

const CREATE_TABLE = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|"|')?(\w+)(?:`|"|')?\s*\(([\s\S]*?)\);/gi
const ALTER_TABLE = /ALTER\s+TABLE\s+(?:`|"|')?(\w+)(?:`|"|')?\s+([\s\S]*?);/gi
const COLUMN_DEF = /^\s*(?:`|"|')?(\w+)(?:`|"|')?\s+([\w()]+)/gm
const FOREIGN_KEY = /FOREIGN\s+KEY\s*\((?:`|"|')?(\w+)(?:`|"|')?\)\s*REFERENCES\s+(?:`|"|')?(\w+)(?:`|"|')?\s*\((?:`|"|')?(\w+)(?:`|"|')?\)/gi
const CREATE_INDEX = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`|"|')?(\w+)(?:`|"|')?\s+ON\s+(?:`|"|')?(\w+)(?:`|"|')?\s*\(([^)]+)\)/gi
const DROP_TABLE = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:`|"|')?(\w+)(?:`|"|')?/gi
const INSERT_INTO = /INSERT\s+INTO\s+(?:`|"|')?(\w+)(?:`|"|')?/gi
const SELECT_FROM = /(?:FROM|JOIN)\s+(?:`|"|')?(\w+)(?:`|"|')?/gi

export function parseSQL(
	content: string,
	filePath: string,
): ParseResult {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []
	const now = Date.now()

	// File node
	const fileNodeId = `file:${filePath}:${baseName(filePath)}`
	nodes.push({
		id: fileNodeId,
		kind: 'file',
		name: baseName(filePath),
		filePath,
		metadata: { lineCount: content.split('\n').length, language: 'sql' },
		lastIndexedAt: now,
		contentHash: '',
	})

	const isMigration =
		filePath.includes('migration') ||
		filePath.includes('migrate') ||
		filePath.includes('schema')

	// ─── CREATE TABLE ───────────────────────────────────────────
	for (const match of content.matchAll(CREATE_TABLE)) {
		const tableName = match[1]!
		const body = match[2]!
		const line = getLineNumber(content, match.index!)

		const tableId = `db_table:${filePath}:${tableName}`
		nodes.push({
			id: tableId,
			kind: 'db_table',
			name: tableName,
			filePath,
			startLine: line,
			metadata: { language: 'sql' },
			lastIndexedAt: now,
			contentHash: '',
		})

		if (isMigration) {
			edges.push({
				id: `${fileNodeId}-defines_schema-${tableId}`,
				source: fileNodeId,
				target: tableId,
				kind: 'defines_schema',
				metadata: {},
				lastIndexedAt: now,
			})
		}

		// Extract columns
		for (const colMatch of body.matchAll(COLUMN_DEF)) {
			const colName = colMatch[1]!
			const colType = colMatch[2]!

			// Skip SQL keywords that look like column names
			if (isReservedWord(colName)) continue

			const colId = `db_column:${filePath}:${tableName}.${colName}`
			nodes.push({
				id: colId,
				kind: 'db_column',
				name: `${tableName}.${colName}`,
				filePath,
				metadata: { table: tableName, column: colName, type: colType },
				lastIndexedAt: now,
				contentHash: '',
			})

			edges.push({
				id: `${tableId}-contains-${colId}`,
				source: tableId,
				target: colId,
				kind: 'contains',
				metadata: {},
				lastIndexedAt: now,
			})
		}

		// Extract foreign keys
		for (const fkMatch of body.matchAll(FOREIGN_KEY)) {
			const localCol = fkMatch[1]!
			const refTable = fkMatch[2]!
			const refCol = fkMatch[3]!

			edges.push({
				id: `${tableId}-depends_on-${refTable}`,
				source: tableId,
				target: `db_table:*:${refTable}`,
				kind: 'depends_on',
				metadata: { localColumn: localCol, referencedColumn: refCol },
				lastIndexedAt: now,
			})
		}
	}

	// ─── CREATE INDEX ───────────────────────────────────────────
	for (const match of content.matchAll(CREATE_INDEX)) {
		const indexName = match[1]!
		const tableName = match[2]!
		const line = getLineNumber(content, match.index!)

		// Link index to table
		edges.push({
			id: `${fileNodeId}-configures-db_table:*:${tableName}`,
			source: fileNodeId,
			target: `db_table:*:${tableName}`,
			kind: 'configures',
			metadata: { indexName },
			lastIndexedAt: now,
		})
	}

	return { nodes, edges }
}

// ─── Helpers ────────────────────────────────────────────────────

const RESERVED_WORDS = new Set([
	'primary', 'key', 'not', 'null', 'default', 'unique', 'check',
	'constraint', 'foreign', 'references', 'index', 'on', 'create',
	'table', 'alter', 'drop', 'insert', 'into', 'select', 'from',
	'where', 'and', 'or', 'set', 'values', 'update', 'delete',
	'if', 'exists', 'cascade', 'restrict', 'auto_increment', 'serial',
])

function isReservedWord(word: string): boolean {
	return RESERVED_WORDS.has(word.toLowerCase())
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
