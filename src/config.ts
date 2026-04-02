import type { ModelTier, TaskType } from './types.js'

/**
 * Cortex configuration types and defaults.
 *
 * These map to the `cortex` block in settings.json:
 *
 * {
 *   "cortex": {
 *     "enabled": true,
 *     "autoIndex": true,
 *     "guardianMode": false,
 *     "modelRouting": { "test_generation": "premium" },
 *     "indexExclusions": ["fixtures/", "*.generated.ts"],
 *     "testFramework": "vitest",
 *     "maxIndexFiles": 10000
 *   }
 * }
 */

export type CortexConfig = {
	enabled: boolean
	autoIndex: boolean
	guardianMode: boolean
	modelRouting: Record<string, string>
	indexExclusions: string[]
	testFramework: 'jest' | 'vitest' | 'pytest' | 'node:test' | null
	maxIndexFiles: number
}

const DEFAULTS: CortexConfig = {
	enabled: true,
	autoIndex: true,
	guardianMode: false,
	modelRouting: {},
	indexExclusions: [],
	testFramework: null,
	maxIndexFiles: 10_000,
}

/**
 * Resolve Cortex configuration from settings, applying defaults.
 */
export function resolveCortexConfig(
	settingsCortex?: Partial<CortexConfig>,
): CortexConfig {
	if (!settingsCortex) return { ...DEFAULTS }

	return {
		enabled: settingsCortex.enabled ?? DEFAULTS.enabled,
		autoIndex: settingsCortex.autoIndex ?? DEFAULTS.autoIndex,
		guardianMode: settingsCortex.guardianMode ?? DEFAULTS.guardianMode,
		modelRouting: settingsCortex.modelRouting ?? DEFAULTS.modelRouting,
		indexExclusions: settingsCortex.indexExclusions ?? DEFAULTS.indexExclusions,
		testFramework: settingsCortex.testFramework ?? DEFAULTS.testFramework,
		maxIndexFiles: settingsCortex.maxIndexFiles ?? DEFAULTS.maxIndexFiles,
	}
}

/**
 * Format the current Cortex configuration for display.
 */
export function formatCortexConfig(config: CortexConfig): string {
	const lines = [
		`Cortex Configuration:`,
		`  enabled:         ${config.enabled}`,
		`  autoIndex:       ${config.autoIndex}`,
		`  guardianMode:    ${config.guardianMode}`,
		`  maxIndexFiles:   ${config.maxIndexFiles}`,
		`  testFramework:   ${config.testFramework ?? 'auto-detect'}`,
	]

	if (config.indexExclusions.length > 0) {
		lines.push(`  indexExclusions:  ${config.indexExclusions.join(', ')}`)
	}

	if (Object.keys(config.modelRouting).length > 0) {
		lines.push(`  modelRouting:`)
		for (const [task, tier] of Object.entries(config.modelRouting)) {
			lines.push(`    ${task}: ${tier}`)
		}
	}

	return lines.join('\n')
}
