import type { GraphEdge, GraphNode, ParseResult } from '../../types.js'

/**
 * Parser for configuration files.
 *
 * Handles: package.json, tsconfig.json, .env files, pyproject.toml
 * Extracts dependencies, config keys, and env var definitions.
 */

export function parseConfig(
	content: string,
	filePath: string,
): ParseResult {
	const name = baseName(filePath)

	if (name === 'package.json') return parsePackageJson(content, filePath)
	if (name === 'tsconfig.json') return parseTsConfig(content, filePath)
	if (name.startsWith('.env')) return parseEnvFile(content, filePath)

	// Fallback: just create a file node
	return {
		nodes: [createFileNode(filePath, content)],
		edges: [],
	}
}

// ─── package.json ───────────────────────────────────────────────

function parsePackageJson(content: string, filePath: string): ParseResult {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []
	const now = Date.now()

	const fileNode = createFileNode(filePath, content)
	nodes.push(fileNode)

	try {
		const pkg = JSON.parse(content)

		// Extract dependency names as config_key nodes
		const allDeps: Record<string, string> = {
			...pkg.dependencies,
			...pkg.devDependencies,
		}

		for (const [depName, version] of Object.entries(allDeps)) {
			const nodeId = `config_key:${filePath}:dep:${depName}`
			nodes.push({
				id: nodeId,
				kind: 'config_key',
				name: `dep:${depName}`,
				filePath,
				metadata: {
					depName,
					version,
					isDev: depName in (pkg.devDependencies ?? {}),
				},
				lastIndexedAt: now,
				contentHash: '',
			})

			// File depends_on this package
			edges.push({
				id: `${fileNode.id}-depends_on-${nodeId}`,
				source: fileNode.id,
				target: nodeId,
				kind: 'depends_on',
				metadata: {},
				lastIndexedAt: now,
			})
		}

		// Extract scripts as config keys
		if (pkg.scripts) {
			for (const [scriptName, command] of Object.entries(pkg.scripts)) {
				const nodeId = `config_key:${filePath}:script:${scriptName}`
				nodes.push({
					id: nodeId,
					kind: 'config_key',
					name: `script:${scriptName}`,
					filePath,
					metadata: { scriptName, command },
					lastIndexedAt: now,
					contentHash: '',
				})
			}
		}
	} catch {
		// Invalid JSON — just return file node
	}

	return { nodes, edges }
}

// ─── tsconfig.json ──────────────────────────────────────────────

function parseTsConfig(content: string, filePath: string): ParseResult {
	const nodes: GraphNode[] = [createFileNode(filePath, content)]
	const now = Date.now()

	try {
		const config = JSON.parse(content)

		// Extract path aliases
		const paths = config.compilerOptions?.paths ?? {}
		for (const [alias, targets] of Object.entries(paths)) {
			const nodeId = `config_key:${filePath}:path:${alias}`
			nodes.push({
				id: nodeId,
				kind: 'config_key',
				name: `path:${alias}`,
				filePath,
				metadata: { alias, targets },
				lastIndexedAt: now,
				contentHash: '',
			})
		}
	} catch {
		// Invalid JSON
	}

	return { nodes, edges: [] }
}

// ─── .env files ─────────────────────────────────────────────────

function parseEnvFile(content: string, filePath: string): ParseResult {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []
	const now = Date.now()

	const fileNode = createFileNode(filePath, content)
	nodes.push(fileNode)

	const lines = content.split('\n')
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i]!.trim()
		if (!line || line.startsWith('#')) continue

		const eqIndex = line.indexOf('=')
		if (eqIndex === -1) continue

		const key = line.slice(0, eqIndex).trim()
		if (!key) continue

		const nodeId = `env_var:${filePath}:${key}`
		nodes.push({
			id: nodeId,
			kind: 'env_var',
			name: key,
			filePath,
			startLine: i + 1,
			metadata: { definedIn: filePath },
			lastIndexedAt: now,
			contentHash: '',
		})

		// Also create the global env_var node if it doesn't exist
		const globalId = `env_var:global:${key}`
		if (!nodes.some((n) => n.id === globalId)) {
			nodes.push({
				id: globalId,
				kind: 'env_var',
				name: key,
				filePath: 'global',
				metadata: {},
				lastIndexedAt: now,
				contentHash: '',
			})
		}

		// .env file defines this env var
		edges.push({
			id: `${nodeId}-configures-${globalId}`,
			source: nodeId,
			target: globalId,
			kind: 'configures',
			metadata: {},
			lastIndexedAt: now,
		})
	}

	return { nodes, edges }
}

// ─── Helpers ────────────────────────────────────────────────────

function createFileNode(filePath: string, content: string): GraphNode {
	return {
		id: `file:${filePath}:${baseName(filePath)}`,
		kind: 'file',
		name: baseName(filePath),
		filePath,
		metadata: { lineCount: content.split('\n').length },
		lastIndexedAt: Date.now(),
		contentHash: '',
	}
}

function baseName(filePath: string): string {
	const parts = filePath.split('/')
	return parts[parts.length - 1] ?? filePath
}
