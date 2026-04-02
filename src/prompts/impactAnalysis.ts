/**
 * Prompts for model-assisted impact analysis.
 *
 * Used when the graph-based analysis needs deeper reasoning
 * about the semantic meaning of a change — e.g., understanding
 * that renaming a DB column affects serialized JSON responses.
 */

/**
 * Prompt for a model to analyze the semantic impact of a change
 * given the graph context. Used with Sonnet (mid tier).
 */
export function buildImpactAnalysisPrompt(
	changeDescription: string,
	targetEntity: {
		name: string
		kind: string
		filePath: string
		signature?: string
	},
	affectedEntities: Array<{
		name: string
		kind: string
		filePath: string
		distance: number
	}>,
): string {
	const affectedList = affectedEntities
		.slice(0, 30)
		.map(
			(e) =>
				`  - ${e.kind} "${e.name}" in ${e.filePath} (${e.distance} hops away)`,
		)
		.join('\n')

	return `Analyze the impact of this proposed change:

Change: ${changeDescription}
Target: ${targetEntity.kind} "${targetEntity.name}" in ${targetEntity.filePath}
${targetEntity.signature ? `Signature: ${targetEntity.signature}` : ''}

The knowledge graph shows these ${affectedEntities.length} entities are affected:
${affectedList}
${affectedEntities.length > 30 ? `... and ${affectedEntities.length - 30} more` : ''}

Based on the change description and affected entities, provide:
1. Any additional risk factors not captured by static analysis
   (e.g., runtime behavior changes, serialization format changes,
   backwards compatibility concerns, cache invalidation needs)
2. Specific actions the developer should take before merging
3. Any affected entities that might be missed by the graph
   (e.g., external consumers, cached data, config files)

Be concise and actionable. Focus on non-obvious consequences.`
}

/**
 * Prompt for analyzing whether a change is backward-compatible.
 */
export function buildCompatibilityPrompt(
	changeDescription: string,
	entitySignature: string,
	callerSignatures: string[],
): string {
	const callers = callerSignatures
		.slice(0, 20)
		.map((s) => `  - ${s}`)
		.join('\n')

	return `Is this change backward-compatible?

Change: ${changeDescription}
Current signature: ${entitySignature}

Known callers (${callerSignatures.length} total):
${callers}

Answer: Is this a breaking change? Which callers would need updating? Be specific.`
}
