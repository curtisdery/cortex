// Cortex: Intelligence Layer for Claude Code
//
// Re-exports the public API for the Cortex subsystem.
// All Cortex code is feature-gated — this module is only
// imported when feature('CORTEX') is enabled.

// Types
export type {
	CortexAppState,
	DriftReport,
	EdgeKind,
	GeneratedTest,
	GraphEdge,
	GraphNode,
	GuardianState,
	ImpactResult,
	IndexState,
	KnowledgeGraph,
	ModelTier,
	NodeKind,
	OrchestratorMetric,
	ParseResult,
	RoutingDecision,
	RoutingRule,
	TaskType,
	TestCandidate,
} from './types.js'

// Graph
export { loadGraph, saveGraph, getGraphStats, graphExists } from './graph/GraphStore.js'
export { createEmptyGraph, addNodeToGraph, addEdgeToGraph, removeNodeFromGraph } from './graph/serialization.js'
export {
	findShortestPath,
	getNeighbors,
	getTransitiveDependencies,
	traceDataFlow,
	findNodesByKind,
	findNodesByFile,
	findNodesByName,
} from './graph/traversal.js'
export { buildGraph, mergeIntoGraph } from './graph/GraphBuilder.js'

// Indexer
export { discoverFiles, discoverChangedFiles } from './indexer/FileDiscovery.js'
export { runFullIndex, runIncrementalIndex, indexSingleFile } from './indexer/IndexPipeline.js'

// Parsers
export { parseTypeScript } from './indexer/parsers/TypeScriptParser.js'
export { parseGeneric } from './indexer/parsers/GenericParser.js'
export { parsePython } from './indexer/parsers/PythonParser.js'
export { parseConfig } from './indexer/parsers/ConfigParser.js'
export { parseSQL } from './indexer/parsers/SQLParser.js'

// Classifiers
export { classifyNodes, applyClassifications, buildBatchClassificationInput } from './indexer/classifiers/NodeClassifier.js'
export { refineEdges, applyEdgeRefinements } from './indexer/classifiers/EdgeClassifier.js'

// Graph Query
export {
	parseQueryIntent,
	executeQuery,
	formatQueryResult,
	queryDependencies,
	queryDependents,
	queryFlow,
	queryPath,
	queryByKind,
	queryByFile,
	queryImporters,
	querySearch,
} from './graph/GraphQuery.js'

// Orchestrator
export { routeTask, classifyQueryComplexity, getDefaultTier, getDefaultRoutingMatrix } from './orchestrator/ModelRouter.js'
export { classifyTask, estimateTokenBudget } from './orchestrator/TaskClassifier.js'
export { recordMetric, startMetricTimer, getMetricsSummary, estimateTaskCost } from './orchestrator/CostTracker.js'
export { parseRoutingRules, formatRoutingRules, formatRoutingTable } from './orchestrator/RoutingRules.js'

// Config
export { resolveCortexConfig, formatCortexConfig } from './config.js'

// Impact
export { analyzeImpact, formatImpactResult } from './impact/ImpactSimulator.js'
export { computeBlastRadius, findChangeTarget } from './impact/BlastRadius.js'
export { assessRisk, suggestActions, formatRiskAssessment } from './impact/RiskScorer.js'

// Test Generation
export { discoverUntestedCode, discoverUntestedInFile, getTestCoverageStats, findExistingTestFiles } from './testgen/TestDiscovery.js'
export { prioritizeTests, formatPrioritizedCandidates } from './testgen/TestPrioritizer.js'
export { generateTestForCandidate, generateTests, detectTestFramework } from './testgen/TestGenerator.js'
export { writeTestFile, writeTestFiles, runTestFile, runAllTests, buildRunCommand, formatTestResults } from './testgen/TestRunner.js'

// Guardian
export { createFileWatcher } from './guardian/FileWatcher.js'
export { detectDrift, formatDriftReports } from './guardian/DriftDetector.js'
export { initGuardianDaemon, startWatching, stopWatching, isGuardianRunning, getGuardianStatus, runGuardianScan } from './guardian/GuardianDaemon.js'
export { reviewChanges, getChangedFilesFromGit, formatReviewResult } from './guardian/PRReviewer.js'

// Incremental Indexer
export { updateFiles, updateSingleFile } from './indexer/IncrementalIndexer.js'

// Graph Delta
export { computeDelta, isDeltaEmpty, formatDelta } from './graph/GraphDelta.js'

// Prompts
export { buildImpactAnalysisPrompt, buildCompatibilityPrompt } from './prompts/impactAnalysis.js'
export { buildTestGenerationPrompt, buildTestFixPrompt, buildContractInferencePrompt } from './prompts/testGeneration.js'
export { buildDriftAnalysisPrompt, buildPRReviewPrompt } from './prompts/guardian.js'
export { buildClassificationPrompt, buildRelationshipExtractionPrompt, buildBusinessConceptPrompt } from './prompts/indexing.js'

// Tools
export { CortexIndexTool } from './tools/CortexIndexTool.js'
export { CortexQueryTool } from './tools/CortexQueryTool.js'
export { CortexImpactTool } from './tools/CortexImpactTool.js'
export { CortexTestTool } from './tools/CortexTestTool.js'
export { CortexGuardianTool } from './tools/CortexGuardianTool.js'
