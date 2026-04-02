/**
 * Prompts for model-assisted Guardian operations.
 *
 * Used for deeper drift analysis and PR review quality
 * beyond what static graph traversal can detect.
 */

/**
 * Build a prompt for analyzing pattern drift.
 * Used with Sonnet (mid tier) for pattern comparison.
 */
export function buildDriftAnalysisPrompt(
	category: string,
	files: string[],
	patterns: string[],
	codeSnippets: string[],
): string {
	const fileList = files.map((f) => `  - ${f}`).join('\n')
	const patternList = patterns.map((p) => `  - ${p}`).join('\n')
	const snippets = codeSnippets
		.slice(0, 5)
		.map((s, i) => `Example ${i + 1}:\n\`\`\`\n${s.slice(0, 500)}\n\`\`\``)
		.join('\n\n')

	return `Analyze this pattern drift in the codebase:

Category: ${category}

Files affected:
${fileList}

Conflicting patterns found:
${patternList}

Code examples:
${snippets}

Questions:
1. Is this drift intentional or accidental?
2. Which pattern should be the standard?
3. What's the migration path to consolidate?
4. What's the risk of leaving it as-is?

Be concise and actionable.`
}

/**
 * Build a prompt for reviewing a PR diff against project patterns.
 * Used with Sonnet for intelligent PR review.
 */
export function buildPRReviewPrompt(
	changedFiles: string[],
	findings: Array<{ file: string; message: string }>,
	projectPatterns: string[],
): string {
	const changes = changedFiles.map((f) => `  - ${f}`).join('\n')
	const issues = findings.map((f) => `  - ${f.file}: ${f.message}`).join('\n')
	const patterns = projectPatterns.map((p) => `  - ${p}`).join('\n')

	return `Review these code changes against the project's established patterns:

Changed files:
${changes}

Issues detected by static analysis:
${issues || '  (none)'}

Known project patterns:
${patterns || '  (not yet established)'}

Provide:
1. Any pattern violations not caught by static analysis
2. Suggestions for improving consistency
3. Potential runtime issues or edge cases

Focus on non-obvious issues. Skip formatting nits.`
}
