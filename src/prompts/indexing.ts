/**
 * Prompts for model-assisted indexing operations.
 *
 * Used with Haiku (fast tier) for batch classification
 * and with Sonnet (mid tier) for relationship extraction.
 */

/**
 * Build a prompt for batch-classifying nodes.
 * Used with Haiku to refine node kinds.
 */
export function buildClassificationPrompt(
	nodes: Array<{
		name: string
		kind: string
		filePath: string
		signature?: string
	}>,
): string {
	const items = nodes.map((n, i) => {
		return `${i + 1}. [${n.kind}] "${n.name}" in ${n.filePath}${n.signature ? ` — sig: ${n.signature}` : ''}`
	})

	return `Classify each code entity into one of these categories:
function, class, method, interface, type, module, route, api_endpoint, db_table, component, hook, middleware, test_suite, test_case, migration

Current classifications:
${items.join('\n')}

Rules:
- PascalCase functions in .tsx files are likely "component"
- Functions starting with "use" + PascalCase are "hook"
- Functions in test files named "test_*" or "it" are "test_case"
- Functions in /api/ or /routes/ handling HTTP are "api_endpoint"
- Functions named "*Middleware" are "middleware"
- Only reclassify when confident. Output "keep" to retain current.

Output format (one per line):
NUMBER. CATEGORY`
}

/**
 * Build a prompt for extracting relationships between entities.
 * Used with Sonnet for deeper semantic edge detection.
 */
export function buildRelationshipExtractionPrompt(
	sourceEntity: {
		name: string
		kind: string
		filePath: string
		codeSnippet: string
	},
	potentialTargets: Array<{
		name: string
		kind: string
		filePath: string
	}>,
): string {
	const targets = potentialTargets
		.slice(0, 15)
		.map((t) => `  - ${t.kind} "${t.name}" (${t.filePath})`)
		.join('\n')

	return `Given this source entity and its code, identify relationships to the listed targets.

Source: ${sourceEntity.kind} "${sourceEntity.name}" in ${sourceEntity.filePath}
Code:
\`\`\`
${sourceEntity.codeSnippet.slice(0, 2000)}
\`\`\`

Potential targets:
${targets}

Relationship types: calls, depends_on, flows_to, queries, mutates, tests, configures, routes_to, type_of

For each relationship found, output:
SOURCE_NAME -> RELATIONSHIP -> TARGET_NAME

Only include relationships you're confident about. Output "none" if no relationships found.`
}

/**
 * Build a prompt for extracting business concepts from code comments/docs.
 */
export function buildBusinessConceptPrompt(
	fileContent: string,
	filePath: string,
): string {
	return `Extract business concepts from this code's comments, variable names, and documentation:

File: ${filePath}
\`\`\`
${fileContent.slice(0, 3000)}
\`\`\`

List each distinct business concept with:
1. Name (2-4 words, e.g., "user authentication", "order processing")
2. Brief description (1 sentence)

Output format:
CONCEPT: description

Only list concepts that are clearly domain-specific (not generic programming concepts).
Output "none" if no business concepts found.`
}
