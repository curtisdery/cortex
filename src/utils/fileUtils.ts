import type { ParseResult } from '../types.js'
import { parseTypeScript } from '../indexer/parsers/TypeScriptParser.js'
import { parsePython } from '../indexer/parsers/PythonParser.js'
import { parseConfig } from '../indexer/parsers/ConfigParser.js'
import { parseSQL } from '../indexer/parsers/SQLParser.js'
import { parseGeneric } from '../indexer/parsers/GenericParser.js'

/**
 * Shared utility functions for Cortex.
 *
 * Consolidates logic that was previously duplicated across
 * FileDiscovery, IndexPipeline, IncrementalIndexer, IndexAdapter,
 * and all 5 parsers.
 */

// Extension sets for parser routing
const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const PYTHON_EXTENSIONS = new Set(['.py'])
const CONFIG_EXTENSIONS = new Set(['.json', '.yaml', '.yml', '.toml', '.env'])
const SQL_EXTENSIONS = new Set(['.sql'])

/**
 * Get the file extension, handling special cases like .env files.
 */
export function getExtension(filename: string): string {
	if (filename === '.env' || filename.startsWith('.env.')) return '.env'
	// Handle paths — use the last segment
	const name = filename.includes('/') ? filename.split('/').pop()! : filename
	if (name === '.env' || name.startsWith('.env.')) return '.env'
	const lastDot = name.lastIndexOf('.')
	if (lastDot === -1) return ''
	return name.slice(lastDot)
}

/**
 * Check if a file is a config file by name.
 */
export function isConfigFile(filePath: string): boolean {
	const name = baseName(filePath)
	return (
		name === 'package.json' ||
		name === 'tsconfig.json' ||
		name.startsWith('.env') ||
		name === 'pyproject.toml'
	)
}

/**
 * Get the base name (last segment) of a file path.
 */
export function baseName(filePath: string): string {
	const parts = filePath.split('/')
	return parts[parts.length - 1] ?? filePath
}

/**
 * Get the line number for a character index in file content.
 */
export function getLineNumber(content: string, charIndex: number): number {
	let line = 1
	for (let i = 0; i < charIndex && i < content.length; i++) {
		if (content[i] === '\n') line++
	}
	return line
}

/**
 * Route a file to the appropriate parser based on its extension.
 */
export function parseFile(
	content: string,
	relativePath: string,
	extension: string,
): ParseResult {
	if (TS_EXTENSIONS.has(extension)) {
		return parseTypeScript(content, relativePath)
	}
	if (PYTHON_EXTENSIONS.has(extension)) {
		return parsePython(content, relativePath)
	}
	if (SQL_EXTENSIONS.has(extension)) {
		return parseSQL(content, relativePath)
	}
	if (CONFIG_EXTENSIONS.has(extension) || isConfigFile(relativePath)) {
		return parseConfig(content, relativePath)
	}
	return parseGeneric(content, relativePath)
}
