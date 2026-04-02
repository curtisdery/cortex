#!/usr/bin/env bun
/**
 * Cortex MCP Server — Expose Cortex as MCP tools for Claude Code, Cursor, etc.
 *
 * Register with Claude Code:
 *   claude mcp add cortex -- bun /path/to/cortex/bin/cortex-mcp.ts
 *
 * 8 tools: cortex_index, cortex_query, cortex_impact, cortex_test_discover,
 * cortex_test_generate, cortex_guardian_scan, cortex_guardian_review, cortex_status
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { getStorage, storageExists } from '../src/storage/StorageManager.js'
import { fullIndex, incrementalIndex } from '../src/storage/IndexAdapter.js'
import { parseQueryIntent, executeQuery, formatQueryResult } from '../src/graph/GraphQuery.js'
import { analyzeImpact, formatImpactResult } from '../src/impact/ImpactSimulator.js'
import { discoverUntestedCode, getTestCoverageStats } from '../src/testgen/TestDiscovery.js'
import { prioritizeTests, formatPrioritizedCandidates } from '../src/testgen/TestPrioritizer.js'
import { generateTests, detectTestFramework } from '../src/testgen/TestGenerator.js'
import { writeTestFiles } from '../src/testgen/TestRunner.js'
import { detectDrift, formatDriftReports } from '../src/guardian/DriftDetector.js'
import { reviewChanges, getChangedFilesFromGit, formatReviewResult } from '../src/guardian/PRReviewer.js'

const server = new McpServer({ name: 'cortex', version: '1.0.0' })

function resolveRoot(path?: string): string {
	const { resolve: resolvePath } = require('path') as typeof import('path')
	const { existsSync, statSync, realpathSync } = require('fs') as typeof import('fs')

	const raw = path ?? process.env.CORTEX_PROJECT_ROOT ?? process.cwd()
	const resolved = resolvePath(raw)

	if (!existsSync(resolved)) throw new Error(`Project root does not exist: ${resolved}`)
	if (!statSync(resolved).isDirectory()) throw new Error(`Not a directory: ${resolved}`)

	const real = realpathSync(resolved)
	const home = process.env.HOME ?? process.env.USERPROFILE ?? ''
	if (home && !real.startsWith(home) && !real.startsWith('/tmp'))
		throw new Error(`Project root must be within home directory: ${real}`)

	return real
}

type R = { content: Array<{ type: 'text'; text: string }> }
function text(msg: string): R { return { content: [{ type: 'text', text: msg }] } }
function err(e: unknown): R { return text(`Cortex error: ${e instanceof Error ? e.message : String(e)}`) }

function requireGraph(root: string) {
	if (!storageExists(root)) throw new Error('No graph exists. Run cortex_index with action "full" first.')
	return getStorage(root).loadFullGraph()
}

// ─── Tools ──────────────────────────────────────────────────────

server.tool('cortex_index', 'Index a codebase into the Cortex knowledge graph.', {
	action: z.enum(['full', 'incremental', 'status']),
	project_root: z.string().optional(),
}, async ({ action, project_root }) => { try {
	const root = resolveRoot(project_root)
	if (action === 'status') {
		if (!storageExists(root)) return text('No graph exists yet. Run with action "full".')
		const s = getStorage(root).getStats()
		return text(`Graph: ${s.nodeCount} nodes, ${s.edgeCount} edges\nUpdated: ${s.lastUpdated ? new Date(s.lastUpdated).toISOString() : 'unknown'}`)
	}
	const start = Date.now()
	const storage = getStorage(root)
	if (action === 'full') {
		const p = fullIndex(storage, root)
		return text(`Full index: ${p.nodesCreated} nodes, ${p.edgesCreated} edges (${Date.now() - start}ms)`)
	}
	const r = incrementalIndex(storage, root)
	const s = storage.getStats()
	return text(r.updated === 0 && r.deleted === 0
		? `Up to date: ${s.nodeCount} nodes, ${s.edgeCount} edges`
		: `Updated ${r.updated}, deleted ${r.deleted}: ${s.nodeCount} nodes, ${s.edgeCount} edges (${Date.now() - start}ms)`)
} catch (e) { return err(e) } })

server.tool('cortex_query', 'Query the knowledge graph in natural language.', {
	query: z.string(), format: z.enum(['summary', 'detailed', 'paths']).optional(), project_root: z.string().optional(),
}, async ({ query, format, project_root }) => { try {
	const graph = requireGraph(resolveRoot(project_root))
	const intent = parseQueryIntent(query)
	if (!intent) return text(`Could not parse: "${query}". Try "what depends on X?" or "list all functions"`)
	return text(formatQueryResult(executeQuery(graph, intent), format ?? 'summary'))
} catch (e) { return err(e) } })

server.tool('cortex_impact', 'Analyze blast radius and risk of a code change.', {
	change_description: z.string(), file_path: z.string().optional(), entity_name: z.string().optional(), project_root: z.string().optional(),
}, async ({ change_description, file_path, entity_name, project_root }) => { try {
	const graph = requireGraph(resolveRoot(project_root))
	return text(formatImpactResult(analyzeImpact(graph, { description: change_description, filePath: file_path, entityName: entity_name })))
} catch (e) { return err(e) } })

server.tool('cortex_test_discover', 'Find untested code ranked by risk.', {
	max_results: z.number().optional(), project_root: z.string().optional(),
}, async ({ max_results, project_root }) => { try {
	const graph = requireGraph(resolveRoot(project_root))
	const stats = getTestCoverageStats(graph)
	const candidates = prioritizeTests(graph, discoverUntestedCode(graph), { maxCandidates: max_results ?? 10 })
	return text([
		`Coverage: ${stats.coveragePercent}% (${stats.tested}/${stats.totalTestable})`,
		...Object.entries(stats.byKind).map(([k, s]) => `  ${k}: ${s.tested}/${s.total}`),
		'', formatPrioritizedCandidates(candidates),
	].join('\n'))
} catch (e) { return err(e) } })

server.tool('cortex_test_generate', 'Generate test files for untested code.', {
	target: z.string().optional(), framework: z.enum(['jest', 'vitest', 'pytest', 'node:test']).optional(),
	max_tests: z.number().optional(), project_root: z.string().optional(),
}, async ({ target, framework, max_tests, project_root }) => { try {
	const root = resolveRoot(project_root)
	const graph = requireGraph(root)
	const fw = framework ?? detectTestFramework(root)
	let candidates = prioritizeTests(graph, discoverUntestedCode(graph), { maxCandidates: max_tests ?? 5 })
	if (target) { const f = candidates.filter(c => c.node.name.toLowerCase().includes(target.toLowerCase()) || c.node.filePath.includes(target)); if (f.length > 0) candidates = f }
	if (candidates.length === 0) return text(target ? `No untested entities matching "${target}".` : 'All exported code appears tested.')
	const paths = writeTestFiles(root, generateTests(graph, candidates, root, fw))
	return text(`Generated ${paths.length} test file${paths.length === 1 ? '' : 's'} (${fw}):\n${paths.map(p => `  ${p}`).join('\n')}`)
} catch (e) { return err(e) } })

server.tool('cortex_guardian_scan', 'Scan for pattern drift.', {
	project_root: z.string().optional(),
}, async ({ project_root }) => { try {
	return text(formatDriftReports(detectDrift(requireGraph(resolveRoot(project_root)))))
} catch (e) { return err(e) } })

server.tool('cortex_guardian_review', 'Review recent git changes against project patterns.', {
	base: z.string().optional(), project_root: z.string().optional(),
}, async ({ base, project_root }) => { try {
	const root = resolveRoot(project_root)
	const files = getChangedFilesFromGit(root, base)
	if (files.length === 0) return text('No changed files.')
	return text(formatReviewResult(reviewChanges(requireGraph(root), files)))
} catch (e) { return err(e) } })

server.tool('cortex_status', 'Show graph statistics.', {
	project_root: z.string().optional(),
}, async ({ project_root }) => { try {
	const root = resolveRoot(project_root)
	if (!storageExists(root)) return text(`No graph for ${root}. Run cortex_index first.`)
	const storage = getStorage(root)
	const graph = storage.loadFullGraph()
	const s = storage.getStats()
	const kinds = new Map<string, number>()
	for (const n of graph.nodes.values()) kinds.set(n.kind, (kinds.get(n.kind) ?? 0) + 1)
	return text([
		`Cortex Knowledge Graph`, `  Project: ${root}`, `  Nodes: ${s.nodeCount}`, `  Edges: ${s.edgeCount}`,
		`  Updated: ${s.lastUpdated ? new Date(s.lastUpdated).toISOString() : 'unknown'}`, '',
		...[...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => `  ${k.padEnd(15)} ${c}`),
	].join('\n'))
} catch (e) { return err(e) } })

// ─── Start ──────────────────────────────────────────────────────
const transport = new StdioServerTransport()
await server.connect(transport)
