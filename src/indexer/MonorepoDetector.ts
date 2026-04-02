import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

/**
 * Tier 2: Monorepo/workspace detection.
 *
 * Detects workspace packages from:
 * - npm/yarn workspaces (package.json "workspaces")
 * - pnpm workspaces (pnpm-workspace.yaml)
 * - Turborepo (turbo.json)
 * - Lerna (lerna.json)
 *
 * Returns package boundaries so the indexer can create
 * module-level nodes and cross-package edges.
 */

export type WorkspacePackage = {
	name: string
	path: string        // Relative to monorepo root
	absolutePath: string
	dependencies: string[]
	devDependencies: string[]
}

export type MonorepoInfo = {
	isMonorepo: boolean
	tool: 'npm' | 'pnpm' | 'yarn' | 'turbo' | 'lerna' | 'none'
	packages: WorkspacePackage[]
	rootPackageName?: string
}

/**
 * Detect monorepo structure and list all workspace packages.
 */
export function detectMonorepo(projectRoot: string): MonorepoInfo {
	// Try pnpm first (most explicit)
	const pnpmResult = detectPnpmWorkspaces(projectRoot)
	if (pnpmResult) return pnpmResult

	// Try npm/yarn workspaces from package.json
	const npmResult = detectNpmWorkspaces(projectRoot)
	if (npmResult) return npmResult

	// Try lerna
	const lernaResult = detectLerna(projectRoot)
	if (lernaResult) return lernaResult

	return { isMonorepo: false, tool: 'none', packages: [] }
}

function detectPnpmWorkspaces(root: string): MonorepoInfo | null {
	const wsPath = join(root, 'pnpm-workspace.yaml')
	if (!existsSync(wsPath)) return null

	try {
		const content = readFileSync(wsPath, 'utf-8')
		// Simple YAML parsing for "packages:" list
		const packagesMatch = content.match(/packages:\s*\n((?:\s+-\s+.+\n?)+)/)
		if (!packagesMatch) return null

		const patterns = packagesMatch[1]!
			.split('\n')
			.map((l) => l.replace(/^\s+-\s+['"]?/, '').replace(/['"]?\s*$/, ''))
			.filter(Boolean)

		const packages = resolveWorkspacePatterns(root, patterns)
		return { isMonorepo: true, tool: 'pnpm', packages }
	} catch {
		return null
	}
}

function detectNpmWorkspaces(root: string): MonorepoInfo | null {
	const pkgPath = join(root, 'package.json')
	if (!existsSync(pkgPath)) return null

	try {
		const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
		if (!pkg.workspaces) return null

		const patterns = Array.isArray(pkg.workspaces)
			? pkg.workspaces
			: pkg.workspaces.packages ?? []

		if (patterns.length === 0) return null

		const packages = resolveWorkspacePatterns(root, patterns)
		return {
			isMonorepo: true,
			tool: 'npm',
			packages,
			rootPackageName: pkg.name,
		}
	} catch {
		return null
	}
}

function detectLerna(root: string): MonorepoInfo | null {
	const lernaPath = join(root, 'lerna.json')
	if (!existsSync(lernaPath)) return null

	try {
		const lerna = JSON.parse(readFileSync(lernaPath, 'utf-8'))
		const patterns = lerna.packages ?? ['packages/*']
		const packages = resolveWorkspacePatterns(root, patterns)
		return { isMonorepo: true, tool: 'lerna', packages }
	} catch {
		return null
	}
}

/**
 * Resolve workspace glob patterns to actual packages.
 */
function resolveWorkspacePatterns(
	root: string,
	patterns: string[],
): WorkspacePackage[] {
	const { readdirSync } = require('fs') as typeof import('fs')
	const packages: WorkspacePackage[] = []

	for (const pattern of patterns) {
		// Handle simple patterns: "packages/*", "apps/*", "libs/*"
		const cleanPattern = pattern.replace(/\/\*$/, '').replace(/\/\*\*$/, '')

		const parentDir = join(root, cleanPattern)
		if (!existsSync(parentDir)) continue

		try {
			const entries = readdirSync(parentDir)
			for (const entry of entries) {
				const pkgJsonPath = join(parentDir, entry, 'package.json')
				if (!existsSync(pkgJsonPath)) continue

				try {
					const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'))
					const relativePath = join(cleanPattern, entry)

					packages.push({
						name: pkg.name ?? entry,
						path: relativePath,
						absolutePath: join(root, relativePath),
						dependencies: Object.keys(pkg.dependencies ?? {}),
						devDependencies: Object.keys(pkg.devDependencies ?? {}),
					})
				} catch {
					// Invalid package.json
				}
			}
		} catch {
			// Can't read directory
		}
	}

	return packages
}

/**
 * Format monorepo info for display.
 */
export function formatMonorepoInfo(info: MonorepoInfo): string {
	if (!info.isMonorepo) return 'Not a monorepo.'

	const lines = [
		`Monorepo detected (${info.tool})`,
		`${info.packages.length} packages:`,
		'',
	]

	for (const pkg of info.packages) {
		const depCount = pkg.dependencies.length + pkg.devDependencies.length
		lines.push(`  ${pkg.name.padEnd(30)} ${pkg.path.padEnd(25)} (${depCount} deps)`)
	}

	return lines.join('\n')
}
