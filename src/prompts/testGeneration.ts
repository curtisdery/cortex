/**
 * Prompts for model-assisted test generation.
 *
 * Used when the template-based generator needs model help
 * to produce higher-quality tests — e.g., understanding
 * function contracts from call sites.
 */

/**
 * Build a prompt for generating tests with full graph context.
 * Used with Sonnet (mid tier) for quality test generation.
 */
export function buildTestGenerationPrompt(
	targetName: string,
	targetKind: string,
	signature: string | undefined,
	sourceCode: string | undefined,
	callSiteExamples: string[],
	dependencies: string[],
	framework: string,
): string {
	const callSites = callSiteExamples.length > 0
		? `\nCall site examples (how other code uses this ${targetKind}):\n${callSiteExamples.map((c) => `  - ${c}`).join('\n')}`
		: ''

	const deps = dependencies.length > 0
		? `\nDependencies to consider mocking:\n${dependencies.map((d) => `  - ${d}`).join('\n')}`
		: ''

	return `Generate comprehensive tests for the following ${targetKind}:

Name: ${targetName}
${signature ? `Signature: ${signature}` : ''}
Framework: ${framework}
${callSites}
${deps}
${sourceCode ? `\nSource code:\n\`\`\`\n${sourceCode.slice(0, 3000)}\n\`\`\`` : ''}

Generate tests that:
1. Test the happy path with typical inputs
2. Test edge cases (empty inputs, null/undefined, boundary values)
3. Test error handling (invalid inputs, thrown errors)
4. Use call site examples to infer the expected contract
5. Mock external dependencies where appropriate

Return ONLY the test code, no explanations. Use ${framework} conventions.`
}

/**
 * Build a prompt for fixing a failing generated test.
 * Used when iterating on test failures.
 */
export function buildTestFixPrompt(
	testCode: string,
	errorOutput: string,
	targetName: string,
	sourceCode: string | undefined,
): string {
	return `This generated test is failing. Fix it:

Test code:
\`\`\`
${testCode.slice(0, 3000)}
\`\`\`

Error output:
\`\`\`
${errorOutput.slice(0, 2000)}
\`\`\`

Target function: ${targetName}
${sourceCode ? `\nSource code:\n\`\`\`\n${sourceCode.slice(0, 2000)}\n\`\`\`` : ''}

Return ONLY the fixed test code. Keep the same test framework and style.
Fix the specific errors shown above — do not rewrite the entire test.`
}

/**
 * Build a prompt for inferring function contracts from call sites.
 */
export function buildContractInferencePrompt(
	targetName: string,
	signature: string | undefined,
	callSites: Array<{ callerName: string; callerFile: string; context: string }>,
): string {
	const sites = callSites
		.slice(0, 10)
		.map((s) => `  ${s.callerName} in ${s.callerFile}:\n    ${s.context}`)
		.join('\n\n')

	return `Infer the contract (expected behavior) of this function from how it's used:

Function: ${targetName}
${signature ? `Signature: ${signature}` : ''}

Call sites:
${sites}

Based on these call sites, describe:
1. What arguments are typically passed
2. What return value is expected
3. What side effects (if any) callers depend on
4. What error conditions callers handle

Be concise — this will be used to generate test cases.`
}
